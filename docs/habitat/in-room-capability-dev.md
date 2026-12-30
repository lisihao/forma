# In-Room Capability Development (P1-D)

P1-D connects the P1-A runtime (`plugins/compute-wasm-local/`), P1-B package discovery (`src/world-capabilities/`), and P1-C background dev service (`tools/capability-dev/`) directly inside `#co-built-home`「房间指令」.

## User Workflow

1. Open `#co-built-home` and click **「房间指令」** (`#intent-open`).
2. Enter a natural-language request (for example: `用这本书安排训练`). The live room and installed capabilities are queried first; if a matching capability already exists, it runs directly without starting development.
3. On `missing_capability`, click **「让林岚在后台开发这个新功能」** (`#cap-dev-open`).
4. Review and edit the plain-language brief (target entity, title, trigger verbs, output metric, input format, trigger mode, and public positive/refusal cases). Optionally click **「让本机模型起草正反例」** (`#cap-dev-draft`) when the local on-device Apple model is active. No JSON, `task`, `source`, or CLI input is required.
5. Click **「授权后台开发」** (`#cap-dev-start`). Polling runs every 600 ms in the background and survives closing the panel, displaying live status badges (`开发中` / `待预览` / `开发未过` / `需重查`) on `#intent-open`. Reopening from `开发未过` or `需重查` preserves the failure gap, provenance, and retry CTA.
6. The room remains usable while developing. Cancelling discards late results with zero writes; changing or recreating the target triggers `stale_target` refusal.
7. When a candidate passes the dev Worker, the browser checks target freshness and re-verifies the module inside an isolated Blob Worker before showing the preview and **「采纳并装到原物件」** (`#cap-dev-adopt`).
8. After adoption, natural-language re-invocation runs directly (`0` dev / `0` model), opening `desk_book` triggers automatic recomputation (`book-open`), custom local inputs persist and recompute on device, and exported offline HTML runs via `file://` with `0` HTTP requests and `0` model calls.

## Supported I/O & `forma-calc/1` Boundaries

- **Inputs**: bounded signed `i32` vector (`<= 256` items).
- **Sandbox**: ABI-1 `wasm32`, single fixed 64 KiB memory page (no growth), zero imports, `<= 48 KiB` compiled module, `<= 2 s` execution timeout, `show-summary` effect only.
- **Scratchpad**: `buf[0..4095]` mapped to byte offset `32768..49151` (disjoint from `inPtr=4096` and `outPtr=8192`).
- **Compiler (`tools/capability-dev/compiler.ts`)**: preserves legacy JSON AST (`{...}`) and adds imperative DSL **`forma-calc/1`** (`n`, bounds-checked `in[i]` and `buf[i]`, `let`/`const`/`var`/`int`, uninitialized `let x;`, `+=`/`-=`/`++`/`--`, `if`/`else if`/`else`, `while`, `for`, single-statement bodies, short-circuit `&&`/`||`, safe `div_s`/`rem_s` guards, `emit(...)`, `infeasible;`, `invalid;`, `missing;`, optional `return` exit prefix, and line-numbered diagnostics). Loop flags live in `loopLocals`, separate from expression temporaries (`tempLocals`), preventing array-index temporaries from clobbering loop flags.
- **Privacy**: dynamic task submissions reject private/credential-like text via `hasPrivateText()`. Only user-reviewed synthetic cases are sent to the backend; HTTP 400 responses stay generic (`invalid_request`).

## Verification Results (Provenance Strictly Separated)

### 1. Automated & `fixed_replay` (CI Mode — Not Real Model Inference)

- **Targeted unit suite**: `npx tsx --test tests/capability-dev*.test.ts tests/capability-pipeline-integration.test.ts tests/world-capabilities*.test.ts tests/world-planner*.test.ts` → **84/84 passed** (0 failed, 0 skipped), including `forma-calc/1` ergonomics, loop-local isolation regression, and `emit(invalid)` diagnostic.
- **Service & privacy gate**: `node tools/capability-dev-check.mjs` → passed (`capped-total` `166 B`, SHA-256 `916f5fb74d4c9ed070f393c120af98a4a9cdeaef613cbc1dcfab180c790d0415`, `6` cases, `1/2` repairs, `staleTargetsRejected: 3`, `lateWrites: 0`, `privacy: { rejected: 8, filesScanned: 16, leaks: 0 }`).
- **Browser E2E (`node tools/p1d-in-room-dev-check.mjs --ci`)** — Chrome `159.0.8154.113`, explicit `fixed_replay`:
  - `cancelZeroMutation: true`, `roomLiveDuringDev: true`, `adoptUndoRedo: true`
  - `provenance`: `fixed_replay`, `calls: 0`, `tokens: 0/0`, `attempts: { initial: 1, repairs: 1, maxRepairs: 2 }`, `timingsMs: { total: 63.2, model: 0, build: 0.5, verify: 58.6 }`, `$0`
  - Natural-language reuse: `训练排程　可安排项数 3`
  - Real `desk_book` `book-open` auto-recompute (without clicking Run): `训练排程　可安排项数 2`
  - Exported offline HTML: `14,989,101 B` (SHA-256 `d9e4221058b223b6a798a45f708f8f33790c651ff8763e12729d0d9caffacce2`)
  - Offline `file://` recompute: `http: 0`, `cost: 2`, `errors: []`
  - Quiet idle windows: online `1103.9 ms` (`0 rAF / 0 GL / 0 frames`), offline `1104.8 ms` (`0 rAF / 0 GL / 0 frames`)
  - Mobile `390×844` touch emulation: `overflow: false`, `16/16` controls `>= 44 px`
  - Screenshots inspected visually: single clean header, sharp framed `desk_book` behind preview, readable reuse readout, clean mobile layout.

### 2. Real On-Device `Apple FoundationModels` (`$0`, Zero External Network)

Compiled via `npm run native` (`native/CapabilitySchema.swift` + `native/ModelPlanner.swift`); `.local/model-planner` reports `{"available":true}` with exact token usage (`unknownUsageCalls: 0`, `estimatedCostUsd: 0`).

| Run / Task | Outcome | Calls | Input / Output Tokens | Repairs | Total / Model Time | Exact Failure Diagnostic |
|---|---|---:|---:|---:|---:|---|
| `p1d-in-room-dev-check.mjs --apple` | `failed` | 3 | (see probe below) | 2/2 | ~11.4 s | `Line 1: 'n' is reserved and cannot be declared as a variable` |
| Isolated probe: `Task1-TrainingFit` | `failed` | 3 | `2,778` / `389` | 2/2 | `11.42 s` / `11.41 s` | Attempt 0: `unknown variable 'invalid_'`; Attempts 1–2: `'n' is reserved and cannot be declared as a variable` |
| Isolated probe: `Task2-ThresholdCount` | `failed` | 3 | `2,735` / `407` | 2/2 | `9.12 s` / `9.12 s` | Attempts 0–2: `unexpected character '.'` |

**Raw single-shot diagnostic (`generateCapabilityCode`)**:
- **Task 1** (`822` in / `133` out): emitted `let cap = n; ... invalid_; ... infeasible_; ... emit(count); note: ...` (wrong `cap`, trailing underscores on keywords, trailing prose).
- **Task 2** (`806` in / `139` out): emitted the exact correct loop and condition (`for (let i = 1; i < n; i++) { if (in[i] > threshold) { count++; } } if (count > 0) { emit(count); } else { infeasible; }`), failing only on `let n = input length i32;` (echoed from grammar text) and `invalid_input;` in place of `missing;` / `invalid;`.

## Local Provider & CLI Gap Analysis

- **`apple` (on-device `FoundationModels`, `$0`, zero network)**: fully integrated end-to-end (status, brief draft, codegen, exact token usage, cancel/timeout). The ~3B on-device model drafts usable starter briefs (users must still verify/edit cases), and is close on simple single-loop logic, but did not reliably obey strict `forma-calc/1` syntax and multi-condition constraints within `<= 2` repairs.
- **`tools/capability-dev/service.ts`**: previously HTTP-only; now supports both on-device `apple` and `http`.
- **`local` (Ollama `127.0.0.1:11434/v1`)**: `ollama` is not installed on this MacBook. `mlx_lm.generate` and `llama-cli` exist, but `~/.cache/huggingface/hub` contains no local coding LLM weights (only embedding/Whisper models).
- **`codex` CLI (`cliAvailable: true`, `hasKey: false`) & `neon`/`ds` (`hasKey: true`)**: intentionally **not invoked**; they require explicit outbound/cost authorization.

## Running Locally

```bash
npm run native && npm run dev
# Open http://127.0.0.1:5173/habitat.html#co-built-home
# CI replay E2E: node tools/p1d-in-room-dev-check.mjs --ci
# Real Apple on-device E2E: node tools/p1d-in-room-dev-check.mjs --apple
```

## Honest Limits & Next Steps

- Real on-device `Apple FoundationModels` did not pass code generation end-to-end within `<= 2` repairs on either benchmark task; **P1-D is not claimed as real-model codegen complete** until a stronger authorized model (local Ollama/MLX coding weights, or explicitly authorized HTTP/CLI provider) or deterministic sampling + tighter DSL schema passes blind held-out tests.
- Mobile check uses Chrome `390×844` touch emulation (not physical iOS/Android hardware).
- `forma-calc/1` covers bounded integer-vector calculations with summary output only; 3D mesh mutations and external network access remain out of scope.
