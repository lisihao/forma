import * as THREE from 'three'
import { desk, type HabitatView, type WorldSkinId } from '../composer/habitat'
import { worldSkins } from '../composer/world-skins'
import { habitatLights, readWorldResource } from '../composer/world-resources'
import { createWorldAssetLoader, decodeImage, loadImageBatch } from '../studio/world-assets'
import { unpackGeometry } from '../spatial/packed-geometry'
import { createHabitatInterior } from './interior'
import { createBasisDecoder } from '../spatial/basis-texture'
import { defaultCamera, displayScale, lensScale } from '../spatial/camera-profile'
import { demandView } from '../spatial/demand-view'
import { createWeather } from '../spatial/sky-weather'
import { WorldFigures } from '../spatial/world-figure'
import { createDesktopItems, type Rest } from '../spatial/desktop-items'
import { decodeVessel } from '../spatial/window-bay'
import { createCourtyard } from '../spatial/courtyard'
import { createPersimmonTree } from '../spatial/orchard'
import { balanceOrigin, desktopLabels, desktopLayout, tweenRest } from './layout'
import { installGestures } from './touch'

type Hooks = {
  frame: () => void
  error: (text: string) => void
  orient: (radians: number) => void
  drop: (key: string, point?: [number, number] | boolean) => void
  hover: (key?: string, mode?: 'focus' | 'peek') => void
  canEdit: () => boolean
}
function furnish(
  view: HabitatView,
  assets: Awaited<ReturnType<typeof finishes>>,
  modern: boolean,
  light?: THREE.Texture,
) {
  const interior = createHabitatInterior(view.projection.room, assets, modern)
  const garden = createCourtyard(modern, {
      surfaces: assets.masonry,
      lighting: light ? (modern ? assets.gallery : assets.courtyard) : undefined,
    }),
    items = createDesktopItems(modern, { walnut: assets.deskMaps.walnut, linen: assets.linen })
  const { group, room, balance, surfaces } = interior
  if (light) {
    // The KTX alpha is contact AO. Reuse the lightmap sample for occlusion
    // instead of requesting another sampler or changing the draw graph.
    for (const { material } of surfaces) {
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
  group.add(garden.group, items.group)
  return {
    group,
    room,
    balance,
    table: interior.table,
    garden,
    items,
    dispose() {
      garden.dispose()
      items.dispose()
      interior.dispose()
    },
  }
}
async function loadLighting(renderer: THREE.WebGLRenderer) {
  const maps = new Map<WorldSkinId, THREE.Texture>()
  if (new URLSearchParams(location.search).get('lightmap') === 'off') return maps
  const names = Object.keys(habitatLights) as WorldSkinId[]
  const [decode, bytes] = await Promise.all([
    readWorldResource('/habitat/basis.wasm.gzip').then((wasm) => createBasisDecoder(renderer, wasm)),
    Promise.all(names.map((name) => readWorldResource(habitatLights[name]))),
  ])
  try {
    for (const [i, skin] of names.entries()) {
      const map = decode(bytes[i])
      maps.set(skin, map)
      if (
        map.mipmaps?.[0]?.width !== 2048 ||
        map.mipmaps?.[0]?.height !== 2048 ||
        map.mipmaps?.length !== 12
      )
        throw Error('不支持的光照图尺寸')
      map.channel = 1
      map.name = skin
    }
  } catch (error) {
    for (const map of maps.values()) map.dispose()
    throw error
  }
  return maps
}
const V = THREE.Vector3
const image = async (key: string) =>
  createImageBitmap(
    new Blob([(await readWorldResource(key)).slice()], {
      type: key.endsWith('.webp') ? 'image/webp' : 'image/jpeg',
    }),
    { colorSpaceConversion: 'none', premultiplyAlpha: 'none' },
  )
async function finishes() {
  const [
    oak,
    art,
    vessel,
    glaze,
    normal,
    walnut,
    polish,
    grain,
    masonry,
    courtyard,
    gallery,
    bark,
    linen,
  ] = await loadImageBatch([
    readWorldResource('/habitat/oak.webp').then((b) => decodeImage(b, 1280)),
    readWorldResource('/habitat/art.webp').then((b) => decodeImage(b, 512)),
    readWorldResource('/habitat/vase.fgp')
      .then((b) => unpackGeometry(b, 'mesh'))
      .then(decodeVessel),
    image('/objects/vase.jpg'),
    image('/objects/vase-normal.jpg'),
    image('/habitat/walnut.webp'),
    image('/habitat/polish.webp'),
    image('/habitat/polish-normal.webp'),
    image('/habitat/court-finish.webp'),
    image('/habitat/courtyard.webp'),
    image('/habitat/studio-court.webp'),
    image('/habitat/bark.webp'),
    image('/habitat/linen.webp'),
  ])
  return {
    oak,
    art,
    vessel,
    glaze,
    normal,
    deskMaps: { walnut, polish, grain },
    masonry,
    courtyard,
    gallery,
    bark,
    linen,
    dispose() {
      for (const bitmap of [
        oak,
        art,
        glaze,
        normal,
        walnut,
        polish,
        grain,
        masonry,
        courtyard,
        gallery,
        bark,
        linen,
      ])
        if ('close' in bitmap) bitmap.close()
    },
  }
}
const ease = (v: number) => v * v * (3 - 2 * v)
const clamp = THREE.MathUtils.clamp
export async function mountHabitat(canvas: HTMLCanvasElement, hooks: Hooks) {
  const loader = createWorldAssetLoader(async (path) => {
    switch (path) {
      case '/guide/lin.fgm':
        return unpackGeometry(await readWorldResource('/habitat/lin.fgp'), 'fgm')
      case '/guide/lin.png':
        return readWorldResource('/habitat/lin.webp')
      case '/guide/wardrobe.png':
        return readWorldResource('/habitat/wardrobe.webp')
      default:
        throw Error('未知人物资源 ' + path)
    }
  })
  let began: number | undefined, settledMs: number | undefined
  async function prepare() {
    const textures = finishes()
    let view: ReturnType<typeof demandView> | undefined
    try {
      const [assets, person] = await Promise.all([textures, loader.character('/guide/lin.fgm')])
      view = demandView(canvas, paint, () => {
        if (began !== undefined && !transition && !speechEnd) {
          settledMs = performance.now() - began
          began = undefined
        }
        hooks.frame()
      })
      const maps = await loadLighting(view.renderer)
      return { assets, person, maps, stage: view }
    } catch (error) {
      loader.dispose()
      view?.dispose()
      void textures.then(
        (loaded) => loaded.dispose(),
        () => {},
      )
      throw error
    }
  }
  const { assets, person, maps, stage } = await prepare()
  const { scene, camera, renderer } = stage
  const exterior = createWeather(scene, stage.atmosphere),
    tree = createPersimmonTree(17, assets.bark),
    cast = new THREE.Group()
  const daylight = { center: new V(), radius: 2 }
  const figures = new WorldFigures(cast, hooks.error, daylight)
  tree.group.position.set(4.34, -0.22, -1.51)
  scene.add(tree.group, cast)
  const ray = new THREE.Raycaster(),
    pointer = new THREE.Vector2()
  const target = new V()
  let yaw = 0,
    elevation = 0.335,
    zoom = 1,
    skin: WorldSkinId,
    featured: string | undefined
  let kit: ReturnType<typeof furnish>
  let view: HabitatView,
    shown = new Map<string, Rest>(),
    from = shown,
    source: HabitatView['environment'],
    frame: HabitatView['environment']
  let transition: { start: number; ms: number } | undefined,
    speechEnd = 0,
    drag: { key: string; at: THREE.Vector3 } | undefined
  let lastSignature = '',
    lastCharacter = ''
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  function pose() {
    const narrow = camera.aspect < 0.78
    target.set(desk.x - 0.08, narrow ? 1.32 : 1.165, desk.z - 0.12)
    const angle = Math.min(
      96,
      Math.max(38, THREE.MathUtils.radToDeg(2 * Math.atan(0.537 / camera.aspect))),
    )
    camera.fov = angle
    const radius = 3.18
    const across = Math.min(
      radius * Math.cos(elevation),
      (Math.sin(yaw) > 0 ? 6.35 - target.x : target.x - 0.05) /
        Math.max(0.001, Math.abs(Math.sin(yaw))),
      (Math.cos(yaw) > 0 ? 5.94 - target.z : target.z - 0.06) /
        Math.max(0.001, Math.abs(Math.cos(yaw))),
    )
    camera.position.set(
      target.x + Math.sin(yaw) * across,
      Math.min(3.37, target.y + radius * Math.sin(elevation)),
      target.z + Math.cos(yaw) * across,
    )
    camera.zoom = zoom
    camera.lookAt(target)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
  }
  function screen(world: THREE.Vector3) {
    const p = world.clone().project(camera)
    if (stage.optical()) {
      const scale = displayScale(p.x, p.y)
      p.x *= scale
      p.y *= scale
    }
    return {
      x: ((1 + p.x) * canvas.clientWidth) / 2,
      y: ((1 - p.y) * canvas.clientHeight) / 2,
      visible: p.z <= 1 && p.z >= -1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1,
    }
  }
  function coords() {
    const points: Record<string, ReturnType<typeof screen>> = {}
    for (const [id, t] of shown) points[id] = screen(t.at)
    points.pan = screen(
      kit.balance.left.position
        .clone()
        .add(balanceOrigin)
        .add(new V(0, 0.05, 0)),
    )
    points.desk = screen(new V(3.06, desk.top + 0.01, 3.09))
    points.player = screen(new V(desk.x + 1.27, desk.top + 0.068, desk.z - 0.49))
    const head = figures.characters()[0]?.head
    if (head) points.host = screen(new V(head.x, head.y - 0.18, head.z))
    return points
  }
  function arrange(t: number) {
    const { balance, items, garden } = kit
    frame = { ...view.environment }
    for (const k of Object.keys(frame) as (keyof typeof frame)[])
      frame[k] = THREE.MathUtils.lerp(source[k], frame[k], t)
    balance.set(frame.scaleTilt, frame.lampGlow)
    const poses = desktopLayout(view, balance.left.position, balance.right.position, featured)
    for (const [k, r] of poses) {
      tweenRest(r, from.get(k), t)
      if (drag?.key === k) {
        r.at.copy(drag.at)
        r.rotation.x = 0.39
      }
    }
    shown = poses
    items.place(shown, view.links, desk.top, frame.lampGlow)
    tree.set(frame.fruitCount, frame.weather)
    garden.set(frame.weather)
    // Editing a ledger row must not jump the whole rain field back up.
    exterior.set(frame, worldSkins[skin].modern, source.rain === view.environment.rain ? 1 : t)
  }
  function paint(now: number) {
    if (!view) return false
    if (transition) {
      const t = transition.ms ? clamp((now - transition.start) / transition.ms, 0, 1) : 1
      arrange(ease(t))
      if (t >= 1) {
        transition = undefined
        stage.shadow()
      }
    } else if (drag) arrange(1)
    if (speechEnd) {
      figures.tick(now / 1000, camera.position)
      if (now >= speechEnd) speechEnd = 0
    }
    return !!transition || !!speechEnd
  }
  function show(next: HabitatView, nextSkin: WorldSkinId) {
    const style = worldSkins[nextSkin]
    stage.setCamera(next.spec.meta.camera ?? defaultCamera)
    const signature = JSON.stringify([
      { ...next.spec, meta: { ...next.spec.meta, camera: undefined } },
      nextSkin,
      featured,
    ])
    if (signature === lastSignature && !drag) return
    lastSignature = signature
    const switched = skin !== nextSkin
    if (view?.spec.meta.id !== next.spec.meta.id) featured = undefined
    if (switched) {
      kit?.dispose()
      skin = nextSkin
      const room = next.projection.room
      daylight.center.set(room.w * 0.5, room.enclosure!.height * 0.6, 0)
      kit = furnish(next, assets, style.modern, maps.get(skin))
      stage.setupEnvironment(kit.room.group, next.projection.room.w, next.projection.room.d)
      kit.group.add(kit.room.group)
      scene.add(kit.group)
      scene.environmentIntensity = style.reflection
      renderer.toneMappingExposure = style.exposure
      stage.watchCasters(kit.group)
    }
    const characterKey = JSON.stringify([next.guide.name, next.guide.pose])
    if (lastCharacter !== characterKey) {
      figures.update(
        next.projection,
        { specs: [next.guide], states: next.characters, assets: person, worldId: person },
        camera.position,
        performance.now() / 1000,
      )
      lastCharacter = characterKey
      stage.watchCasters(cast)
    }
    const changeSky = frame && frame.weather !== next.environment.weather
    source = frame ?? next.environment
    from = shown
    view = next
    kit.items.update(desktopLabels(view))
    began = performance.now()
    transition = { start: began, ms: switched || reduced ? 0 : changeSky ? 890 : 410 }
    drag = undefined
    stage.request()
  }
  function point(x: number, y: number) {
    const r = canvas.getBoundingClientRect()
    pointer.set((2 * (x - r.left)) / r.width - 1, 1 - (2 * (y - r.top)) / r.height)
    if (stage.optical()) pointer.multiplyScalar(lensScale(pointer.x, pointer.y))
    ray.setFromCamera(pointer, camera)
  }
  function pick(x: number, y: number) {
    if (!kit) return
    point(x, y)
    const tile = ray.intersectObject(kit.items.mesh, false)[0]
    if (tile?.instanceId !== undefined) return kit.items.at(tile.instanceId)
    if (ray.intersectObject(kit.table.phonograph, false).length) return 'player'
    if (ray.intersectObjects(figures.meshes(), false).length) return 'host'
  }
  function local(x: number, y: number, height: number) {
    point(x, y)
    return ray.ray.intersectPlane(new THREE.Plane(new V(0, 1, 0), -height), new V())
  }
  function animateSpeech() {
    if (!view || reduced) return
    const now = performance.now()
    figures.speak('host', now / 1000, 1)
    began ??= now
    speechEnd = now + 990
    stage.request()
  }
  const gestures = installGestures(canvas, {
    pick,
    hover: hooks.hover,
    canEdit: hooks.canEdit,
    orbit(dx, dy) {
      yaw -= dx * 0.005
      elevation = clamp(elevation + dy * 0.004, 0.06, 1.21)
      pose()
      hooks.orient(yaw)
      stage.request()
    },
    zoom(f) {
      zoom = clamp(zoom * f, 0.74, 3.5)
      pose()
      stage.request()
    },
    drag(key, x, y) {
      const p = local(x, y, desk.top + 0.219)
      if (p) {
        drag = { key, at: p }
        stage.request()
      }
    },
    end(key, x, y, moved) {
      const restore = () => {
        drag = undefined
        arrange(1)
        stage.request()
      }
      if (!key) {
        if (drag) restore()
        return
      }
      if (key === 'player' || key === 'host') {
        if (key === 'host') animateSpeech()
        hooks.drop(key)
        return
      }
      if (!hooks.canEdit()) {
        restore()
        return
      }
      try {
        const id = key.split('/')[1]
        if (key.startsWith('entry/')) {
          const pan = coords().pan,
            r = canvas.getBoundingClientRect()
          const radius = Math.abs(
            screen(
              kit.balance.left.position
                .clone()
                .add(balanceOrigin)
                .add(new V(0.3, 0.05, 0)),
            ).x - pan.x,
          )
          const inTray = Math.hypot(x - r.left - pan.x, y - r.top - pan.y) < Math.max(32, radius)
          const was = view.ledger.find((l) => l.id === id)?.included
          const include = moved ? inTray : !was
          if (include === was) {
            restore()
            return
          }
          const previous = featured
          featured = id
          try {
            hooks.drop(key, include)
          } catch (e) {
            featured = previous
            throw e
          }
        } else if (key.startsWith('task/')) {
          if (!moved) hooks.drop(key, !view.tasks.find((t) => t.id === id)?.done)
          else {
            const p = local(x, y, desk.top + 0.03)
            if (!p) {
              restore()
              return
            }
            hooks.drop(key, [p.x - desk.x, p.z - desk.z])
          }
        } else restore()
      } catch (e) {
        restore()
        hooks.error(e instanceof Error ? e.message : String(e))
      }
    },
  })
  const resize = () => {
    if (canvas.clientWidth && canvas.clientHeight) {
      stage.resize()
      pose()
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
    const light = maps.get(skin)
    if (light) live.renderer += ' · ' + format(light)
    return live
  }
  return {
    show,
    opticsAvailable: !!stage.atmosphere,
    metrics,
    coords,
    speak: animateSpeech,
    home() {
      yaw = 0
      elevation = 0.335
      zoom = 1
      pose()
      hooks.orient(yaw)
      stage.request()
    },
    diagnostics: () => {
      const light = maps.get(skin)
      return {
        lighting: light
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
        lens: !!stage.atmosphere,
        frame,
        skin,
        yaw,
        zoom,
        settledMs,
        animated: !!transition || !!speechEnd,
        guide: figures.characters()[0],
        tilt: kit.balance.left.position.y - kit.balance.right.position.y,
      }
    },
    dispose() {
      observer.disconnect()
      gestures()
      kit?.dispose()
      for (const map of maps.values()) map.dispose()
      tree.dispose()
      figures.clear()
      loader.dispose()
      exterior.dispose()
      assets.dispose()
      stage.dispose()
    },
  }
}
export type HabitatStage = Awaited<ReturnType<typeof mountHabitat>>
