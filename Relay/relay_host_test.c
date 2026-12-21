/* Host-only smoke test for the in-app relay wrapper (not part of the app).
 * Starts the relay on a free loopback port, prints the port, waits, stops.
 * Optional arg 1: preferred port. Arg 2: "stop" = stop right after start. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include "tmnf_relay_ios.h"

int main(int argc, char **argv) {
    int preferred = argc > 1 ? atoi(argv[1]) : 0;
    int port = 0;
    if (tmnf_relay_start(preferred, &port) != 0 || port <= 0) {
        fprintf(stderr, "relay start failed\n");
        return 1;
    }
    printf("%d\n", port);
    fflush(stdout);
    if (argc > 2 && strcmp(argv[2], "stop") == 0) {
        tmnf_relay_stop();
        if (tmnf_relay_is_running()) {
            fprintf(stderr, "relay did not stop\n");
            return 1;
        }
        fprintf(stderr, "stopped\n");
        return 0;
    }
    sleep(15);
    tmnf_relay_stop();
    if (tmnf_relay_is_running()) {
        fprintf(stderr, "relay did not stop\n");
        return 1;
    }
    return 0;
}
