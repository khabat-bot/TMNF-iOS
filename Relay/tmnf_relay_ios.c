/*
 * tmnf_relay_ios.c - in-app wrapper for the upstream online relay
 * (rstreefland/tmnf-wasm src/relay/tmnf_relay.c).
 *
 * The upstream file is compiled into this translation unit with its main()
 * renamed. This wrapper gives the iOS app a small start/stop API instead of a
 * blocking main():
 *   - listens on 127.0.0.1 only (loopback),
 *   - uses preferred_port, or any free loopback port if it is busy,
 *   - returns the real bound port to the caller,
 *   - runs the accept loop in its own thread and stops cleanly.
 *
 * Build with -I pointing to the upstream src/relay directory so that
 * "tmnf_relay.c" below resolves to the unmodified upstream file.
 */

#include <strings.h>

#define main tmnf_relay_upstream_main
#include "tmnf_relay.c"
#undef main

#include <stdatomic.h>
#include <poll.h>

#include "tmnf_relay_ios.h"

static int g_listen_fd = -1;
static atomic_int g_running = 0;
static atomic_int g_accept_started = 0;
static pthread_t g_accept_thread;

static void *relay_accept_loop(void *arg) {
    int srv = (int)(intptr_t)arg;
    while (atomic_load(&g_running)) {
        struct pollfd pfd;
        pfd.fd = srv;
        pfd.events = POLLIN;
        pfd.revents = 0;
        int pr = poll(&pfd, 1, 200);
        if (pr <= 0) continue;
        struct sockaddr_in peer;
        socklen_t plen = sizeof(peer);
        int cfd = accept(srv, (struct sockaddr *)&peer, &plen);
        if (cfd < 0) {
            if (!atomic_load(&g_running)) break;
            if (errno == EINTR || errno == ECONNABORTED) continue;
            usleep(10000);
            continue;
        }
        if (!spawn_detached_thread(client_thread, (void *)(intptr_t)cfd)) {
            close(cfd);
        }
    }
    return NULL;
}

int tmnf_relay_start(int preferred_port, int *out_port) {
    if (atomic_load(&g_running)) return 0;
    if (atomic_load(&g_accept_started)) return -1;

    signal(SIGPIPE, SIG_IGN);

    int srv = socket(AF_INET, SOCK_STREAM, 0);
    if (srv < 0) return -1;

    int one = 1;
    setsockopt(srv, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));

    struct sockaddr_in sin;
    memset(&sin, 0, sizeof(sin));
    sin.sin_family = AF_INET;
    sin.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    sin.sin_port = htons((uint16_t)(preferred_port > 0 ? preferred_port : 0));
    if (bind(srv, (struct sockaddr *)&sin, sizeof(sin)) != 0) {
        if (preferred_port <= 0) {
            close(srv);
            return -1;
        }
        /* Port is busy: let the system pick a free loopback port. */
        sin.sin_port = 0;
        if (bind(srv, (struct sockaddr *)&sin, sizeof(sin)) != 0) {
            close(srv);
            return -1;
        }
    }
    if (listen(srv, 64) != 0) {
        close(srv);
        return -1;
    }

    struct sockaddr_in bound;
    socklen_t blen = sizeof(bound);
    uint16_t actual_port = 0;
    if (getsockname(srv, (struct sockaddr *)&bound, &blen) == 0) {
        actual_port = ntohs(bound.sin_port);
    }
    if (actual_port == 0) {
        close(srv);
        return -1;
    }

    g_listen_fd = srv;
    atomic_store(&g_running, 1);
    if (pthread_create(&g_accept_thread, NULL, relay_accept_loop, (void *)(intptr_t)srv) != 0) {
        atomic_store(&g_running, 0);
        g_listen_fd = -1;
        close(srv);
        return -1;
    }
    atomic_store(&g_accept_started, 1);
    if (out_port) *out_port = (int)actual_port;
    return 0;
}

void tmnf_relay_stop(void) {
    atomic_store(&g_running, 0);
    if (g_listen_fd >= 0) {
        /* Wakes accept() right away; the accept loop also polls with a timeout. */
        shutdown(g_listen_fd, SHUT_RDWR);
    }
    if (atomic_load(&g_accept_started)) {
        pthread_join(g_accept_thread, NULL);
        atomic_store(&g_accept_started, 0);
    }
    if (g_listen_fd >= 0) {
        close(g_listen_fd);
        g_listen_fd = -1;
    }
}

int tmnf_relay_is_running(void) {
    return atomic_load(&g_running) ? 1 : 0;
}
