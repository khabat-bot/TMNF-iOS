#ifndef TMNF_RELAY_IOS_H
#define TMNF_RELAY_IOS_H

#ifdef __cplusplus
extern "C" {
#endif

/* Starts the TrackMania Nations Forever online relay (upstream
 * src/relay/tmnf_relay.c) on 127.0.0.1 in the background.
 * Tries preferred_port first; if that port is busy, the system picks a free
 * loopback port. The bound port is written to out_port.
 * Returns 0 on success, -1 on failure. Does not block. */
int tmnf_relay_start(int preferred_port, int *out_port);

/* Stops the relay listener started by tmnf_relay_start(). */
void tmnf_relay_stop(void);

/* Returns 1 while the relay listener is running, else 0. */
int tmnf_relay_is_running(void);

#ifdef __cplusplus
}
#endif

#endif
