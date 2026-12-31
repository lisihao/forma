import { authoring } from './authoring-port'
import { assertPlainData } from '../modeling/plain-data'
import { compileHabitat, habitatSchema, habitatFacts, type HabitatSpec } from './habitat'
import { z } from 'zod'
import type { Blueprint } from './scene'
import type { LanePlan } from './lanes'
import { sameWorld, Workspace } from '../spatial/workspace'
import { openScript, type SceneScript } from '../spatial/script'
import { operation, type World } from '../spatial/space-contract'
import { batchArticleVersion, type BatchMacro } from '../spatial/batch'
import type { ExperimentIntent } from '../modeling/experiment-intent'
import type { Instruments } from './instruments'
import type { ExperimentResult } from '../modeling/experiment-plan'
import type { PendingConfirmation } from './model-first'
import { listCharacters } from '../spatial/characters'
import type { SpatialModel } from './spatial-model'

export type Project =
  | { kind: 'scene'; plan: Blueprint }
  | { kind: 'lanes'; plan: LanePlan }
  | { kind: 'experiment'; plan: ExperimentIntent; examples?: unknown; instruments?: Instruments }
  | {
      kind: 'script'
      plan: { title: string; habitat?: HabitatSpec }
      script: SceneScript
      model?: SpatialModel
    }
export type DraftInfo = {
  project: Project
  corrections: string[]
  checks: number
  assumptions: string[]
  pendingConfirm?: PendingConfirmation[]
}
/** Changing a fact invalidates old example evidence. Solving the new plan
 * always starts with a clean grid; old results cannot attach to the new one. */
export function reviseInput(project: Project, key: string, value: number): Project {
  if (
    project.kind !== 'experiment' ||
    !Object.hasOwn(project.instruments?.editable ?? {}, key) ||
    !Object.hasOwn(project.plan.plan.inputs, key)
  )
    throw Error('该参数未开放修改')
  const range = project.instruments!.editable![key]
  if (!Number.isFinite(value) || value < range.min || value > range.max) throw Error('超出参数范围')
  if (project.plan.plan.inputs[key].value === value) throw Error('参数没有变化')
  const next = structuredClone(project)
  next.plan.plan.inputs[key].value = value
  delete next.examples
  return next
}
const recipe = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('scene'), plan: z.unknown() }),
  z.strictObject({ kind: z.literal('lanes'), plan: z.unknown() }),
  z.strictObject({
    kind: z.literal('experiment'),
    plan: z.strictObject({
      title: z.string().trim().min(1).max(64),
      labels: z.record(z.string().regex(/^[A-Za-z]\w{0,31}$/), z.string().trim().min(1).max(48)),
      plan: z.unknown(),
    }),
    examples: z.unknown().optional(),
    instruments: z.lazy(() => authoring().instrumentsSchema).optional(),
  }),
  z.strictObject({
    kind: z.literal('script'),
    plan: z
      .strictObject({ title: z.string().trim().min(1).max(128), habitat: habitatSchema.optional() })
      .optional(),
    script: z.unknown(),
    model: z.unknown().optional(),
  }),
])
const arrange = z.strictObject({ op: z.literal('arrange'), layout: z.enum(['row', 'arc', 'grid']) })
const solve = z.strictObject({ op: z.literal('best') })
const reposition = z.strictObject({
  op: z.literal('reposition'),
  poses: z
    .array(
      z.strictObject({
        x: z.number().min(0).max(18),
        z: z.number().min(0).max(12),
        yaw: z.number().finite(),
      }),
    )
    .min(1)
    .max(8),
})
const moveStage = z.strictObject({
  op: z.literal('lane'),
  id: z.string().min(1).max(20),
  lane: z.number().int().min(0).max(3),
})
const actionSchema = z.union([
  z.strictObject({
    op: z.literal('tune'),
    values: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,30}$/), z.number().finite()),
  }),
  arrange,
  solve,
  moveStage,
  reposition,
  operation.refine((c) =>
    [
      'move',
      'set',
      'restore',
      'click',
      'tick',
      'setState',
      'moveCharacter',
      'action',
      'drop',
      'return',
      'basket',
      'install',
    ].includes(c.op),
  ),
])
export type ProjectAction = z.input<typeof actionSchema>
const archiveSchema = z.union([
  z.strictObject({
    format: z.literal('forma.app/1'),
    project: recipe,
    actions: z.array(actionSchema).max(256),
  }),
  z
    .strictObject({
      format: z.literal('forma.app/2'),
      project: recipe,
      actions: z.array(actionSchema).min(257).max(512),
    })
    .refine(
      ({ actions }) =>
        actions.filter((action) => action.op === 'tick').length <= 256 &&
        actions.filter((action) => action.op !== 'tick').length <= 256,
      '用户操作或定时记录超过上限',
    ),
])
export type Archive = {
  format: 'forma.app/1' | 'forma.app/2'
  project: Project
  actions: ProjectAction[]
}
const immutable = <T>(x: T): T => {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) {
    for (const v of Object.values(x)) immutable(v)
    Object.freeze(x)
  }
  return x
}
const clone = <T>(x: T): T => structuredClone(x)
export function modeFor(request: string): Project['kind'] {
  const t = authoring().cleanRequest(request)
  return /(?:移动|移|放|挪|摆|转移)到[^,。;]+或[^,。;]+|(?:分区|区域)(?:分别)?(?:为|有|是|包括|包含|:)|分(?:为|成).+(?:起初|开始|放|摆|最多|物件|物品|个区|个组|个栏)/.test(
    t,
  )
    ? 'lanes'
    : /(?:求|找到|选出)(?:最[低高大小少多]|最省|最低成本)|各(?:可)?(?:选|用)\d+到/.test(t)
      ? 'experiment'
      : 'scene'
}
export function authorProject(request: string, generated?: unknown): DraftInfo {
  if (authoring().isModelFirstDraft(generated)) {
    return authoring().authorModelFirst(request, generated)
  }
  const prompt = authoring().cleanRequest(request),
    kind = modeFor(prompt)
  if (kind === 'lanes') {
    const plan = authoring().draftLanes(prompt, generated)
    authoring().compileLanes(plan)
    return {
      project: { kind, plan },
      corrections: [],
      checks: plan.items.length + plan.lanes.length,
      assumptions: ['按物件中心所在分区计数。未指定起始分区时，物件放在第一区。'],
    }
  }
  if (kind === 'experiment') {
    const plan =
        generated === undefined
          ? authoring().evidenceExperiment(prompt)
          : authoring().readExperimentIntent(prompt, generated),
      result = authoring().solveExperiment(plan.plan)
    const original =
      generated === undefined ? plan.plan.inputs : (generated as ExperimentIntent).plan.inputs
    const corrections = Object.entries(plan.plan.inputs).flatMap(([name, v]) =>
      original[name]?.value === v.value ? [] : [(plan.labels[name] ?? name) + ' 按原文核为 ' + v.value],
    )
    return {
      project: { kind, plan },
      corrections,
      checks: result.tested,
      assumptions: ['逐点比较声明范围内的可行方案，不推断外部情况'],
    }
  }
  const { plan, ...info } = authoring().draftScene(prompt, generated)
  return { project: { kind: 'scene', plan }, ...info }
}
function experimentScript(p: ExperimentIntent, instruments?: Instruments): SceneScript {
  const vs = Object.entries(p.plan.variables)
  const fields: NonNullable<SceneScript['definition']['measurements']> = {}
  const outputs = instruments?.outputs ?? []
  const poses = authoring().locations(
    vs.length + outputs.length,
    vs.length + outputs.length > 4 ? 'grid' : 'row',
  )
  const catalogue: SceneScript['definition']['catalogue'] = vs.map(([k, v], i) => {
    const key = authoring().slot(i)
    fields[key] = { unit: 'scalar', min: v.min, max: v.max }
    return {
      key,
      name: p.labels[k] ?? k,
      fields: { [key]: v.min },
      parts: [
        { role: 'frame' as const, x: 0, y: 0.12, z: 0, w: 1.44, h: 0.24, d: 1.44, color: 0x416756 },
      ],
    }
  })
  for (const [i, d] of outputs.entries())
    catalogue.push({
      key: 'readout' + i,
      name: d.name,
      parts: [
        { role: 'frame', x: 0, y: 0.12, z: 0, w: 1.44, h: 0.24, d: 1.44, color: d.color ?? 0x628974 },
      ],
    })
  if (new Set(catalogue.map((x) => x.name)).size !== catalogue.length) throw Error('仪表不能与变量重名')
  return {
    version: 1,
    definition: {
      space: p.title,
      room: { w: 18, d: 12, route: [], clearance: 0, obstacles: [] },
      budgetFen: 0,
      uncertainty: 0,
      catalogue,
      measurements: fields,
    },
    changes: catalogue.map((a, i) => ({ op: 'add', key: a.key, pose: poses[i] })),
  }
}
export function experimentValues(p: ExperimentIntent, state: World) {
  return Object.fromEntries(
    Object.keys(p.plan.variables).map((k, i) => [
      k,
      state.layout.objects[i].fields[authoring().slot(i)],
    ]),
  )
}
function parseProject(value: unknown): {
  project: Project
  script: SceneScript
  result?: ExperimentResult
} {
  assertPlainData(value)
  const v = recipe.parse(value)
  if (v.kind === 'scene') {
    const plan = authoring().parseBlueprint(v.plan)
    return { project: { kind: v.kind, plan }, script: authoring().compileBlueprint(plan) }
  }
  if (v.kind === 'lanes') {
    const script = authoring().compileLanes(v.plan)
    return { project: { kind: v.kind, plan: clone(v.plan as LanePlan) }, script }
  }
  if (v.kind === 'script') {
    const raw = clone(v.script) as SceneScript
    const habitat = v.plan?.habitat
    if (
      habitat &&
      (v.model !== undefined ||
        v.plan?.title !== habitat.meta.title ||
        JSON.stringify(compileHabitat(habitat)) !== JSON.stringify(raw))
    )
      throw Error('场景与活体声明不一致，请重新编译')
    const workspace = openScript(raw)
    if (habitat) habitatFacts(habitat, workspace.state, workspace.project().totalFen)
    const model =
      v.model === undefined
        ? undefined
        : authoring().readSpatialModel(v.model, {
            definition: workspace.definition,
            state: workspace.state,
            view: () => workspace.project(),
          })
    const title = v.plan?.title ?? raw.definition.space
    return {
      project: {
        kind: 'script',
        plan: { title, ...(habitat ? { habitat } : {}) },
        script: raw,
        ...(model ? { model } : {}),
      },
      script: raw,
    }
  }
  const model = clone(v.plan) as ExperimentIntent
  const result = authoring().solveExperiment(model.plan)
  const check = authoring().verifyExperiment(model.plan, result)
  if (!check.ok) throw Error('未能复核求解结果 · ' + check.reason)
  if (v.examples !== undefined && !authoring().checkExperiment(model.plan, v.examples).ok)
    throw Error('计算式和提供的独立算例不一致')
  if (
    new Set(Object.keys(model.plan.variables).map((k) => model.labels[k] ?? k)).size !==
    Object.keys(model.plan.variables).length
  )
    throw Error('变量的显示标签不能重复')
  authoring().checkInstruments(model.plan, v.instruments)
  if (v.instruments && result.best)
    authoring().readInstruments(model.plan, result.best.values, v.instruments)
  return {
    project: {
      kind: v.kind,
      plan: model,
      ...(v.examples !== undefined ? { examples: clone(v.examples) } : {}),
      ...(v.instruments ? { instruments: v.instruments } : {}),
    },
    script: experimentScript(model, v.instruments),
    result,
  }
}
function previewOptimum(w: Workspace, model: ExperimentIntent, result: ExperimentResult) {
  const best = result.best
  if (!best) throw Error('声明范围中没有可行解')
  const bindings: Record<string, string> = {},
    roles: BatchMacro['roles'] = {}
  const commands: BatchMacro['commands'] = Object.keys(model.plan.variables).map((key, i) => {
    const role = authoring().slot(i),
      a = w.kernel.item(role)
    roles[role] = {
      key: role,
      articleVersion: batchArticleVersion(a),
      allow: ['set'],
      fields: { [role]: 'scalar' },
    }
    bindings[role] = w.state.layout.objects[i].id
    return { op: 'set', role, fields: { [role]: best.values[key] } }
  })
  return w.previewBatch({ format: 'forma.batch/1', commands, roles }, bindings)
}

/** Persistent data is a validated declaration and a short operation log. Computed
 * numbers, acceptance receipts and generated code never come from an archive. */
export class SpatialApplication {
  readonly project: Project
  readonly script: SceneScript
  readonly result?: ExperimentResult
  private w: Workspace
  private steps: ProjectAction[] = []
  private tickOrigin?: Workspace
  constructor(input: unknown) {
    const { project, script, result } = parseProject(input)
    this.project = immutable(project)
    this.script = immutable(script)
    this.result = immutable(result)
    this.w = openScript(script)
    if (project.kind === 'experiment') {
      const values = experimentValues(project.plan, this.w.state)
      authoring().evaluateExperiment(project.plan.plan, values)
      if (project.instruments)
        authoring().readInstruments(project.plan.plan, values, project.instruments)
    }
  }
  static open(raw: unknown) {
    assertPlainData(raw)
    const input = archiveSchema.parse(raw)
    const app = new SpatialApplication(input.project)
    for (const action of input.actions) app.apply(action)
    return app
  }
  save(): Archive {
    return {
      format: this.steps.length > 256 ? 'forma.app/2' : 'forma.app/1',
      project: clone(this.project),
      actions: clone(this.steps),
    }
  }
  workspaceSnapshot() {
    return this.w.save()
  }
  /** Fork the validated live world, including identity counters, without sharing undo stacks. */
  fork() {
    const branch = new SpatialApplication(this.project)
    branch.w = new Workspace(this.definition, this.w.save())
    branch.steps = clone(this.steps)
    return branch
  }
  get revision() {
    return this.w.revision
  }
  get state() {
    return this.w.state
  }
  get definition() {
    return this.w.definition
  }
  get characters() {
    return listCharacters(this.w)
  }
  get assessment() {
    if (this.project.kind !== 'experiment') return
    return authoring().evaluateExperiment(
      this.project.plan.plan,
      experimentValues(this.project.plan, this.state),
    )
  }
  view() {
    return this.w.project()
  }
  get reading() {
    return this.assessment?.score ?? this.state.tools.find((t) => t.def.action === 'show')?.reading
  }
  /** Interactive single-point preview. Keep the existing optimum and avoid
   * re-solving an entire grid for each pointer event. */
  previewValue(id: string, key: string, value: number) {
    const p = this.project
    if (p.kind !== 'experiment') throw Error('当前没有可调仪表')
    const review = this.review({ op: 'set', id, fields: { [key]: value } })
    const state = review.after,
      values = experimentValues(p.plan, state)
    const assessment = authoring().evaluateExperiment(p.plan.plan, values)
    return {
      project: p,
      state,
      revision: this.revision,
      definition: this.definition,
      result: this.result,
      script: this.script,
      characters: this.characters,
      view: () => this.w.project(state),
      assessment,
      reading: assessment.score,
      outputs: p.instruments ? authoring().readInstruments(p.plan.plan, values, p.instruments) : [],
    }
  }
  get outputs() {
    const p = this.project
    return p.kind === 'experiment' && p.instruments
      ? authoring().readInstruments(p.plan.plan, experimentValues(p.plan, this.state), p.instruments)
      : []
  }
  /** Only the narrow commands supported by the active app may replay. */
  private review(action: ProjectAction) {
    const w = this.w,
      p = this.project
    if (p.kind === 'script' && p.plan.habitat) {
      const task =
        'id' in action &&
        w.state.layout.objects.find((i) => i.id === action.id)?.key.startsWith('task/')
      if (!(
        action.op === 'basket' ||
        (task &&
          (action.op === 'move' ||
            (action.op === 'set' && Object.keys(action.fields).every((k) => k === 'done'))))
      ))
        throw Error('声明未开放这项修改')
    }
    if (action.op === 'tune') {
      if (p.kind !== 'script' || !p.model) throw Error('当前空间没有可调模型')
      return authoring().previewTuning(w, p.model, action.values)
    }
    if (action.op === 'best') {
      if (p.kind !== 'experiment' || !this.result) throw Error('当前没有求解模型')
      return previewOptimum(w, p.plan, this.result)
    }
    if (action.op === 'arrange' || action.op === 'reposition') {
      if (p.kind !== 'scene') throw Error('此应用使用固定分区或求解布局')
      const { macro, bindings } = authoring().arrangement(
        w,
        action.op === 'arrange' ? action.layout : p.plan.layout,
      )
      if (action.op === 'reposition') {
        if (action.poses.length !== macro.commands.length) throw Error('位置数量与物件不匹配')
        macro.commands.forEach((c, i) => {
          if (c.op === 'move') c.pose = action.poses[i]
        })
      }
      return w.previewBatch(macro, bindings)
    }
    if (action.op === 'lane') {
      if (p.kind !== 'lanes') throw Error('应用里没有分区')
      return w.preview(authoring().moveLane(p.plan, w, action.id, action.lane))
    }
    if (action.op === 'set') {
      const ob = w.state.layout.objects.find((x) => x.id === action.id)
      if (
        !ob ||
        !Object.keys(action.fields).length ||
        Object.keys(action.fields).some((k) => !Object.hasOwn(ob.fields, k))
      )
        throw Error('当前物件不支持这个数值')
    } else if (
      p.kind === 'script' &&
      [
        'click',
        'tick',
        'setState',
        'moveCharacter',
        'action',
        'drop',
        'return',
        'basket',
        'install',
      ].includes(action.op)
    ) {
      // Unified SceneScript apps support the full spatial interaction vocabulary.
    } else if (action.op === 'click' && p.kind === 'scene') {
      // Declarative click->set tools installed by compileBlueprint.
    } else if (action.op !== 'move' && action.op !== 'restore') throw Error('此应用没有授权该动作')
    const review = w.preview(action)
    if (p.kind === 'script' && p.plan.habitat)
      habitatFacts(p.plan.habitat, review.after, w.project(review.after).totalFen)
    if (p.kind === 'script' && p.model) {
      authoring().readModelFrame(p.model, {
        definition: w.definition,
        state: review.after,
        view: () => w.project(review.after),
      })
    }
    if (p.kind === 'experiment') {
      const values = experimentValues(p.plan, review.after)
      authoring().evaluateExperiment(p.plan.plan, values)
      if (p.instruments) authoring().readInstruments(p.plan.plan, values, p.instruments)
    }
    return review
  }
  apply(input: ProjectAction) {
    assertPlainData(input)
    const action = actionSchema.parse(input)
    const review = this.review(action)
    let compressed: ProjectAction | undefined
    const last = this.steps.at(-1)
    if (action.op === 'tick' && last?.op === 'tick' && this.tickOrigin) {
      const elapsedSec = Math.round((action.elapsedSec + last.elapsedSec) * 1e9) / 1e9
      if (elapsedSec <= 3600) {
        // Some tools remember intermediate states. Compress time only when
        // replaying from the exact origin yields the same complete world.
        const candidate = { op: 'tick' as const, elapsedSec }
        try {
          if (sameWorld(this.tickOrigin.preview(candidate).after, review.after)) compressed = candidate
        } catch {
          // A single advance can exceed the per-call bound. Store both valid steps.
        }
      }
    }
    if (
      !compressed &&
      this.steps.filter((step) => (step.op === 'tick') === (action.op === 'tick')).length >= 256
    )
      throw Error(
        action.op === 'tick'
          ? '定时记录已达到 256 步上限，请导出后另建应用'
          : '这份演示记录已达到 256 步上限，请导出后另建应用',
      )
    const before = this.revision
    const origin =
      !compressed && action.op === 'tick' ? new Workspace(this.definition, this.w.save()) : undefined
    this.w.adopt(review)
    if (this.revision !== before) {
      if (compressed) this.steps[this.steps.length - 1] = compressed
      else {
        this.tickOrigin = origin
        this.steps.push(action)
      }
    }
    return this.state
  }
  revise(request: string) {
    if (this.project.kind !== 'scene') throw Error('这个操作需要可编排的数值应用')
    const current = clone(this.project.plan)
    current.items.forEach((item, i) => (item.amount = this.state.layout.objects[i].fields.amount))
    const { plan, changes, reflow } = authoring().editScene(current, request)
    return { app: this.rebuild(plan, reflow), changes }
  }
  replaceFormula(formula: string, label: string) {
    if (this.project.kind !== 'scene' || this.project.plan.mode === 'pick')
      throw Error('请先打开一个数值或计分场景')
    const current = clone(this.project.plan)
    current.items.forEach((item, i) => (item.amount = this.state.layout.objects[i].fields.amount))
    return this.rebuild(authoring().parseBlueprint({ ...current, formula, readout: label }), false)
  }
  private rebuild(plan: Blueprint, reflow: boolean) {
    if (this.project.kind !== 'scene') throw Error('请先打开一个数值应用')
    const current = this.project.plan
    const successor = new SpatialApplication({ kind: 'scene', plan })
    const old = this.state.layout.objects
    if (!reflow) {
      const layoutChanged = this.steps.some(
        (a) => a.op === 'move' || a.op === 'arrange' || a.op === 'reposition',
      )
      if (layoutChanged) {
        successor.apply({ op: 'reposition', poses: old.map((item) => item.pose) })
      }
    }
    if (plan.mode === 'pick' && current.mode === 'pick') {
      old.forEach((item, i) => {
        if (item.fields.chosen)
          successor.apply({
            op: 'set',
            id: successor.state.layout.objects[i].id,
            fields: { chosen: 1 },
          })
      })
    }
    return successor
  }
}
