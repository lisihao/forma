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

## Supported I/O & Compiler Boundaries

- **Inputs**: bounded signed `i32` vector (`<= 256` items).
- **Sandbox**: ABI-1 `wasm32`, single fixed 64 KiB memory page (no growth), zero imports, `<= 48 KiB` compiled module, `<= 2 s` execution timeout, `show-summary` effect only.
- **Scratchpad**: `buf[0..4095]` mapped to byte offset `32768..49151` (disjoint from `inPtr=4096` and `outPtr=8192`).
- **Three supported source representations (`tools/capability-dev/compiler.ts`)**:
  1. **Legacy JSON AST (`{...}`)**: preserved intact (including exact `'Invalid capability source'` error contract).
  2. **`forma-calc/1` imperative DSL**: `n`, bounds-checked `in[i]` and `buf[i]`, `let`/`const`/`var`/`int`, uninitialized `let x;`, `+=`/`-=`/`++`/`--`, `if`/`else if`/`else`, `while`, `for`, single-statement bodies, short-circuit `&&`/`||`, ternary `cond ? a : b`, safe `div_s`/`rem_s` guards, `emit(...)`, `infeasible;`, `invalid;`, `missing;`, optional `return` exit prefix, and line-numbered diagnostics. Loop flags live in `loopLocals`, separate from expression temporaries (`tempLocals`).
  3. **`forma-fold/1` constrained vector expression machine** (used by Apple `FoundationModels` via `DynamicGenerationSchema`, `samplingMode: .greedy`, `600` max response tokens): 14 flat fields (`emptyStatus`, `minLen`, `invalidWhen`, `start`, `stride: 0|1|2`, `initA`, `initB`, `itemInvalidWhen`, `stepWhen`, `nextA`, `nextB`, `infeasibleWhen`, `output`, plus `note`) covering direct formulas (`stride: 0`), single-pass loops (`stride: 1`), and pairwise loops (`stride: 2`). Expression fields reject `;`, `{`, `}`, newlines, and length `> 240` (preventing cross-field statement injection). Lowers deterministically into `forma-calc/1` and archives both `run.fold.json` and lowered `run.calc` in `pkg.source.files`.
- **Privacy**: dynamic task submissions reject private/credential-like text via `hasPrivateText()`. Only user-reviewed synthetic cases are sent to the backend; HTTP 400 responses stay generic (`invalid_request`).

## Verification Results (Provenance Strictly Separated)

### 1. Automated & `fixed_replay` (CI Mode — Not Real Model Inference)

- **Targeted unit suite**: `npx tsx --test tests/capability-dev*.test.ts tests/capability-pipeline-integration.test.ts tests/world-capabilities*.test.ts tests/world-planner*.test.ts` → **85/85 passed** (0 failed, 0 skipped), covering `forma-calc/1` ergonomics, loop-local isolation, `forma-fold/1` (`stride: 0/1/2`), ternary `?:`, statement-injection rejection, and legacy JSON AST contract.
- **Service & privacy gate**: `node tools/capability-dev-check.mjs` → passed (`capped-total` `166 B`, SHA-256 `916f5fb74d4c9ed070f393c120af98a4a9cdeaef613cbc1dcfab180c790d0415`, `6` cases, `1/2` repairs, `staleTargetsRejected: 3`, `lateWrites: 0`, `privacy: { rejected: 8, filesScanned: 16, leaks: 0 }`).
- **Browser E2E (`node tools/p1d-in-room-dev-check.mjs --ci`)** — Chrome `159.0.8154.113`, explicit `fixed_replay`:
  - `cancelZeroMutation: true`, `roomLiveDuringDev: true`, `adoptUndoRedo: true`
  - `provenance`: `fixed_replay`, `calls: 0`, `tokens: 0/0`, `attempts: { initial: 1, repairs: 1, maxRepairs: 2 }`, `timingsMs: { total: 52.7, model: 0, build: 0.4, verify: 50.1 }`, `$0`
  - Natural-language reuse: `训练排程　可安排项数 3`
  - Real `desk_book` `book-open` auto-recompute (without clicking Run): `训练排程　可安排项数 2`
  - Exported offline HTML: `14,989,105 B` (SHA-256 `e1a67cde6f9f13200964a3f059d8b1ea1e39fe82287ca64331326186a2f607dc`)
  - Offline `file://` recompute: `http: 0`, `cost: 2`, `errors: []`
  - Quiet idle windows: online `1103.2 ms` (`0 rAF / 0 GL / 0 frames`), offline `1103.0 ms` (`0 rAF / 0 GL / 0 frames`)
  - Mobile `390×844` touch emulation: `overflow: false`, `16/16` controls `>= 44 px`
  - `node tools/mobile-probe-check.mjs`: passed across all 4 scenes (`0/22`, `0/23`, `0/19`, `0/30` small targets, 0 idle requests).

### 2. Real On-Device `Apple FoundationModels` (~3B, `$0`, `samplingMode: .greedy`, Zero External Network)

Compiled via `npm run native` (`native/CapabilitySchema.swift` + `native/ModelPlanner.swift`); `.local/model-planner` reports `{"available":true}` with exact token usage (`unknownUsageCalls: 0`, `estimatedCostUsd: 0`). Four representations were empirically benchmarked on the same on-device model:

| Representation | Tokens / Call | Latency / Call | Valid JSON | Observed Failure Mode |
|---|---:|---:|:---:|---|
| P1-C `sourceGrammar` (auditor `9ca7789a`) | `619` in / `121` out | `7.3 s` | No | Copied literal `"left":expr,"right":expr` |
| `forma-calc/1` (free-form C-like) | `~810` in / `~135` out | `~3.0 s` | Yes | Task 2 got loop/condition right, slipped on `let n = input length i32;` & `invalid_input;` |
| `forma-ir/1` (5-field 32-op object array) | `~1,400` in / `733–2,000` out | `14–41 s` | Truncated | Greedy `r0 = r0` repetition loop hitting 2,000-token cap (`steps[41].dst` missing) |
| **`forma-fold/1` (14 flat fields, current)** | `~1,190` in / `121–159` out | `~3.3 s` | **Yes (4/4)** | Eliminated repetition/truncation, but 4/4 still failed within 2 repairs (see below) |

**Exact `forma-fold/1` 3-round service runs (`$0`, `unknownUsageCalls: 0`)**:

| Task | Outcome | Calls | Input / Output Tokens | Repairs | Total Time | Exact Failure Diagnostic |
|---|---|---:|---:|---:|---:|---|
| `Task1-TrainingFit` | `failed` | 3 | `4,092` / `411` | 2/2 | `11.8 s` | `invalid_input` on `ok` & `infeasible` cases (emitted literal `in[k] < 1`, `nextA=a`, `nextB=b`) |
| `Task2-ThresholdCount` | `failed` | 3 | `3,964` / `377` | 2/2 | `9.2 s` | `Line 15: unknown variable 'count'` (picked `stride=2`, `output=count`) |
| `Task3-BoundedSum` | `failed` | 3 | `3,987` / `411` | 2/2 | `10.0 s` | `Line 3: unknown variable 'i'` (also `in[k] <= 0`, inverted `in[0] > a + b`) |
| `Task4-DirectQuota` | `failed` | 3 | `4,116` / `507` | 2/2 | `10.9 s` | Passed 3/4 cases; `[100,20,0]` returned `infeasible` instead of `invalid_input` (missing parens / `in[2] <= 0`) |

## Local Provider & CLI Gap Analysis

- **`apple` (on-device `FoundationModels`, `$0`, zero network)**: fully integrated end-to-end (status, brief draft, `forma-fold/1` constrained decoding, exact token usage, cancel/timeout). `forma-fold/1` cut latency/output from `40 s / 2,000 tok` (truncated) down to `~3.3 s / ~135 tok` (4/4 valid JSON), yet the ~3B on-device model remains below the reasoning bar for reliable multi-condition algorithm synthesis and repair within `<= 2` rounds.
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

- Across all 4 tested representations, on-device `Apple FoundationModels` (~3B) did **not** pass unseen multi-condition code generation within `<= 2` repairs. **P1-D is not claimed as real-model codegen complete** until a stronger authorized model (local Ollama/MLX coding weights, or explicitly authorized HTTP/CLI provider) passes blind held-out tests.
- Mobile check uses Chrome `390×844` touch emulation (not physical iOS/Android hardware).
- `forma-fold/1` and `forma-calc/1` cover bounded integer-vector calculations with summary output only; 3D mesh mutations and external network access remain out of scope.
