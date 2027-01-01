import { z } from 'zod'
import type { Disposable, Extensions, FormaPlugin, PluginHost, PluginManifest, Port } from './types'

const label = z.string().trim().min(1).max(120)
export const extensionId = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/)
export const manifestSchema = z.strictObject({
  id: extensionId,
  apiVersion: z.literal(1),
  version: z.string().regex(/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/),
  title: label,
  description: z.string().trim().min(1).max(1000),
})
const callable = z.custom<(...args: never[]) => unknown>(
  (value) => typeof value === 'function',
  'Expected a function',
)
const common = z.looseObject({ id: extensionId, title: label })
const mountable = common.extend({
  mount: callable,
  resources: z
    .array(z.string().regex(/^\/(?:habitat|objects|plugins)\/(?!.*\.\.)[\w./-]+$/))
    .optional(),
})
const gain = z.number().min(0).max(1)
const point = z.tuple([z.number(), z.number(), z.number()])
const walkBounds = z
  .tuple([z.number(), z.number(), z.number(), z.number()])
  .refine(([left, right, back, front]) => left < right && back < front)
export const componentPrograms = z
  .array(
    z.strictObject({
      recipe: z.strictObject({
        source: z.string().min(1).max(49152),
        cases: z
          .array(
            z.strictObject({
              input: z.array(z.int32()).min(1).max(256),
              expected: z.union([z.int32(), z.literal('infeasible'), z.literal('invalid_input')]),
            }),
          )
          .min(2)
          .max(32),
      }),
      id: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
      title: label,
      verbs: z.array(label).min(1).max(12),
      example: label,
      part: extensionId,
      parameter: label,
      action: extensionId,
      stateKey: label,
      reads: z
        .array(
          z.strictObject({
            part: extensionId.optional(),
            fields: z.array(label).min(1).max(25),
            label,
          }),
        )
        .min(1)
        .max(8),
      signal: z.strictObject({ target: extensionId, field: label }),
      objective: label,
      constraint: z.strictObject({
        label,
        aliases: z.array(label).min(1).max(12),
        minimum: z.int().min(0).max(100),
      }),
      measure: callable,
    }),
  )
  .max(8)

const contracts = {
  affordances: common.extend({
    world: extensionId,
    install: callable,
    resources: mountable.shape.resources,
  }),
  navigation: common.extend({ create: callable }),
  physics: common.extend({
    tier: z.enum(['kinematic', 'browser-rigid', 'simulation-bridge']).optional(),
    create: callable,
  }),
  lenses: common.extend({
    mode: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    barrel: z.number().min(-0.25).max(0.25),
    finish: z.enum(['cinema', 'film', 'natural', 'glamour']).optional(),
  }),
  actors: mountable
    .extend({
      legacyAssets: z.boolean().optional(),
      selectionOnly: z.boolean().optional(),
      fallback: z.array(extensionId).max(8).optional(),
      file: z
        .strictObject({
          accept: label,
          resource: z.string().startsWith('/plugins/'),
          privateImport: z
            .strictObject({
              accept: z.string().regex(/^\.[a-z0-9]+$/),
              label,
              guidance: callable.optional(),
              validate: callable,
            })
            .optional(),
          validate: callable,
        })
        .optional(),
    })
    .refine((a) => !a.file || a.resources?.includes(a.file.resource), 'Undeclared actor file resource'),
  worlds: mountable
    .extend({
      inventory: callable.optional(),
      scale: z.enum(['desk', 'room', 'world']),
      furnishing: z
        .strictObject({
          kind: z.enum(['desk', 'room']),
          lightmap: extensionId.optional(),
          environment: z.string().startsWith('/plugins/').optional(),
        })
        .optional(),
      navigation: z
        .strictObject({
          bird: z.strictObject({ eye: point, target: point }),
          walk: z.strictObject({ eye: point, target: point }).optional(),
          groundHeight: callable.optional(),
          pedestrian: callable.optional(),
          bounds: walkBounds,
          paths: z.array(walkBounds).max(32).optional(),
        })
        .optional(),
      exposure: z.number().positive().optional(),
      reflection: z.number().nonnegative().optional(),
      audio: z
        .strictObject({
          rain: gain,
          birds: gain,
          wind: gain,
          air: gain,
        })
        .optional(),
    })
    .refine(
      (world) =>
        !world.furnishing?.environment || world.resources?.includes(world.furnishing.environment),
      'Undeclared world environment resource',
    ),
  widgets: mountable.extend({
    initialMaterials: callable.optional(),
    requires: z
      .array(z.strictObject({ port: extensionId, id: extensionId }))
      .max(32)
      .optional(),
    schema: z.custom<z.ZodType>((value) => value instanceof z.ZodType),
    render2d: callable.optional(),
    inspector: callable.optional(),
    editor: callable.optional(),
    describe: callable.optional(),
    assembly: z.strictObject({ read: callable, edit: callable }).optional(),
    programs: componentPrograms.optional(),
    programsFor: callable.optional(),
    parameters: z
      .array(
        z.intersection(
          z.object({ key: z.string().regex(/^[a-z][a-zA-Z0-9_]{0,39}$/), label }),
          z.discriminatedUnion('kind', [
            z.object({
              kind: z.literal('range'),
              min: z.number(),
              max: z.number(),
              step: z.number().positive(),
              unit: label,
            }),
            z.object({ kind: z.literal('choice'), options: z.record(extensionId, label) }),
            z.object({ kind: z.literal('switch') }),
          ]),
        ),
      )
      .max(24)
      .optional(),
    hint: label.optional(),
    summary: callable.optional(),
    guide: callable.optional(),
    actions: z.record(extensionId, callable).optional(),
    bindings: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*$/), callable).optional(),
    rule: callable.optional(),
    bindingDomains: z
      .record(
        z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*$/),
        z.union([
          z.array(z.number()).min(2).max(32),
          z.strictObject({ min: z.number(), max: z.number() }).refine((d) => d.min < d.max),
        ]),
      )
      .optional(),
  }),
  importers: common.extend({
    accept: callable,
    infer: callable,
    shape: callable,
    review: callable.optional(),
  }),
  models: common.extend({
    mode: z.enum(['offline', 'device', 'remote']),
    plan: callable,
    settings: z
      .array(
        z.strictObject({
          key: label,
          title: label,
          secret: z.boolean().optional(),
          placeholder: z.string().optional(),
        }),
      )
      .optional(),
  }),
}
export type PluginError = {
  pluginId: string
  phase: string
  message: string
  port?: Port
  extensionId?: string
}
type Report = (phase: string, error: unknown, port?: Port, extensionId?: string) => void
type Feature = { port: Port; id: string; title: string; scale?: string; resources?: readonly string[] }
type WidgetCodec = Pick<Extensions['widgets'], 'schema' | 'bindings' | 'bindingDomains' | 'rule'>
type Installed = {
  codecs?: Map<string, WidgetCodec>
  manifest: PluginManifest
  plugin: FormaPlugin
  builtin: boolean
  features: Feature[]
  phase: 'registering' | 'enabled' | 'disposing' | 'disabled'
  lifetime?: Lifetime
}

/** Each registration and mount has exactly one owner. Detach before calling
 * user code, so even a reentrant or throwing disposer is called at most once. */
class Lifetime implements Disposable {
  readonly controller = new AbortController()
  private readonly pending = new Set<() => void>()
  private readonly report: Report
  constructor(report: Report) {
    this.report = report
  }
  track(cleanup: () => void): Disposable {
    const dispose = () => {
      if (!this.pending.delete(dispose)) return
      try {
        const result: unknown = cleanup()
        if (result instanceof Promise) {
          this.report('dispose', Error('dispose must be synchronous'))
          void result.catch((error) => this.report('dispose', error))
        }
      } catch (error) {
        this.report('dispose', error)
      }
    }
    this.pending.add(dispose)
    if (this.controller.signal.aborted) dispose()
    return { dispose }
  }
  dispose() {
    if (this.controller.signal.aborted) return
    this.controller.abort()
    for (const dispose of [...this.pending].reverse()) dispose()
  }
}

export type Mount<T> = Disposable & {
  readonly active: boolean
  call<R>(operation: string, apply: (instance: T) => R): R | undefined
}
type Registration<T> = { definition: T; lifetime: Lifetime; report: Report }

/** Data-producing operations fail closed and preserve their errors for the
 * editor. A failed visual instance is detached without ending its siblings. */
const contribute = Symbol('register')
class ExtensionPort<P extends Port> {
  private readonly entries = new Map<string, Registration<Extensions[P]>>()
  readonly name: P
  constructor(name: P) {
    this.name = name
  }
  get(id: string) {
    return this.entries.get(id)?.definition
  }
  list() {
    return [...this.entries.values()].map((x) => x.definition)
  }
  private require(id: string) {
    const entry = this.entries.get(id)
    if (!entry) throw Error('Unavailable ' + this.name + ' extension: ' + id)
    return entry
  }
  invoke<R>(id: string, fn: (definition: Extensions[P]) => R, phase: string): R {
    const entry = this.require(id)
    try {
      return fn(entry.definition)
    } catch (error) {
      entry.report(phase, error)
      throw error
    }
  }
  async run<R>(
    id: string,
    fn: (definition: Extensions[P], signal: AbortSignal) => Promise<R> | R,
  ): Promise<R> {
    const entry = this.require(id),
      signal = entry.lifetime.controller.signal
    try {
      const result = await fn(entry.definition, signal)
      signal.throwIfAborted()
      return result
    } catch (error) {
      if (!signal.aborted) entry.report(this.name === 'models' ? 'plan' : 'run', error)
      throw error
    }
  }
  mount<T extends Disposable>(
    id: string,
    create: (definition: Extensions[P], signal: AbortSignal) => T,
    detach: () => void = () => {},
  ): Mount<T> | undefined {
    const entry = this.entries.get(id)
    if (!entry) {
      detach()
      return
    }
    const scope = new Lifetime(entry.report)
    const handle = entry.lifetime.track(() => scope.dispose())
    scope.track(detach)
    try {
      const instance = create(entry.definition, scope.controller.signal)
      if (instance instanceof Promise) {
        void instance.then((value) => value?.dispose?.()).catch((error) => entry.report('mount', error))
        throw Error('mount must be synchronous')
      }
      if (!instance || typeof instance.dispose !== 'function') throw Error('Missing instance.dispose()')
      scope.track(() => instance.dispose())
      return {
        get active() {
          return !scope.controller.signal.aborted
        },
        dispose: handle.dispose,
        call(operation, fn) {
          if (scope.controller.signal.aborted) return
          try {
            const result = fn(instance)
            if (result instanceof Promise) {
              void result.catch((error) => entry.report(operation, error))
              throw Error(operation + ' must be synchronous')
            }
            return result
          } catch (error) {
            entry.report(operation, error)
            handle.dispose()
          }
        },
      }
    } catch (error) {
      entry.report('mount', error)
      handle.dispose()
      return
    }
  }
  [contribute](value: Extensions[P], owner: Lifetime, report: Report, features: Feature[]) {
    const parsed = contracts[this.name].parse(value)
    const { id, title } = parsed
    if (this.entries.has(id)) throw Error('Duplicate ' + this.name + ' extension: ' + id)
    const fail: Report = (phase, error) => report(phase, error, this.name, id)
    const lifetime = new Lifetime(fail)
    const definition = parsed as unknown as Extensions[P]
    Object.freeze(definition)
    this.entries.set(id, { definition, lifetime, report: fail })
    const feature: Feature = {
      port: this.name,
      id,
      title,
      ...('resources' in value && value.resources
        ? { resources: Object.freeze([...value.resources]) }
        : {}),
      ...(this.name === 'worlds' ? { scale: (value as Extensions['worlds']).scale } : {}),
    }
    features.push(feature)
    return owner.track(() => {
      this.entries.delete(id)
      lifetime.dispose()
      const at = features.indexOf(feature)
      if (at >= 0) features.splice(at, 1)
    })
  }
}

function pluginMessage(error: unknown) {
  try {
    return error instanceof Error ? error.message : String(error)
  } catch {
    return 'Plugin threw an unreadable error'
  }
}

export class PluginRegistry implements Disposable {
  readonly affordances = new ExtensionPort('affordances')
  readonly widgets = new ExtensionPort('widgets')
  readonly worlds = new ExtensionPort('worlds')
  readonly importers = new ExtensionPort('importers')
  readonly models = new ExtensionPort('models')
  readonly lenses = new ExtensionPort('lenses')
  readonly actors = new ExtensionPort('actors')
  readonly physics = new ExtensionPort('physics')
  readonly navigation = new ExtensionPort('navigation')
  private readonly installed = new Map<string, Installed>()
  private readonly failures: PluginError[] = []
  get errors(): readonly PluginError[] {
    return this.failures.slice()
  }
  private reporter(pluginId: string): Report {
    return (phase, error, port, extensionId) => {
      this.failures.push({
        pluginId,
        phase,
        message: pluginMessage(error),
        port,
        extensionId,
      })
    }
  }
  list() {
    return [...this.installed.values()].map(({ manifest, phase, builtin, features }) => ({
      ...manifest,
      enabled: phase === 'enabled',
      builtin,
      extensions: features.map((f) => ({ ...f })),
    }))
  }
  resources() {
    // Include hot-disabled plugins because an offline player can enable them.
    return [
      ...new Set(
        [...this.installed.values()].flatMap((x) => x.features.flatMap((f) => f.resources ?? [])),
      ),
    ]
  }
  // Disabled modules keep only the pure declaration codecs needed to edit,
  // undo and export their saved documents. Uninstall removes these as well.
  knows(port: Port, id: string) {
    if (this[port].get(id)) return true
    return [...this.installed.values()].some(
      (x) => x.phase === 'disabled' && x.features.some((f) => f.port === port && f.id === id),
    )
  }
  widgetCodec(id: string): WidgetCodec | undefined {
    const live = this.widgets.get(id)
    if (live) return live
    for (const record of this.installed.values()) {
      const codec = record.codecs?.get(id)
      if (codec) return codec
    }
  }
  install(plugin: FormaPlugin, options: { builtin?: boolean } = {}): boolean {
    let id = 'unknown'
    try {
      const { register, ...rest } = plugin
      if (typeof rest.id === 'string') id = rest.id
      const manifest = manifestSchema.parse(rest)
      if (typeof register !== 'function') throw Error('Missing register(host)')
      if (this.installed.has(id)) throw Error('Duplicate plugin: ' + id)
      this.installed.set(id, {
        plugin,
        manifest,
        builtin: !!options.builtin,
        phase: 'disabled',
        features: [],
      })
      if (this.enable(id)) return true
      this.installed.delete(id)
      return false
    } catch (error) {
      this.reporter(id)('register', error)
      return false
    }
  }
  enable(id: string): boolean {
    const item = this.installed.get(id)
    if (!item || item.phase !== 'disabled') return false
    item.phase = 'registering'
    const report = this.reporter(id),
      lifetime = new Lifetime(report),
      features: Feature[] = []
    const bind = <P extends Port>(port: ExtensionPort<P>) => ({
      register: (value: Extensions[P]) => {
        if (item.phase !== 'registering' || lifetime.controller.signal.aborted)
          throw Error('Registration is closed')
        for (const other of this.installed.values())
          if (
            other !== item &&
            other.phase === 'disabled' &&
            other.features.some((f) => f.port === port.name && f.id === value.id)
          )
            throw Error('Extension id reserved by a disabled plugin: ' + value.id)
        return port[contribute](value, lifetime, report, features)
      },
    })
    try {
      const host: PluginHost = {
        affordances: bind(this.affordances),
        widgets: bind(this.widgets) as PluginHost['widgets'],
        worlds: bind(this.worlds),
        importers: bind(this.importers),
        models: bind(this.models),
        lenses: bind(this.lenses),
        actors: bind(this.actors),
        physics: bind(this.physics),
        navigation: bind(this.navigation),
      }
      const cleanup: unknown = item.plugin.register(host)
      if (cleanup instanceof Promise) {
        void cleanup
          .then((value) => {
            if (typeof value === 'function') return value()
          })
          .catch((error) => report('register', error))
        throw Error('register must be synchronous')
      }
      if (cleanup !== undefined) {
        if (typeof cleanup !== 'function')
          throw Error('register must return a cleanup function or void')
        lifetime.track(() => cleanup())
      }
      item.codecs = undefined
      item.lifetime = lifetime
      item.features = features
      item.phase = 'enabled'
      return true
    } catch (error) {
      report('register', error)
      lifetime.dispose()
      item.phase = 'disabled'
      return false
    }
  }
  disable(id: string): boolean {
    const item = this.installed.get(id)
    if (!item || item.phase !== 'enabled') return false
    item.phase = 'disposing'
    item.codecs = new Map()
    for (const feature of item.features) {
      if (feature.port !== 'widgets') continue
      const { schema, bindings, bindingDomains, rule } = this.widgets.get(feature.id)!
      item.codecs.set(feature.id, { schema, bindings, bindingDomains, rule })
    }
    item.features = item.features.slice()
    item.lifetime?.dispose()
    item.lifetime = undefined
    item.phase = 'disabled'
    return true
  }
  uninstall(id: string): boolean {
    this.disable(id)
    return this.installed.get(id)?.phase === 'disabled' && this.installed.delete(id)
  }
  dispose() {
    for (const id of [...this.installed.keys()].reverse()) this.uninstall(id)
  }
}
