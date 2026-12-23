# Local experiment intent

`ExperimentSchema` asks the on-device Foundation Model for categories, per-item rates, an objective and limits. It does not ask the model to write executable code or formulas. The Swift assembler checks the response structure, maps model-provided identifiers to safe generated symbols and produces the existing `ExperimentPlan` shape with Chinese title and labels. It cannot by itself establish that the data matches the prompt. The caller must remove `decision` and `error`, reject anything except `decision == "apply"` with an empty error, and pass the assembled object and original prompt through `readExperimentIntent` before using the plan.

```ts
const intent = readExperimentIntent(prompt, draft) // model proposal; throws on contradictions
const result = solveExperiment(intent.plan)

// Explicit local-rule path. The caller chooses it; it never replaces a failed model result silently.
const independent = evidenceExperiment(prompt)
```

Both functions use the same narrow, fully consumed Chinese grammar: one to three named categories with a shared integer range (`各可选0到10个` and related forms), per-category per-item quantities, one lowest/highest objective and explicit total constraints. The parser handles unique category prefixes, comma and enumeration separators, named totals such as 总费用 and 总收益, and units including 份, 件, 公斤 and 分. Bare 分 is interpreted as a score point; currency fractions are unsupported and cost stated in 分 is rejected. Coefficients for the same metric need an unambiguous supported unit; the supported symbols are listed in `units` in the verifier. It rejects unsupported grammar, unrecognized units, ambiguous categories, conflicting bounds, unaccounted facts, missing or extra constraints, wrong direction, bounds, threshold, coefficients or dimensions. Model outputs are not corrected and the input draft is never mutated. For rejected requests the caller should ask for clarification or explicitly offer the independent rule result; there is no automatic fallback and no claim that this grammar covers arbitrary Chinese optimization problems.

The solver exhaustively enumerates the accepted finite grid. Its result is only valid for the described model; neither grammatical validation nor mathematical optimization establishes real-world facts. `readExperimentIntent` validates the plan by calling `solveExperiment`, including expression, dimension and resource limits.

## Quantity bounds and initial values

The parser also accepts a bounded total count with explicit per-unit rates, budget and a single metric. It derives an integer range from zero to the cap for each variable and **keeps the shared cap as a separate constraint**. A declared common initial value must agree with the lower corner of the grid. Missing constraints, conflicting prices or mismatched dimensions reject a model proposal. The user may separately preview a rule-based construction when the request supplies all supported facts.

## Local model trial

On 2026-12-23, three local Foundation Models requests exercised packaging capacity and minimum cost, vehicle capacity and minimum cost, and two plans with a maximum revenue under a time limit. Original inputs, raw generated JSON, token usage and durations are retained under ignored `.local/closure/math-*` files. The final model run took 6.69, 5.16 and 5.15 seconds; input tokens were 1062, 1062 and 1065, and output tokens 231, 249 and 237. After adjusting the assembler to map even Chinese model identifiers into generated English names, the retained raw responses were reassembled and independently checked against the original prompts. The verified optima were respectively 18 CNY, 24 CNY and 32 CNY. This is a three-case local trial, not a general success-rate measurement; earlier versions returned incorrect data or unnecessary clarifications; the current verifier rejects contradictory coefficients. No network or external model was used.

In the separately frozen first business trial, q6 and q7 both failed: the device returned HTTP 422 and an invalid-plan error. The recorded usage was 1062 input / 231 output tokens for q6 and 1065 / 247 for q7. That record is unchanged. A later post-change local test of the same two requests produced valid model proposals and separately constructed rule plans, both checked against the original text and independent point-by-point oracles. The q6 minimum was 53 CNY with 18 of 25 candidates feasible; q7's maximum was 50 points with 8 of 25 feasible. This later test took 6.39 and 4.85 seconds and used 1094 / 231 and 1097 / 247 input / output tokens, respectively. Its raw responses, usage, timing and verification are under ignored `.local/closure/math2/`; this does not retroactively change the first-trial outcome or establish a general success rate.
