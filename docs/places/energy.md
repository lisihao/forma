# Measuring the CPU work of a spatial app

Forma uses a dedicated browser instance and per-process counters on macOS. The benchmark checks when frames reach the canvas and samples the CPU work attributed to that instance. It has no reliable whole-system, display, inference-device or GPU energy reading.

## Optional per-process CPU energy accounting

The standalone reader accepts only explicit decimal PIDs; it does not discover processes. Build locally with the Apple command-line developer tools:

```sh
mkdir -p .local/places/energy
cc -std=c11 -D_DARWIN_C_SOURCE -Wall -Wextra -Werror -O2 tools/places-energy.c -o .local/places/energy/places-energy
.local/places/energy/places-energy PID [PID ...]
```

Pass 1–128 positive decimal PIDs. Each invocation emits one JSON array, in input order, with `pid`, `energyNj`, `penergyNj`, `instructions`, `cycles`, `start`, and `ok`. All counters and `start` are decimal strings preserving full 64-bit precision; the PID is a JSON number. `start` is `ri_proc_start_abstime` in Mach absolute-time units, an opaque identity component, not a Unix timestamp. A failed PID has `ok: false`, null counters and an `errno` integer; any such failure gives exit status 1. Invalid arguments produce no JSON and exit status 2. No permissions are bypassed. De-duplicate PIDs in the caller before summing.

The SDK's `sys/resource.h` exposes `ri_energy_nj` and `ri_penergy_nj`; `libproc.h` declares `proc_pid_rusage` and its error behavior. Apple's [XNU task accounting source](https://github.com/apple-oss-distributions/xnu/blob/main/osfmk/kern/bsd_kern.c) maps these fields from task power data, and the [Recount documentation](https://github.com/apple-oss-distributions/xnu/blob/main/doc/observability/recount.md) describes per-task CPU energy in nanojoules, context-switch granularity, scaling, and an additional P-core-only value. These are system-reported, process-attributed CPU energy figures; hardware/OS accounting and its accuracy are not independently calibrated here. `penergyNj` is the additional performance-core value and is already included in the total: do **not** add it to `energyNj`. It does not cover whole-device energy, GPU, display, networking, other helper processes, or work performed by external services.

For a window, record a monotonic timestamp around each invocation; match both PID and `start`, require `ok` on both samples, and reject counter decreases, missing processes or identity changes. Subtract the integer strings using arbitrary-precision arithmetic. Divide the nanojoule delta by 1e9 for joules; dividing that by the elapsed seconds gives an **estimated attributed CPU-domain average**, not whole-machine watts. Sampling multiple PIDs is sequential, not simultaneous. A browser comprises multiple processes, so the caller must explicitly track its own browser and helper PIDs, detect exits/reuse and coverage gaps, and account for processes that start or finish between snapshots; this reader never enumerates them. A successful read with a zero counter alone does not establish hardware support or zero energy.

## Places browser benchmark

With the Places application already served locally and a Chrome installation available, run:

```sh
node tools/places-bench.mjs
```

The default page is `http://127.0.0.1:5350/places.html`; override it with `FORMA_PLACES_URL`. The script builds the local per-process reader above, launches a fresh Playwright Chrome with `--disable-gpu`, `--disable-webgl` and `--disable-3d-apis`, and uses a disposable context at 1280×800 CSS pixels and device scale factor 1. It requires the page's `window.places.idle`, `.frame`, `.quality(mode)` and `.look(yaw,pitch)` API and `forma:frame` events. It writes `test-results/places/bench.json` by default; set `FORMA_PLACES_BENCH_OUT` to choose another output file.

Each run records the first frame, first clear frame and time at which the page was observed idle. It then performs three interleaved balanced/eco pairs (balanced/eco, eco/balanced, balanced/eco), followed by one fine round. Each round resets the view to `(0, -0.16)`, waits for that quality's new clear idle frame, observes five seconds idle, and calls `look` using one four-second sinusoidal cycle with yaw amplitude 0.52 and pitch centered at -0.16 with amplitude 0.1 radians. After motion, it records the final clear frame for the settled view and its delay from the last `look`. The output includes emitted idle frames, motion events actually presented and their frame rate, p50/p95 render durations and inter-frame intervals, motion resolutions, and clear-frame details. Frame times are the page's monotonic `performance.now()` clock; first-ready is when polling observes idle, not necessarily the precise instant of transition.

The launched browser's own CDP `SystemInfo.getProcessInfo` is the sole PID source, including its browser, renderers, and other returned Chrome helpers. Sampling these PIDs uses the reader above for energy and identity and CDP's cumulative `cpuTime` for CPU seconds. The JSON retains all snapshots and the interval covered by the counters, which may slightly exceed the action interval due to polling. `energyJ` is withheld if the observed process set changes, a PID cannot be read or its identity changes, a counter decreases, collection fails, or the total delta is zero; partial observed totals and issues are provided separately. A stable set at polling instants does not rule out short-lived processes entirely between samples. These results are system-attributed per-process CPU energy, not measured whole-machine energy, GPU energy, or Chrome's complete external-system impact. Counter update granularity, baseline overhead and CPU time spent by Chrome's unrelated internal helpers within this launched instance remain limitations.

When all observed PIDs are readable and stable at polls and RSS can be collected for each, `observedPeakRssBytes` is the maximum sum of per-process RSS sampled by `ps`; process identities are checked around each RSS read. It is neither an exact peak between polls nor unique memory: shared pages can be counted repeatedly. If the set or checks are incomplete, this field is null. Disabling GPU acceleration does not necessarily eliminate Chrome's GPU helper process, which is included when CDP reports it.

For quicker **harness checks only**, `FORMA_PLACES_MOTION_MS`, `FORMA_PLACES_IDLE_MS`, `FORMA_PLACES_SAMPLE_MS` and `FORMA_PLACES_TIMEOUT_MS` override their defaults of 4000, 5000, 500 and 120000 milliseconds respectively. Shortened motion changes the cycle duration and must not be presented as a default-workload comparison. Use the packaged application for measurements.

## Forma desktop mode

`FORMA_BENCH_MODE=table node tools/places-bench.mjs` uses the same workload and accounting against `window.forma` at `http://127.0.0.1:5350/`, with a 1440×900 viewport and device scale factor 1. `FORMA_PLACES_URL` overrides the target and `FORMA_PLACES_BENCH_OUT` overrides the default output `test-results/places/table-bench.json`. The existing default mode remains `places` at 1280×800. Only loopback HTTP targets and loopback browser requests are permitted; the browser runs with GPU and WebGL disabled and background network features disabled.

The desktop must expose `forma.idle`, `forma.frame`, `forma.quality('eco'|'balanced'|'fine')` and `forma.look(yaw,pitch)`, and dispatch `forma:frame` with the actual presented `FrameInfo`. The benchmark does not select a preset. It samples resources while navigating to the first clear idle frame, as well as during each idle, motion and post-motion period. `startup.resources` can be incomplete when browser processes are created during navigation. `clear.afterLastLookMs` measures the final clear-frame delay; clear-stage sampling starts after the last look and can miss work before its first sample, so its full `energyJ`, `cpuSeconds`, and peak RSS are always null. Its `partialObserved*` values cover only the sampled portion and cannot stand in for the complete clear-stage cost.

The JSON `summaries` object gives per-quality medians and the count of rounds contributing each resource metric; retain individual rounds and coverage issues when comparing them. Only the loopback target origin is stored, not the requested path or query. Frame event data and process data are limited to known fields. A 200 ms motion/idle run against the local development page is only an interface smoke check; the standard four- and five-second durations are required for the representative benchmark. No comparison made from this smoke run establishes a performance result.
