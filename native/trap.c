/* SIGINT/SIGTERM traps for the difuh hook.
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

static char difuh_sib[4096];

static void difuh_handler(int sig) {
    if (difuh_sib[0] != '\0') {
        unlink(difuh_sib);
    }
    _exit(sig == SIGTERM ? 143 : 130);
}

void difuh_set_sibling(const char *p) {
    size_t n;
    if (p == NULL) {
        difuh_sib[0] = '\0';
        return;
    }
    n = strlen(p);
    if (n >= sizeof(difuh_sib)) {
        n = sizeof(difuh_sib) - 1;
    }
    memcpy(difuh_sib, p, n);
    difuh_sib[n] = '\0';
}

void difuh_clear_sibling(void) {
    difuh_sib[0] = '\0';
}

void difuh_trap_install(void) {
    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_handler = difuh_handler;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = 0;
    sigaction(SIGINT, &sa, NULL);
    sigaction(SIGTERM, &sa, NULL);
}
