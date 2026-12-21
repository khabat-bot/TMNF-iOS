#!/usr/bin/env bash
# Build the in-app online relay for iOS.
#
# Inputs (fetched, not committed):
#   - rstreefland/tmnf-wasm src/relay/tmnf_relay.c (the upstream relay)
#   - mbedTLS 2.28.9 (legacy TLS 1.0 for the 2008 Nadeo master servers)
#   - Relay/tmnf_relay_ios.c (small start/stop wrapper, loopback only)
#
# Output:
#   RelayBuild/iphoneos/libtmnfrelay.a        (arm64 device)
#   RelayBuild/iphonesimulator/libtmnfrelay.a (arm64 + x86_64 simulator)
#
# Usage:
#   bash scripts/build_relay.sh               # iOS static libs for the app
#   bash scripts/build_relay.sh --host-test   # host smoke-test binary, prints its path
#
# Needs: git, curl, tar, a C compiler. iOS slices need macOS with Xcode (xcrun).
# Env: TMNF_UPSTREAM_REF (optional commit/branch), TMNF_RELAY_WORK (work dir).
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"
UPSTREAM_URL="https://github.com/rstreefland/tmnf-wasm.git"
UPSTREAM_REF="${TMNF_UPSTREAM_REF:-}"
MBEDTLS_URL="https://github.com/Mbed-TLS/mbedtls/archive/refs/tags/v2.28.9.tar.gz"
MBEDTLS_VER="2.28.9"
WORK="${TMNF_RELAY_WORK:-$ROOT/RelayBuild/.work}"
MIN_IOS="16.4"

MODE="ios"
if [ "${1:-}" = "--host-test" ]; then MODE="host"; fi

mkdir -p "$WORK"

# ---- 1. Fetch upstream relay source and mbedTLS ----

if [ ! -f "$WORK/upstream/src/relay/tmnf_relay.c" ]; then
  echo "Fetching tmnf-wasm source..."
  rm -rf "$WORK/upstream"
  if [ -n "$UPSTREAM_REF" ]; then
    git clone -q --filter=blob:none --no-checkout "$UPSTREAM_URL" "$WORK/upstream"
    (cd "$WORK/upstream" && git checkout -q "$UPSTREAM_REF")
  else
    git clone -q --depth 1 "$UPSTREAM_URL" "$WORK/upstream"
  fi
fi
test -f "$WORK/upstream/src/relay/tmnf_relay.c"

MBED="$WORK/mbedtls-$MBEDTLS_VER"
if [ ! -f "$MBED/library/ssl_tls.c" ]; then
  echo "Fetching mbedTLS $MBEDTLS_VER..."
  rm -rf "$MBED" "$WORK/mbedtls.tar.gz"
  curl -fsSL "$MBEDTLS_URL" -o "$WORK/mbedtls.tar.gz"
  tar -xzf "$WORK/mbedtls.tar.gz" -C "$WORK"
fi
test -f "$MBED/library/ssl_tls.c"

# Legacy TLS 1.0 / 1.1 + RC4 for the 2008 Nadeo master servers (same as the
# upstream relay release build).
if ! grep -q "TMNF_RELAY_TLS1" "$MBED/include/mbedtls/config.h"; then
  cat >> "$MBED/include/mbedtls/config.h" << 'EOF'

/* TMNF_RELAY_TLS1: legacy TLS 1.0/1.1 + RC4 for 2008 Nadeo master servers */
#ifndef MBEDTLS_SSL_PROTO_TLS1
#define MBEDTLS_SSL_PROTO_TLS1
#endif
#ifndef MBEDTLS_SSL_PROTO_TLS1_1
#define MBEDTLS_SSL_PROTO_TLS1_1
#endif
#ifndef MBEDTLS_SSL_PROTO_TLS1_2
#define MBEDTLS_SSL_PROTO_TLS1_2
#endif
#ifndef MBEDTLS_ARC4_C
#define MBEDTLS_ARC4_C
#endif
#ifndef MBEDTLS_SSL_RENEGOTIATION
#define MBEDTLS_SSL_RENEGOTIATION
#endif
EOF
fi

jobs_count() {
  local n=""
  n="$(sysctl -n hw.ncpu 2>/dev/null || true)"
  if [ -z "$n" ] || ! [ "$n" -gt 0 ] 2>/dev/null; then n="$(nproc 2>/dev/null || true)"; fi
  if [ -z "$n" ] || ! [ "$n" -gt 0 ] 2>/dev/null; then n=2; fi
  echo "$n"
}

# Compiles mbedTLS library + relay wrapper for one target into $1/*.o.
# Extra args: compiler command prefix, e.g. "xcrun --sdk iphoneos clang -arch arm64 -miphoneos-version-min=16.4"
compile_objects() {
  local out="$1"; shift
  local cc_cmd=("$@")
  mkdir -p "$out/mbed"
  export MBED_INC="$MBED/include"
  export RELAY_UPSTREAM="$WORK/upstream/src/relay"
  export RELAY_SRC="$ROOT/Relay"
  export OUT_DIR="$out"
  export CC_CMD="${cc_cmd[*]}"

  # mbedTLS library sources (all .c files in mbedtls 2.28.9/library).
  ls "$MBED"/library/*.c | xargs -P "$(jobs_count)" -I{} bash -euo pipefail -c '
    src="$1"
    base="$(basename "${src%.c}")"
    ${CC_CMD} -O2 -I"$MBED_INC" -Wno-unused-function -Wno-deprecated-declarations \
      -c "$src" -o "$OUT_DIR/mbed/$base.o"
  ' _ {}

  # Relay wrapper (includes the unmodified upstream tmnf_relay.c).
  ${CC_CMD} -O2 -Wall -Wextra -Wno-unused-parameter -Wno-unused-function \
    -I"$MBED_INC" -I"$RELAY_UPSTREAM" -I"$RELAY_SRC" \
    -c "$RELAY_SRC/tmnf_relay_ios.c" -o "$out/tmnf_relay_ios.o"
}

if [ "$MODE" = "host" ]; then
  HOST="$WORK/host"
  rm -rf "$HOST"
  mkdir -p "$HOST"
  echo "Building host relay test binary..."
  compile_objects "$HOST" "${CC:-cc}" -pthread
  "${CC:-cc}" -O2 -pthread -I"$ROOT/Relay" \
    "$ROOT/Relay/relay_host_test.c" "$HOST"/*.o "$HOST"/mbed/*.o \
    -o "$HOST/relay_host_test"
  echo "$HOST/relay_host_test"
  exit 0
fi

if ! command -v xcrun >/dev/null 2>&1; then
  echo "xcrun not found: the iOS relay library needs macOS with Xcode." >&2
  exit 1
fi

# ---- 2. Device slice (arm64) ----

DEV="$WORK/ios-iphoneos-arm64"
rm -rf "$DEV" "$ROOT/RelayBuild/iphoneos"
mkdir -p "$DEV" "$ROOT/RelayBuild/iphoneos"
echo "Building relay for iphoneos arm64..."
compile_objects "$DEV" xcrun --sdk iphoneos clang -arch arm64 -miphoneos-version-min="$MIN_IOS"
xcrun libtool -static -o "$ROOT/RelayBuild/iphoneos/libtmnfrelay.a" "$DEV"/tmnf_relay_ios.o "$DEV"/mbed/*.o

# ---- 3. Simulator slice (arm64 + x86_64) ----

SIM_LIPO_ARGS=()
for ARCH in arm64 x86_64; do
  SIM="$WORK/ios-iphonesimulator-$ARCH"
  rm -rf "$SIM"
  mkdir -p "$SIM"
  echo "Building relay for iphonesimulator $ARCH..."
  compile_objects "$SIM" xcrun --sdk iphonesimulator clang -arch "$ARCH" -mios-simulator-version-min="$MIN_IOS"
  xcrun libtool -static -o "$SIM/libtmnfrelay.a" "$SIM"/tmnf_relay_ios.o "$SIM"/mbed/*.o
  SIM_LIPO_ARGS+=("$SIM/libtmnfrelay.a")
done
rm -rf "$ROOT/RelayBuild/iphonesimulator"
mkdir -p "$ROOT/RelayBuild/iphonesimulator"
xcrun lipo -create "${SIM_LIPO_ARGS[@]}" -output "$ROOT/RelayBuild/iphonesimulator/libtmnfrelay.a"

ls -l "$ROOT/RelayBuild/iphoneos/libtmnfrelay.a" "$ROOT/RelayBuild/iphonesimulator/libtmnfrelay.a"
echo "Relay libraries are ready."
