import * as THREE from 'three'
import { readWorldResource } from '../../src/composer/world-resources'
import type { HabitatView } from '../../src/composer/habitat'
import type { WorldContext, WorldInstance } from '../../src/plugins/types'
import { homeConfig } from './config'
import { bindHomeEntities } from './entity-sync'
import { mountDeskDetails } from './room-objects'

/** Room-owned additions are disposed here; the furnished interior belongs to the host. */
export function mountHomeRoom(ctx: WorldContext): WorldInstance {
  const furnished = ctx.furnish({ modern: true })
  furnished.garden.visible = false
  const root = new THREE.Group()
  root.name = 'co-built-home-room'
  ctx.root.add(root)
  const releaseDetails = mountDeskDetails(root, ctx.desk)
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const standard = (color: number, options: THREE.MeshStandardMaterialParameters = {}) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...options })
    materials.add(m)
    return m
  }
  const flat = (color: number) => {
    const m = new THREE.MeshBasicMaterial({ color, fog: false })
    materials.add(m)
    return m
  }
  const mesh = (g: THREE.BufferGeometry, material: THREE.Material, name: string) => {
    geometries.add(g)
    const object = new THREE.Mesh(g, material)
    object.name = name
    root.add(object)
    return object
  }
  const box = (
    name: string,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
  ) => {
    const object = mesh(new THREE.BoxGeometry(w, h, d), material, name)
    object.position.set(x, y, z)
    object.castShadow = object.receiveShadow = true
    return object
  }
  const room = ctx.view.projection.room
  const width = room.w
  const height = room.enclosure!.height
  // The panorama is mounted beyond the open window, with enough margin for
  // ordinary camera movement. A shader replaces the daylight sky at night.
  const sky = flat(0x9daeb6)
  const skyPlane = mesh(new THREE.PlaneGeometry(25, 11.8), sky, 'home-lagoon')
  skyPlane.position.set(width / 2, 1.76, -8)
  const timeUniform = { value: 0.5 }
  let bitmap: ImageBitmap | undefined
  let panorama: THREE.Texture | undefined
  let disposed = false
  sky.onBeforeCompile = (shader) => {
    shader.uniforms.homeTime = timeUniform
    shader.fragmentShader =
      'uniform float homeTime;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
      #ifdef USE_MAP
        vec2 uv = vMapUv;
        vec3 photo = diffuseColor.rgb;
        float luma = dot(photo, vec3(.2126,.7152,.0722));
        float skyMask = smoothstep(.455, .49, uv.y);
        vec3 day = mix(photo, vec3(luma), .12) * vec3(.91,1.15,1.4);
        vec3 dusk = photo * vec3(1.08,.57,.41);
        vec3 water = photo * vec3(.036,.067,.126) + vec3(.001,.004,.009);
        vec3 sky = mix(vec3(.022,.048,.09), vec3(.002,.006,.024), smoothstep(.44,.85,uv.y));
        // Scatter pin lights along the photographed horizon. Use the measured
        // water luminance to break up the long, narrow reflections.
        vec2 grid = uv * vec2(160., 65.);
        vec2 cell = floor(grid);
        float seed = fract(sin(dot(cell, vec2(127.1,311.7))) * 43758.5453);
        vec2 local = fract(grid) - vec2(.14+.72*seed,.16+.68*fract(seed*47.));
        float star = step(.980,seed) * exp(-dot(local,local)*155.) * smoothstep(.5,.57,uv.y);
        float column = uv.x * 315.;
        float lit = fract(sin(floor(column)*13.17)*4173.);
        float dx = fract(column) - (.2+.6*fract(lit*39.2));
        float dy = uv.y - (.462+lit*.004);
        float pier = exp(-dx*dx*62. - dy*dy*490000.) * smoothstep(.48,.98,lit);
        float streak = exp(-dx*dx*40. - abs(dy)*49.) * step(dy,0.) * smoothstep(.75,.99,lit);
        vec3 night = mix(water,sky,skyMask) + vec3(.6,.78,1.) * star*.56
          + vec3(1.,.58,.23) * (pier * 1.2 + streak * max(0.,luma-.18)*.48);
        diffuseColor.rgb = homeTime < .25 ? day : homeTime < .75 ? dusk : night;
      #endif`,
      )
  }
  sky.customProgramCacheKey = () => 'co-built-home-lagoon-v1'
  if (typeof createImageBitmap !== 'undefined') {
    void readWorldResource('/plugins/world-co-built-home/lagoon.webp')
      .then((bytes) =>
        createImageBitmap(new Blob([bytes.slice()], { type: 'image/webp' }), {
          colorSpaceConversion: 'none',
          premultiplyAlpha: 'none',
          imageOrientation: 'flipY',
        }),
      )
      .then((image) => {
        if (disposed || ctx.signal.aborted) {
          image.close()
          return
        }
        bitmap = image
        panorama = new THREE.Texture(image)
        panorama.colorSpace = THREE.SRGBColorSpace
        panorama.needsUpdate = true
        sky.map = panorama
        sky.color.setHex(0xffffff)
        sky.needsUpdate = true
        ctx.request()
      })
      .catch((error: unknown) => {
        if (!disposed && !ctx.signal.aborted) ctx.error?.(`窗景加载失败：${String(error)}`)
      })
  }
  const curtain = standard(0xa69d90, { side: THREE.DoubleSide })
  const sheer = standard(0xe0d9cd, {
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
  })
  const curtainRail = standard(0x746655, { metalness: 0.45, roughness: 0.55 })
  // Folded continuous fabric, with shallow billow and a taper at the tie.
  const drape = (edge: number, side: number, mat: THREE.Material, layer: number) => {
    const g = new THREE.PlaneGeometry(0.8, height - 0.42, 24, 18)
    const p = g.getAttribute('position')
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        t = y / (height - 0.42) + 0.5
      const gather = 1 - 0.25 * Math.exp(-Math.pow((t - 0.35) / 0.13, 2))
      p.setXYZ(
        i,
        x * gather + side * 0.1 * Math.sin(Math.PI * t),
        y,
        0.035 * Math.sin((x + 0.4) * 31) + 0.025 * Math.sin(t * Math.PI),
      )
    }
    g.computeVertexNormals()
    const m = mesh(g, mat, 'linen-curtain')
    m.position.set(edge, height / 2, layer)
    m.receiveShadow = true
  }
  for (const side of [-1, 1]) {
    const edge = side < 0 ? 0.55 : width - 0.55
    const rail = mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.12, 12), curtainRail, 'curtain-rail')
    rail.rotation.z = Math.PI / 2
    rail.position.set(edge, height - 0.22, 0.24)
    drape(edge, side, curtain, 0.25)
    drape(edge - side * 0.25, side, sheer, 0.16)
    const tie = mesh(new THREE.TorusGeometry(0.11, 0.012, 7, 24), curtainRail, 'curtain-tie')
    tie.scale.set(1.6, 0.6, 1)
    tie.position.set(edge, 1.18, 0.31)
  }
  const wood = standard(0x68584a)
  const fabric = standard(0x89877d)
  const cushion = standard(0xaaa395)
  const dark = standard(0x393c38, { metalness: 0.42, roughness: 0.45 })
  const brass = standard(0xa08460, { metalness: 0.68, roughness: 0.37 })
  const green = standard(0x4f6654, { side: THREE.DoubleSide })
  const greenLight = standard(0x71836b, { side: THREE.DoubleSide })
  // Quiet reading chair, placed away from the desk and actor's central area.
  box('reading-chair-seat', fabric, 0.82, 0.48, 1.45, 0.76, 0.19, 0.72)
  const back = box('reading-chair-back', fabric, 0.82, 0.86, 1.12, 0.76, 0.82, 0.17)
  back.rotation.x = -0.08
  const pillow = mesh(new THREE.SphereGeometry(1, 24, 14), cushion, 'reading-chair-cushion')
  pillow.scale.set(0.33, 0.075, 0.3)
  pillow.position.set(0.82, 0.61, 1.42)
  pillow.castShadow = pillow.receiveShadow = true
  const backPillow = mesh(new THREE.SphereGeometry(1, 20, 12), cushion, 'reading-chair-back-cushion')
  backPillow.scale.set(0.28, 0.32, 0.07)
  backPillow.position.set(0.82, 0.91, 1.23)
  backPillow.rotation.x = -0.08

  for (const x of [0.52, 1.12])
    for (const z of [1.2, 1.7]) box('chair-leg', wood, x, 0.21, z, 0.055, 0.42, 0.055)
  // A low pile-woven rug visually joins chair and desk without an extra caster.
  const rug = box('woven-rug', fabric, 1.18, 0.012, 1.8, 1.85, 0.022, 1.7)
  rug.castShadow = false
  const pot = mesh(new THREE.CylinderGeometry(0.17, 0.12, 0.34, 18), standard(0x9a8c7a), 'plant-pot')
  pot.position.set(1.05, 0.17, 0.54)
  const stem = standard(0x5c6750)
  for (let i = 0; i < 9; i++) {
    const angle = i * 2.4
    const x = 1.05 + Math.cos(angle) * 0.16
    const z = 0.54 + Math.sin(angle) * 0.12
    const branch = mesh(
      new THREE.CylinderGeometry(0.007, 0.012, 0.68 + (i % 3) * 0.1, 6),
      stem,
      'plant-stem',
    )
    branch.position.set((1.05 + x) / 2, 0.64 + (i % 3) * 0.05, (0.54 + z) / 2)
    branch.rotation.z = -(x - 1.05) * 1.5
    const leaf = mesh(new THREE.SphereGeometry(1, 10, 7), i % 2 ? green : greenLight, 'plant-leaf')
    leaf.scale.set(0.13, 0.26, 0.014)
    leaf.position.set(x, 1.05 + (i % 3) * 0.09, z)
    leaf.rotation.z = (x - 1.05) * -2.4
    leaf.rotation.y = angle
    leaf.castShadow = true
  }
  // One small task lamp gives the room a readable warm practical at every time.
  const lx = ctx.desk.x + 0.85,
    lz = ctx.desk.z - 0.48,
    top = ctx.desk.top
  const foot = mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.035, 20), dark, 'home-lamp-foot')
  foot.position.set(lx, top + 0.02, lz)
  const pole = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.52, 10), brass, 'home-lamp-stem')
  pole.position.set(lx, top + 0.29, lz)
  const linen = standard(0xffebc5, { side: THREE.DoubleSide, emissive: 0xffab58 })
  const shade = mesh(
    new THREE.CylinderGeometry(0.07, 0.19, 0.19, 24, 1, true),
    linen,
    'home-lamp-shade',
  )
  shade.position.set(lx, top + 0.58, lz)
  const lampGlow = standard(0xe7cda8, { emissive: 0xd68b4d, emissiveIntensity: 0.45 })
  const bulb = mesh(new THREE.SphereGeometry(0.042, 12, 8), lampGlow, 'home-lamp-bulb')
  bulb.position.set(lx, top + 0.5, lz)
  const hook = new THREE.Group()
  hook.name = 'window-hook'
  root.add(hook)
  const pin = mesh(new THREE.SphereGeometry(0.025, 12, 8), brass, 'window-hook-pin')
  pin.removeFromParent()
  hook.add(pin)
  // The rod rises from the configured attachment point to the actual top beam.
  const rod = mesh(new THREE.CylinderGeometry(0.008, 0.008, 1, 10), brass, 'window-hook-rod')
  rod.removeFromParent()
  hook.add(rod)
  const ceilingCap = mesh(
    new THREE.CylinderGeometry(0.05, 0.05, 0.025, 16),
    brass,
    'window-hook-ceiling-cap',
  )
  ceilingCap.removeFromParent()
  hook.add(ceilingCap)
  const ring = mesh(new THREE.TorusGeometry(0.035, 0.007, 8, 24), brass, 'window-hook-ring')
  ring.removeFromParent()
  hook.add(ring)
  ring.position.set(0, -0.035, 0)
  // A practical behind the shoulder reaches PBR and the pilot's point-light pass.
  const rim = new THREE.PointLight(0xffdcc4, 0, 2.45, 2)
  rim.name = 'home-portrait-rim'
  // Reserve one unlit socket. Inserting a pendant substitutes its own point
  // light for this slot, keeping Three's light-count shader variants stable.
  const socket = new THREE.PointLight(0xffbb76, 0, 2.4, 2)
  socket.name = 'empty-window-socket'
  root.add(rim, socket)
  const syncSocket = ({ spec }: HabitatView) => {
    socket.visible = !spec.widgets?.some((w) => w.id === 'window_hook' && w.asset)
  }
  syncSocket(ctx.view)
  const placeRim = ({ guide }: HabitatView) =>
    rim.position.set(guide.pose.x + 0.62, 1.91, guide.pose.z - 0.58)
  placeRim(ctx.view)

  const palettes = { day: 0xc5d1cd, dusk: 0xc29c8a, night: 0x1d3040 } as const
  const entities = bindHomeEntities(root, furnished.table, ctx.lighting.lamp)
  let config = homeConfig(ctx.view.spec)
  const apply = () => {
    const time = config?.time ?? 'dusk'
    const style = config?.style ?? 'cinema'
    const color = palettes[time]
    timeUniform.value = time === 'day' ? 0 : time === 'dusk' ? 0.5 : 1
    if (!panorama) sky.color.setHex(color)
    const anchor = config?.anchors.window_hook ?? [3.78, 2.04, 0.32]
    hook.position.set(...anchor)
    socket.position.copy(hook.position)
    const rodOffset = height - 0.27 - anchor[1]
    rod.scale.y = Math.max(0.01, Math.abs(rodOffset))
    rod.position.y = rodOffset / 2
    ceilingCap.position.y = rodOffset
    linen.emissiveIntensity = time === 'day' ? 0.08 : time === 'dusk' ? 0.96 : 1.55
    rim.color.setHex(style === 'glamour' ? 0xffd3be : style === 'anime' ? 0xc4ddff : 0xffe2c5)
    rim.intensity = style === 'glamour' ? 5.8 : style === 'anime' ? 0.49 : 0.21
    const { sun, hemi, fill, lamp, sky: background, fog } = ctx.lighting
    ctx.atmosphere?.(0, 0)
    background.setHex(color)
    fog.color.setHex(color)
    fog.near = 13
    fog.far = 38
    sun.color.setHex(time === 'day' ? 0xffedda : time === 'dusk' ? 0xffc7a1 : 0x9cb8cc)
    sun.intensity = time === 'day' ? 2.75 : time === 'dusk' ? 1.15 : 0.14
    hemi.color.setHex(time === 'night' ? 0xa9bbc7 : 0xe5e1d5)
    hemi.groundColor.setHex(0x8a7462)
    hemi.intensity = time === 'day' ? 1.16 : time === 'dusk' ? 0.7 : 0.32
    fill.color.setHex(style === 'glamour' ? 0xffe2d3 : style === 'anime' ? 0xd6e2f0 : 0xe2d8cb)
    fill.intensity =
      (style === 'glamour' ? 1.32 : style === 'anime' ? 0.72 : 0.48) * (time === 'night' ? 0.52 : 1)
    fill.position.set(style === 'glamour' ? 5.5 : -0.6, 3.55, 4.4)
    lamp.color.setHex(0xffc27e)
    lamp.intensity = time === 'day' ? 0.48 : time === 'dusk' ? 1.79 : 2.78
    lamp.position.set(lx, top + 0.48, lz)
    lamp.distance = 3
    lampGlow.emissiveIntensity = time === 'day' ? 0.3 : 0.8
    entities.sync(config?.entities)
  }
  apply()
  const instance: WorldInstance = {
    update() {
      apply()
    },
    sync(view) {
      config = homeConfig(view.spec)
      syncSocket(view)
      placeRim(view)
      apply()
    },
    diagnostics() {
      const { lamp, sun } = ctx.lighting
      return {
        entities: entities.read(),
        panorama: !!panorama,
        hook: hook.position.toArray(),
        practical: lamp.intensity,
        sun: sun.intensity,
        rim: rim.intensity,
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      releaseDetails()
      root.removeFromParent()
      panorama?.dispose()
      bitmap?.close()
      rim.dispose()
      socket.dispose()
      geometries.forEach((g) => g.dispose())
      materials.forEach((m) => m.dispose())
    },
  }
  return instance
}
