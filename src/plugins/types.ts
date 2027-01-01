import type { ComputeRequest, ComputeResult } from '../world-capabilities/contract'
import type * as THREE from 'three'
import type { ActorAppearance, ActorLook } from '../composer/appearance'
import type { AffordanceRegistry } from '../world-query/executor'
import type { WidgetDescription } from '../world-query/components'
import type { SceneEntity } from '../world-query/schema'
import type { ZodType } from 'zod'
import type { HabitatMeasure, HabitatSpec, HabitatView } from '../composer/habitat'
import type { TableInferenceOptions } from '../composer/table-inference'
import type { Comparison, RuleDomains } from '../composer/behavior'
import type { EnvironmentFrame } from '../spatial/environment'
import type { Rest } from '../spatial/desktop-items'
import type { WorldCast } from '../spatial/world-figure'
import type { FigureDaylight } from '../spatial/figure-daylight'
import type {
  LocalPhysicsProvider,
  PhysicsProvider,
  PhysicsObject,
  PhysicsObservation,
} from '../physics/types'

export type PluginManifest = Readonly<{
  id: string
  apiVersion: 1
  version: string
  title: string
  description: string
}>
export type Disposable = { dispose(): void }
export type FormaPlugin = PluginManifest & { register(host: PluginHost): (() => void) | void }
type Extension = { id: string; title: string }
type ResourceOwner = { resources?: readonly string[] }
type Desk = Readonly<{ x: number; z: number; top: number }>
export type MountContext = {
  root: THREE.Group
  desk: Desk
  request(): void
  signal: AbortSignal
}
export type WidgetContext = MountContext & {
  id: string
  title: string
  finish?: { modern: boolean; scans?: { walnut: ImageBitmap; linen: ImageBitmap } }
  dispatch(action: string): boolean | void
  /** Invalidate shadows only when async geometry or a caster pose changes. */
  geometryChanged?(): void
  error?(message: string): void
}
export type WidgetPanelContext = Omit<WidgetContext, 'root'> & { root: HTMLElement }
export type WidgetState<T = unknown> = {
  config: T
  view: HabitatView
  frame?: EnvironmentFrame
  poses?: Map<string, Rest>
}
export type Instance<S> = Disposable & { update(state: S): void }
export type WidgetInstance<T = unknown> = Instance<WidgetState<T>> & {
  pick?(ray: THREE.Raycaster): string | undefined
  /** Optional presentation controls. Persistent changes still go through the host. */
  articulate?(object: PhysicsObject, observation: PhysicsObservation): void
  parts?(): readonly string[]
  pickPart?(ray: THREE.Raycaster): { name: string; distance: number } | undefined
  inspectParts?(open: boolean, part?: string): void
  diagnostics?(): unknown
}
export type WidgetSelection<T> = { id: string; config: T } | undefined
/** Optional, data-only editing contract. The editor never owns the geometry,
 * the running timer, or a mutable reference to the persisted declaration. */
export type AssemblyEdit = { progress?: number; values?: Record<string, number> }
export type AssemblyPlan = {
  progress: number
  steps: { id: string; title: string }[]
  parameters: Extract<WidgetParameter, { kind: 'range' }>[]
  values: Record<string, number>
}
export type AssemblyEditor<T> = {
  read(config: T): AssemblyPlan
  edit(config: T, change: AssemblyEdit): T
}
/** Publish candidate measurements for one scalar actuator. The adapter
 * receives only approved fields. It cannot pick, persist or apply the result. */
export type ComponentProgram = {
  recipe: Pick<import('../world-capabilities/parametric-package').ActionRecipe, 'source' | 'cases'>
  id: string
  title: string
  verbs: string[]
  example: string
  part: string
  parameter: string
  action: string
  stateKey: string
  reads: { part?: string; fields: string[]; label: string }[]
  signal: { target: string; field: string }
  objective: string
  constraint: { label: string; aliases: string[]; minimum: number }
  measure(facts: Record<string, Record<string, number | boolean | string>>): {
    active: boolean
    fallback: number
    candidates: { value: number; score: number; retained: number }[]
  }
}
/** A small control surface for published scalar fields. Changes still run
 * through the owning widget schema and a single Workspace transaction. */
export type WidgetParameter = { key: string; label: string } & (
  | { kind: 'range'; min: number; max: number; step: number; unit: string }
  | { kind: 'choice'; options: Record<string, string> }
  | { kind: 'switch' }
)
export type WidgetEditorContext<T> = {
  root: HTMLElement
  signal: AbortSignal
  /** Labels only. An editor does not need a copy of the ledger to plan a binding. */
  measure?(): HabitatMeasure
  /** Adopt exactly one validated edit. null removes the selected instance. */
  commit(config: T | null): void
  frame(): void
}
export type WidgetExtension<T = unknown> = Extension &
  ResourceOwner & {
    schema: ZodType<T>
    /** Optional deterministic material recipes needed by this initial instance. */
    initialMaterials?(config: T): readonly string[]
    /** Additional registered ports used during interaction, even if the
     * component is absent from the initial room (e.g. an earned item). */
    requires?: readonly { port: Port; id: string }[]
    /** A dedicated review surface can stage work before its first placement. */
    editor?(context: WidgetEditorContext<T>): Instance<WidgetSelection<T>>
    /** Optional page-local tools, separate from the saved widget state. */
    inspector?(context: {
      root: HTMLElement
      signal: AbortSignal
      frame(yaw: number, elevation: number, zoom: number): void
    }): Disposable
    hint?: string
    /** Only explicit semantic fields are eligible for object-level queries. */
    describe?(config: T): WidgetDescription
    assembly?: AssemblyEditor<T>
    programs?: readonly ComponentProgram[]
    /** A trusted S0 adapter may publish actions inferred from this instance's declared geometry. */
    programsFor?(config: T): readonly ComponentProgram[]
    parameters?: readonly WidgetParameter[]
    summary?(config: T, facts?: Readonly<HabitatView['facts']>): string
    /** Optional, read-only guide text for the current workspace projection. */
    guide?(config: T, facts: Readonly<HabitatView['facts']>): string | undefined
    mount(ctx: WidgetContext): WidgetInstance<T>
    render2d?(ctx: WidgetPanelContext): Instance<WidgetState<T>>
    actions?: Readonly<Record<string, (config: T, now: number) => T>>
    bindings?: Readonly<Record<string, (config: T) => number>>
    /** Optional public value ranges and the condition read by this instance. */
    bindingDomains?: RuleDomains
    rule?(config: T): Comparison | undefined
  }
export type WorldContext = MountContext & {
  softwareRenderer?: boolean
  view: HabitatView
  error?(message: string): void
  atmosphere?(sun: number, mist: number): void
  furnish(options: { modern: boolean; lightmap?: string }): {
    group: THREE.Group
    room: THREE.Group
    table: THREE.Group
    garden: THREE.Group
    balance: THREE.Group
  }
  lighting: {
    sun: THREE.DirectionalLight
    hemi: THREE.HemisphereLight
    fill: THREE.DirectionalLight
    lamp: THREE.PointLight
    sky: THREE.Color
    fog: THREE.Fog
  }
}
export type WorldFrame = {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  now: number
}
export type OutdoorSettings = {
  /** Optional tight light frustum while inspecting a desk-scale object. */
  deskShadows?: boolean
  /** Additional warm aerial scattering at low solar elevations (0–1). */
  haze?: number
  minutes: number
  breeze: boolean
  lightning: boolean
}
export type WorldInstance = Disposable & {
  /** Consume a detached revision on edits. Animation samples still flow through update. */
  sync?(view: HabitatView): void
  /** A finite effect or explicit user motion may request the next host paint. */
  advance?(now: number, camera: THREE.PerspectiveCamera, walking: boolean): boolean
  outdoor?(settings?: Partial<OutdoorSettings>): OutdoorSettings
  diagnostics?(): unknown
  update(
    frame: EnvironmentFrame,
    bound?: readonly (keyof EnvironmentFrame)[],
    signalColor?: number,
  ): void
  signalPosition?(): THREE.Vector3
  /** A world may handle taps on its own landmarks after the host's objects. */
  activate?(ray: THREE.Raycaster): boolean | 'signal'
  /** Replace the full scene submission. The host owns viewport, lens and scheduling. */
  render?(frame: WorldFrame): void
}
type WalkBounds = [minX: number, maxX: number, minZ: number, maxZ: number]
export type WorldNavigation = {
  bird: { eye: [number, number, number]; target: [number, number, number] }
  walk?: WorldNavigation['bird']
  groundHeight?(x: number, z: number): number
  pedestrian?(view: HabitatView): import('../navigation/types').NavigationProfile
  bounds: WalkBounds
  paths?: WalkBounds[]
}
export type WorldExtension = Extension &
  ResourceOwner & {
    /** Public, named fixtures. Independent of visual batching, pose sampling and LOD. */
    inventory?(view: HabitatView): SceneEntity[]
    scale: 'desk' | 'room' | 'world'
    /** Host furnishing resources needed by this world. Omitted preserves the
     * full legacy room, including both switchable interior lightmaps. */
    furnishing?: { kind: 'desk' | 'room'; lightmap?: string; environment?: string }
    navigation?: WorldNavigation
    seats?(): Promise<import('../motion/contracts').SeatDefinition[]>
    exposure?: number
    reflection?: number
    audio?: { air: number; rain: number; birds: number; wind: number }
    mount(ctx: WorldContext): WorldInstance
  }
/** A snapshot at the actor, never mutable scene lights or renderer state.
 * gain × exposureFactor is the global linear multiplier of the active resolve. */
export type ActorLighting = Readonly<{
  irradiance: readonly [number, number, number]
  weather: number
  rain: number
  portrait: boolean
  optical: boolean
  studio?: boolean
  gain: number
  exposureFactor: number
}>
export type ActorContext = Omit<MountContext, 'request'> & {
  /** A finite tick window for a newly loaded pose. No independent frame loop. */
  request(options?: { animate?: number; shadow?: boolean }): void
  /** Report the final capabilities of an asynchronously decoded model. */
  ready?(): void
  file?: File
  /** Local-only import. The public portable player uses stock assets. */
  privateFile?: boolean
  /** Reuse the host context. An actor never owns the animation loop or canvas. */
  renderer?: THREE.WebGLRenderer
  readonly lighting?: () => ActorLighting
  splatRig?: unknown
  splatLimit?: number
  camera: THREE.PerspectiveCamera
  assets: WorldCast['assets']
  daylight: FigureDaylight
  error(message: string): void
}
export type ActorMood = 'neutral' | 'happy' | 'concerned' | 'focused' | 'surprised'
/** Portable intent. Scene references and clocks are deliberately not part of the declaration. */
export type ActorCue = {
  id: string
  targetId?: string
  partName?: string
  intent: 'look' | 'point' | 'speak' | 'react' | 'manipulate'
  mood?: ActorMood
  line?: string
  durationMs?: number
}
/** A sample of the live object in world metres. A hand follows this transform,
 * including joint rebound. Neither the hand nor its callbacks write history. */
export type ActorGrip = {
  phase: 'reach' | 'grasp' | 'release'
  weight: number
  closure: number
  position: THREE.Vector3
  normal: THREE.Vector3
  approach: THREE.Vector3
  rotation: THREE.Quaternion
  kind: 'handle' | 'grasp' | 'carry'
  anchorId: string
  stance?: 'front' | 'rear'
  objectCenter: THREE.Vector3
  obstacle?: { center: THREE.Vector3; size: THREE.Vector3 }
  door?: { from: THREE.Vector3; to: THREE.Vector3; thickness: number }
}
export type ActorPerformance = ActorCue & {
  /** Same monotonic seconds as tick. Re-resolve on every tick, e.g. for a moving teapot. */
  startedAt: number
  target?: () => THREE.Vector3 | undefined
  grip?: () => ActorGrip | undefined
}
/** Editing intent only. Topology, skinning and material IDs stay inside the adapter. */
export type ActorCustomizationCapabilities = Readonly<{
  preview: boolean
  morphs: boolean
  garments: boolean
  colors: boolean
  presets: boolean
}>
type ActorOption = Readonly<{ id: string; label: string }>
export type ActorCustomizationDescriptor = Readonly<{
  capabilities: ActorCustomizationCapabilities
  /** Opt in to the original flat look. Other plugins edit adapterData[actor.id]. */
  portable?: boolean
  morphGroups?: readonly (ActorOption & {
    sliders: readonly (ActorOption & { min: number; max: number; step: number; default: number })[]
  })[]
  garmentSlots?: readonly (ActorOption & { default: string; options: readonly ActorOption[] })[]
  colors?: readonly {
    id: 'iris' | 'hair' | 'highlight' | 'skin' | 'lips'
    label: string
    options: readonly ActorOption[]
  }[]
  presets?: readonly (ActorOption & { value: ActorLook; sample?: string })[]
  palette?: readonly (ActorOption & { value: NonNullable<ActorLook['outfit']> })[]
  toggle?: { id: 'pistol'; label: string }
  /** Optional, finite gesture to check the fit without a room target. */
  fittingCue?: { label: string; cue: ActorCue }
  /** Short-lived expression previews use the existing stage performance clock. */
  expressions?: readonly { label: string; cue: ActorCue }[]
  /** Resolve effective defaults including implicit versus explicit presets. */
  resolve?(look: ActorLook): ActorLook
}>
/** Host-driven locomotion in the actor root's world frame. Undefined returns
 * the actor to its declared pose; it does not mutate the saved appearance. */
export type ActorTouch = { target: THREE.Vector3; weight: number }
export type ActorLocomotion = {
  position: [number, number, number]
  yaw: number
  walking: boolean
  touch?: ActorTouch
}
export type ActorInstance = Instance<HabitatView> &
  import('../motion/contracts').MotionActorExtension & {
    locomote?(pose: ActorLocomotion | undefined): void
    /** Current index tip in world metres. A missing sample never counts as contact. */
    fingertip?(): THREE.Vector3 | undefined
    /** Ephemeral, including while loading. Undefined returns to the last update. */
    previewAppearance?(draft: ActorAppearance | undefined): void
    /** Lock one fitted pose for multiple observation cameras. Undefined releases the lock. */
    reviewAppearance?(view?: string): { eye: THREE.Vector3; at: THREE.Vector3; fov: number } | undefined
    capabilities?(): ActorCustomizationCapabilities
    /** A support for a truncated model, measured in actor-local metres. */
    pedestal?(): Readonly<{ height: number; visible: boolean }> | undefined
    /** Change the existing support without starting an animation loop. */
    setPedestal?(visible: boolean): void
    /** Apply the current lighting sample. True means a cached image is stale. */
    syncLighting?(): boolean
    /** Replace the current performance, or synchronously return to rest on null. */
    perform?(cue: ActorPerformance | null): void
    canManipulate?(): boolean
    /** Async work that can request another paint. The host must wait for its
     * callback before declaring rest, without polling it in an rAF loop. */
    pendingFrame?(): boolean
    head?(): THREE.Vector3 | undefined
    /** World bounds for framing actors without a standard humanoid scale. */
    portraitBounds?(): THREE.Box3 | undefined
    /** An optional camera-relative light rig for the fitted actor. Owned and
     * disposed by the actor. The world lighting is unaffected. */
    portraitStudio?(): { background: THREE.Texture; lights: THREE.Group } | undefined
    pick?(ray: THREE.Raycaster): boolean
    speak?(seconds: number): void
    tick?(seconds: number): void
    /** Finite secondary motion on the shared frame clock, after pose solving. */
    secondary?(seconds: number, breeze: boolean): boolean
    diagnostics?(): unknown
  }
export type ActorExtension = Extension &
  ResourceOwner & {
    customize?: ActorCustomizationDescriptor
    /** Omitted keeps compatibility with extensions consuming legacy GNM data. */
    legacyAssets?: boolean
    /** Keep private stock assets out of legacy all-world packs unless selected. */
    selectionOnly?: boolean
    /** Optional registered actor IDs that this actor may mount as fallbacks. */
    fallback?: readonly string[]
    /** A user-selected file may replace one of this actor's declared portable assets. */
    file?: {
      accept: string
      resource: string
      /** Optional local-only format. It must never become a resource override. */
      privateImport?: {
        accept: string
        label: string
        guidance?(host: HTMLElement, signal: AbortSignal): Promise<void>
        validate(file: File, signal: AbortSignal): Promise<void>
      }
      /** Point-based actors return the checked count for the import budget. */
      validate(file: File, signal: AbortSignal, pointLimit?: number): Promise<void | number>
    }
    mount(ctx: ActorContext): ActorInstance
  }
export type LensExtension = Extension & {
  mode: 0 | 1 | 2
  barrel: number
  finish?: 'cinema' | 'film' | 'natural' | 'glamour'
}
export type ImportInput = { text: string; name?: string; mime?: string; bytes?: Uint8Array }
export type ImportReviewContext<T> = {
  root: HTMLElement
  signal: AbortSignal
  offline: boolean
  /** undefined withdraws the current preview, including while a file is being read. */
  preview(value: T | undefined): void
  error(message: string): void
}
export type ImportReview = Disposable & { file(file: File): void }
export type ImporterExtension<T = unknown> = Extension & {
  /** Optional interactive input. Only the host can adopt the resulting preview. */
  review?(context: ImportReviewContext<T>): ImportReview
  accept(input: ImportInput): boolean
  infer(input: ImportInput, options?: TableInferenceOptions): T
  shape(base: HabitatSpec, inference: T): unknown
}
export type ModelContext = {
  signal: AbortSignal
  /** A reviewed caller may supply a different JSON contract and output ceiling. */
  output?: Readonly<{ instruction: string; maxTokens: number }>
  device?: (prompt: string, signal: AbortSignal) => Promise<unknown>
  usage?: (value: { input: number; output: number }) => void
  /** Called immediately before an HTTP request is initiated. */
  requestStarted?: () => void
  /** Name returned by a provider, which may differ from the requested alias. */
  servedModel?: (name: string) => void
  settings?: Readonly<Record<string, string>>
}
export type ModelExtension = Extension & {
  mode: 'offline' | 'device' | 'remote'
  settings?: readonly { key: string; title: string; secret?: boolean; placeholder?: string }[]
  plan(prompt: string, context: ModelContext): unknown | Promise<unknown>
}
export type PhysicsExtension = Extension &
  (
    | { tier?: 'kinematic' | 'browser-rigid'; create(): LocalPhysicsProvider }
    | { tier: 'simulation-bridge'; create(): PhysicsProvider }
  )
export type AffordanceExtension = Extension &
  ResourceOwner & {
    world: string
    install(registry: AffordanceRegistry): void
  }

export type ComputeExtension = Extension & {
  run(request: ComputeRequest, signal: AbortSignal): Promise<ComputeResult>
}

export type Extensions = {
  affordances: AffordanceExtension
  widgets: WidgetExtension
  worlds: WorldExtension
  actors: ActorExtension
  importers: ImporterExtension
  models: ModelExtension
  lenses: LensExtension
  physics: PhysicsExtension
  navigation: import('../navigation/types').NavigationProvider
}
export type Port = keyof Extensions
export type PluginHost = {
  readonly [P in Exclude<Port, 'widgets' | 'importers'>]: {
    register(extension: Extensions[P]): Disposable
  }
} & {
  /** Present in the runtime. computeRegistration also adapts standalone API v1 hosts. */
  readonly compute?: { register(extension: ComputeExtension): Disposable }
  readonly widgets: { register<T>(extension: WidgetExtension<T>): Disposable }
  readonly importers: { register<T>(extension: ImporterExtension<T>): Disposable }
}
