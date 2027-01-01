import type { taskMotion, StageWorkTask, SurfaceFactory } from './task-motion'
import type { ActorAppearance } from '../composer/appearance'
import type { ActorSource } from './splat-package'
import * as THREE from 'three'
import { glowColors } from '../composer/behavior'
import { desk, widgetOnly, widgetConfig, type HabitatView, type WorldSkinId } from '../composer/habitat'
import { plugins } from '../plugins/catalog'
import { decodeProbeAsset } from '../spatial/probe-asset'
import { prepareFigures } from '../plugins/builtin-actors'
import type { Mount } from '../plugins/registry'
import type {
  ActorInstance,
  ActorContext,
  ActorLighting,
  WorldInstance,
  OutdoorSettings,
  WorldContext,
  WorldExtension,
} from '../plugins/types'
import { presence, riskCue } from './presence'
import { portraitCamera, type Framing } from './portrait'
import { widgetSurface } from './widget-surface'
import { readWorldResource } from '../composer/world-resources'
import { createWorldAssetLoader, decodeImage, loadImageBatch } from '../studio/world-assets'
import { createDeskInterior } from './desk-interior'
import { habitatLights, worldFurnishingPlan } from './stage-resources'
import { defaultCamera, displayScale, lensScale } from '../spatial/camera-profile'
import { demandView } from '../spatial/demand-view'
import { createWeather } from '../spatial/sky-weather'
import { RoomState, ease, type Drag } from './room-state'
import { pairedViews, paneAt, type Viewport } from '../spatial/viewports'
import { portalFrame } from './portal-frame'
import { installGestures } from './touch'
import { createNavigation, type NavigationMode, type InteriorPose } from './navigation'
import { interiorVisit } from './interior-visit'
import { assemblySchema, type AssemblyConfig } from '../composer/assembly'
import type { PhysicsCommand, PhysicsObservation, PhysicsState } from '../physics/types'
import type { Snapshot } from '../ecs/transfer'

type Hooks = {
  savePosture?: (posture?: import('../motion/state').Posture) => void
  frame: () => void
  actorReady?: (source: ActorSource | undefined, grip: boolean) => void
  mode: (value: NavigationMode) => void
  editingParts: () => boolean
  clockChanged?(from: number, to: number): void
  part: (id: string, name: string) => void
  signal: () => void
  attend: (id: string) => void
  widget: (id: string, action: string, pane?: number) => boolean
  owner: (pane?: number) => object
  error: (text: string) => void
  orient: (radians: number) => void
  drop: (key: string, point?: [number, number] | boolean) => void
  hover: (key?: string, mode?: 'focus' | 'peek', pane?: number) => void
  canEdit: () => boolean
  gestureOwner: () => () => boolean
  select: (index: number) => void
  transfer: (from: number, key: string) => boolean
  dragging: (to?: number) => void
}
function furnish(
  view: HabitatView,
  assets: DeskAssets | RoomAssets,
  modern: boolean,
  request: () => void,
  light?: THREE.Texture,
  deskOnly = false,
) {
  if (!deskOnly && !('masonry' in assets)) throw Error('Room furnishings unavailable')
  const roomAssets = assets as RoomAssets
  const interior = deskOnly
    ? createDeskInterior(assets, modern)
    : roomAssets.createInterior(view.projection.room, roomAssets, modern)
  const garden = deskOnly
      ? {
          group: new THREE.Group(),
          atlas: { size: 0, height: 0 },
          set(_weather: number) {},
          dispose() {},
        }
      : roomAssets.createCourtyard(modern, {
          surfaces: roomAssets.masonry,
          lighting: light ? (modern ? roomAssets.gallery : roomAssets.courtyard) : undefined,
        }),
    root = new THREE.Group()
  let currentAssets = assets
  function mountItems() {
    return plugins.widgets.mount(
      'desk-items',
      (widget, signal) =>
        widget.mount({
          id: 'desk',
          title: widget.title,
          root,
          signal,
          desk,
          request,
          dispatch() {},
          finish: {
            modern,
            scans: { walnut: currentAssets.deskMaps.walnut, linen: currentAssets.linen },
          },
        }),
      () => root.removeFromParent(),
    )
  }
  let items = mountItems()
  const { group, room, balance } = interior
  if (light && !deskOnly) {
    // The KTX alpha is contact AO. Reuse the lightmap sample for occlusion
    // instead of requesting another sampler or changing the draw graph.
    for (const { material } of (interior as ReturnType<RoomAssets['createInterior']>).surfaces) {
      material.lightMap = light
      material.lightMapIntensity = modern ? 2.45 : 5.8
      material.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <color_fragment>',
            `
          #include <color_fragment>
          float reflectance=dot(diffuseColor.rgb,vec3(.2126,.7152,.0722));
          diffuseColor.rgb=mix(vec3(reflectance),diffuseColor.rgb,.72);
        `,
          )
          .replace(
            '#include <aomap_fragment>',
            `
          #include <aomap_fragment>
          #ifdef USE_LIGHTMAP
            float contact = mix(0.09,1.0,lightMapTexel.a);
            reflectedLight.indirectDiffuse *= contact*vec3(.91,1.,1.095);
            reflectedLight.indirectSpecular *= contact;
          #endif
        `,
          )
      }
      material.customProgramCacheKey = () => 'forma-indirect-contact-1'
    }
  }
  group.add(garden.group, root)
  return {
    group,
    room,
    balance,
    table: interior.table,
    garden,
    get items() {
      return items
    },
    upgrade(full: DeskAssets) {
      const before = [
        currentAssets.oak,
        currentAssets.deskMaps.walnut,
        currentAssets.deskMaps.polish,
        currentAssets.deskMaps.grain,
        currentAssets.linen,
      ]
      const after = [
        full.oak,
        full.deskMaps.walnut,
        full.deskMaps.polish,
        full.deskMaps.grain,
        full.linen,
      ]
      const upgraded = new Set<THREE.Texture>()
      group.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
          for (const value of Object.values(material)) {
            if (!(value instanceof THREE.Texture)) continue
            const index = before.indexOf(value.image)
            if (index >= 0 && !upgraded.has(value)) {
              upgraded.add(value)
              // Immutable WebGL storage is allocated for the preview dimensions.
              // Release that allocation before uploading the full-resolution image.
              value.dispose()
              value.image = after[index]
              value.needsUpdate = true
            }
          }
        }
      })
      items?.dispose()
      currentAssets = full
      items = mountItems()
      if (!root.parent) group.add(root)
    },
    dispose() {
      garden.dispose()
      items?.dispose()
      interior.dispose()
    },
  }
}
const V = THREE.Vector3
const image = async (key: string) =>
  createImageBitmap(
    new Blob([(await readWorldResource(key)).slice()], {
      type: key.endsWith('.webp') ? 'image/webp' : 'image/jpeg',
    }),
    { colorSpaceConversion: 'none', premultiplyAlpha: 'none' },
  )
async function deskFinishes() {
  const [oak, walnut, polish, grain, linen] = await loadImageBatch([
    readWorldResource('/habitat/oak.webp').then((b) => decodeImage(b, 1280)),
    image('/habitat/walnut.webp'),
    image('/habitat/polish.webp'),
    image('/habitat/polish-normal.webp'),
    image('/habitat/linen.webp'),
  ])
  return {
    oak,
    deskMaps: { walnut, polish, grain },
    linen,
    dispose() {
      for (const bitmap of [oak, walnut, polish, grain, linen]) if ('close' in bitmap) bitmap.close()
    },
  }
}
async function deskPreview() {
  const atlas = await image('/habitat/desk-preview.webp')
  try {
    const [oak, walnut, polish, grain, linen] = await loadImageBatch(
      Array.from({ length: 5 }, (_, i) =>
        createImageBitmap(atlas, i * 64, 0, 64, 64, {
          colorSpaceConversion: 'none',
          premultiplyAlpha: 'none',
        }),
      ),
    )
    return {
      oak,
      deskMaps: { walnut, polish, grain },
      linen,
      dispose() {
        for (const bitmap of [oak, walnut, polish, grain, linen]) bitmap.close()
      },
    }
  } finally {
    atlas.close()
  }
}
type DeskAssets = Awaited<ReturnType<typeof deskFinishes>>
type RoomAssets = Awaited<ReturnType<typeof import('./stage-room').roomFinishes>>
const clamp = THREE.MathUtils.clamp
// Incident RGB at chest height. A baked image has no surface normals, so use
// diffuse sky/ground and broad averages of the two directional lights.
function incidentLight(
  lights: WorldContext['lighting'],
  origin: THREE.Vector3,
): ActorLighting['irradiance'] {
  const { sun, hemi, fill, lamp } = lights
  const rgb = new THREE.Color(0, 0, 0)
  if (hemi.visible) rgb.copy(hemi.color).lerp(hemi.groundColor, 0.22).multiplyScalar(hemi.intensity)
  const add = (light: THREE.Light, factor: number) => {
    if (!light.visible || light.intensity <= 0) return
    const weight = light.intensity * factor
    rgb.r += light.color.r * weight
    rgb.g += light.color.g * weight
    rgb.b += light.color.b * weight
  }
  add(sun, 0.55)
  add(fill, 0.72)
  if (lamp.visible && lamp.intensity > 0) {
    const d = lamp.position.distanceTo(origin.clone().setY(origin.y + 1.16))
    const fade = lamp.distance > 0 ? Math.max(0, 1 - (d / lamp.distance) ** 4) ** 2 : 1
    add(lamp, fade / Math.max(0.01, d ** lamp.decay))
  }
  return [rgb.r, rgb.g, rgb.b]
}
export async function mountHabitat(
  canvas: HTMLCanvasElement,
  hooks: Hooks,
  initialSkin?: WorldSkinId,
  initialActor?: string,
) {
  const loader = createWorldAssetLoader(async (path) => {
    switch (path) {
      case '/guide/lin.fgm':
        return (await import('../spatial/packed-geometry')).unpackGeometry(
          await readWorldResource('/habitat/lin.fgp'),
          'fgm',
        )
      case '/guide/lin.png':
        return readWorldResource('/habitat/lin.webp')
      case '/guide/wardrobe.png':
        return readWorldResource('/habitat/wardrobe.webp')
      default:
        throw Error('未知人物资源 ' + path)
    }
  })
  let began: number | undefined, settledMs: number | undefined
  let disposed = false
  let deskPromise: Promise<DeskAssets> | undefined
  let previewPromise: Promise<DeskAssets> | undefined
  let roomPromise: Promise<RoomAssets> | undefined
  const maps = new Map<string, THREE.Texture>()
  const mapPromises = new Map<string, Promise<void>>()
  let decoder: Promise<(data: Uint8Array) => THREE.Texture> | undefined
  function deskAssets() {
    if (!deskPromise)
      deskPromise = deskFinishes().catch((error: unknown) => {
        deskPromise = undefined
        throw error
      })
    return deskPromise
  }
  function roomAssets() {
    if (!roomPromise)
      roomPromise = Promise.all([deskAssets(), import('./stage-room')])
        .then(([desk, room]) => room.roomFinishes(desk))
        .catch((error: unknown) => {
          roomPromise = undefined
          throw error
        })
    return roomPromise
  }
  // Basis and KTX2 bytes are loaded only for a declared room lightmap.
  function lightAssets(renderer: THREE.WebGLRenderer, id: string) {
    if (new URLSearchParams(location.search).get('lightmap') === 'off') return Promise.resolve()
    const old = mapPromises.get(id)
    if (old) return old
    if (!decoder)
      decoder = Promise.all([
        import('../spatial/basis-texture'),
        readWorldResource('/habitat/basis.wasm.gzip'),
      ])
        .then(([module, wasm]) => module.createBasisDecoder(renderer, wasm))
        .catch((error: unknown) => {
          decoder = undefined
          throw error
        })
    const pending = Promise.all([
      decoder,
      readWorldResource(habitatLights[id as keyof typeof habitatLights]),
    ])
      .then(([decode, bytes]) => {
        const map = decode(bytes)
        if (
          map.mipmaps?.[0]?.width !== 2048 ||
          map.mipmaps?.[0]?.height !== 2048 ||
          map.mipmaps?.length !== 12
        ) {
          map.dispose()
          throw Error('不支持的光照图尺寸')
        }
        map.channel = 1
        map.name = id
        if (disposed) map.dispose()
        else maps.set(id, map)
      })
      .catch((error: unknown) => {
        mapPromises.delete(id)
        throw error
      })
    mapPromises.set(id, pending)
    return pending
  }
  const environmentMaps = new Map<string, THREE.CubeTexture>()
  const previewEnvironments = new Map<string, THREE.CubeTexture>()
  async function prepareReflection(path: string) {
    if (environmentMaps.has(path) || previewEnvironments.has(path)) return
    const packed = (
      window as Window & { __formaResource?: (k: string) => Promise<Uint8Array> | undefined }
    ).__formaResource?.(path + '#preview')
    if (!packed) return environmentAsset(path)
    const texture = await decodeProbeAsset(await packed)
    if (disposed || previewEnvironments.has(path)) texture.dispose()
    else previewEnvironments.set(path, texture)
  }
  const environmentPromises = new Map<string, Promise<void>>()
  function environmentAsset(path: string) {
    if (environmentMaps.has(path)) return Promise.resolve()
    const existing = environmentPromises.get(path)
    if (existing) return existing
    const pending = readWorldResource(path)
      .then(async (bytes) => {
        const texture = await decodeProbeAsset(bytes)
        if (disposed) texture.dispose()
        else environmentMaps.set(path, texture)
      })
      .catch((error: unknown) => {
        environmentPromises.delete(path)
        throw error
      })
    environmentPromises.set(path, pending)
    return pending
  }
  const readyWorlds = new WeakMap<WorldExtension, DeskAssets | RoomAssets>()
  const prepareLegacyActor = () => Promise.all([loader.character('/guide/lin.fgm'), prepareFigures()])
  function ensureWorld(style: WorldExtension, renderer: THREE.WebGLRenderer, withRig = false) {
    const plan = worldFurnishingPlan(style)
    return Promise.all([
      plan.kind === 'desk' ? (previewPromise ??= deskPreview()) : roomAssets(),
      ...(withRig ? [prepareLegacyActor()] : []),
      ...plan.lights.map((id) => lightAssets(renderer, id)),
      ...(style.furnishing?.environment ? [prepareReflection(style.furnishing.environment)] : []),
    ]).then(([assets]) => {
      if (!disposed) readyWorlds.set(style, assets)
      return assets
    })
  }
  let rendererView: ReturnType<typeof demandView> | undefined
  const initial = plugins.worlds.get(initialSkin ?? '') ?? plugins.worlds.list()[0]
  if (!initial) throw Error('缺少已登记的世界')
  try {
    rendererView = demandView(canvas, paint, (settled) => {
      if (settled && !portrait.active() && syncLighting()) stage.request()
      if (began !== undefined && !settling()) {
        settledMs = performance.now() - began
        began = undefined
      }
      hooks.frame()
    })
    // The actor never blocks desk creation. Start its legacy data in parallel
    // only for a provider that declares it, or for older unannotated providers.
    if (plugins.actors.get(initialActor ?? 'lin')?.legacyAssets !== false)
      void loader.character('/guide/lin.fgm').catch(() => {})
    await ensureWorld(initial, rendererView.renderer)
  } catch (error) {
    disposed = true
    loader.dispose()
    rendererView?.dispose()
    void deskPromise?.then(
      (loaded) => loaded.dispose(),
      () => {},
    )
    void previewPromise?.then(
      (loaded) => loaded.dispose(),
      () => {},
    )
    void roomPromise?.then(
      (loaded) => loaded.dispose(),
      () => {},
    )
    for (const map of maps.values()) map.dispose()
    for (const texture of environmentMaps.values()) texture.dispose()
    for (const texture of previewEnvironments.values()) texture.dispose()
    throw error
  }
  const stage = rendererView
  const { scene, camera, renderer } = stage
  const portrait = portraitCamera(camera)
  let reviewShot: ReturnType<NonNullable<ActorInstance['reviewAppearance']>>
  let previousNear = camera.near
  function reviewAppearance(id?: string) {
    if (!reviewShot && !id) return false
    if (
      id &&
      (split ||
        portrait.active() ||
        director?.active() ||
        performanceState.active() ||
        taskPerformance?.active())
    )
      return false
    const frame = actor?.call('reviewAppearance', (a) => a.reviewAppearance?.(id))
    if (id && !frame) return false
    if (!reviewShot) previousNear = camera.near
    reviewShot = frame
    camera.near = frame ? 0.008 : previousNear
    shot = undefined
    if (id) resetNavigation()
    pose()
    stage.request()
    return !!frame
  }
  let actorRoot: THREE.Group | undefined
  let exterior: ReturnType<typeof createWeather>
  let tree: ReturnType<RoomAssets['createTree']> | undefined
  const daylight = { center: new V(), radius: 2 }
  let actor: Mount<ActorInstance> | undefined, actorId: string | undefined, actorFile: File | undefined
  let actorEpoch = 0,
    actorLoading = false
  let actorView: HabitatView | undefined
  let pendingWorld: { style: WorldExtension; args: Parameters<typeof show> } | undefined
  let indicated: string | undefined
  const performanceState = presence(
    () => performance.now() / 1000,
    (id, part) => widgets[0].target(id, part),
    (cue) => {
      actorUntil = 0
      if (indicated && !hooks.editingParts()) widgets[0].inspectParts(indicated, false)
      indicated = undefined
      if (cue?.intent === 'point' && cue.targetId && !hooks.editingParts()) {
        if (cue.partName) {
          indicated = cue.targetId
          widgets[0].inspectParts(indicated, false, cue.partName)
        } else if (single?.view.spec.board?.cups.includes(cue.targetId)) hooks.attend(cue.targetId)
      }
      actor?.call('perform', (a) => a.perform?.(cue))
    },
    () => stage.request(),
  )
  let subject: { id: string; owner: object; parts?: boolean } | undefined
  let focusPoint: { point: THREE.Vector3; owner: object; distance?: number } | undefined
  const widgets = [0, 1].map((i) =>
    widgetSurface(
      stage,
      (id, action) => hooks.widget(id, action, branches() ? i : undefined),
      (id) => {
        if (subject?.id === id && !split) pose()
      },
      hooks.error,
    ),
  )
  const ray = new THREE.Raycaster(),
    pointer = new THREE.Vector2()
  const target = new V()
  let yaw = 0,
    elevation = 0.335,
    zoom = 1,
    skin: WorldSkinId
  let kit: ReturnType<typeof furnish> | undefined, single: RoomState
  let world: Mount<WorldInstance> | undefined
  let director: import('./motion-director').MotionDirector | undefined
  let postureKey: string | undefined
  const releaseMotion = () => {
    director?.dispose()
    director = undefined
    postureKey = undefined
  }
  function syncPosture() {
    const wanted = actorView?.spec.character.posture,
      key = JSON.stringify(wanted)
    if (postureKey === key || !actor?.call('motionCaps', (a) => a.motionCaps?.())) return
    postureKey = key
    void motionRoom()
      .then(async (room) => {
        if (!room || postureKey !== key) return
        await room.restore(wanted)
        if (director !== room || postureKey !== key || !wanted || room.follow) return
        const f = room.frame
        if (!f || !f.seat) return
        const [x, h, z] = f.seat.originWorldM
        focusPoint = { point: new V(x, h + 0.32, z + 0.11), owner: hooks.owner() }
        subject = undefined
        orbit(f.yaw + 0.32, 0.12, 1.16)
      })
      .catch((e) => {
        hooks.error(String(e))
      })
  }
  async function motionRoom() {
    if (director) return director
    const instance = actor,
      source = plugins.worlds.get(skin)?.seats
    if (!source || !instance?.call('motionCaps', (a) => a.motionCaps?.())) return
    const [{ MotionDirector }, seats] = await Promise.all([import('./motion-director'), source()])
    const pedestrian = plugins.worlds.get(skin)?.navigation?.pedestrian
    if (
      disposed ||
      instance !== actor ||
      !instance.active ||
      plugins.worlds.get(skin)?.seats !== source
    )
      return
    if (!director) {
      director = new MotionDirector(
        {
          scene,
          actor: instance,
          navigation: pedestrian && actorView ? () => pedestrian(actorView!) : undefined,
          reduced,
          position: () => ({
            at: actorRoot!.getWorldPosition(new V()).toArray(),
            yaw: actorRoot!.rotation.y,
          }),
          request: () => {
            stage.shadow()
            stage.request()
          },
          busy: () =>
            !!split ||
            !!starting ||
            !!taskPerformance?.diagnostics() ||
            performanceState.manipulating(),
          cue: (id, seconds) =>
            performanceState.cue({ id, intent: 'speak', mood: 'happy', durationMs: seconds * 1000 }),
          changed: (p) => {
            postureKey = JSON.stringify(p)
            const source = hooks.owner()
            queueMicrotask(() => {
              if (instance === actor && source === hooks.owner() && hooks.canEdit())
                hooks.savePosture?.(p)
            })
          },
          clear: () => performanceState.clear(),
        },
        seats,
      )
      stage.shadow()
      stage.request()
    }
    return director
  }
  // The new seat timeline and existing work timeline share a single actor
  // root. Neither driver needs to be in the landing-page bundle.
  let taskPerformance: ReturnType<typeof taskMotion> | undefined
  let starting: { task: StageWorkTask; surface?: SurfaceFactory; owner: object } | undefined
  const createWorkMotion = (create: typeof taskMotion) =>
    create({
      owner: () => hooks.owner(),
      reframe: () => {
        pose()
        stage.shadow()
      },
      fingertip: () => actor?.call('fingertip', (a) => a.fingertip?.()),
      mount: (factory) => {
        const top = kit?.table.group
        const from = actorRoot?.getWorldPosition(new V())
        if (!top || !from || !actor?.call('fingertip', (a) => !!a.fingertip)) return
        const bounds = new THREE.Box3().setFromObject(top)
        bounds.max.y = desk.top
        return factory(scene, bounds, from)
      },
      actor: () => (actor?.active && actor.call('locomote', (a) => !!a.locomote) ? actor : undefined),
      position: () => actorRoot?.getWorldPosition(new V()),
      home: () => new V(single.view.guide.pose.x, 0, single.view.guide.pose.z),
      target: (id, part) => widgets[0].target(id, part),
      lease: (id) => widgets[0].anchorLease(id),
      table: () => (kit?.table.group ? new THREE.Box3().setFromObject(kit.table.group) : undefined),
      apply: (value) => {
        actor?.call('locomote', (a) => a.locomote?.(value))
        stage.shadow()
      },
      point: (task) =>
        performanceState.cue({
          id: 'work:' + task.id + ':' + (task.partName ?? ''),
          intent: 'point',
          targetId: task.targetId,
          partName: task.partName,
          mood: 'focused',
          durationMs: 2600,
        }),
      clear: () => performanceState.clear(),
      request: () => stage.request(),
    })
  let modern = false,
    lightmap: string | undefined
  let actorUntil = 0,
    drag: Drag | undefined
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  let originalShadow: ReturnType<typeof createWeather>['sun']['shadow']
  type Split = {
    rooms: [RoomState, RoomState]
    active: number
    panes: [Viewport, Viewport]
    rail: ReturnType<typeof portalFrame>
    otherShadow: typeof originalShadow
    position: number
    motion: { kind: 'opening' | 'closing'; start: number; to: number; from: number } | { kind: 'open' }
  }
  let split: Split | undefined
  // Adoption closes the fork immediately. During the visual collapse the
  // expanding pane already belongs to the single session and its first layer.
  const branches = () => (split?.motion.kind === 'closing' ? undefined : split)
  const layerIndex = (pane: number) =>
    split?.motion.kind === 'closing' ? Number(pane !== split.active) : pane
  type Angle = [yaw: number, elevation: number, zoom: number]
  const angle = (): Angle => [yaw, elevation, zoom]
  type Shot = { start: number; ms: number } & (
    | { kind: 'camera'; from: Angle; to: Angle }
    | {
        kind: 'carry'
        key: string
        from: { x: number; y: number }
        to: { x: number; y: number }
        distance: number
      }
  )
  let shot: Shot | undefined
  let worldMoving = false
  let secondaryMoving = false
  // A short cut-in follows the contact, never the character's solver. Manual
  // orbit or zoom immediately returns control to the user.
  let followHand = false
  const moving = () =>
    !!shot ||
    portrait.moving() ||
    worldMoving ||
    secondaryMoving ||
    navigation.moving() ||
    widgets.some((layer) => layer.moving()) ||
    (!!split && split.motion.kind !== 'open') ||
    (split ? split.rooms.some((r) => r.moving) : !!single?.moving) ||
    !!actorUntil ||
    performanceState.active() ||
    !!taskPerformance?.active() ||
    !!director?.active()
  // Waiting for an async render receipt is distinct from requesting the
  // next animation frame. Spark will wake the host on its final sort.
  const settling = () =>
    moving() || !!pendingWorld || !!actor?.call('pendingFrame', (a) => a.pendingFrame?.())
  const selected = () => (split ? split.rooms[split.active] : single)
  // Both comparison panes share one actor and one sorted buffer. Sample only
  // the selected room so the two panes cannot invalidate each other forever.
  let paneLight: ActorLighting['irradiance'] | undefined
  function lighting(): ActorLighting {
    const { weather, rain } = selected().frame
    const studio = portrait.active()
    return {
      irradiance: studio
        ? [1, 1, 1]
        : (split && paneLight) || incidentLight(exterior.lighting, actorRoot!.position),
      weather,
      rain,
      portrait: studio,
      ...(stage.lightLevels(split?.active ?? 0) ?? { optical: false, exposureFactor: 1, gain: 1 }),
    }
  }
  function syncLighting() {
    return actor?.call('syncLighting', (a) => a.syncLighting?.())
  }
  const navigation = createNavigation(camera, canvas, stage.request, reduced, hooks.mode, orbitPose)
  function portraitReference() {
    const guide = single.view.guide.pose
    actorRoot?.updateWorldMatrix(true, true)
    const head = actor?.call('head', (a) => a.head?.())
    const bounds = actor?.call('portraitBounds', (a) => a.portraitBounds?.())
    // GNM writes its figure in world coordinates rather than moving actorRoot.
    const gnm = actorId === 'lin'
    const origin = gnm
      ? new V(head?.x ?? guide.x, 0, head?.z ?? guide.z)
      : (actorRoot?.getWorldPosition(new V()) ?? new V(guide.x, 0, guide.z))
    const forward = actorRoot?.getWorldDirection(new V())
    const facing = !gnm && forward ? Math.atan2(forward.x, forward.z) : Math.PI - guide.yaw
    const style = actorId === 'anime-code' ? 'stylized' : actorId === 'vrm' ? 'vrm' : undefined
    const pedestal = !!actor?.call('pedestal', (a) => a.pedestal?.())
    const studio = portrait.active()
      ? actor?.call('portraitStudio', (a) => a.portraitStudio?.())
      : undefined
    return { origin, yaw: facing, head, bounds, style, pedestal, studio } as const
  }
  function pose(pane?: Viewport) {
    if (!pane && (navigation.mode() !== 'orbit' || navigation.moving())) return
    orbitPose(pane)
  }
  function orbitPose(pane?: Viewport) {
    if (pane) camera.aspect = pane.width / pane.height
    else if (canvas.clientWidth && canvas.clientHeight)
      camera.aspect = canvas.clientWidth / canvas.clientHeight
    if (!pane && reviewShot) {
      camera.position.copy(reviewShot.eye)
      camera.lookAt(reviewShot.at)
      camera.fov = reviewShot.fov
      camera.zoom = 1
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      return
    }
    if (!pane && portrait.active() && single) return portrait.place(portraitReference())
    const vertical = THREE.MathUtils.smoothstep(camera.aspect, 0.57, 0.86)
    // Beyond the original overview range, ease the optical axis down onto
    // the working surface. Projection, picking and both portals share it.
    const detail = THREE.MathUtils.smoothstep(zoom, 3.5, 6.5)
    target.set(
      desk.x - 0.08 - detail * 0.156,
      THREE.MathUtils.lerp(THREE.MathUtils.lerp(1.32, 1.165, vertical), desk.top + 0.055, detail),
      desk.z - 0.12 + detail * 0.486,
    )
    const objects = single?.view.spec.ecs
    const physical = !pane && widgets[0].physics()
    const duo = !pane && !subject?.parts && (physical || single?.view.spec.board)
    // At inspection distance, hand the optical axis back to the selected
    // object or to the bounds of the authored scene, even on a small screen.
    const together = duo ? 1 - THREE.MathUtils.smoothstep(zoom, 1.65, 2.8) : 0
    if (physical && together < 1) {
      const bounds = new THREE.Box3()
      for (const obj of physical.scene.objects) {
        if (!obj.size) continue
        const [x, y, z] = obj.position,
          [w, h, d] = obj.size
        bounds.expandByPoint(new V(x - w / 2, y, z - d / 2))
        bounds.expandByPoint(new V(x + w / 2, y + h, z + d / 2))
      }
      if (!bounds.isEmpty()) target.copy(bounds.getCenter(new V()).add(new V(desk.x, desk.top, desk.z)))
    } else if (!pane && objects?.length && together < 1) {
      const focus = new THREE.Box3()
      for (const { transform: p, size = 0.5 } of objects) {
        const center = new V(desk.x + p.x, desk.top + p.y + 0.165, desk.z + p.z)
        focus.expandByPoint(center.clone().addScalar(size / 2))
        focus.expandByPoint(center.addScalar(-size / 2))
      }
      target.lerp(focus.getCenter(new V()), THREE.MathUtils.smoothstep(zoom, 1, 2))
    }
    const center =
      subject && !pane && subject.owner === hooks.owner()
        ? widgets[0].centers().get('widget/' + subject.id)
        : undefined
    if (center) {
      target.copy(center)
      // On a phone with a bottom sheet the top strip belongs to room
      // controls. Keep the subject below it while preserving its scale.
      if (subject?.parts && camera.aspect < 0.9) {
        const size = single.view.spec.ecs?.find((e) => e.id === subject?.id)?.size ?? 0.5
        target.y -= size * 0.64
      } else if (single.view.spec.board?.cups.includes(subject!.id))
        target.y += camera.aspect < 0.85 ? -0.135 : 0.09
      else if (canvas.clientHeight < 390) target.y += 0.07
    }
    if (together) {
      // Keep the selected object, the guide and the intervening gesture in the
      // same shot. Leave a working strip above the narrow layout's bottom sheet.
      const narrow = camera.aspect < 0.93
      // The board's signal sits beyond the last cup, outside the sweep of
      // the kettle. Keep it tappable on the right and the first cup clear
      // of the project list on the left.
      const anchor = new V(desk.x + (narrow ? 0.05 : -0.055), narrow ? 0.947 : 1.145, desk.z - 0.2)
      if (physical) {
        anchor.x = desk.x - (narrow ? 0.123 : 0.32)
        anchor.z += 0.38
        anchor.y += narrow ? -0.025 : 0.01
      }
      if (center) {
        anchor.x += 0.2 * (center.x - desk.x)
        if (narrow) anchor.y -= 0.25
      }
      target.lerp(anchor, together)
    }
    const grip = !pane && followHand && performanceState.grip()
    let viewYaw = yaw,
      pitch = elevation
    if (grip && grip.stance) {
      const k = THREE.MathUtils.smoothstep(grip.weight, 0, 1)
      const pot = grip.stance === 'rear'
      const door = grip.anchorId === 'door'
      const cup = grip.kind === 'carry'
      const at = grip.position.clone()
      if (pot) at.lerp(grip.objectCenter, 0.73)
      if (door) at.lerp(grip.objectCenter, 0.16)
      at.y = camera.aspect < 0.93 ? 1.1 : pot ? 1.19 : 1.16
      if (camera.aspect >= 0.93 && !pot) at.x -= 0.09
      target.lerp(at, k)
      const side = pot ? -0.79 : door ? -0.37 : cup ? 0.67 : 0.66
      viewYaw = THREE.MathUtils.lerp(yaw, side, k)
      pitch = THREE.MathUtils.lerp(elevation, pot ? 0.09 : door ? 0.22 : 0.29, k)
    }
    const focus = !pane && !center && focusPoint?.owner === hooks.owner() ? focusPoint : undefined
    if (focus) target.copy(focus.point)
    const angle = Math.min(
      96,
      Math.max(38, THREE.MathUtils.radToDeg(2 * Math.atan(0.537 / camera.aspect))),
    )
    camera.fov = angle
    // Explicit world-scale shots frame a whole path, beyond the tabletop orbit.
    const radius = focus?.distance ?? 3.18
    const across = focus?.distance
      ? radius * Math.cos(pitch)
      : Math.min(
          radius * Math.cos(pitch),
          (Math.sin(viewYaw) > 0 ? 6.35 - target.x : target.x - 0.05) /
            Math.max(0.001, Math.abs(Math.sin(viewYaw))),
          (Math.cos(viewYaw) > 0 ? 5.94 - target.z : target.z - 0.06) /
            Math.max(0.001, Math.abs(Math.cos(viewYaw))),
        )
    camera.position.set(
      target.x + Math.sin(viewYaw) * across,
      Math.min(focus?.distance ? Infinity : 3.37, target.y + radius * Math.sin(pitch)),
      target.z + Math.cos(viewYaw) * across,
    )
    camera.zoom = zoom * (1 - 0.09 * (split ? 1 - Math.abs(split.position) : 0))
    if (together && camera.aspect >= 0.93)
      camera.zoom *= THREE.MathUtils.lerp(1, clamp(camera.aspect / 1.74, 0.67, 1), together)
    if (center) camera.zoom *= THREE.MathUtils.lerp(clamp(1.5 / camera.aspect, 1, 1.5), 1, together)
    if (subject?.parts && center && camera.aspect < 0.9) camera.zoom *= 0.88
    if (grip && grip.stance) {
      const k = THREE.MathUtils.smoothstep(grip.weight, 0, 1)
      const close = camera.aspect < 0.93 ? 2.42 : grip.stance === 'rear' ? 1.92 : 1.96
      camera.zoom = THREE.MathUtils.lerp(camera.zoom, close, k)
    }
    const surface = !pane && taskPerformance?.surface()
    if (surface) {
      const wide = camera.aspect >= 1
      target.copy(surface.target)
      target.y += wide ? 0.148 : 0.0
      const side = new V(1, 0, 0).applyAxisAngle(new V(0, 1, 0), surface.facing)
      const sight = new V(-1.54, 0.87, 0.81).applyAxisAngle(new V(0, 1, 0), surface.facing)
      if (wide) target.addScaledVector(side, 0.23)
      camera.position.copy(target).add(sight)
      camera.zoom = wide ? 1.2 : 1.33
    }
    camera.lookAt(target)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
  }
  function screen(world: THREE.Vector3, pane?: Viewport) {
    const p = world.clone().project(camera)
    if (stage.optical()) {
      const scale = displayScale(p.x, p.y, stage.lensBarrel())
      p.x *= scale
      p.y *= scale
    }
    return {
      x: (pane?.x ?? 0) + ((1 + p.x) * (pane?.width ?? canvas.clientWidth)) / 2,
      y: (pane?.y ?? 0) + ((1 - p.y) * (pane?.height ?? canvas.clientHeight)) / 2,
      visible: p.z <= 1 && p.z >= -1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1,
    }
  }
  function coords(index = split?.active ?? 0) {
    const room = split?.rooms[index] ?? single,
      pane = split?.panes[index]
    if (pane) pose(pane)
    const points: Record<string, ReturnType<typeof screen>> = {}
    for (const [id, t] of room.shown) points[id] = screen(t.at, pane)
    points.pan = screen(room.pan, pane)
    const tableZ = kit?.table.group.position.z ?? desk.z
    points.desk = screen(new V(3.06, desk.top + 0.01, tableZ + 0.47), pane)
    points.player = screen(new V(desk.x + 1.27, desk.top + 0.068, tableZ - 0.49), pane)
    for (const [key, at] of widgets[layerIndex(index)].centers()) points[key] = screen(at, pane)
    const signal = world?.call('signalPosition', (instance) => instance.signalPosition?.())
    if (signal) points.signal = screen(signal, pane)
    const head = actor?.call('head', (a) => a.head?.())
    if (head) points.host = screen(head, pane)
    return points
  }
  let placed: RoomState | undefined
  function placeItems(room: RoomState) {
    if (!kit) return
    kit.balance.group.visible = !widgetOnly(room.view.spec)
    // Move the 1.55 m deep desk under the work, leaving a real aisle for
    // the guide. The ECS, all joint axes and the world origin stay fixed.
    const { spec } = room.view
    const front = spec.widgets?.some(
      (w) => w.articulation?.joints.length || w.articulation?.slots.length,
    )
    kit.table.group.position.z = desk.z + (front ? -0.595 : spec.board ? 0.445 : 0)
    kit.items?.call('update', (widget) =>
      widget.update({ view: room.view, config: {}, poses: room.shown, frame: room.frame }),
    )
    placed = room
  }
  function applyRoom(room: RoomState) {
    const frame = room.frame
    kit?.balance.set(frame.scaleTilt, frame.lampGlow)
    placeItems(room)
    tree?.set(frame.fruitCount, frame.weather)
    kit?.garden.set(frame.weather)
    if (tree) tree.group.visible = !!kit?.garden.group.visible
    exterior.set(frame, modern, room.rainPhase)
    world?.call('update', (w) =>
      w.update(
        { ...frame },
        room.view.spec.envBindings.map((b) => b.target),
        room.view.spec.board ? glowColors.red : undefined,
      ),
    )
    if (room.dirtyShadow) {
      room.dirtyShadow = false
      stage.shadow()
    }
  }
  function preparePane(index: number, pane: Viewport, full: boolean) {
    if (!split) return
    pose(pane)
    if (!full) return
    exterior.sun.shadow = index ? split.otherShadow : originalShadow
    split.rail.place(camera, yaw, elevation, 1 - Math.abs(split.position))
    widgets.forEach((layer, i) => layer.visible(layerIndex(index) === i))
    applyRoom(split.rooms[index])
    if (index === split.active && actorRoot) {
      paneLight = incidentLight(exterior.lighting, actorRoot.position)
      syncLighting()
    }
  }
  function finishSplit() {
    if (!split) return
    stage.compare()
    split.rail.dispose()
    exterior.sun.shadow = originalShadow
    split.otherShadow.dispose()
    split = undefined
    paneLight = undefined
    widgets[0].visible(true)
    widgets[1].clear()
    placed = undefined
    single.dirtyShadow = true
    pose()
  }
  function direct(now: number) {
    if (!shot) return
    const t = ease(clamp((now - shot.start) / shot.ms, 0, 1))
    const mix = (a: number, b: number) => THREE.MathUtils.lerp(a, b, t)
    if (shot.kind === 'camera') {
      const { from, to } = shot
      yaw = mix(from[0], to[0])
      elevation = mix(from[1], to[1])
      zoom = mix(from[2], to[2])
      pose(split?.panes[split.active])
      hooks.orient(yaw)
    } else if (split) {
      const { from, to, key, distance } = shot,
        bounds = canvas.getBoundingClientRect()
      const lift = Math.sin(t * Math.PI)
      const x = bounds.left + mix(from.x, to.x) * bounds.width
      const y = bounds.top + (mix(from.y, to.y) - 0.1 * lift) * bounds.height
      const index = indexAt(x, y)
      if (index >= 0) {
        point(x, y, index)
        drag = { key, index, at: ray.ray.at(distance - 0.55 * lift, new V()) }
        hooks.dragging(index === split.active ? undefined : index)
      }
    }
    if (t === 1) shot = undefined
  }
  function paint(now: number) {
    if (!single) return false
    direct(now)
    if (!split && navigation.moving()) {
      navigation.step(now)
      hooks.orient(new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ').y)
    }
    for (const layer of widgets) if (layer.step(now)) stage.shadow()
    if (split) {
      const motion = split.motion
      if (motion.kind !== 'open') {
        const t = reduced ? 1 : ease(clamp((now - motion.start) / 520, 0, 1))
        split.position = THREE.MathUtils.lerp(motion.from, motion.to, t)
        split.panes = pairedViews(canvas.clientWidth, canvas.clientHeight, split.position)
        if (t === 1) {
          if (motion.kind === 'closing') finishSplit()
          else split.motion = { kind: 'open' }
        }
      }
    }
    if (split) {
      split.rooms.forEach((room, i) => {
        if (!room.shown.size || room.moving || room.dirtyShadow || drag)
          room.advance(now, kit?.balance, drag?.index === i ? drag : undefined)
      })
    } else if (!single.shown.size || single.moving || drag || single.dirtyShadow || placed !== single) {
      single.advance(now, kit?.balance, drag)
      applyRoom(single)
    }
    worldMoving =
      !split &&
      !portrait.active() &&
      canvas.clientWidth > 0 &&
      !!world?.call('advance', (w) =>
        w.advance?.(now, camera, navigation.mode() === 'walk' && !navigation.transitioning()),
      )
    const taskMoving = taskPerformance?.step(now)
    const motion = director?.step(now / 1000)
    if (motion?.needsPose) stage.shadow()
    performanceState.step(now / 1000, widgets[0].moving())
    if (followHand) {
      pose()
      if (!performanceState.manipulating()) followHand = false
    }
    if (actorUntil || performanceState.active() || taskMoving || motion?.needsPose) {
      actor?.call('tick', (a) => a.tick?.(now / 1000))
      if (actorUntil && now >= actorUntil) actorUntil = 0
    }
    secondaryMoving = !!actor?.call('secondary', (a) =>
      a.secondary?.(
        now / 1000,
        !reduced && worldMoving && !!world?.call('outdoor', (w) => w.outdoor?.()?.breeze),
      ),
    )
    if (portrait.active()) portrait.step(now, portraitReference())
    if (!split) syncLighting()
    return moving()
  }
  function canManipulate() {
    return (
      !starting &&
      !director?.owned &&
      !!actor?.active &&
      !!actor.call('canManipulate', (a) => a.canManipulate?.() && !!a.perform)
    )
  }
  function workTask(task: StageWorkTask | null, surface?: SurfaceFactory): boolean {
    if (performanceState.manipulating() || (task && director?.owned)) return false
    if (!taskPerformance) {
      if (!task || task.phase === 'completed' || task.phase === 'cancelled') {
        if (!task || starting?.task.id === task.id) starting = undefined
        return true
      }
      if (starting?.task.id === task.id && starting.owner === hooks.owner()) {
        starting.task = task
        if (surface) starting.surface = surface
        return true
      }
      const ticket = (starting = { task, surface, owner: hooks.owner() })
      void import('./task-motion')
        .then(({ taskMotion }) => {
          if (ticket !== starting) return
          starting = undefined
          if (disposed || ticket.owner !== hooks.owner()) return
          taskPerformance = createWorkMotion(taskMotion)
          workTask(ticket.task, ticket.surface)
        })
        .catch((e) => {
          if (starting === ticket) {
            starting = undefined
            hooks.error(String(e))
          }
        })
      return true
    }
    if (task) director?.yieldRoot()
    taskPerformance.set(task, surface)
    if (
      !taskPerformance?.surface() &&
      task?.phase === 'started' &&
      widgets[0].target(task.targetId, task.partName)
    )
      performanceState.cue({
        id: 'observe:' + task.id,
        intent: 'look',
        targetId: task.targetId,
        partName: task.partName,
        mood: 'focused',
        durationMs: 5000,
      })
    return true
  }
  function interrupt() {
    starting = undefined
    taskPerformance?.set(null)
    if (performanceState.manipulating()) widgets[0].interrupt()
    performanceState.clear()
    if (followHand) {
      followHand = false
      pose()
    }
  }
  let visitSignature: string | undefined
  function resetNavigation() {
    navigation.reset()
    document.querySelector('#room')?.removeAttribute('data-interior-visit')
    visitSignature = undefined
  }
  function show(
    next: HabitatView,
    nextSkin: WorldSkinId,
    pair?: { views: [HabitatView, HabitatView]; active: number },
    adopted?: number,
    local?: ActorSource,
  ) {
    if (
      visitSignature &&
      !next.spec.widgets?.some((w) => {
        const parsed = assemblySchema.safeParse(widgetConfig(w, next.spec.widgets))
        return parsed.success && JSON.stringify(parsed.data) === visitSignature
      })
    ) {
      navigation.exitVisit()
      document.querySelector('#room')?.removeAttribute('data-interior-visit')
      visitSignature = undefined
    }
    const file = local?.file
    const style = plugins.worlds.get(nextSkin) ?? plugins.worlds.list()[0]
    if (!style || disposed) return
    // Keep the old world alive while the requested world's declared assets load.
    // Only the latest request can install a completed async load.
    if (!readyWorlds.has(style)) {
      const existing = pendingWorld
      pendingWorld = { style, args: [next, nextSkin, pair, adopted, local] }
      if (existing?.style !== style) {
        // When switching into a cold world, fetch the selected legacy rig
        // alongside its surfaces. Commit the new room and its shadow casters
        // together. Initial table renders and streamed actors stay independent.
        const provider = plugins.actors.get(next.spec.character.actor ?? 'lin')
        const withRig = !!provider && provider.legacyAssets !== false && !(local?.remote && !file)
        void ensureWorld(style, renderer, withRig).then(
          () => {
            if (disposed || pendingWorld?.style !== style || plugins.worlds.get(style.id) !== style)
              return
            const pending = pendingWorld
            pendingWorld = undefined
            show(...pending.args)
          },
          (error) => {
            if (!disposed && pendingWorld?.style === style) {
              pendingWorld = undefined
              hooks.error(error instanceof Error ? error.message : String(error))
            }
          },
        )
      }
      return
    }
    pendingWorld = undefined
    const assets = readyWorlds.get(style)!
    const lens =
      plugins.lenses.get(next.spec.meta.camera ?? defaultCamera) ?? plugins.lenses.get(defaultCamera)
    if (lens) stage.setCamera(lens.id, lens)
    const switched = skin !== style.id || !world?.active
    if (split && (split.motion.kind === 'closing' || switched)) finishSplit()
    if (pair && (navigation.mode() !== 'orbit' || navigation.moving())) {
      resetNavigation()
      pose()
    }
    if (switched) {
      releaseMotion()
      if (world) interrupt()
      focusPoint = undefined
      navigation.configure(style.navigation)
      camera.far = style.scale === 'world' ? 180 : 70
      world?.dispose()
      // A world may retain its lighting references in an asynchronous callback.
      // Give the next mount its own rig, including the shadow map and sky.
      exterior?.dispose()
      exterior = createWeather(scene, stage.atmosphere)
      originalShadow = exterior.sun.shadow
      skin = style.id
      modern = false
      lightmap = undefined
      const room = next.projection.room
      daylight.center.set(room.w * 0.5, room.enclosure!.height * 0.6, 0)
      const root = new THREE.Group()
      scene.add(root)
      world = plugins.worlds.mount(
        skin,
        (definition, signal) =>
          definition.mount({
            root,
            desk,
            view: structuredClone(next),
            signal,
            request: () => {
              if (!signal.aborted) stage.request()
            },
            lighting: exterior.lighting,
            softwareRenderer: stage.softwareRenderer,
            error: hooks.error,
            atmosphere:
              stage.atmosphere &&
              ((sun, mist) => {
                if (!signal.aborted) stage.atmosphere?.(sun, mist)
              }),
            furnish(options) {
              if (kit || signal.aborted) throw Error('World already furnished or detached')
              modern = options.modern
              lightmap = options.lightmap
              kit = furnish(
                next,
                assets,
                modern,
                stage.request,
                lightmap ? maps.get(lightmap) : undefined,
                worldFurnishingPlan(style).kind === 'desk',
              )
              if ('bark' in assets && !tree) {
                tree = assets.createTree(17, assets.bark)
                tree.group.position.set(4.34, -0.22, -1.51)
                scene.add(tree.group)
              }
              const probe = style.furnishing?.environment
              const environment =
                probe && (environmentMaps.get(probe) ?? previewEnvironments.get(probe))
              if (environment) stage.setEnvironment(environment)
              else stage.setupEnvironment(kit.room.group, room.w, room.d)
              if (!kit.room.group.parent) kit.group.add(kit.room.group)
              root.add(kit.group)
              if (worldFurnishingPlan(style).kind === 'desk') {
                const previewKit = kit
                requestAnimationFrame(() => {
                  if (disposed || kit !== previewKit) return
                  void Promise.all([deskAssets(), probe && environmentAsset(probe)]).then(
                    ([full]) => {
                      if (disposed) return
                      readyWorlds.set(style, full)
                      if (kit !== previewKit || !world?.active) return
                      if (probe) stage.setEnvironment(environmentMaps.get(probe)!)
                      delete document.documentElement.dataset.preparing
                      previewKit.upgrade(full)
                      // The latest view may have arrived since the last frame. Let
                      // paint() recompute poses before submitting its new items.
                      placed = undefined
                      stage.request()
                    },
                    (error: unknown) => {
                      if (!disposed) hooks.error(error instanceof Error ? error.message : String(error))
                    },
                  )
                })
              }
              return {
                group: kit.group,
                room: kit.room.group,
                table: kit.table.group,
                balance: kit.balance.group,
                garden: kit.garden.group,
              }
            },
          }),
        () => {
          root.removeFromParent()
          kit?.dispose()
          kit = undefined
        },
      )
      stage.setWorld(world, style.scale === 'world')
      renderer.toneMappingExposure = style.exposure ?? 1
      stage.watchCasters(root)
      single = new RoomState(next)
      pose()
    }
    const designLight = stage.studioLighting(
      !!next.spec.widgets?.some((w) => plugins.widgets.get(w.type)?.assembly),
    )
    scene.environmentIntensity = designLight ? 0.56 : (style.reflection ?? 0.5)
    world?.call('sync', (w) => w.sync?.(structuredClone(next)))
    const nextActor = next.spec.character.actor ?? 'lin'
    const awaiting = !!local?.remote && !file
    actorView = next
    const actorChanged =
      actorId !== nextActor ||
      file !== actorFile ||
      (awaiting ? !!actor || actorLoading : !actor?.active && !actorLoading)
    if (actorChanged) {
      if (reviewShot) reviewAppearance()
      releaseMotion()
      starting = undefined
      if (performanceState.manipulating()) interrupt()
      const epoch = ++actorEpoch
      actorLoading = false
      actor?.dispose()
      actor = undefined
      actorRoot?.removeFromParent()
      actorUntil = 0
      actorFile = file
      actorId = nextActor
      const root = new THREE.Group()
      actorRoot = awaiting ? undefined : root
      const stageScene = portrait.active() ? portrait.scene : scene
      if (!awaiting) stageScene.add(root)
      const definition = plugins.actors.get(nextActor)
      const bind = (person: ActorContext['assets']) => {
        if (disposed || actorEpoch !== epoch || !root.parent || !definition || !actorView) return
        actorLoading = false
        actor = plugins.actors.mount(
          nextActor,
          (entry, signal) =>
            entry.mount({
              root,
              desk,
              signal,
              file,
              privateFile: !!local?.private,
              splatRig: local?.splat?.rig,
              splatLimit: local?.splat && local.splat.count > 250000 ? 1000000 : undefined,
              ready: () => {
                if (!signal.aborted) {
                  hooks.actorReady?.(local, canManipulate())
                  syncPosture()
                }
              },
              request: ({ animate = 0, shadow } = {}) => {
                if (signal.aborted) return
                if (shadow) {
                  stage.watchCasters(root)
                  stage.shadow()
                }
                if (!performanceState.active() && !reduced && Number.isFinite(animate) && animate > 0)
                  actorUntil = Math.max(actorUntil, performance.now() + 1000 * animate)
                stage.request()
              },
              renderer,
              lighting,
              assets: person,
              camera,
              daylight,
              error(message) {
                if (!signal.aborted) hooks.error(message)
              },
            }),
          () => root.removeFromParent(),
        )
        actor?.call('update', (a) => a.update(structuredClone(actorView!)))
        performanceState.restore()
        stage.watchCasters(root)
        stage.shadow()
        stage.request()
      }
      if (!awaiting && definition) {
        if (definition.legacyAssets === false) bind(undefined as unknown as ActorContext['assets'])
        else {
          actorLoading = true
          void prepareLegacyActor().then(
            ([assets]) => bind(assets),
            (error: unknown) => {
              if (disposed || actorEpoch !== epoch) return
              actorLoading = false
              root.removeFromParent()
              hooks.error(error instanceof Error ? error.message : String(error))
            },
          )
        }
      }
    } else actor?.call('update', (a) => a.update(structuredClone(next)))
    syncPosture()
    const primary = widgets[0].sync(pair?.views[0] ?? next, hooks.owner(pair ? 0 : undefined))
    if (
      subject &&
      (pair ||
        subject.owner !== hooks.owner() ||
        !next.spec.widgets?.some((w) => w.id === subject?.id && plugins.widgets.get(w.type)))
    ) {
      subject = undefined
      orbit(0, 0.335, 1)
    }
    if (!pair) widgets[0].focus(next.projects && !subject?.parts ? subject?.id : undefined)
    const secondary = pair ? widgets[1].sync(pair.views[1], hooks.owner(1)) : false
    if (!pair) {
      widgets[0].visible(true)
      widgets[1].clear()
    }
    if (primary || secondary || actorChanged) stage.shadow()
    let changed = switched || primary || secondary || actorChanged
    if (pair) {
      if (!split) {
        const rail = portalFrame(kit?.room.oak)
        scene.add(rail.mesh)
        const otherShadow = originalShadow.clone()
        // The second shadow covers only a half-screen. Neither shadow is
        // invalidated by a view change, including the opening animation.
        otherShadow.mapSize.set(1024, 1024)
        const position = pair.active ? 1 : -1
        split = {
          rooms: [new RoomState(pair.views[0]), new RoomState(pair.views[1])],
          active: pair.active,
          panes: pairedViews(canvas.clientWidth, canvas.clientHeight, position),
          rail,
          otherShadow,
          position,
          motion: { kind: 'opening', start: performance.now(), from: position, to: 0 },
        }
        const opening = split
        stage.compare({
          get panes() {
            return opening.panes
          },
          prepare: preparePane,
        })
        changed = true
      } else {
        split.active = pair.active
        split.rooms.forEach((room, i) => {
          if (room.show(pair.views[i], reduced, !!drag && drag.index === i)) {
            if (!room.moving) room.advance(performance.now(), kit?.balance)
            changed = true
          }
        })
      }
    } else if (split) {
      const anchor = adopted ?? split.active
      split.active = anchor
      single = split.rooms[anchor]
      single.show(next, reduced)
      split.motion = {
        kind: 'closing',
        start: performance.now(),
        from: split.position,
        to: anchor ? 1 : -1,
      }
      changed = true
    } else {
      if (single.view.spec.meta.id !== next.spec.meta.id) single.featured = undefined
      if (single.show(next, switched || reduced, !!drag)) changed = true
    }
    drag = undefined
    if (!changed) return
    if (actorChanged && portrait.active()) portrait.refresh(portraitReference())
    began = performance.now()
    stage.request()
  }
  function indexAt(x: number, y: number) {
    if (!split) return 0
    const box = canvas.getBoundingClientRect()
    return paneAt(split.panes, x - box.left, y - box.top)
  }
  function point(x: number, y: number, index: number) {
    const r = canvas.getBoundingClientRect(),
      pane = split?.panes[index]
    if (pane) pose(pane)
    pointer.set(
      (2 * (x - r.left - (pane?.x ?? 0))) / (pane?.width ?? r.width) - 1,
      1 - (2 * (y - r.top - (pane?.y ?? 0))) / (pane?.height ?? r.height),
    )
    if (stage.optical()) pointer.multiplyScalar(lensScale(pointer.x, pointer.y, stage.lensBarrel()))
    ray.setFromCamera(pointer, camera)
  }
  let hoverPane: number | undefined
  function pick(x: number, y: number, press = false) {
    if (!single || portrait.active() || navigation.mode() === 'bird' || navigation.visiting()) return
    const index = indexAt(x, y)
    if (index < 0) return
    // Adoption is already atomic. Until the visual collapse finishes, the
    // expanding pane remains pickable in its actual, still-moving viewport.
    if (split?.motion.kind === 'closing' && index !== split.active) return
    hoverPane = split ? index : undefined
    if (split && press && index !== split.active) hooks.select(index)
    const room = split?.rooms[index] ?? single
    if (placed !== room) placeItems(room)
    point(x, y, index)
    if (!split && hooks.editingParts()) {
      const hit = widgets[0].pickPart(ray)
      return hit && 'part:' + hit.id + ':' + encodeURIComponent(hit.name)
    }
    const picked = widgets[layerIndex(index)].pick(ray)
    if (picked) return picked
    if (actor?.call('pick', (a) => a.pick?.(ray))) return 'host'
    if (!kit) return
    if (room.shown.size) {
      const tile = kit.items?.call('pick', (widget) => widget.pick?.(ray))
      if (tile) return tile
    } else if (!kit.table.phonograph.userData.entityId) return
    // An explicitly bound player can be picked even on a desk without any ledger tiles.
    if (ray.intersectObject(kit.table.phonograph, false).length) return 'player'
  }
  function local(x: number, y: number, height: number, index: number) {
    point(x, y, index)
    return ray.ray.intersectPlane(new THREE.Plane(new V(0, 1, 0), -height), new V())
  }
  function animateSpeech() {
    if (!single || reduced || performanceState.manipulating()) return
    performanceState.clear()
    const now = performance.now()
    actor?.call('speak', (a) => a.speak?.(now / 1000))
    began ??= now
    actorUntil = Math.max(actorUntil, now + 990)
    stage.request()
  }
  function orbit(y: number, pitch: number, magnification: number) {
    resetNavigation()
    shot = undefined
    yaw = y
    elevation = clamp(pitch, 0.06, 1.21)
    zoom = clamp(magnification, 0.74, 8)
    pose(split?.panes[split.active])
    hooks.orient(yaw)
    stage.request()
  }
  function travel(to: Angle, ms: number) {
    resetNavigation()
    if (reduced || !ms) return orbit(...to)
    shot = { kind: 'camera', from: angle(), to, start: performance.now(), ms }
    stage.request()
  }
  function carry(key: string, from: number, ms: number) {
    if (!split || reduced) return
    const item = split.rooms[from]?.shown.get(key)
    if (!item) throw Error('门里没有选中的物件')
    const a = coords(from)[key],
      b = coords(1 - from).pan
    const normalized = (p: typeof a) => ({ x: p.x / canvas.clientWidth, y: p.y / canvas.clientHeight })
    shot = {
      kind: 'carry',
      key,
      from: normalized(a),
      to: normalized(b),
      start: performance.now(),
      ms,
      distance: camera.position.distanceTo(item.at),
    }
    stage.request()
  }
  function release() {
    drag = undefined
    hooks.dragging()
    if (split) {
      for (const room of split.rooms) room.advance(performance.now(), kit?.balance)
    } else placed = undefined
    stage.request()
  }
  function stopDirection(restore = true) {
    shot = undefined
    hooks.dragging()
    if (restore && drag) release()
  }
  const gestures = installGestures(canvas, {
    pick,
    hover: (key, mode) => hooks.hover(key, mode, hoverPane),
    canEdit: hooks.canEdit,
    gestureOwner(key) {
      const sameSession = hooks.gestureOwner()
      if (!key?.startsWith('widget:') && !key?.startsWith('part:')) return sameSession
      const sameMount = widgets[layerIndex(split?.active ?? 0)].capture(key.split(':')[1])
      const pressedWorld = world
      return () => sameSession() && sameMount() && world === pressedWorld
    },
    orbit(dx, dy) {
      if (portrait.active()) {
        portrait.orbit(dx, dy)
        pose()
        return stage.request()
      }
      if (navigation.mode() !== 'orbit') return navigation.orbit(dx, dy)
      followHand = false
      orbit(yaw - dx * 0.005, elevation + dy * 0.004, zoom)
    },
    zoom(f) {
      if (portrait.active()) {
        portrait.magnify(f)
        pose()
        return stage.request()
      }
      if (navigation.mode() !== 'orbit') return navigation.zoom(f)
      followHand = false
      orbit(yaw, elevation, zoom * f)
    },
    drag(key, x, y) {
      const index = indexAt(x, y)
      if (index < 0) return
      const p = local(x, y, desk.top + 0.219, index)
      if (p) {
        drag = { key, at: p, index }
        if (split) hooks.dragging(index === split.active ? undefined : index)
        stage.request()
      }
    },
    end(key, x, y, moved) {
      if (portrait.active()) return
      hooks.dragging()
      if (!key) {
        if (drag) release()
        else if (!moved && !split && hooks.canEdit() && !hooks.editingParts()) {
          point(x, y, 0)
          const activated =
            (navigation.mode() !== 'bird' || single.view.spec.board) &&
            world?.call('activate', (w) => w.activate?.(ray))
          if (activated === 'signal') hooks.signal()
          if (activated) return
          navigation.ground(ray.ray)
        }
        return
      }
      if (key === 'player' || key === 'host') {
        if (key === 'host') animateSpeech()
        hooks.drop(key)
        return
      }
      if (!hooks.canEdit()) {
        release()
        return
      }
      try {
        if (key.startsWith('part:')) {
          const [, id, part] = key.split(':')
          if (!moved && hooks.editingParts()) hooks.part(id, decodeURIComponent(part))
          return
        }
        if (key.startsWith('widget:')) {
          const [, id, action] = key.split(':')
          if (!moved) hooks.widget(id, action, branches()?.active)
          return
        }
        const index = indexAt(x, y)
        if (split && split.motion.kind !== 'closing' && moved && index !== split.active) {
          if (index < 0 || !hooks.transfer(split.active, key)) release()
          return
        }
        const room = selected(),
          view = room.view
        const id = key.split('/')[1]
        if (key.startsWith('entry/')) {
          const pan = coords().pan,
            r = canvas.getBoundingClientRect()
          const radius = Math.abs(
            screen(room.pan.clone().add(new V(0.3, 0, 0)), split?.panes[split.active]).x - pan.x,
          )
          const inTray = Math.hypot(x - r.left - pan.x, y - r.top - pan.y) < Math.max(32, radius)
          const was = view.ledger.find((l) => l.id === id)?.included
          const include = moved ? inTray : !was
          if (include === was) {
            release()
            return
          }
          const previous = room.featured
          room.featured = id
          try {
            hooks.drop(key, include)
          } catch (e) {
            room.featured = previous
            throw e
          }
        } else if (key.startsWith('task/')) {
          if (!moved) hooks.drop(key, !view.tasks.find((t) => t.id === id)?.done)
          else {
            const p = local(x, y, desk.top + 0.03, index)
            if (!p) {
              release()
              return
            }
            hooks.drop(key, [p.x - desk.x, p.z - desk.z])
          }
        } else release()
      } catch (e) {
        release()
        hooks.error(e instanceof Error ? e.message : String(e))
      }
    },
  })
  const resize = () => {
    if (canvas.clientWidth && canvas.clientHeight) {
      stage.resize()
      if (split) split.panes = pairedViews(canvas.clientWidth, canvas.clientHeight, split.position)
      pose(split?.panes[split.active])
      navigation.resize()
    }
  }
  resize()
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  const format = (light: THREE.Texture) =>
    light.format === THREE.RGBA_ASTC_4x4_Format
      ? 'ASTC'
      : light.format === THREE.RGBA_BPTC_Format
        ? 'BC7'
        : light.format === THREE.RGBA_ETC2_EAC_Format
          ? 'ETC2'
          : 'RGBA8'
  function metrics() {
    const live = stage.metrics()
    const light = lightmap ? maps.get(lightmap) : undefined
    if (light) live.renderer += ' · ' + format(light)
    return { ...live, presence: performanceState.diagnostics() }
  }
  return {
    show,
    enterInterior(config: AssemblyConfig, saved?: InteriorPose) {
      if (split || portrait.active()) return false
      const space = interiorVisit(config)
      if (!space) return false
      shot = undefined
      if (!navigation.enterVisit(space, saved)) return false
      document.querySelector('#room')?.setAttribute('data-interior-visit', '')
      visitSignature = JSON.stringify(config)
      return true
    },
    exitInterior() {
      navigation.exitVisit()
      document.querySelector('#room')?.removeAttribute('data-interior-visit')
      visitSignature = undefined
    },
    visitingInterior: navigation.visiting,
    interiorPose: navigation.visitPose,
    reviewAppearance,
    previewAppearance(draft: ActorAppearance | undefined) {
      return (
        actor?.call('previewAppearance', (a) => {
          const supported =
            a.capabilities?.() ?? (actorId && plugins.actors.get(actorId)?.customize?.capabilities)
          if (!a.previewAppearance || !supported || !supported.preview) return false
          a.previewAppearance(draft && structuredClone(draft))
          return supported
        }) ?? false
      )
    },
    pedestal: () => actor?.call('pedestal', (a) => a.pedestal?.()),
    setPedestal: (visible: boolean) => actor?.call('setPedestal', (a) => a.setPedestal?.(visible)),
    portrait(framing?: Framing, angle?: number) {
      if (framing && split) return
      shot = undefined
      resetNavigation()
      portrait.frame(framing, angle, performance.now(), portraitReference(), reduced)
      const next = framing ? portrait.scene : scene
      if (actorRoot && actorRoot.parent !== next) next.add(actorRoot)
      stage.inspect(framing ? portrait.scene : undefined)
      if (!framing) stage.shadow()
      pose()
      stage.request()
    },
    cue: performanceState.cue,
    // C1 applications borrow the live work surface, never a route-specific scene.
    workSurface() {
      if (!kit?.table.group || !actorRoot || disposed) return
      const table = new THREE.Box3().setFromObject(kit.table.group)
      table.max.y = desk.top
      return {
        scene,
        camera,
        canvas: renderer.domElement,
        table,
        from: actorRoot.getWorldPosition(new V()),
        sunDirection: () => exterior.sun.position.clone().sub(exterior.sun.target.position).normalize(),
        lens(id: string) {
          const lens = plugins.lenses.get(id)
          if (lens && stage.atmosphere) stage.setCamera(lens.id, lens)
        },
        request: () => stage.request(),
        shadow: () => stage.shadow(),
      }
    },
    motionRoom,
    workTask,
    interrupt,
    manipulating: performanceState.manipulating,
    cueLine: performanceState.line,
    syncPresence(view: HabitatView) {
      performanceState.cue(
        riskCue(
          'history',
          view.projects?.find((p) => p.atRisk.length),
        ),
      )
    },
    suspendWidgets() {
      performanceState.clear()
      resetNavigation()
      pose()
      widgets.forEach((layer) => layer.clear())
    },
    drive: navigation.drive,
    snapshot: navigation.snapshot,
    restore(...args: Parameters<typeof navigation.restore>) {
      if (split || portrait.active()) return false
      shot = undefined
      return navigation.restore(...args)
    },
    outdoor(settings?: Partial<OutdoorSettings>) {
      if (settings?.minutes !== undefined || settings?.deskShadows !== undefined) stage.shadow()
      const before =
        settings?.minutes === undefined
          ? undefined
          : world?.call('outdoor', (w) => w.outdoor?.())?.minutes
      const next = world?.call('outdoor', (w) => w.outdoor?.(settings))
      if (before !== undefined && next && before !== next.minutes)
        hooks.clockChanged?.(before, next.minutes)
      return next
    },
    setRenderMode: stage.setRenderMode,
    renderMode: stage.renderMode,
    setMode(value: NavigationMode) {
      if (split) return
      navigation.exitVisit()
      document.querySelector('#room')?.removeAttribute('data-interior-visit')
      visitSignature = undefined
      shot = undefined
      navigation.setMode(value)
    },
    interactionBusy: (pane = 0) => widgets[pane]?.moving() ?? false,
    play(snapshot: Snapshot, pane = 0) {
      if (!reduced) {
        const hands = widgets[pane]?.play(snapshot, !split && !pane && canManipulate())
        if (hands) {
          if (navigation.mode() !== 'orbit') orbit(0.205, 0.092, 1.47)
          followHand = true
          director?.yieldRoot()
          performanceState.manipulate(hands)
        }
      }
      stage.shadow()
      stage.request()
    },
    opticsAvailable: !!stage.atmosphere,
    metrics,
    coords,
    speak: animateSpeech,
    orbit(yaw: number, pitch: number, zoom: number) {
      subject = undefined
      orbit(yaw, pitch, zoom)
    },
    physics: (pane = 0) => widgets[pane]?.physics(),
    switchPhysics(id: string) {
      widgets[0].switchPhysics(id)
      stage.request()
    },
    playPhysics(state: PhysicsState, command: PhysicsCommand, before: PhysicsObservation) {
      if (!reduced) {
        const hands = widgets[0].playPhysics(state, canManipulate() ? command : undefined, before)
        if (hands) {
          if (navigation.mode() !== 'orbit') orbit(0.205, 0.092, 1.47)
          followHand = true
          director?.yieldRoot()
          performanceState.manipulate(hands)
        }
      }
      stage.shadow()
      stage.request()
    },
    parts: widgets[0].parts,
    inspectParts: widgets[0].inspectParts,
    frameParts(id: string) {
      if (split) return
      subject = { id, owner: hooks.owner(), parts: true }
      widgets[0].focus()
      const size = single.view.spec.ecs?.find((e) => e.id === id)?.size ?? 0.5
      orbit(0.32, 0.16, clamp(0.88 / size, 1, 5.6))
    },
    focusProject(id?: string) {
      if (split || navigation.mode() !== 'orbit') return
      widgets[0].focus(id)
      subject = id ? { id, owner: hooks.owner() } : undefined
      if (id) travel([-0.16, camera.aspect < 0.93 ? 0.195 : 0.095, 1.63], 415)
      else orbit(0.205, 0.092, 1.47)
    },
    frameWidget(id: string, magnification = 2.8) {
      if (split) return
      subject = { id, owner: hooks.owner() }
      orbit(0.36, 0.29, magnification)
    },
    frameAt(
      point: [number, number, number],
      yaw: number,
      pitch: number,
      zoom: number,
      distance?: number,
    ) {
      if (split) return
      subject = undefined
      focusPoint = { point: new V(...point), owner: hooks.owner(), distance }
      orbit(yaw, pitch, zoom)
    },
    angle,
    travel,
    carry,
    stopDirection,
    finishSplit,
    home() {
      focusPoint = undefined
      subject = undefined
      orbit(0, 0.335, 1)
    },
    diagnostics: () => {
      const light = lightmap ? maps.get(lightmap) : undefined
      return {
        lighting:
          light && kit
            ? {
                format: format(light),
                courtyard: [kit.garden.atlas.size, Math.ceil(kit.garden.atlas.height / 64) * 64],
                size: light.mipmaps![0].width,
                mipLevels: light.mipmaps!.length,
                channel: light.channel,
              }
            : null,
        metrics: metrics(),
        coords: coords(),
        widgets: widgets[0].diagnostics(),
        interaction: widgets[0].interaction(),
        physics: widgets[0].physics(),
        navigation: {
          mode: navigation.mode(),
          position: camera.position.toArray(),
          direction: camera.getWorldDirection(new V()).toArray(),
          moving: navigation.moving(),
        },
        viewpoint: navigation.snapshot(),
        outdoor: world?.call('diagnostics', (w) => w.diagnostics?.()),
        renderMode: stage.renderMode(),
        graphics: { ...renderer.info.memory },
        lens: !!stage.atmosphere,
        frame: selected().frame,
        portals: split && {
          phase: split.motion.kind,
          active: split.active,
          progress: 1 - Math.abs(split.position),
          panes: split.rooms.map((room, i) => ({
            viewport: split!.panes[i],
            coords: coords(i),
            frame: room.frame,
            tilt: room.tilt,
            ae: stage.exposure(i),
          })),
        },
        skin,
        yaw,
        elevation,
        zoom,
        settledMs,
        animated: settling(),
        workTask: taskPerformance?.diagnostics(),
        motion: director?.diagnostics(),
        guide: actor?.call('diagnostics', (a) => a.diagnostics?.()),
        tilt: selected().tilt,
      }
    },
    dispose() {
      if (disposed) return
      releaseMotion()
      starting = undefined
      taskPerformance?.dispose()
      performanceState.clear()
      disposed = true
      pendingWorld = undefined
      actorEpoch++
      observer.disconnect()
      navigation.dispose()
      gestures()
      finishSplit()
      widgets.forEach((layer) => layer.clear())
      actor?.dispose()
      world?.dispose()
      for (const map of maps.values()) map.dispose()
      for (const texture of environmentMaps.values()) texture.dispose()
      for (const texture of previewEnvironments.values()) texture.dispose()
      tree?.dispose()
      loader.dispose()
      exterior?.dispose()
      void deskPromise?.then(
        (loaded) => loaded.dispose(),
        () => {},
      )
      void previewPromise?.then(
        (loaded) => loaded.dispose(),
        () => {},
      )
      void roomPromise?.then(
        (loaded) => loaded.dispose(),
        () => {},
      )
      stage.dispose()
    },
  }
}
export type HabitatStage = Awaited<ReturnType<typeof mountHabitat>>
