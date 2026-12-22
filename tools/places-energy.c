#include <errno.h>
#include <inttypes.h>
#include <limits.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <libproc.h>
#include <sys/resource.h>

/* Explicit PIDs only. Counters are decimal strings to preserve all uint64 bits. */
int main(int argc, char **argv) {
    int pids[128];
    if (argc < 2 || argc > 129) {
        fprintf(stderr, "Usage: places-energy PID [PID ...] (1 to 128 decimal PIDs)\n");
        return 2;
    }
    for (int i = 1; i < argc; i++) {
        const char *p = argv[i];
        if (!*p) { fprintf(stderr, "Invalid PID\n"); return 2; }
        for (const char *c = p; *c; c++) {
            if (*c < '0' || *c > '9') { fprintf(stderr, "Invalid PID: %s\n", p); return 2; }
        }
        errno = 0;
        char *end = NULL;
        unsigned long long parsed = strtoull(p, &end, 10);
        if (errno == ERANGE || !end || *end || parsed == 0 || parsed > INT_MAX) {
            fprintf(stderr, "Invalid PID: %s\n", p);
            return 2;
        }
        pids[i - 1] = (int)parsed;
    }
    bool failed = false;
    putchar('[');
    for (int i = 1; i < argc; i++) {
        struct rusage_info_v6 info = {0};
        int rc = proc_pid_rusage(pids[i - 1], RUSAGE_INFO_V6, (rusage_info_t *)&info);
        int error = errno;
        if (i > 1) putchar(',');
        if (rc != 0) {
            failed = true;
            printf("{\"pid\":%d,\"energyNj\":null,\"penergyNj\":null,\"instructions\":null,\"cycles\":null,\"start\":null,\"ok\":false,\"errno\":%d}", pids[i - 1], error);
        } else {
            printf("{\"pid\":%d,\"energyNj\":\"%" PRIu64 "\",\"penergyNj\":\"%" PRIu64 "\",\"instructions\":\"%" PRIu64 "\",\"cycles\":\"%" PRIu64 "\",\"start\":\"%" PRIu64 "\",\"ok\":true}", pids[i - 1], info.ri_energy_nj, info.ri_penergy_nj, info.ri_instructions, info.ri_cycles, info.ri_proc_start_abstime);
        }
    }
    puts("]");
    return failed ? 1 : 0;
}
