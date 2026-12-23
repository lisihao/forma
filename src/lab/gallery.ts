/** The app owns its simulated fixtures and measurements. The SDK owns all
 * inference checks, solving, validity, proposal identity and undo history. */
import {
  type Pair,
  type Demand,
  type Reading,
  type CoverResult,
  type AcceptedModel,
  type Preview,
  admit,
  galleryProblem,
  galleryCard,
  bindInverse,
  solveCover,
  certify,
  createReview,
  observe,
  calibrate,
  ModelFault,
  chooseProbe,
} from '../modeling'

export type Curve = 'linear' | 'square' | 'mixed'
export type Rig = { revision: number; offsets: Pair; curve: Curve; cost: Pair }
type Context = { rig: Rig; readings: Reading[] }
export type Setup = { controls: Pair; demand: Demand; calibration: number }
export type Plan = Preview<Setup, CoverResult>
export const originalDemand = (): Demand => ({ targets: [300, 260], reserve: [0, 0], steps: 0 })
const initial: Setup = { controls: [0.42, 0.38], demand: originalDemand(), calibration: 0 }
const initialRig: Rig = { revision: 0, offsets: [0, 0], curve: 'linear', cost: [12, 8] }

/** Virtual meter, separate from the inferred response. Off-axis attenuation
 * is intentionally testable, not a claim about a physical luminaire. */
export function meter(rig: Rig, [x, y]: Pair): Pair {
  const first = (rig.curve === 'square' ? x * x : x) * (1 - Math.abs(rig.offsets[0]) / 2)
  const second = y * (1 - Math.abs(rig.offsets[1]) / 2)
  const cross = rig.curve === 'mixed' ? 40 * x * y * (1 - y) : 0
  return [20 + 400 * first + 100 * second - cross, 20 + 100 * first + 300 * second]
}
export const power = (rig: Rig, [x, y]: Pair) => rig.cost[0] * x + rig.cost[1] * y
export function compareResponse(endpoints: readonly Reading[]) {
  const base = endpoints[0].value[0],
    gain = endpoints[1].value[0] - base
  return chooseProbe(
    [
      { name: '线性', formula: 'base + gain * level' },
      { name: '平方', formula: 'base + gain * level * level' },
    ],
    Array.from({ length: 21 }, (_, i) => ({ level: i / 20, base, gain })),
    0.5,
  )
}
const scan = (rig: Rig) =>
  observe(
    rig.revision,
    '模拟照度计 · lx',
    (at) => meter(rig, at),
    1e-6,
    (endpoints) => {
      const probe = compareResponse(endpoints)
      return probe.kind === 'request' ? [probe.at.level, 0] : undefined
    },
  ).readings
function current({ rig, readings }: Context, request: Demand) {
  const calibration = calibrate(rig.revision, readings)
  if (calibration.kind !== 'supported')
    throw new ModelFault(
      'checker',
      'calibration',
      calibration.kind === 'missing' ? '灯位或响应已改变，请重新测量' : calibration.reason,
    )
  return { ...request, fit: calibration.fit, cost: rig.cost }
}
export function createGallery() {
  let model = admit(galleryProblem, galleryCard)
  const inverse = (m: AcceptedModel) =>
    bindInverse(
      m,
      [
        [400, 100],
        [100, 300],
      ],
      [12, 8],
    )
  let program = inverse(model)
  let solves = 0,
    ms = 0
  const review = createReview<Setup, Context, Demand, CoverResult>({
    initial,
    dependencies: { rig: initialRig, readings: scan(initialRig) },
    decide(_world, ctx, demand) {
      const c = current(ctx, demand)
      const report = solveCover(c, program, (at) => meter(ctx.rig, at))
      solves++
      ms += report.elapsedMs
      if (report.kind === 'infeasible') return { kind: 'blocked', report }
      return {
        kind: 'ready',
        report,
        next: { controls: report.controls, demand, calibration: ctx.rig.revision },
      }
    },
    assert(next, ctx, demand) {
      certify(current(ctx, demand), next.controls, (at) => meter(ctx.rig, at))
    },
  })
  function change(partial: Partial<Pick<Rig, 'offsets' | 'curve' | 'cost'>>) {
    const { rig, readings } = review.dependencies
    const next = { ...rig, ...partial }
    if (
      !Array.isArray(next.offsets) ||
      next.offsets.length !== 2 ||
      ![next.offsets[0], next.offsets[1]].every((v) => Number.isFinite(v) && Math.abs(v) <= 1) ||
      !['linear', 'square', 'mixed'].includes(next.curve) ||
      !Array.isArray(next.cost) ||
      next.cost.length !== 2 ||
      ![next.cost[0], next.cost[1]].every((v) => Number.isFinite(v) && v >= 1 && v <= 100)
    )
      throw new ModelFault('domain', 'rig', '灯位、响应或功率无效')
    const moved = next.curve !== rig.curve || next.offsets.some((v, i) => rig.offsets[i] !== v)
    if (!moved && next.cost.every((n, i) => n === rig.cost[i])) return
    if (moved) next.revision++
    review.replaceDependencies({ rig: next, readings: moved ? [] : readings })
  }
  return {
    get model() {
      return model
    },
    get usage() {
      return { solves, ms }
    },
    get context() {
      return review.dependencies
    },
    get calibration() {
      const { rig, readings } = review.dependencies
      return calibrate(rig.revision, readings)
    },
    get revision() {
      return review.revision
    },
    get world() {
      return review.world
    },
    get evidence() {
      return review.evidence
    },
    get canUndo() {
      return review.canUndo
    },
    get canRedo() {
      return review.canRedo
    },
    change,
    remeasure() {
      const { rig } = review.dependencies
      const readings = scan(rig)
      review.replaceDependencies({ rig, readings })
      return calibrate(rig.revision, readings)
    },
    install(candidate: unknown) {
      const next = admit(galleryProblem, candidate)
      model = next
      program = inverse(model)
      review.replaceDependencies(review.dependencies)
      return model.audit
    },
    preview: review.preview,
    adopt: review.adopt,
    dismiss: review.dismiss,
    undo: review.undo,
    redo: review.redo,
  }
}
