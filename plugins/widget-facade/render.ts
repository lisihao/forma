import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { WidgetContext, WidgetInstance } from '../../src/plugins/types'
import { openingGeometry } from '../../src/spatial/sdf-opening'
import { architecturalFinish, type ArchitecturalKey } from '../material-matsynth/architectural'
import { MODEL_SCALE, slatCount, wallSpec, type FacadeConfig } from './model'

const partNames = ['wall', 'frame', 'glass', 'screen', 'terrace', 'bench', 'pool'] as const
type Part = (typeof partNames)[number]
type Finish = ArchitecturalKey | 'screen' | 'leaves' | 'soil'
type Surface = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>

/** World-space texture coordinates in metres, kept consistent on all six faces. */
function metreUV(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const uv = geometry.getAttribute('uv')
  if (!position || !normal || !uv) return geometry
  for (let i = 0; i < position.count; i++) {
    const nx = Math.abs(normal.getX(i)),
      ny = Math.abs(normal.getY(i))
    if (ny > 0.9) uv.setXY(i, position.getX(i), position.getZ(i))
    else if (nx > 0.9) uv.setXY(i, position.getZ(i), position.getY(i))
    else uv.setXY(i, position.getX(i), position.getY(i))
  }
  uv.needsUpdate = true
  return geometry
}

function rectangle(path: THREE.Path, w: number, h: number, r: number, bottom: number) {
  const x = -w / 2,
    y = bottom,
    radius = Math.min(r, w / 2, h / 2)
  path.moveTo(x + radius, y)
  path.lineTo(x + w - radius, y)
  path.quadraticCurveTo(x + w, y, x + w, y + radius)
  path.lineTo(x + w, y + h - radius)
  path.quadraticCurveTo(x + w, y + h, x + w - radius, y + h)
  path.lineTo(x + radius, y + h)
  path.quadraticCurveTo(x, y + h, x, y + h - radius)
  path.lineTo(x, y + radius)
  path.quadraticCurveTo(x, y, x + radius, y)
  path.closePath()
}

function openingShape(w: number, h: number, bottom: number, radius: number) {
  const shape = new THREE.Shape()
  rectangle(shape, w, h, radius, bottom)
  return shape
}

/** The shapes below are built in metres; only the root is scaled to a tabletop model. */
export function mountFacade(ctx: WidgetContext): WidgetInstance<FacadeConfig> {
  const root = new THREE.Group()
  root.name = 'facade-' + ctx.id
  root.scale.setScalar(MODEL_SCALE)
  ctx.root.add(root)
  const groups = Object.fromEntries(
    partNames.map((name) => {
      const part = new THREE.Group()
      part.name = name
      root.add(part)
      return [name, part]
    }),
  ) as Record<Part, THREE.Group>
  const contents = Object.fromEntries(
    partNames.map((part) => {
      const fixed = new THREE.Group(),
        variable = new THREE.Group()
      fixed.name = part + '-fixed'
      variable.name = part + '-variable'
      groups[part].add(fixed, variable)
      return [part, { fixed, variable }]
    }),
  ) as Record<Part, { fixed: THREE.Group; variable: THREE.Group }>

  const placeholder = new THREE.MeshStandardMaterial({ color: 0xeeeeea })
  const leaves = new THREE.MeshStandardMaterial({ color: 0x344d39, roughness: 0.93 })
  const soil = new THREE.MeshStandardMaterial({ color: 0x44382b, roughness: 1 })
  const highlight = new THREE.LineBasicMaterial({ color: 0xeab76b, depthTest: true })
  let leases: ReturnType<typeof architecturalFinish>[] = []
  let materials: Partial<Record<Finish, THREE.MeshStandardMaterial>> = { leaves, soil }
  let current: FacadeConfig | undefined
  let selected: string | undefined
  let disposed = false
  let generation = 0

  function box(
    parent: THREE.Group,
    part: Part,
    finish: Finish,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    bevel = 0,
  ) {
    const geometry =
      bevel > 0 ? new RoundedBoxGeometry(w, h, d, 2, bevel) : new THREE.BoxGeometry(w, h, d)
    const mesh = new THREE.Mesh(metreUV(geometry), materials[finish] ?? placeholder)
    mesh.position.set(x, y, z)
    mesh.castShadow = mesh.receiveShadow = true
    mesh.userData.facadePart = part
    mesh.userData.facadeFinish = finish
    parent.add(mesh)
    return mesh
  }

  function surface(
    parent: THREE.Group,
    part: Part,
    finish: Finish,
    geometry: THREE.BufferGeometry,
    z = 0,
  ) {
    const mesh = new THREE.Mesh(metreUV(geometry), materials[finish] ?? placeholder)
    mesh.position.z = z
    mesh.castShadow = mesh.receiveShadow = true
    mesh.userData.facadePart = part
    mesh.userData.facadeFinish = finish
    parent.add(mesh)
    return mesh
  }

  function clear(parent: THREE.Group) {
    const geometries = new Set<THREE.BufferGeometry>()
    parent.traverse((node) => {
      if (node instanceof THREE.Mesh || node instanceof THREE.LineSegments)
        geometries.add(node.geometry)
    })
    parent.clear()
    geometries.forEach((geometry) => geometry.dispose())
  }

  // Batch within one part and finish to keep slats separately selectable as
  // the screen without requiring a draw call for each individual slat.
  function compact(parent: THREE.Group, part: Part) {
    const batches = new Map<Finish, { mesh: Surface; geometries: THREE.BufferGeometry[] }>()
    const originals = new Set<THREE.BufferGeometry>()
    for (const object of parent.children) {
      if (!(object instanceof THREE.Mesh)) continue
      const mesh = object as Surface
      const key = mesh.userData.facadeFinish as Finish
      mesh.updateMatrix()
      const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()
      geometry.applyMatrix4(mesh.matrix)
      geometry.clearGroups()
      const batch = batches.get(key) ?? { mesh, geometries: [] }
      batch.geometries.push(geometry)
      batches.set(key, batch)
      originals.add(mesh.geometry)
    }
    parent.clear()
    originals.forEach((geometry) => geometry.dispose())
    for (const [finish, batch] of batches) {
      const geometry = mergeGeometries(batch.geometries)
      batch.geometries.forEach((item) => item.dispose())
      if (!geometry) throw Error('Cannot batch facade geometry for ' + part + '/' + finish)
      const mesh = new THREE.Mesh(geometry, materials[finish] ?? placeholder)
      mesh.userData.facadePart = part
      mesh.userData.facadeFinish = finish
      mesh.castShadow = batch.mesh.castShadow
      mesh.receiveShadow = batch.mesh.receiveShadow
      parent.add(mesh)
    }
  }

  function clearHighlight() {
    const edges: THREE.LineSegments[] = []
    root.traverse((node) => {
      if (node instanceof THREE.LineSegments && node.userData.facadeHighlight) edges.push(node)
    })
    for (const line of edges) {
      line.removeFromParent()
      line.geometry.dispose()
    }
  }

  function outline(part?: string) {
    clearHighlight()
    if (!part || !partNames.includes(part as Part)) return
    const targets: Surface[] = []
    groups[part as Part].traverse((node) => {
      if (node instanceof THREE.Mesh) targets.push(node as Surface)
    })
    for (const mesh of targets) {
      const line = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 25), highlight)
      line.userData.facadeHighlight = true
      line.renderOrder = 2
      mesh.add(line)
    }
  }

  function useMaterials(config: FacadeConfig) {
    const next = (['oak', 'plaster', 'stone', 'metal', 'glass', 'water'] as const).map(
      (key) =>
        [
          key,
          architecturalFinish(ctx, key, { detail: config.detail, vertical: key === 'oak' }),
        ] as const,
    )
    const old = leases
    leases = next.map(([, lease]) => lease)
    materials = {
      leaves,
      soil,
      ...Object.fromEntries(next.map(([key, lease]) => [key, lease.material])),
    }
    materials.screen = materials[config.finish]
    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return
      const key = node.userData.facadeFinish as Finish | undefined
      if (key) node.material = materials[key] ?? placeholder
    })
    old.forEach((lease) => lease.dispose())
  }

  function fixedModel() {
    const ground = contents.terrace.fixed
    // Architectural model board, pale paving and the narrow dark reveal below it.
    box(ground, 'terrace', 'metal', 3.8, 0.08, 3.15, 0, 0.04, 0.95, 0.008)
    box(ground, 'terrace', 'stone', 3.76, 0.055, 3.11, 0, 0.108, 0.95, 0.006)
    box(ground, 'terrace', 'oak', 2.14, 0.035, 1.42, -0.61, 0.153, 1.05, 0.003)
    // Deck seams remain real geometry, visible when the model is enlarged.
    for (let i = 1; i < 11; i++)
      box(ground, 'terrace', 'metal', 0.012, 0.002, 1.39, -1.68 + i * 0.195, 0.172, 1.05)
    // A projecting roof with a slim fascia and a dark undershadow.
    box(contents.wall.fixed, 'wall', 'metal', 3.73, 0.035, 0.91, 0, 3.14, 0.18, 0.004)
    box(contents.wall.fixed, 'wall', 'plaster', 3.76, 0.12, 0.95, 0, 3.215, 0.18, 0.01)
    // A second use of the oak recipe, separate from the shutters and frame.
    const bench = contents.bench.fixed
    box(bench, 'bench', 'oak', 0.88, 0.12, 0.37, -1.03, 0.58, 1.09, 0.02)
    box(bench, 'bench', 'oak', 0.88, 0.35, 0.065, -1.03, 0.81, 0.94, 0.012)
    for (const x of [-1.36, -0.7]) {
      box(bench, 'bench', 'metal', 0.035, 0.37, 0.035, x, 0.335, 0.96)
      box(bench, 'bench', 'metal', 0.035, 0.37, 0.035, x, 0.335, 1.22)
    }
    const pool = contents.pool.fixed
    box(pool, 'pool', 'stone', 1.3, 0.055, 1.68, 0.99, 0.166, 1.13, 0.012)
    const water = box(pool, 'pool', 'water', 1.17, 0.012, 1.54, 0.99, 0.199, 1.13)
    water.castShadow = false
    // A restrained planter contributes foreground scale without a separate animated asset.
    const planter = contents.terrace.fixed
    box(planter, 'terrace', 'stone', 0.35, 0.23, 0.35, -1.53, 0.283, 2.03, 0.015)
    box(planter, 'terrace', 'soil', 0.29, 0.008, 0.29, -1.53, 0.402, 2.03)
    const leafGeometry = new THREE.SphereGeometry(0.13, 8, 6)
    for (const [x, y, z, sx, sy] of [
      [-1.53, 0.56, 2.03, 1, 1.35],
      [-1.62, 0.51, 1.98, 0.8, 1],
      [-1.43, 0.5, 2.07, 0.8, 1],
    ] as const) {
      const plant = new THREE.Mesh(leafGeometry, leaves)
      plant.position.set(x, y, z)
      plant.scale.set(sx, sy, sx)
      plant.castShadow = plant.receiveShadow = true
      plant.userData.facadePart = 'terrace'
      plant.userData.facadeFinish = 'leaves'
      planter.add(plant)
    }
    for (const part of partNames) compact(contents[part].fixed, part)
  }

  function rebuild(config: FacadeConfig, wallChanged: boolean, slatsChanged: boolean) {
    const spec = wallSpec(config)
    const offset = 0.18
    if (wallChanged) {
      for (const part of ['wall', 'frame', 'glass'] as const) clear(contents[part].variable)
      const wall = surface(contents.wall.variable, 'wall', 'plaster', openingGeometry(spec))
      wall.position.y = offset
      const w = spec.openingWidth,
        h = spec.openingHeight,
        r = spec.radius,
        sill = spec.sill + offset
      const outer = openingShape(w + 0.12, h + 0.12, sill - 0.06, r + 0.06)
      const hole = new THREE.Path()
      rectangle(hole, w - 0.045, h - 0.045, Math.max(0, r - 0.0225), sill + 0.0225)
      outer.holes.push(hole)
      surface(
        contents.frame.variable,
        'frame',
        'screen',
        new THREE.ExtrudeGeometry(outer, {
          depth: 0.055,
          bevelEnabled: false,
          curveSegments: 12,
        }),
        spec.depth / 2 + 0.003,
      )
      for (const x of [-w / 6, w / 6])
        box(
          contents.frame.variable,
          'frame',
          'metal',
          0.036,
          h - 0.06,
          0.066,
          x,
          sill + h / 2,
          spec.depth / 2 + 0.028,
          0.002,
        )
      box(
        contents.frame.variable,
        'frame',
        'metal',
        w - 0.045,
        0.032,
        0.066,
        0,
        sill + 0.85,
        spec.depth / 2 + 0.028,
        0.002,
      )
      const panel = surface(
        contents.glass.variable,
        'glass',
        'glass',
        new THREE.ShapeGeometry(
          openingShape(w - 0.055, h - 0.055, sill + 0.0275, Math.max(0, r - 0.0275)),
        ),
        0.035,
      )
      panel.castShadow = false
      for (const part of ['wall', 'frame', 'glass'] as const) compact(contents[part].variable, part)
    }
    if (wallChanged || slatsChanged) {
      const screen = contents.screen.variable
      clear(screen)
      const w = spec.openingWidth,
        count = slatCount(config),
        screenWidth = w * 0.36
      const screenCenter = w / 2 - screenWidth / 2 - 0.045
      const h = spec.openingHeight - 0.12,
        centerY = spec.sill + offset + spec.openingHeight / 2
      const spacing = screenWidth / count
      // Spacing follows the documented millimetre pitch, adjusted evenly to both ends.
      for (let i = 0; i < count; i++) {
        const x = screenCenter - screenWidth / 2 + (i + 0.5) * spacing
        box(
          screen,
          'screen',
          'screen',
          Math.min(0.075, spacing * 0.43),
          h,
          0.105,
          x,
          centerY,
          spec.depth / 2 + 0.11,
          0.003,
        )
      }
      box(
        screen,
        'screen',
        'metal',
        screenWidth,
        0.025,
        0.105,
        screenCenter,
        centerY + h / 2,
        spec.depth / 2 + 0.11,
        0.002,
      )
      box(
        screen,
        'screen',
        'metal',
        screenWidth,
        0.025,
        0.105,
        screenCenter,
        centerY - h / 2,
        spec.depth / 2 + 0.11,
        0.002,
      )
      compact(screen, 'screen')
    }
    generation++
  }

  fixedModel()
  function dispose() {
    if (disposed) return
    disposed = true
    clearHighlight()
    for (const part of partNames) {
      clear(contents[part].fixed)
      clear(contents[part].variable)
    }
    leases.forEach((lease) => lease.dispose())
    placeholder.dispose()
    leaves.dispose()
    soil.dispose()
    highlight.dispose()
    root.removeFromParent()
    ctx.signal.removeEventListener('abort', dispose)
  }
  ctx.signal.addEventListener('abort', dispose, { once: true })

  return {
    update({ config }) {
      if (disposed) return
      const old = current
      const wallChanged = !old || old.width !== config.width || old.radius !== config.radius
      const slatsChanged = !old || old.pitch !== config.pitch
      const finishChanged = !old || old.finish !== config.finish || old.detail !== config.detail
      const moved =
        !old ||
        old.position[0] !== config.position[0] ||
        old.position[1] !== config.position[1] ||
        old.angle !== config.angle
      if (!wallChanged && !slatsChanged && !finishChanged && !moved) return
      clearHighlight()
      if (finishChanged) useMaterials(config)
      if (wallChanged || slatsChanged) rebuild(config, wallChanged, slatsChanged)
      if (moved) {
        root.position.set(
          ctx.desk.x + config.position[0],
          ctx.desk.top,
          ctx.desk.z + config.position[1],
        )
        root.rotation.y = THREE.MathUtils.degToRad(config.angle)
      }
      current = { ...config, position: [...config.position] }
      outline(selected)
      ctx.geometryChanged?.()
      ctx.request()
    },
    parts: () => (disposed ? [] : [...partNames]),
    pickPart(ray) {
      if (disposed) return
      root.updateWorldMatrix(true, true)
      const hit = ray
        .intersectObject(root, true)
        .find((item) => item.object instanceof THREE.Mesh && item.object.userData.facadePart)
      if (hit) return { name: hit.object.userData.facadePart as string, distance: hit.distance }
    },
    inspectParts(_open, part) {
      if (!disposed) {
        selected = part
        outline(part)
        ctx.request()
      }
    },
    diagnostics() {
      let triangles = 0,
        meshes = 0
      root.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return
        meshes++
        triangles += (node.geometry.index?.count ?? node.geometry.getAttribute('position').count) / 3
      })
      return {
        slats: current ? slatCount(current) : 0,
        meshes,
        triangles,
        generation,
        parts: [...partNames],
      }
    },
    dispose,
  }
}
