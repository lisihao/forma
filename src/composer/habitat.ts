import {
  projectBoard,
  projectRisk,
  projectLevels,
  projectsOf,
  projectReadings,
  projectLine,
} from './project-board'
import { assetArticulation, boxSize, physicsOptions, physicsState } from '../physics/schema'
import { hasMechanism, mechanicalReadings, checkMechanicalState } from './mechanics'
import { desk } from '../spatial/desk'
import { assetUri, separateModels, SIMREADY_WIDGET } from '../assets-hub/uri'
import { interactionSnapshot, type SceneEntities } from './interaction'
import { z } from 'zod'
import { privateCapabilities, validateState, capabilityArchive } from '../world-capabilities/schema'
import { skillBookSchema } from '../world-skills/schema'
import { assertPlainData } from '../modeling/plain-data'
import { compileExpression } from '../engine/expression'
import { plugins } from '../plugins/catalog'
import { extensionId } from '../plugins/registry'
import { units } from '../spatial/program'
import { characterSpecSchema, type World } from '../spatial/space-contract'
import {
  assertEnvironmentBindings,
  environmentBindingsSchema,
  evaluateEnvironment,
} from '../spatial/environment'
import type { SceneScript } from '../spatial/script'
import type { ApplicationView } from './studio'
import type { Project } from './application'
import { distanceFormula } from './measure'
import { verifyRule, type RuleDomains, type RuleDomain } from './behavior'
import { postureSchema } from '../motion/state'
import { appearanceSchema } from './appearance'

const text = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .regex(/^[^\x00-\x1f\x7f]+$/)
const id = z.string().regex(/^[a-z][a-z0-9_]{0,23}$/)
const money = z
  .number()
  .min(0)
  .max(9_999_999)
  .refine((n) => Math.round(n * 100) / 100 === n, '金额精确到分')
export const skin = extensionId.refine((id) => plugins.knows('worlds', id), '未知皮肤')
const camera = extensionId.refine((id) => plugins.knows('lenses', id), '未知镜头')
const actor = extensionId.refine((id) => plugins.knows('actors', id), '未知角色')
const widget = z.strictObject({
  type: extensionId,
  asset: assetUri.optional(),
  articulation: assetArticulation.optional(),
  size: boxSize.optional(),
  id,
  title: text(48).optional(),
  config: z.json().optional(),
  // Share one immutable field (such as a packed mesh), never the whole
  // configuration. Every instance keeps its own position and actions.
  shared: z.strictObject({ from: id, field: id }).optional(),
})
/** Public, portable automation only. Read grants and private input remain
 * outside this strict data contract. */
export const automationSchema = z.strictObject({
  capabilities: capabilityArchive,
  skills: skillBookSchema,
})
export type WorldSkinId = z.infer<typeof skin>
export const habitatSchema = z
  .strictObject({
    meta: z.strictObject({
      id: z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/),
      title: text(40),
      skin,
      camera: camera.optional(),
      measure: z
        .strictObject({
          unit: text(12),
          amount: text(12),
          budget: text(12),
          income: text(12).optional(),
          reference: money.optional(),
          surplus: text(12),
          over: text(12),
          tasks: text(12),
        })
        .optional(),
      currency: z.literal('CNY').optional(),
      period: z.enum(['month', 'quarter']).optional(),
      budget: money.refine((n) => n > 0, '预算要大于零'),
      monthlyIncome: money.optional(),
      hardLimit: money.optional(),
    }),
    ledger: z
      .array(
        z.strictObject({
          id,
          name: text(32),
          amount: money,
          included: z.boolean(),
          category: text(18),
        }),
      )
      .max(16),
    board: projectBoard.optional(),
    tasks: z
      .array(
        z.strictObject({
          id,
          name: text(32),
          project: id.optional(),
          risk: projectRisk.optional(),
          urgency: z.union([z.literal(1), z.literal(2), z.literal(3)]),
          done: z.boolean(),
          tags: z.array(text(16)).max(6),
          position: z
            .tuple([z.number().min(-1.43).max(1.43), z.number().min(-0.59).max(0.59)])
            .optional(),
        }),
      )
      .max(12),
    character: characterSpecSchema
      .pick({ name: true, role: true, greeting: true, lines: true })
      .extend({
        actor: actor.optional(),
        appearance: appearanceSchema.optional(),
        posture: postureSchema.optional(),
        pose: characterSpecSchema.shape.pose.optional(),
      }),
    widgets: z.array(widget).optional(),
    automation: automationSchema.optional(),
    capabilityState: privateCapabilities.optional(),
    ecs: interactionSnapshot.optional(),
    physics: physicsOptions.optional(),
    physicsState: physicsState.optional(),
    envBindings: environmentBindingsSchema,
    portals: z.array(z.strictObject({ title: text(32), ledgerId: id, included: z.boolean() })).max(2),
  })
  .superRefine((s, ctx) => {
    const issue = (msg: string) => ctx.addIssue({ code: 'custom', message: msg })
    const homeConsole = s.widgets?.find((w) => w.type === 'home-console' && w.id === 'home_console')
    if (s.automation && homeConsole) issue('共建家使用自身的能力与技能存档')
    const keys = new Set<string>()
    for (const [i, w] of (s.widgets ?? []).entries()) {
      try {
        if (keys.has(w.id)) throw Error('控件标识重复')
        keys.add(w.id)
        const config = widgetConfig(w, s.widgets)
        if (
          w.type === SIMREADY_WIDGET &&
          (w.shared ||
            (!w.asset?.startsWith('asset://local/') &&
              w.asset !== (config as { source: string }).source))
        )
          throw Error('SimReady 控件与来源 URI 不匹配')
      } catch (error) {
        ctx.addIssue({
          code: 'custom',
          path: ['widgets', i],
          message: error instanceof Error ? error.message : '控件配置无效',
        })
      }
    }
    if (s.capabilityState) {
      const config = homeConsole?.config
      const archive = capabilityArchive.safeParse(
        s.automation?.capabilities ??
          (config && typeof config === 'object' && 'capabilities' in config
            ? config.capabilities
            : undefined),
      )
      if (!validateState(archive.data, s.capabilityState)) issue('本地计算状态缺少有效的绑定或制品证据')
    }
    for (const row of s.ecs ?? [])
      if (!keys.has(row.id.split('/')[0])) issue('找不到交互实体对应的控件 ' + row.id)
    const { measure, currency, monthlyIncome } = s.meta
    if (measure) {
      if (currency !== undefined || monthlyIncome !== undefined)
        issue('自定义度量请在 measure 中指定单位和参照值')
      if ((measure.reference === undefined) !== (measure.income === undefined))
        issue('参照值和名称需要同时指定')
    } else if (currency !== 'CNY' || monthlyIncome === undefined) issue('账本需要币种和收入')
    if (s.tasks.length + s.ledger.length > 16) issue('桌面最多容纳 16 件账目和待办，请减少条目')
    for (const items of [s.ledger, s.tasks])
      if (new Set(items.map((i) => i.id)).size !== items.length) issue('条目标识重复')
    if (s.portals.length === 1 || s.portals.some((p) => !s.ledger.some((l) => l.id === p.ledgerId)))
      issue('请提供两个引用有效账目的未来，或留空')
  })
export type WidgetSpec = z.infer<typeof widget>
export function widgetConfig(w: WidgetSpec, widgets: readonly WidgetSpec[] = []) {
  const codec = plugins.widgetCodec(w.type)
  if (!codec) throw Error('未知控件 ' + w.type)
  const input = w.config === undefined ? {} : structuredClone(w.config)
  if (w.shared) {
    const { from, field } = w.shared
    const source = widgets.find((item) => item.id === from)
    const data = source?.config
    if (
      !source ||
      source.shared ||
      source.type !== w.type ||
      !data ||
      typeof data !== 'object' ||
      Array.isArray(data) ||
      !Object.hasOwn(data, field) ||
      typeof data[field] !== 'string' ||
      !input ||
      typeof input !== 'object' ||
      Array.isArray(input) ||
      Object.hasOwn(input, field)
    )
      throw Error('共享字段需要引用同类控件的独立字符串资源')
    input[field] = data[field]
  }
  const config = codec.schema.parse(input)
  assertPlainData(config)
  return config
}
function widgetStates(spec: HabitatSpec) {
  const { widgets = [], ecs = [] } = spec
  const states: NonNullable<SceneScript['definition']['states']> = {}
  const projects = projectsOf(spec)
  if (projects)
    for (const [name, value] of Object.entries(projectReadings(projects)))
      states[name] = { value, min: value, max: value }
  for (const w of widgets) {
    if (w.articulation)
      for (const [name, value] of mechanicalReadings(w, spec.physicsState))
        states[name] = { value, min: value, max: value }
    const config = widgetConfig(w, widgets)
    for (const [key, read] of Object.entries(plugins.widgetCodec(w.type)!.bindings ?? {})) {
      const name = w.id + '_' + key
      if (name.length > 31 || Object.hasOwn(states, name)) throw Error('控件变量重名或过长 ' + name)
      const value = read(structuredClone(config))
      if (!Number.isFinite(value)) throw Error('控件变量必须是有限数值 ' + name)
      const domain = plugins.widgetCodec(w.type)?.bindingDomains?.[key]
      if (
        domain &&
        ('min' in domain ? value < domain.min || value > domain.max : !domain.includes(value))
      )
        throw Error('控件变量超出声明范围 ' + name)
      // Every action recompiles a single immutable revision. No independent
      // set-state command can smuggle a different value into the snapshot.
      states[name] = { value, min: value, max: value }
    }
  }
  for (const { id, container } of ecs) {
    if (!container) continue
    const name = id.replace('/', '_') + '_level'
    if (Object.hasOwn(states, name)) throw Error('交互变量重名 ' + name)
    const value = container.level
    states[name] = { value, min: value, max: value }
  }
  return states
}
// Domains describe reachable values, not the value in the current revision.
export function declaredRuleDomains(
  widgets: readonly Pick<WidgetSpec, 'id' | 'type' | 'articulation'>[] = [],
  ecs: SceneEntities = [],
  board?: HabitatSpec['board'],
): RuleDomains {
  const domains: Record<string, RuleDomain> = {}
  const add = (name: string, domain: RuleDomain) => {
    if (name.length > 31 || Object.hasOwn(domains, name) || Object.hasOwn(Object.prototype, name))
      throw Error('状态变量重名或过长 ' + name)
    domains[name] = domain
  }
  if (board)
    for (const name of Object.keys(projectReadings([])))
      add(
        name,
        Array.from({ length: board.cups.length + 1 }, (_, i) => i),
      )
  for (const widget of widgets) {
    if (widget.articulation)
      for (const [name, , domain] of mechanicalReadings(widget)) add(name, domain)
    const codec = plugins.widgetCodec(widget.type)
    for (const key of Object.keys(codec?.bindings ?? {})) {
      const domain = codec?.bindingDomains?.[key] ?? { min: -1e12, max: 1e12 }
      add(widget.id + '_' + key, domain)
    }
  }
  for (const row of ecs)
    if (row.container) add(row.id.replace('/', '_') + '_level', { min: 0, max: row.container.capacity })
  return domains
}
export function ruleDomains(spec: Pick<HabitatSpec, 'widgets' | 'ecs' | 'board'>): RuleDomains {
  return declaredRuleDomains(spec.widgets, spec.ecs, spec.board)
}
export type HabitatSpec = z.infer<typeof habitatSchema>
export type HabitatMeasure = NonNullable<HabitatSpec['meta']['measure']>
export const measureOf = (spec: HabitatSpec): HabitatMeasure =>
  spec.meta.measure ?? {
    unit: '¥',
    amount: '支出',
    budget: '预算',
    income: '收入',
    surplus: '结余',
    over: '超支',
    tasks: '待办',
  }
const reference = (meta: HabitatSpec['meta']) =>
  meta.measure?.reference ?? meta.monthlyIncome ?? meta.budget

export function describeHabitat() {
  return {
    // Describe the declaration authors supply. Capability archive validation
    // normalizes a package on read, which is not a JSON Schema output type.
    json: z.toJSONSchema(habitatSchema, { io: 'input' }),
    maxObjects: 16,
    dimensions: 'fixed point (0.01, CNY or measure.unit), metres, radians',
    cameras: plugins.lenses.list().map((x) => x.id),
    skins: plugins.worlds.list().map((x) => x.id),
    widgets: plugins.widgets.list().map((x) => x.id),
    actors: plugins.actors.list().map((x) => x.id),
    actions: ['basket', 'set done', 'move task'],
  }
}
export { desk } from '../spatial/desk'
export const widgetOnly = (spec: HabitatSpec) => !!spec.widgets?.length && !spec.ledger.length
export const fen = (n: number) => Math.round(n * 100)
export function widgetRule(w: WidgetSpec, widgets?: readonly WidgetSpec[]) {
  return plugins.widgetCodec(w.type)?.rule?.(widgetConfig(w, widgets))
}
export function parseHabitat(input: unknown): HabitatSpec {
  assertPlainData(input)
  const result = habitatSchema.safeParse(input)
  if (!result.success) {
    const a = result.error.issues[0]
    throw Error(['声明无效', a.path.join('.'), a.message].filter(Boolean).join(' · '))
  }
  const spec = result.data
  projectLevels(spec)
  checkMechanicalState(spec)
  const domains = ruleDomains(spec)
  assertEnvironmentBindings(spec.envBindings, Object.keys(widgetStates(spec)))
  for (const widget of spec.widgets ?? []) {
    const rule = widgetRule(widget, spec.widgets)
    if (rule) verifyRule(rule, domains)
  }
  for (const line of spec.character.lines)
    compileExpression(line.when, {
      total: units.total,
      budget: units.budget,
      count: units.count,
      income: units.total,
      items: units.items,
    })
  return spec
}
export function taskPlace(i: number, count = 4): [number, number] {
  const cols = count <= 4 ? 2 : 3
  return [
    +(0.27 + (i % cols) * 0.54).toFixed(4),
    +(-0.11 + (Math.floor(i / cols) % 2) * 0.52).toFixed(4),
  ]
}
/** A deterministic compiler. The table, desktop objects and offline player all consume
 * the same object identities, price in fen, completion field and absolute pose. */
export function compileHabitat(input: unknown): SceneScript {
  const spec = parseHabitat(input)
  const { meta, ledger, tasks, character, envBindings } = spec
  const states = widgetStates(spec)
  const catalogue: SceneScript['definition']['catalogue'] = [],
    changes: SceneScript['changes'] = []
  function add(
    key: string,
    name: string,
    position: [number, number],
    book: boolean,
    props: Partial<(typeof catalogue)[number]>,
  ) {
    const pose = { x: desk.x + position[0], z: desk.z + position[1], yaw: 0 }
    const h = book ? 0.056 : 0.032
    catalogue.push({
      key,
      name,
      parts: [
        {
          role: 'module',
          x: 0,
          z: 0,
          y: h / 2,
          w: book ? 0.32 : 0.26,
          d: book ? 0.39 : 0.17,
          h,
          color: book ? 0x285a60 : 0xa26632,
        },
      ],
      ...props,
    })
    changes.push({ op: 'add', key, pose })
    return 'i' + catalogue.length
  }
  if (meta.hardLimit !== undefined) {
    // Install after the objects are created so their instance ids remain contiguous.
    if (ledger.reduce((n, r) => n + (r.included ? fen(r.amount) : 0), 0) > fen(meta.hardLimit))
      throw Error('当前支出已超过硬上限')
  }
  ledger.forEach((r, i) => {
    const key = 'entry/' + r.id
    const id = add(key, r.name, [-1.26 + (i % 4) * 0.34, 0.46 - Math.floor(i / 4) * 0.2], false, {
      priceFen: fen(r.amount),
    })
    if (r.included) changes.push({ op: 'basket', id, include: true })
  })
  tasks.forEach((t, i) =>
    add('task/' + t.id, t.name, t.position ?? taskPlace(i, tasks.length), true, {
      fields: { done: Number(t.done), urgency: t.urgency },
      appearance: { shape: 'stack', activeField: 'done', activeColor: 0x839485 },
    }),
  )
  if (!catalogue.length)
    catalogue.push({
      key: 'empty',
      name: '空白桌面',
      parts: [{ role: 'platform', x: 0, y: 0.01, z: 0, w: 0.3, h: 0.02, d: 0.2, color: 0x75573a }],
    })
  if (meta.hardLimit !== undefined)
    changes.push({
      op: 'install',
      tool: {
        title: '支出硬上限',
        event: 'basket',
        action: 'deny',
        when: 'total > ' + meta.hardLimit,
        value: '0',
        unit: '',
        limit: 1,
        anchor: 'object',
        reason: '支出超过硬上限',
      },
    })
  return {
    version: 1,
    definition: {
      space: meta.id,
      room: {
        w: 6.4,
        d: 6,
        clearance: 0,
        obstacles: [],
        route: [],
        enclosure: { height: 3.45, windowWall: 'back', doorwayWall: 'none' },
      },
      catalogue,
      budgetFen: fen(meta.budget),
      uncertainty: 0,
      // Workspace v1 uses its fixed-point basket dimension for price,
      // total and budget. The declaration owns the single application unit.
      constants: { income: { value: reference(meta), unit: 'CNY' } },
      measurements: {
        done: { unit: 'scalar', min: 0, max: 1, integer: true },
        urgency: { unit: 'scalar', min: 1, max: 3, integer: true },
      },
      ...(Object.keys(states).length ? { states } : {}),
      characters: [
        {
          name: character.name,
          ...(character.role === undefined ? {} : { role: character.role }),
          greeting: character.greeting,
          lines: character.lines,
          id: 'host',
          modelKey: '/guide/lin.fgm',
          // Keep the same floor mark across costume changes. Front-opening
          // machinery is served from the aisle; tea from behind the counter.
          pose:
            character.pose ??
            (spec.board
              ? { x: desk.x - 0.68, z: desk.z - 0.57, yaw: 2.93 }
              : spec.widgets?.some(hasMechanism)
                ? { x: desk.x - 1.15, z: desk.z + 0.42, yaw: 2.07 }
                : { x: 1.37, z: 1.45, yaw: 2.73 }),
          canWalk: false,
        },
      ],
      environmentBindings: envBindings,
    },
    changes,
  }
}
export function habitatProject(input: unknown): Project {
  const habitat = parseHabitat(input)
  return {
    kind: 'script',
    plan: { title: habitat.meta.title, habitat },
    script: compileHabitat(habitat),
  }
}
/** The workspace is authoritative. Do not increment a second balance or mutate the source. */
export function habitatFacts(spec: HabitatSpec, w: World, totalFen: number) {
  const pending = spec.tasks.filter((t) => {
    const row = w.layout.objects.find((o) => o.key === 'task/' + t.id)
    if (!row) throw Error('找不到任务 ' + t.id)
    if (spec.board && !!row.fields.done !== t.done) throw Error('请通过项目看板同步更新任务和水位')
    return !row.fields.done
  }).length
  const totalTasks = spec.tasks.length,
    income = reference(spec.meta)
  const facts = {
    spent: totalFen / 100,
    budget: w.budgetFen / 100,
    income,
    surplus: (fen(income) - totalFen) / 100,
    pending,
    completed: totalTasks - pending,
    totalTasks,
    over: Math.max(0, totalFen - w.budgetFen) / 100,
  }
  return {
    facts: { ...facts, ...w.states } as typeof facts & Record<string, number>,
    environment: evaluateEnvironment(spec.envBindings, facts, w.states),
  }
}
const distance = compileExpression(distanceFormula('straight'))
export function readHabitat(app: ApplicationView) {
  const p = app.project
  if (p.kind !== 'script' || !p.plan.habitat) throw Error('请打开有效的活体应用')
  const spec = structuredClone(p.plan.habitat),
    w = app.state,
    projection = app.view()
  const object = (key: string) => {
    const o = w.layout.objects.find((o) => o.key === key)
    if (!o) throw Error('缺少声明的物件 ' + key)
    return o
  }
  const { facts, environment } = habitatFacts(spec, w, projection.totalFen)
  const ledger = spec.ledger.map((row) => {
    const o = object('entry/' + row.id)
    row.included = w.basket.some((l) => l.id === o.id)
    return { ...row, instance: o.id }
  })
  const tasks = spec.tasks.map((t, i) => {
    const o = object('task/' + t.id),
      at = taskPlace(i, spec.tasks.length)
    t.done = !!o.fields.done
    const x = +(o.pose.x - desk.x).toFixed(5),
      z = +(o.pose.z - desk.z).toFixed(5)
    if (t.position || x !== at[0] || z !== at[1]) t.position = [x, z]
    return { ...t, instance: o.id, x, z }
  })
  const projects = projectsOf(spec)
  const links = projects
    ? []
    : tasks.flatMap((a, i) =>
        a.done
          ? []
          : tasks
              .slice(i + 1)
              .filter(
                (b) =>
                  !b.done &&
                  a.tags.some((tag) => b.tags.includes(tag)) &&
                  distance.evaluate({ xA: a.x, zA: a.z, xB: b.x, zB: b.z }) <= 0.56,
              )
              .map((b) => [a.id, b.id]),
      )
  const focus = ledger.find((l) => l.id === spec.portals[0]?.ledgerId) ?? ledger.at(-1)
  const values: Record<string, string | number> = {
    ...facts,
    fruitCount: environment.fruitCount,
    focus: focus?.name ?? '当前条目',
    unit: measureOf(spec).unit,
    suggestion: focus?.included ? '可先取下「' + focus.name + '」。' : '可以再看看已计入的条目。',
    weather: environment.weather ? '雨停了，窗外有阳光。' : '窗外还在下雨。',
    harvest: environment.fruitCount ? '树上亮起了 ' + environment.fruitCount + ' 颗柿子。' : '',
  }
  const guide = app.characters[0]
  let line: string = guide.currentLine.replace(/\{(\w+)\}/g, (token, k) =>
    Object.hasOwn(values, k) ? String(values[k]) : token,
  )
  // A widget can speak for this revision without writing into the character
  // script. No stale line survives undo, disablement or a portal switch.
  for (const item of spec.widgets ?? []) {
    if (!plugins.widgets.get(item.type)?.guide) continue
    try {
      const note: unknown = plugins.widgets.invoke(
        item.type,
        (widget) => widget.guide?.(widgetConfig(item, spec.widgets), { ...facts }),
        'guide',
      )
      if (typeof note === 'string' && note.trim() && note.length <= 120) {
        line = note
        break
      }
    } catch {
      // The registry records faults. Other widgets and the host can still speak.
    }
  }
  if (projects) line = projectLine(projects)
  return {
    spec,
    projects,
    ledger,
    tasks,
    links,
    focus,
    guide,
    line,
    facts,
    environment,
    projection,
    characters: w.characters ?? [],
  }
}
export type HabitatView = ReturnType<typeof readHabitat>

/** Keep one human-readable line per data row instead of minifying the whole file. */
export function habitatSource(input: unknown, compact = false) {
  const s = parseHabitat(input)
  separateModels(s, compact)
  const block = (key: string, rows: unknown[]) =>
    '  "' + key + '": [\n' + rows.map((r) => '    ' + JSON.stringify(r)).join(',\n') + '\n  ]'
  // One level of properties per line keeps camera, skin and budget
  // individually editable. Rows inside character.lines remain legible.
  const struct = (key: string, value: object) =>
    '  "' +
    key +
    '": {\n' +
    Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) =>
        Array.isArray(v)
          ? block(k, v).replace(/^/gm, '  ')
          : '    ' + JSON.stringify(k) + ': ' + JSON.stringify(v),
      )
      .join(',\n') +
    '\n  }'
  return (
    '{\n' +
    [
      struct('meta', s.meta),
      block('ledger', s.ledger),
      ...(s.board ? [struct('board', s.board)] : []),
      block('tasks', s.tasks),
      struct('character', s.character),
      ...(s.widgets ? [block('widgets', s.widgets)] : []),
      ...(s.ecs ? [block('ecs', s.ecs)] : []),
      block('envBindings', s.envBindings),
      block('portals', s.portals),
    ].join(',\n') +
    '\n}'
  )
}
