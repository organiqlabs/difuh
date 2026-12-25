/* SIGINT/SIGTERM traps for the quad hook.
 *
 * The handler is async-signal-safe only: it unlinks the half-written draft
 * sibling named by the process-global below (if any) and _exit()s with the
 * conventional 128+signal status, so git aborts the commit exactly as it
 * would for an interrupted hook. The sibling path is registered by the
 * Blood hook before the sibling file is created and cleared after the
 * rename or on failure, so the handler never touches completed writes. */
#include <signal.h>
#include <string.h>
#include <unistd.h>

static char quad_sib[4096];

static void quad_handler(int sig) {
    if (quad_sib[0] != '\0') {
        unlink(quad_sib);
    }
    _exit(sig == SIGTERM ? 143 : 130);
}

void quad_set_sibling(const char *p) {
    size_t n;
    if (p == NULL) {
        quad_sib[0] = '\0';
        return;
    }
    n = strlen(p);
    if (n >= sizeof(quad_sib)) {
        n = sizeof(quad_sib) - 1;
    }
    memcpy(quad_sib, p, n);
    quad_sib[n] = '\0';
}

void quad_clear_sibling(void) {
    quad_sib[0] = '\0';
}

void quad_trap_install(void) {
    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_handler = quad_handler;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = 0;
    sigaction(SIGINT, &sa, NULL);
    sigaction(SIGTERM, &sa, NULL);
}
