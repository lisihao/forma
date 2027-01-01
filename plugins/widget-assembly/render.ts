import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { compileAssembly, type AssemblyConfig, type AssemblyPiece } from '../../src/composer/assembly'
import type { WidgetContext, WidgetInstance, WidgetState } from '../../src/plugins/types'
import {
  architecturalKeys,
  architecturalFinish,
  type ArchitecturalKey,
} from '../material-matsynth/architectural'
import { addContactAmbient, ambientOccluders, overheadSpans, shadeOverhang } from './contact-ambient'
import { addApertureDaylight, daylightBlockers, daylightReceiver } from './aperture-daylight'

type Batch = {
  cancel?: AbortController
  key: string
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material>
}
type Stage = { id: string; signature: string; group: THREE.Group; batches: Batch[]; triangles: number }
type MaterialLease = { material: THREE.Material; references: number; dispose(): void }

declare const __FORMA_COMPACT_VIEW__: boolean
const ordinary = new Set<string>(architecturalKeys)

/** Geometry UVs are projected in local metres before a piece is transformed. */
function metreUV(geometry: THREE.BufferGeometry) {
  const positions = geometry.getAttribute('position')
  const normals = geometry.getAttribute('normal')
  const uv = geometry.getAttribute('uv')
  if (!positions || !normals || !uv) return geometry
  for (let i = 0; i < positions.count; i++) {
    const nx = Math.abs(normals.getX(i))
    const ny = Math.abs(normals.getY(i))
    if (ny > 0.9) uv.setXY(i, positions.getX(i), positions.getZ(i))
    else if (nx > 0.9) uv.setXY(i, positions.getZ(i), positions.getY(i))
    else uv.setXY(i, positions.getX(i), positions.getY(i))
  }
  uv.needsUpdate = true
  return geometry
}

// Keep metre-spaced daylight samples on the flat faces. Add just one inset
// row around each face, project the rim onto a rounded cuboid and share
// analytic normals across its seams. Unlike a subdivision pass, the cost
// scales with the edge length and the author still owns the outer envelope.
export function machinedBox(piece: AssemblyPiece) {
  const [w, h, d] = piece.size
  const slab = daylightReceiver(piece)
  const shortest = Math.min(w, h, d)
  const edge =
    piece.finish === 'glass' || piece.finish === 'water' || piece.finish === 'glow'
      ? 0
      : Math.min(shortest * 0.18, piece.bevel ?? Math.min(0.014, shortest * 0.073))
  const cuts = piece.size.map((a, i) => {
    const sample = slab && i !== 1
    return (
      Math.min(sample ? 64 : 12, Math.max(1, Math.ceil(a / (sample ? 0.22 : 0.55)))) + (edge ? 2 : 0)
    )
  })
  const geometry = new THREE.BoxGeometry(w, h, d, cuts[0], cuts[1], cuts[2])
  if (!edge) return geometry
  const position = geometry.getAttribute('position'),
    normal = geometry.getAttribute('normal')
  const p = new THREE.Vector3(),
    direction = new THREE.Vector3()
  for (let i = 0; i < position.count; i++) {
    direction.set(0, 0, 0)
    for (let a = 0; a < 3; a++) {
      const section = cuts[a],
        half = piece.size[a] * 0.5
      const j = Math.round((position.getComponent(i, a) / piece.size[a] + 0.5) * section)
      if (j === 0 || j === section) direction.setComponent(a, j === 0 ? -1 : 1)
      const t = Math.max(0, Math.min(1, (j - 1) / (section - 2)))
      p.setComponent(a, (t * 2 - 1) * (half - edge))
    }
    direction.normalize()
    p.addScaledVector(direction, edge)
    position.setXYZ(i, p.x, p.y, p.z)
    normal.setXYZ(i, direction.x, direction.y, direction.z)
  }
  return geometry
}

function shape(piece: AssemblyPiece) {
  const [width, height, depth] = piece.size
  let geometry: THREE.BufferGeometry
  // A thin pane is one double-sided surface. Rendering a glass box would
  // blend its front and back over one another and make a clear pane cloudy.
  if (
    piece.shape === 'box' &&
    piece.finish === 'glass' &&
    (piece.interior || Math.min(width, height, depth) <= Math.max(width, height, depth) * 0.05)
  ) {
    if (depth <= width && depth <= height) geometry = new THREE.PlaneGeometry(width, height)
    else if (width <= height && width <= depth) {
      geometry = new THREE.PlaneGeometry(depth, height)
      geometry.rotateY(Math.PI / 2)
    } else {
      geometry = new THREE.PlaneGeometry(width, depth)
      geometry.rotateX(-Math.PI / 2)
    }
  } else if (piece.shape === 'box') {
    const radius = Math.min(piece.radius, width / 2, height / 2, depth / 2)
    geometry = radius > 0 ? new RoundedBoxGeometry(width, height, depth, 3, radius) : machinedBox(piece)
  } else if (piece.shape === 'prism') {
    const profile = new THREE.Shape()
    profile.moveTo(-width / 2, -height / 2)
    profile.lineTo(width / 2, -height / 2)
    profile.lineTo(0, height / 2)
    profile.closePath()
    geometry = new THREE.ExtrudeGeometry(profile, { depth, bevelEnabled: false })
    geometry.translate(0, 0, -depth / 2)
  } else if (piece.shape === 'pyramid' && piece.ridge) {
    // A closed hip with a true line ridge. Independent facet UVs measure
    // distance along the eave and up the inclined plane, including the hips.
    const x = width / 2,
      z = depth / 2,
      h = height / 2,
      r = piece.ridge / 2
    const vertices = [
      [-x, -h, z],
      [x, -h, z],
      [x, -h, -z],
      [-x, -h, -z],
      [-r, h, 0],
      [r, h, 0],
    ]
    const points: number[] = [],
      uv: number[] = []
    for (const [indices, axis, rise] of [
      [[0, 1, 5, 0, 5, 4], 0, Math.hypot(z, height)],
      [[2, 3, 4, 2, 4, 5], 0, Math.hypot(z, height)],
      [[1, 2, 5, 3, 0, 4], 2, Math.hypot(x - r, height)],
      [[0, 3, 2, 0, 2, 1], 0, 0],
    ] as const)
      for (const i of indices) {
        points.push(...vertices[i])
        uv.push(vertices[i][axis], rise === 0 ? vertices[i][2] : i >= 4 ? rise : 0)
      }
    geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    geometry.computeVertexNormals()
  } else if (piece.shape === 'pyramid') {
    // Four-sided solid, with the base aligned to the local X/Z axes.
    const indexed = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1)
    geometry = indexed.toNonIndexed()
    indexed.dispose()
    geometry.rotateY(Math.PI / 4)
    geometry.scale(width, height, depth)
    geometry.computeVertexNormals()
  } else if (piece.shape === 'cylinder') {
    geometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 32, 1)
    geometry.scale(width, height, depth)
  } else if (piece.shape === 'cone') {
    geometry = new THREE.ConeGeometry(0.5, 1, 32, 1)
    geometry.scale(width, height, depth)
  } else {
    geometry = new THREE.SphereGeometry(0.5, 32, 20)
    geometry.scale(width, height, depth)
  }
  if (piece.finish !== 'brick' && !piece.ridge && !piece.interior) {
    metreUV(geometry)
    if (piece.finish === 'oak' || piece.finish === 'metal') {
      // Carry grain along the member, not across a post. Break repeated
      // seams between adjacent boards by sampling their real placement.
      const uv = geometry.getAttribute('uv')
      const vertical = height > width && height > depth
      const [x, y, z] = piece.at
      for (let i = 0; i < uv.count; i++) {
        const u = uv.getX(i),
          v = uv.getY(i)
        uv.setXY(i, (vertical ? v : u) + x + z * 0.47, (vertical ? -u : v) + y + x * 0.37 + z * 0.83)
      }
    }
  }
  const [rx, ry, rz] = piece.rotate.map(THREE.MathUtils.degToRad)
  const transform = new THREE.Matrix4().compose(
    new THREE.Vector3(...piece.at),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(1, 1, 1),
  )
  geometry.applyMatrix4(transform)
  // Align mortar courses across adjacent facade fragments in world metres.
  if (piece.finish === 'brick') metreUV(geometry)
  // Every primitive is converted to the same vertex layout before merging.
  const result = geometry.index ? geometry.toNonIndexed() : geometry
  if (result !== geometry) geometry.dispose()
  result.clearGroups()
  return result
}

function keyFor(piece: AssemblyPiece) {
  if (piece.interior) return [piece.interior, piece.exposure, piece.glassReflectivity].join('/')
  return piece.finish + '/' + (piece.tint ?? '')
}

function hex(tint?: string) {
  return tint ? Number.parseInt(tint.slice(1), 16) : undefined
}

/**
 * Each declared step is an independently selectable part. Geometry is created
 * on its first visible revision. Hidden steps release their geometry; among
 * visible stages, only changed geometry is rebuilt.
 */
export function mountAssembly(ctx: WidgetContext): WidgetInstance<AssemblyConfig> {
  const root = new THREE.Group()
  root.name = 'assembly-' + ctx.id
  ctx.root.add(root)
  const highlight = new THREE.LineBasicMaterial({ color: 0xeab76b, depthTest: true })
  const stages = new Map<string, Stage>()
  const materials = new Map<string, MaterialLease>()
  let current: AssemblyConfig | undefined
  let visibleIds: string[] = []
  let disposed = false
  let generation = 0
  let buildMs = 0
  let totalBuildMs = 0
  let selected: string | undefined

  function acquire(piece: AssemblyPiece) {
    const key = keyFor(piece)
    const existing = materials.get(key)
    if (existing) {
      existing.references++
      return existing.material
    }
    let material: THREE.Material
    let release: () => void
    if (ordinary.has(piece.finish)) {
      const lease = architecturalFinish(ctx, piece.finish as ArchitecturalKey, {
        tint: hex(piece.tint),
        studio: true,
      })
      material = lease.material
      release = lease.dispose
    } else {
      material =
        piece.finish === 'glow'
          ? new THREE.MeshStandardMaterial({
              color: hex(piece.tint) ?? 0xffe2b0,
              emissive: hex(piece.tint) ?? 0xffb25c,
              emissiveIntensity: 2.2,
              roughness: 0.58,
            })
          : new THREE.MeshStandardMaterial({ color: hex(piece.tint) ?? 0xd9d2c4, roughness: 0.9 })
      release = () => material.dispose()
    }
    // Vertex colors carry static, per-step contact occlusion without extra draw calls.
    if ('vertexColors' in material) material.vertexColors = true
    material.name = 'Forma assembly/' + key
    materials.set(key, { material, references: 1, dispose: release })
    return material
  }

  function release(key: string) {
    const lease = materials.get(key)
    if (!lease || --lease.references > 0) return
    materials.delete(key)
    lease.dispose()
  }

  function removeOutlines() {
    const lines: THREE.LineSegments[] = []
    root.traverse((node) => {
      if (node instanceof THREE.LineSegments && node.userData.assemblyHighlight) lines.push(node)
    })
    for (const line of lines) {
      line.removeFromParent()
      line.geometry.dispose()
    }
  }

  function outline(id?: string) {
    removeOutlines()
    const stage = id ? stages.get(id) : undefined
    if (!stage || !visibleIds.includes(stage.id)) return
    for (const { mesh } of stage.batches) {
      const line = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 25), highlight)
      line.userData.assemblyHighlight = true
      line.renderOrder = 2
      mesh.add(line)
    }
  }

  function destroy(stage: Stage) {
    stage.group.removeFromParent()
    for (const { key, mesh, cancel } of stage.batches) {
      cancel?.abort()
      for (const child of [...mesh.children]) {
        if (!(child instanceof THREE.LineSegments) || !child.userData.assemblyHighlight) continue
        child.removeFromParent()
        child.geometry.dispose()
      }
      mesh.geometry.dispose()
      release(key)
    }
    stage.group.clear()
  }

  function makeStage(
    id: string,
    pieces: AssemblyPiece[],
    scale: number,
    signature: string,
    blockers: ReturnType<typeof daylightBlockers>,
    spans: ReturnType<typeof overheadSpans>,
    sun: THREE.Vector3,
  ): Stage {
    const start = performance.now()
    const group = new THREE.Group()
    group.name = id
    group.userData.assemblyPart = id
    const bucket = new Map<string, { piece: AssemblyPiece; geometry: THREE.BufferGeometry[] }>()
    const batches: Batch[] = []
    try {
      const occluders = ambientOccluders(pieces)
      for (const piece of pieces) {
        if (piece.light) {
          // Preserve inverse-square illumination when model metres are scaled to desk metres.
          const light = new THREE.PointLight(
            hex(piece.tint) ?? 0xffd7aa,
            piece.light.intensity * scale * scale,
            piece.light.range * scale,
          )
          light.position.set(...piece.at)
          group.add(light)
        }
        const key = keyFor(piece)
        const entry = bucket.get(key) ?? { piece, geometry: [] }
        const geometry = shape(piece)
        addContactAmbient(geometry, piece, occluders)
        addApertureDaylight(geometry, piece, blockers, sun)
        shadeOverhang(geometry, piece, spans)
        entry.geometry.push(geometry)
        bucket.set(key, entry)
      }
      let triangles = 0
      for (const [key, entry] of bucket) {
        const geometry = mergeGeometries(entry.geometry)
        if (!geometry) throw Error('Cannot merge assembly part ' + id + '/' + key)
        let material: THREE.Material
        try {
          material = acquire(entry.piece)
        } catch (error) {
          geometry.dispose()
          throw error
        }
        const mesh = new THREE.Mesh(geometry, material)
        mesh.name = key
        mesh.userData.assemblyPart = id
        mesh.castShadow =
          entry.piece.finish !== 'glass' &&
          entry.piece.finish !== 'water' &&
          entry.piece.finish !== 'glow'
        mesh.receiveShadow = entry.piece.finish !== 'glow'
        mesh.renderOrder = entry.piece.finish === 'glass' ? 1 : 0
        group.add(mesh)
        const batch: Batch = { key, mesh }
        batches.push(batch)
        const { interior, exposure, glassReflectivity } = entry.piece
        if ((typeof __FORMA_COMPACT_VIEW__ === 'undefined' || !__FORMA_COMPACT_VIEW__) && interior) {
          const cancel = (batch.cancel = new AbortController())
          mesh.userData.interior = { uri: interior, status: 'loading' }
          void import('../material-depth-interior/material')
            .then((m) => m.cover(mesh, interior, exposure, glassReflectivity, cancel.signal))
            .then(() => {
              if (!cancel.signal.aborted) ctx.request()
            })
            .catch((e) => {
              if (cancel.signal.aborted) return
              mesh.userData.interior = { uri: interior, status: 'error' }
              ctx.error?.(e instanceof Error ? e.message : '无法装入窗景')
              ctx.request()
            })
        }
        triangles += geometry.getAttribute('position').count / 3
      }
      buildMs = performance.now() - start
      totalBuildMs += buildMs
      generation++
      return { id, group, batches, triangles, signature }
    } catch (error) {
      for (const { key, mesh, cancel } of batches) {
        cancel?.abort()
        mesh.geometry.dispose()
        release(key)
      }
      throw error
    } finally {
      for (const entry of bucket.values()) for (const geometry of entry.geometry) geometry.dispose()
    }
  }

  function sync(state: WidgetState<AssemblyConfig>) {
    if (disposed) return
    const config = state.config
    const compiled = compileAssembly(config)
    const wanted = compiled.steps.slice(0, compiled.progress)
    const nextIds = wanted.map((item) => item.id)
    const visiblePieces = wanted.flatMap((item) => item.pieces)
    const blockers = daylightBlockers(visiblePieces)
    const spans = overheadSpans(visiblePieces)
    const overhead = JSON.stringify(spans.map(({ p }) => [p.at, p.size, p.rotate]))
    const sun = new THREE.Vector3(0.24, 0.42, 1)
      .normalize()
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), -THREE.MathUtils.degToRad(config.angle))
    const lightingSignature = JSON.stringify(
      visiblePieces.filter((p) => !['glass', 'water', 'glow'].includes(p.finish)),
    )
    let changed = false
    for (const [id, stage] of stages) {
      if (nextIds.includes(id)) continue
      if (selected === id) selected = undefined
      destroy(stage)
      stages.delete(id)
      changed = true
    }
    for (const item of wanted) {
      let old = stages.get(item.id)
      const signature = JSON.stringify([
        overhead,
        item.pieces.some((p) => p.light) ? config.scale : null,
        item.pieces,
        item.pieces.some(daylightReceiver) ? [lightingSignature, config.angle] : null,
      ])
      if (!old || old.signature !== signature) {
        // Allocate the replacement before releasing the old leases. If building
        // fails, an already visible previous revision remains available.
        const next = makeStage(item.id, item.pieces, config.scale, signature, blockers, spans, sun)
        if (old) {
          removeOutlines()
          destroy(old)
        }
        stages.set(item.id, next)
        root.add(next.group)
        old = next
        changed = true
      }
      // add() also establishes declared order for transparent surfaces.
      if (old.group.parent !== root) root.add(old.group)
    }
    const x = ctx.desk.x + config.position[0]
    const y = ctx.desk.top
    const z = ctx.desk.z + config.position[1]
    const angle = THREE.MathUtils.degToRad(config.angle)
    if (
      !current ||
      root.position.x !== x ||
      root.position.y !== y ||
      root.position.z !== z ||
      root.scale.x !== config.scale ||
      root.rotation.y !== angle
    ) {
      root.position.set(x, y, z)
      root.scale.setScalar(config.scale)
      root.rotation.y = angle
      changed = true
    }
    visibleIds = nextIds
    current = config
    if (changed) {
      outline(selected)
      ctx.geometryChanged?.()
      ctx.request()
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    ctx.signal.removeEventListener('abort', dispose)
    removeOutlines()
    for (const stage of stages.values()) destroy(stage)
    stages.clear()
    for (const lease of materials.values()) lease.dispose()
    materials.clear()
    highlight.dispose()
    root.removeFromParent()
    visibleIds = []
    current = undefined
  }
  ctx.signal.addEventListener('abort', dispose, { once: true })
  if (ctx.signal.aborted) dispose()

  return {
    update: sync,
    parts: () => [...visibleIds],
    pickPart(ray) {
      if (disposed || !visibleIds.length) return
      root.updateWorldMatrix(true, true)
      const children = visibleIds.flatMap((id) => stages.get(id)?.batches.map(({ mesh }) => mesh) ?? [])
      const hit = ray.intersectObjects(children, false)[0]
      const part = hit?.object.userData.assemblyPart
      return typeof part === 'string' ? { name: part, distance: hit.distance } : undefined
    },
    inspectParts(_open, part) {
      if (disposed) return
      selected = part
      outline(part)
      ctx.request()
    },
    diagnostics() {
      const active = visibleIds.map((id) => stages.get(id)!).filter(Boolean)
      return {
        windows: active.flatMap((s) =>
          s.batches.flatMap((b) => (b.mesh.userData.interior ? [b.mesh.userData.interior] : [])),
        ),
        progress: visibleIds.length,
        total: current?.design.steps.length ?? 0,
        parts: [...visibleIds],
        triangles: active.reduce((sum, stage) => sum + stage.triangles, 0),
        meshes: active.reduce((sum, stage) => sum + stage.batches.length, 0),
        generation,
        buildMs,
        totalBuildMs,
      }
    },
    dispose,
  }
}
