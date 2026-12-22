#!/usr/bin/env bash
# Build Web/ from upstream rstreefland/tmnf-wasm and apply the iOS hooks patch.
# Web/ is generated output: it is not committed. Run this before `xcodegen generate`
# for local builds. The GitHub Actions workflow runs it too.
# Needs: git, node.
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

git clone --depth 1 https://github.com/rstreefland/tmnf-wasm "$TMP/src"
(cd "$TMP/src" && node scripts/build_pages.mjs)

# Stage the site outside the repository, then apply the patch there.
# (git apply inside a worktree resolves paths from the repository root.)
mkdir -p "$TMP/out"
cp -R "$TMP/src/dist/." "$TMP/out/"
rm -f "$TMP/out/.nojekyll" "$TMP/out/CNAME"
(cd "$TMP/out" && git apply --whitespace=nowarn "$ROOT/patches/web-ios-hooks.patch")
node "$ROOT/scripts/apply_web_fixes.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r8.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r9.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r10.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r11.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r12.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r13.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r14.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r15.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r16.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r17.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r18.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r19.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r20.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r21.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r22.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r23.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r24.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r25.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r26.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r27.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r28.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r29.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r31.mjs" "$TMP/out"
node "$ROOT/scripts/apply_web_fixes_r32.mjs" "$TMP/out"

rm -rf Web
mkdir Web
cp -R "$TMP/out/." Web/

test -f Web/index.html
test -f Web/main.js
test -f Web/wasm/x86_core.wasm
test -f Web/wasm/lzma_dec.wasm
test -f Web/src/runtime/import_worker.js
grep -q "__tmnfNativeImport" Web/main.js
grep -q "fileUrl" Web/src/runtime/import_worker.js
echo "Web/ is ready ($(find Web -type f | wc -l | tr -d ' ') files)."
