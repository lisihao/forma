# Single-image GPU worker

This worker is an HTTP bridge to `local-cuda-companion.py`; it does not itself provide a model or prove that a model ran. Set up that script's documented CUDA/model requirements and verify model and input licensing separately. Python's standard library is sufficient for the bridge. Linux `/dev/shm` must be a sufficiently large, private tmpfs; requests and generator outputs are temporarily stored there and removed after each request. A machine crash can leave files in tmpfs until reboot or manual cleanup. Do not point it at a disk-backed substitute. The model implementation must also honor this privacy boundary and avoid its own logs, caches, or persistence.

Run the worker in the same environment as the [CLI](README.md). For the first-run directory shown there, set the model paths below. Set `LHM_ACCEPT_LICENSES=1` only after you have obtained the required authorizations.

```sh
export LHM_DIR="$HOME/forma-lhm/LHM"
export LHM_MODEL_DIR="$HOME/forma-lhm/LHM-MINI"
export LHM_ASSETS_DIR=/path/to/pretrained_models
export LHM_ACCEPT_LICENSES=1
```

Set a strong secret in `FORMA_SPLAT_TOKEN` in the server process environment. Avoid shell history and shared process environments. Start the worker on loopback, explicitly allow the exact browser origin, and specify the actual author and license for outputs:

```sh
"$HOME/forma-lhm/venv/bin/python" tools/splat-companion/worker-server.py --origin https://your-forma.example --author 'Actual author' --license 'Actual license'
```

The default listener is `127.0.0.1:8765`. Repeat `--origin` for each explicitly trusted origin. For a local NVIDIA machine or Colab, expose the loopback listener using a TLS-protected ngrok or Cloudflare Tunnel and enter its HTTPS origin in Forma. Use the tunnel provider's access controls, disable request/body/access logging there, and do not expose the direct HTTP listener to an untrusted network. A tunnel provider can observe traffic; its privacy and retention policies are outside this worker's control. On the same computer, HTTP `localhost` or `127.0.0.1` is also accepted by the client. HTTPS pages can encounter browser restrictions accessing loopback HTTP.

`POST /api/generate-splat-companion` takes the raw bytes of one JPEG, PNG or WebP (1 byte to 12 MiB), its image MIME as `Content-Type`, and `Authorization: Bearer <token>`. A successful `application/json` response has base64 `spz` and optional `rig`; SPZ and rig must be validated by the consumer before loading. Errors return an HTTP status and generic JSON error. Requests and subprocess output are never logged by this bridge; response caching is disabled. The browser client accepts an origin or the full endpoint, does not follow redirects, and never retries. Its caller should retain URL, token and photo only in memory, clear them when finished, and not put them into HTML exports, storage, logs, or analytics.

The worker handles one generation at a time; a concurrent request gets 503. The default generation timeout is 600 seconds (`--timeout`); it kills the generator process group and returns 504. Network failure or browser cancellation does not prove that GPU work stopped: do not automatically resend. Explicitly decide whether to retry after reconciling the worker state. Browser cancellation only cancels the request; it does not stop GPU computation. Default image limit is 12 MiB, generated SPZ limit is 128 MB, and rig JSON limit is 32 MiB. No real model is exercised by `python3 tools/splat-companion/test_worker.py`; it uses a fake generator and loopback HTTP.
