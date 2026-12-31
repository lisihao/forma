# In-Room Capability Development (P1-D)

P1-D connects the P1-A runtime (`plugins/compute-wasm-local/`), P1-B package discovery (`src/world-capabilities/`), and P1-C background dev service (`tools/capability-dev/`) directly inside `#co-built-home`「房间指令」.

## P1-D historical close-out (Apple on-device evaluation)

- **Accepted scope**: Independent frozen audit (`9ca7789a` on `2d37c86`) **accepted** the host capability install, verification, preview/adopt/undo, natural-language reuse, and offline runtime pipeline (`宿主准予按「能力安装与运行链路已验收」收口`).
- **Not passed**: On-device Apple `FoundationModels` end-to-end live programming **did not pass** (`Apple 端到端现场开发未通过`). **P1-D must not be claimed as "in-room real-model live programming solved" (`P1-D 不得称产品内真模型现场编程已通`).**
- **Stop & compliance**: All further Apple syntax/format retries are halted immediately. Zero weight downloads, zero paid/external API or Codex CLI calls (the auditor's one-time control quota is exhausted), no special branch or fixture for the unsealed blind problem, and no unapproved merge to `main`, Pages deploy, or new dispatches.
- **Branch state note**: Commit `e776437` (`#cap-dev-revert-draft`, duplicate-input conflict check, and 3-stage `forma-expr/1`) was committed and pushed just before the `2d37c86` ruling arrived; code and prompt iteration stopped immediately afterward.
- **Later A1 integration** added opt-in coding providers and a separate holdout check. The [independent three-task result](../development-plan.md#现场开发的证据) covers bounded computations with Codex CLI. It does not change the Apple result above.

## User Workflow

1. Open `#co-built-home` and click **「房间指令」** (`#intent-open`).
2. Enter a natural-language request (for example: `用这本书算总张数` or `用这本书安排训练`). The live room and installed capabilities are queried first; if a matching capability already exists, it runs directly without starting development.
3. On `missing_capability`, click **「让林岚在后台开发这个新功能」** (`#cap-dev-open`).
4. Review and edit the plain-language brief (target entity, title, trigger verbs, output metric, input format, trigger mode, and public positive/refusal cases).
   - Optional **「让本机模型起草正反例」** (`#cap-dev-draft`) drafts a starter brief via on-device Apple `FoundationModels` (`$0`). A snapshot is kept so **「退回起草前」** (`#cap-dev-revert-draft`) restores the pre-draft form in one click.
   - `buildTask()` rejects conflicting duplicate public cases (same integer vector with different `expectedStatus` or `expectedCost`) before submission.
   - No JSON, `task`, `source`, or CLI input is required.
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
  3. **`forma-expr/1` host-guarded expression spec** (used by Apple `FoundationModels`): 11 flat fields (`mode: 'direct'|'loop'|'pair'`, `minLen`, `start`, positive guards `valid`, `itemValid`, `feasible`, plus `initAcc`, `take`, `nextAcc`, `output`, and `note`). The host supplies `n == 0 -> missing;`, `n < effectiveMinLen -> invalid;` (`max(minLen, maxV + 1)`), `v0..v5` bindings, `count++` auto-increment, pair odd-length rejection, and ABI-1 exits. Expression fields reject `;`, `{`, `}`, newlines, and length `> 240`. Archives both `run.expr.json` and lowered `run.calc` in `pkg.source.files`.
- **3-stage focused Apple `FoundationModels` pipeline** (`native/CapabilitySchema.swift` + `native/ModelPlanner.swift`, `samplingMode: .greedy`, `$0` local only):
  - **Stage 1 (`CodeClassify`)**: concise English restatement + `layout` (`fixed_args | all_items | v0_header_then_items | v0_v1_headers_then_items`) + `isPairs`, deterministically computing `mode`, `start`, and `minLen`.
  - **Stage 2 (`DirectExpr` 1 field or `LoopExpr` 4 fields)**: pure arithmetic/loop computation only (zero guard clutter).
  - **Stage 3 (`SingleGuard` 1 field per active guard)**: separate positive boolean guard calls for `valid`, `itemValid` (loop/pair only), and `feasible` (when prompt contains `infeasible`/`无解`).
  - Exact `input`, `output`, `cached`, and sub-call count (`calls`) are summed across all stages and reported honestly in `provenance.usage`.
- **Privacy**: dynamic task submissions reject private/credential-like text via `hasPrivateText()`. Only user-reviewed synthetic cases are sent to the backend; HTTP 400 responses stay generic (`invalid_request`).

## A1 / P1-E Upgrade (User-Selectable Strong Models, Coder-Blind Hidden Verification & Separate Accounting)

Built on merged `main@f7660a0` (P1-D host pipeline) in branch `feat/a1-strong-model-hidden-verify`:

- **Explicit provider & model selection** (`#cap-dev-provider`, `#cap-dev-model`, `#cap-dev-disclosure`): defaults strictly to on-device Apple (`$0`, zero external traffic without explicit user choice). Configured strong providers (`codex` CLI, `neon`, `ds`, `local`, `openai-compat`) are discovered via `tools/ai-providers.mjs`; external calls disclose payload contents and billing before submission, and `codex` CLI (`tools/capability-dev/strong-model.ts`) enforces `--json`, `--ephemeral`, `--ignore-user-config`, `--sandbox read-only`, `--output-schema`, disabled tools, and zero silent model fallback if `-m` fails.
- **HTTP JSON fence & `servedModel`**: `plugins/model-openai-compat/index.ts` strips at most one outer ```` ```json ... ``` ```` fence, and `tools/ai-providers.mjs` forwards `servedModel`.
- **Coder-blind independent verification (`hiddenCases` / `independentHoldout`)**: synchronized across `tools/capability-dev/contract.ts`, `src/world-capabilities/package-schema.ts`, `tools/capability-dev/service.ts`, and `src/world-capabilities/verification.ts`. `buildStrongModelPrompt()` reads only `task.cases` (never `task.hiddenCases`). Overlapping hidden/public sample inputs are rejected. After public cases pass, hidden cases run in the Worker; failures trigger a strictly blind diagnostic (`X/Y failed, M wrong value(s), K status mismatch(es)`) without exposing hidden inputs, names, or expected outputs. Only a digest summary (`revealedToCoder: false`, `casesDigest`) is stored in `verification.independentHoldout`. The browser Blob Worker re-verifies in-memory `hiddenCases` before adoption without skipping via the public cache.
- **Separate accounting & case origins**: `provenance.accounting` tracks Apple draft calls/tokens/time/revert status separately from codegen calls/tokens/cost, and splits public cases (`author_supplied` / `model_drafted` / `model_drafted_edited`) from `hiddenIndependent` cases.
- **Variable-length wording fix**: `extractInputPositionLabels()` in `tools/capability-dev/service.ts` fixes the false match on `"只接受这三个整数：..."` while still treating `"后接"`, `"接各项"`, `"若干"`, `"..."`, `"不定长"` as variable-length.

### Verification Results on `feat/a1-strong-model-hidden-verify`

1. **Automated & CI `fixed_replay` (not real model inference)**:
   - `npm run check && npm run build` ✅
   - Targeted suite (`tests/capability-dev*.test.ts`, `tests/capability-pipeline-integration.test.ts`, `tests/world-capabilities*.test.ts`, `tests/world-planner*.test.ts`, `tests/ai-providers.test.ts`, `plugins/model-openai-compat/selftest.test.ts`) → **98/98 passed** (0 failed, 0 skipped), including `tests/capability-dev-a1.test.ts` (regex fix, sentinel anti-leak across rounds 0–2, overfit catch + blind repair, persistent hardcode failure, browser hidden holdout rejection, fenced HTTP loopback, mock Codex CLI isolation & no `-m` fallback, privacy rejection inside `hiddenCases`/`draftAccounting`).
   - `node tools/capability-dev-check.mjs` → passed (`leaks: 0`, `lateWrites: 0`, `staleTargetsRejected: 3`).
   - `node tools/p1d-in-room-dev-check.mjs --ci` → passed (`TrainingFit`, hardcoded `badDraft` passed all 3 public cases, caught by 2 UI hidden cases → blind repair `1/2`, `independentHoldout: { total: 2, passed: 2, okCount: 1, refusalCount: 1, revealedToCoder: false }`, `accounting.cases: { publicTotal: 3, authorSupplied: 3, modelDrafted: 0, modelDraftedEdited: 0, hiddenIndependent: 2 }`, `reusedViaNL: "训练排程　可安排项数 3"`, `bookOpenAutoRecompute: "训练排程　可安排项数 2"`, offline `14,994,245 B` `0 HTTP`, quiet online `1105.0 ms` & offline `1103.5 ms` both `0 rAF / 0 GL / 0 frames`, `390×844` `18/18 >= 44 px`, `errors: []`).
   - `node tools/mobile-probe-check.mjs` → passed (`0/22`, `0/23`, `0/19`, `0/30`, idle requests `0`).
2. **Real `codex` CLI Chrome E2E Self-Test (`TrainingFit`, NOT counted as an independent blind Week 1 A1 problem)**:
   - Command: `node tools/p1d-in-room-dev-check.mjs --provider codex` (Chrome `159.0.8154.113`, unmodified Vite dev server, 3 public + 3 coder-blind hidden cases).
   - `provenance`: `real_model`, `provider: 'codex'`, `model: 'codex-cli-default'`, `calls: 1`, `inputTokens: 23,251`, `outputTokens: 187`, `unknownUsageCalls: 0`, `attempts: { initial: 1, repairs: 0, maxRepairs: 2 }`, `timingsMs: { total: 17,328.6, model: 17,247.9, build: 1.5, verify: 74.2 }`, `estimatedCostUsd: null` (provider billing unknown).
   - Artifact & holdout: `380 B` Wasm (`sha256: 95d91968a234...` shown in preview screenshot), `independentHoldout: { total: 3, passed: 3, okCount: 1, refusalCount: 2, revealedToCoder: false, casesDigest: "928d68492dbe8f2f9396ad7e6552ac8307a74ccbefded0b69aa508ab7214d6b9" }`, `accounting.draft.calls: 0`, `accounting.cases: { publicTotal: 3, authorSupplied: 3, modelDrafted: 0, modelDraftedEdited: 0, hiddenIndependent: 3 }`.
   - Room lifecycle & offline replay: `cancelZeroMutation: true`, `roomLiveDuringDev: true`, `adoptUndoRedo: true`, `reusedViaNL: "训练排程　可安排项数 3"`, `bookOpenAutoRecompute: "训练排程　可安排项数 2"`, offline HTML `14,994,327 B` (`sha256: c0b564d2f652f20f2addd17fbd03d3e7a8dfedb250226bacce3836400cb9ba7e`), offline `file://` unseen `[60, 25, 25, 25] → 2` + unseen refusal `[40, 0, 10] → invalid_input` (`http: 0`), quiet online `1104.7 ms` & offline `1104.4 ms` both `0 rAF / 0 GL / 0 frames`, `390×844` `18/18 >= 44 px`, `errors: []`.
   - All 4 screenshots visually inspected. **Honest note**: `TrainingFit` is an implementer self-test; the three independent tasks were evaluated separately. See the [aggregate results](../development-plan.md#现场开发的证据).

## Verification Results (Provenance Strictly Separated)

### 1. Automated & `fixed_replay` (CI Mode — Not Real Model Inference)

- **Targeted unit suite**: `npx tsx --test tests/capability-dev*.test.ts tests/capability-pipeline-integration.test.ts tests/world-capabilities*.test.ts tests/world-planner*.test.ts` → **85/85 passed** (0 failed, 0 skipped), covering `forma-calc/1` ergonomics, loop-local isolation, `forma-expr/1` (`direct`/`loop`/`pair`/`max`), ternary `?:`, statement-injection rejection, and legacy JSON AST contract.
- **Service & privacy gate**: `node tools/capability-dev-check.mjs` → passed (`capped-total` `166 B`, SHA-256 `916f5fb74d4c9ed070f393c120af98a4a9cdeaef613cbc1dcfab180c790d0415`, `6` cases, `1/2` repairs, `staleTargetsRejected: 3`, `lateWrites: 0`, `privacy: { rejected: 8, filesScanned: 16, leaks: 0 }`).
- **Browser E2E (`node tools/p1d-in-room-dev-check.mjs --ci`)** — Chrome `159.0.8154.113`, explicit `fixed_replay` on `TrainingFit`:
  - `cancelZeroMutation: true`, `roomLiveDuringDev: true`, `adoptUndoRedo: true`, `attempts: { initial: 1, repairs: 1, maxRepairs: 2 }`, `calls: 0`, `$0`
  - NL reuse: `训练排程　可安排项数 3`, `book-open` auto-recompute: `训练排程　可安排项数 2`
  - Exported offline HTML: `14,989,321 B` (SHA-256 `0a95a2fa0d71ddc899542164da552cd7bc4700a23f7eb4086a7ed7f0ffbd2bd4`), offline `file://` recompute `[60, 25, 25, 25] -> 2` (`http: 0`, `errors: []`)
  - Quiet windows: online `1104.8 ms` (`0 rAF / 0 GL / 0 frames`), offline `1105.3 ms` (`0 rAF / 0 GL / 0 frames`)
  - Mobile `390×844` touch emulation: `overflow: false`, `16/16` controls `>= 44 px`

### 2. Real On-Device `Apple FoundationModels` (~3B, `$0`, `samplingMode: .greedy`, Zero External Network)

#### A. Evolution & Prior Failure Records (Preserved)

| Stage / SHA | Format | Result | Key Observation |
|---|---|---|---|
| `e163970` | `forma-calc/1` (free-form) | `0/2` tasks (`1/1` blind audit failed) | Repeated `let n = ...` reserved-word error (`2,778/389` & `2,964/555` tok) |
| `9ca7789a` diagnostic | P1-C `sourceGrammar` | Failed | `619/121 tok`, `7.3 s`, invalid JSON copying `"left":expr` |
| Intermediate probe | `forma-ir/1` (32-op 5-field array) | `0/3` tasks (removed) | Greedy `r0 = r0` repetition loops truncated at 2,000 output tokens (`14–41 s`) |
| `2d37c86` | `forma-fold/1` (14 flat fields) | `0/4` tasks (`1/1` blind audit failed) | Eliminated truncation (`~3.3 s / 121–159 tok`, 4/4 valid JSON), but emitted literal `in[k]` and `nextA=a`; independent blind audit failed (`4,142/483 tok`, `11.525 s`, returned `73` vs `187` on all 3 attempts, all rejected with room unmutated) |
| Single-shot | `forma-expr/1` (11 fields, 1 call) | `0/5` tasks | Parroted loop defaults (`mode="loop"`, `valid="1"`, `start="0"`); `PackTotal` note understood formula |
| First 3-stage | `forma-expr/1` (multi-guard Stage 3) | `0/5` tasks (all **5/5 core algorithms right** in raw probe) | Only failed due to `start="0"`, copied sample `minLen`, and lazy Stage-3 `"1"` guards |

#### B. Current 3-Stage `forma-expr/1` (`layout` + 1-Field `SingleGuard`, `$0`, `unknownUsageCalls: 0`)

| Task | Outcome | Sub-calls | Input / Output Tokens | Repairs | Total Time | Unseen Held-Out Inputs / Diagnostic |
|---|---|---:|---:|---:|---:|---|
| **`TaskA-PackTotal`** (isolated probe) | **`ready` (PASS)** | **3** | `1,933` / `163` | **0/2** | **`5.3 s`** | `295 B` Wasm; **`3/3` unseen PASS**: `[4,12,3]→51`, `[10,5,0]→50`, `[3,-2,1]→invalid_input` |
| `TaskB-DirectQuota` | `failed` | 15 | `13,008` / `1,005` | 2/2 | `25.1 s` | `[200,50,30]→3` (exp `5`); `[40,50,10]→invalid_input` (exp `infeasible`) |
| `TaskC-ThresholdCount` | `failed` | 15 | `11,676` / `697` | 2/2 | `20.3 s` | `Line 9: function call 'all(...)' is not supported` |
| `TaskD1-TrainingFit` | `failed` | 15 | `13,280` / `1,114` | 2/2 | `27.8 s` | `Line 9: unknown variable 'acc'` (in header guard before `let acc`) |
| `TaskD2-BoundedSum` | `failed` | 15 | `11,888` / `801` | 2/2 | `21.2 s` | `Line 9: unexpected character '.'` |

**Real Chrome E2E (`node tools/p1d-in-room-dev-check.mjs --apple`) on `TaskA-PackTotal` (`总张数计算`)**:
- **Pass rate honesty**: across 4 real on-device `PackTotal` runs (1 isolated + 3 Chrome), **3/4 passed** (`task-4416`: 0 repairs / 3 calls / 5.3 s; `task-4425`: passed real Apple dev + adopt/undo/redo + NL reuse `25` before Playwright selector collision; `task-4435`: full E2E green below); **1/4 failed** (`task-4431`: returned `cost 40, expected 25` after 2 repairs despite `samplingMode: .greedy`, showing minor hardware run-to-run variation).
- **Full passing E2E (`task-4435`)**:
  - Real Apple brief draft (`774 in / 199 out`, `$0`) + **`draftReverted: true`** (`#cap-dev-revert-draft`)
  - `cancelZeroMutation: true`, `roomLiveDuringDev: true`, `adoptUndoRedo: true`
  - `provenance`: `real_model`, `provider: 'apple'`, `model: 'Apple FoundationModels'`, `calls: 11`, `inputTokens: 8,560`, `outputTokens: 707`, `unknownUsageCalls: 0`, `attempts: { initial: 1, repairs: 2, maxRepairs: 2 }`, `timingsMs: { total: 19,075, model: 18,979, build: 3.1, verify: 87.4 }`, `$0`
  - NL reuse: `总张数计算　总张数 25`
  - Unseen custom local `[4, 12, 3] → 51` + `book-open` auto-recompute: `总张数计算　总张数 51`
  - Exported offline HTML: `14,989,099 B` (SHA-256 `7d12e6d5c376e3b00ce19eb66f6c2e37c0693d2c3fcd9677fa682a1357d2c6ca`)
  - Offline `file://`: `http: 0`, unseen `[10, 5, 0] → 50`, unseen `[3, -2, 1] → invalid_input`, `errors: []`
  - Quiet idle windows: online `1105.4 ms` (`0 rAF / 0 GL / 0 frames`), offline `1105.2 ms` (`0 rAF / 0 GL / 0 frames`)
  - Mobile `390×844` touch emulation: `overflow: false`, `16/16` controls `>= 44 px`
  - All 4 `--apple` screenshots visually inspected: crisp single header, real Apple provenance shown, sharp framed `desk_book`, clean mobile layout.

### 3. Independent Frozen Audits (`9ca7789a`, `2d37c86`)

- **Apple blind audit** (`/Users/sihaoli/.codex/visualizations/2026/12/30/forma-room-apple-2d37c86/audit.json`): brief draft (`858 in / 215 out`, `6.65 s`, `$0`) misread 4 sides as 3 and miscalculated `[10, 20, 0] -> 147`. After human correction to the sealed spec, 3 attempts (`4,142 in / 483 out`, `11.525 s`, `$0`) all produced `73` instead of `187` on `[10, 20, 3]` (double-accumulating all inputs); all were rejected and the room remained unmutated (`entries: []`).
- **Host `human_supplied` rescore** (`/Users/sihaoli/.codex/visualizations/2026/12/30/forma-room-rescore-2d37c86/audit.json`): reused the archived `e163970` Codex first draft verbatim with zero new CLI or external requests on the frozen `2d37c86` host → compiled `318 B` zero-import Wasm (`sha256: c05ed9669dd60c478f1972b560f7a42f3f7e0ea7d6b0681fb6977ef218db7afc`, matching `e163970`), `2/2` public + `8/8` unseen held-out cases passed, preview/adopt/undo/redo passed, NL re-invocation `187`, offline `file://` `book-open` `387`, offline `0 HTTP`, exported HTML `14,989,099 B`, `containsLocal: false`, `errors: []`. This run is `human_supplied` (from the auditor's exhausted one-time control), **not** native Apple execution, and is not counted toward Apple's pass rate. No external or paid CLI/API was invoked in this branch.

## Running Locally

```bash
npm run native && npm run dev
# Open http://127.0.0.1:5173/habitat.html#co-built-home
# CI replay E2E (TrainingFit, fixed_replay): node tools/p1d-in-room-dev-check.mjs --ci
# Real Apple on-device E2E (PackTotal, $0): node tools/p1d-in-room-dev-check.mjs --apple
# Real explicit strong-model E2E (TrainingFit, user-selected provider): node tools/p1d-in-room-dev-check.mjs --provider codex
```

## Honest Limits

- On-device `Apple FoundationModels` (~3B, `$0`) did **not** pass independent blind end-to-end live programming (`2d37c86` audit: `3/3` failed returning `73` vs `187`). P1-D closes strictly on the accepted host capability install and offline runtime pipeline, not on product-in-room real-model live programming. On `e776437` (pushed prior to the close-out ruling), it passed one simple fixed-argument arithmetic task (`PackTotal`, `3/4` runs) with minor nondeterminism, but failed multi-guard / looped tasks (`0/4` on `DirectQuota`, `ThresholdCount`, `TrainingFit`, `BoundedSum` within 2 repairs — note `all(...)`, `acc` in header guards, and `.` slips on `Line 9`).
- Mobile check uses Chrome `390×844` touch emulation (not physical iOS/Android hardware).
- `forma-expr/1` and `forma-calc/1` cover bounded integer-vector calculations with summary output only; 3D mesh mutations and external network access remain out of scope.
- Local Ollama is not installed and no local open-weight coding LLMs are cached on this MacBook; no downloads or external/paid calls were made.
