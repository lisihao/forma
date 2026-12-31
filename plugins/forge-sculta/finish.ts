import * as THREE from 'three'
import type { MountContext } from '../../src/plugins/types'
import type { GlbAsset, GlbPrimitive } from '../../src/spatial/glb'
import { contactFalloff } from '../../src/spatial/daylight'
import { bindFinish, type FinishOptions } from '../material-matsynth/finish'
import { materials as matters, type Matter } from '../material-matsynth/kernel'

import { glowColors } from '../../src/composer/behavior'
export { objectPose } from '../../src/composer/behavior'
import { checkParts, type PartEdit } from './parts'
import type { ForgeProposal } from './proposal'
export type PartFinish = ForgeProposal['materials'][number]

const tintColors: Record<PartFinish['tint'], number> = {
  natural: 0xffffff,
  brass: 0xffd486,
  copper: 0xd88c69,
  ebony: 0x34312e,
  ivory: 0xf2e5ca,
  walnut: 0xb48163,
}
function explicitFinish(binding: PartFinish): Finish {
  const metal = ['brushed_steel', 'chrome', 'aluminium', 'mill_steel'].includes(binding.matter)
  return {
    label: `Matsynth ${binding.matter} / ${binding.tint}`,
    matter: binding.matter,
    color: tintColors[binding.tint],
    metalness: metal ? 0.8 : 0,
    roughness: metal ? 0.48 : 0.9,
    relief: metal ? 0.5 : 1,
  }
}

type Finish = {
  label: string
  matter: Matter
  color: number
  metalness: number
  roughness: number
  relief: number
}
const finishes: Record<string, Finish> = {
  brass: {
    label: '拉丝黄铜',
    matter: 'brushed_steel',
    color: 0xffd486,
    metalness: 0.78,
    roughness: 1.12,
    relief: 6.5,
  },
  walnut: {
    label: '胡桃木',
    matter: 'oak',
    color: 0xb88460,
    metalness: 0,
    roughness: 0.88,
    relief: 2.1,
  },
  porcelain: {
    label: '青瓷',
    matter: 'porcelain',
    color: 0xb0d4cc,
    metalness: 0,
    roughness: 0.82,
    relief: 0.12,
  },
  granite: {
    label: '花岗岩',
    matter: 'granite',
    color: 0xbab9b6,
    metalness: 0,
    roughness: 1.35,
    relief: 1.2,
  },
  steel: {
    label: '拉丝钢',
    matter: 'brushed_steel',
    color: 0xb9bfc0,
    metalness: 0.9,
    roughness: 0.38,
    relief: 0.4,
  },
  slate: {
    label: '黛色釉瓦',
    matter: 'porcelain',
    color: 0x466167,
    metalness: 0.02,
    roughness: 2.7,
    relief: 0.7,
  },
  opal: {
    label: '暖瓷',
    matter: 'porcelain',
    color: 0xffdaa1,
    metalness: 0,
    roughness: 1.55,
    relief: 0.22,
  },
  dark: {
    label: '青灰金属',
    matter: 'mill_steel',
    color: 0x547879,
    metalness: 0.26,
    roughness: 1.25,
    relief: 0.8,
  },
}

export function finishFor(name: string): Finish {
  const normalized = name.toLowerCase()
  if (/^(dark_roof|slate|roof_tile)/.test(normalized)) return finishes.slate
  if (/^porcelain_(lantern|lamp|light)/.test(normalized)) return finishes.opal
  const prefix = Object.keys(finishes).find((key) => normalized.startsWith(key + '_'))
  if (prefix) return finishes[prefix]
  if (/wood|timber|handle/.test(normalized)) return finishes.walnut
  if (/ceramic|glaze|cup/.test(normalized)) return finishes.porcelain
  if (/stone|base/.test(normalized)) return finishes.granite
  if (/brass|gold/.test(normalized)) return finishes.brass
  if (/black|dark/.test(normalized)) return finishes.dark
  return finishes.steel
}

function editedFinish(name: string, base: Finish, binding?: PartFinish, edit?: PartEdit) {
  let finish = { ...base }
  if (edit?.matter || edit?.tint)
    finish = explicitFinish({
      part: name,
      matter: edit.matter ?? base.matter,
      tint: edit.tint ?? binding?.tint ?? 'natural',
    })
  if (edit?.roughness !== undefined) finish.roughness = edit.roughness
  return finish
}

/** Resolve the same data-only finish choices used by the preview for portable PBR export. */
export function exportFinishFor(name: string, binding?: PartFinish, edit?: PartEdit) {
  const finish = editedFinish(name, binding ? explicitFinish(binding) : finishFor(name), binding, edit)
  return { ...finish, roughness: Math.min(0.54, finish.roughness) }
}

// Project each triangle along its dominant face normal. Split indexed vertices so
// adjoining faces can have independent charts without changing their normals.
function geometryFor(primitive: GlbPrimitive, scale: number) {
  const geometry = new THREE.BufferGeometry()
  if (primitive.uvs) {
    geometry.setAttribute('position', new THREE.BufferAttribute(primitive.positions.slice(), 3))
    geometry.setAttribute('normal', new THREE.BufferAttribute(primitive.normals.slice(), 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(primitive.uvs.slice(), 2))
    geometry.setIndex(new THREE.BufferAttribute(primitive.indices.slice(), 1))
    return geometry
  }
  const positions = new Float32Array(primitive.indices.length * 3)
  const normals = new Float32Array(positions.length)
  const uv = new Float32Array(primitive.indices.length * 2)
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3()
  for (let i = 0; i < primitive.indices.length; i += 3) {
    const indices = Array.from(primitive.indices.subarray(i, i + 3))
    a.fromArray(primitive.positions, indices[0] * 3)
    b.fromArray(primitive.positions, indices[1] * 3)
    c.fromArray(primitive.positions, indices[2] * 3)
    const normal = b.sub(a).cross(c.sub(a))
    const x = Math.abs(normal.x),
      y = Math.abs(normal.y),
      z = Math.abs(normal.z)
    for (let j = 0; j < 3; j++) {
      const source = indices[j] * 3,
        target = (i + j) * 3
      positions.set(primitive.positions.subarray(source, source + 3), target)
      normals.set(primitive.normals.subarray(source, source + 3), target)
      const px = positions[target],
        py = positions[target + 1],
        pz = positions[target + 2]
      const pair =
        x >= y && x >= z
          ? [normal.x >= 0 ? -pz : pz, py]
          : y >= z
            ? [px, normal.y >= 0 ? -pz : pz]
            : [normal.z >= 0 ? px : -px, py]
      uv.set(
        pair.map((value) => (value * scale) / 0.1),
        (i + j) * 2,
      )
    }
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  return geometry
}

// Amplify the measured belt grain in both albedo and microfacet roughness.
// The worker still owns all three maps and their hot-disable fallback.
const brushed: NonNullable<FinishOptions['overlay']> = (material, map) => {
  material.map = map
  material.customProgramCacheKey = () => 'sculta-satin-v2'
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `
      #include <map_fragment>
      float grain = clamp((sampledDiffuseColor.g - .545) * 7.2, -.26, .26);
      diffuseColor.rgb *= 1.0 + grain;
    `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `
      #include <roughnessmap_fragment>
      roughnessFactor = clamp(roughnessFactor - grain * .36, .19, .52);
    `,
      )
      // A narrow warm and a broad cool studio strip add readable reflections
      // on flat facets. Both follow the perturbed normal as the viewer orbits.
      .replace(
        '#include <opaque_fragment>',
        `
        vec3 ray = transformDirectionByInverseViewMatrix(reflect(-normalize(vViewPosition), normal), viewMatrix);
        float lobe = max(.0001, dot(ray, normalize(vec3(-.88, -.29, .38))));
        float fill = max(.0001, dot(ray, normalize(vec3(.74, -.15, .65))));
        float reflection = pow(lobe, 68.) * 1.15 + pow(fill, 8.) * .48;
        outgoingLight += reflection * diffuseColor.rgb * (1.0 - .8 * roughnessFactor);
        #include <opaque_fragment>
      `,
      )
  }
}

// Both the preview and the desk use the same click/rule composition.
export function buildObject(
  ctx: Pick<MountContext, 'request' | 'signal'>,
  asset: GlbAsset,
  bindings?: readonly PartFinish[],
  edits?: readonly PartEdit[],
) {
  checkParts(
    edits,
    asset.parts.map((p) => p.name),
  )
  let selected: Map<string, Finish> | undefined
  const emitters = new Set(bindings?.filter((b) => b.emitter).map((b) => b.part))
  if (bindings !== undefined) {
    const names = new Set(asset.parts.map((part) => part.name))
    if (names.size !== asset.parts.length) throw Error('Duplicate Sculta part name')
    selected = new Map()
    const shared = new Map<string, Finish>()
    for (const binding of bindings) {
      if (!binding || !names.has(binding.part)) throw Error('Unknown Sculta finish part')
      if (selected.has(binding.part)) throw Error('Duplicate Sculta finish part: ' + binding.part)
      if (!matters.includes(binding.matter)) throw Error('Unknown Matsynth matter: ' + binding.matter)
      if (!Object.hasOwn(tintColors, binding.tint))
        throw Error('Unknown Sculta finish tint: ' + binding.tint)
      const key = `${binding.matter}/${binding.tint}/${emitters.has(binding.part)}`
      let finish = shared.get(key)
      if (!finish) shared.set(key, (finish = explicitFinish(binding)))
      selected.set(binding.part, finish)
    }
    if (selected.size !== names.size) throw Error('Missing Sculta finish part')
  }
  const group = new THREE.Group()
  group.name = 'Sculta object'
  const bounds = asset.source.bounds
  const extent = Math.max(...bounds.max.map((value, i) => value - bounds.min[i]))
  if (!Number.isFinite(extent) || extent <= 0) throw Error('Invalid Sculta asset bounds')
  const scale = 0.5 / extent
  group.scale.setScalar(scale)
  const footprint = new THREE.Box3()
  const materials = new Map<Finish, THREE.MeshPhysicalMaterial>()
  const geometries: THREE.BufferGeometry[] = []
  const releases: (() => void)[] = []
  const emissions: {
    material: THREE.MeshPhysicalMaterial
    albedo: THREE.Color
    color: THREE.Color
    intensity: number
    manual?: PartEdit['glow']
    bound: boolean
  }[] = []
  let disposed = false
  let cavityLight: THREE.PointLight | undefined
  const cavityOverride = edits?.find((e) => e.part === 'cavity_light')?.glow
  let glow: keyof typeof glowColors | null | undefined
  function setGlow(color: keyof typeof glowColors | null) {
    if (color !== null && !Object.hasOwn(glowColors, color))
      throw Error('Unknown Sculta glow: ' + color)
    if (disposed || glow === color) return
    glow = color
    for (const emission of emissions) {
      const driven = emission.bound ? color : null
      // Keep a live warning visible. Otherwise use the local setting, or
      // follow the original business rule when no override was requested.
      const light = driven === 'red' ? driven : (emission.manual ?? driven)
      emission.material.color.copy(emission.albedo)
      if (light === 'red') emission.material.color.multiplyScalar(0.07)
      if (light === 'off') {
        emission.material.emissive.setHex(0)
        emission.material.emissiveIntensity = 0
      } else if (light === null) {
        emission.material.emissive.copy(emission.color)
        emission.material.emissiveIntensity = emission.intensity
      } else {
        emission.material.emissive.setHex(glowColors[light])
        emission.material.emissiveIntensity = emission.manual || emitters.size ? 1.25 : 0.32
      }
    }
    if (cavityLight) {
      const light = color === 'red' ? color : (cavityOverride ?? color)
      const active = light && light !== 'off' ? light : undefined
      cavityLight.intensity = active ? 1.65 : 0
      if (active) cavityLight.color.setHex(glowColors[active])
    }
    ctx.request()
  }
  function dispose() {
    if (disposed) return
    disposed = true
    for (const release of releases) release()
    for (const geometry of geometries) geometry.dispose()
    for (const material of materials.values()) material.dispose()
    group.clear()
  }
  try {
    for (const part of asset.parts) {
      const base = selected ? selected.get(part.name)! : finishFor(part.name)
      const edit = edits?.find((e) => e.part === part.name)
      // Split only edited finishes. Unedited primitives keep sharing leases.
      const glass = part.name === 'door_glass' && !edit
      const finish =
        edit || glass
          ? editedFinish(
              part.name,
              base,
              bindings?.find((b) => b.part === part.name),
              edit,
            )
          : base
      let material = materials.get(finish)
      if (!material) {
        material = new THREE.MeshPhysicalMaterial({
          color: finish.color,
          metalness: finish.metalness,
          roughness: Math.min(0.54, finish.roughness),
          envMapIntensity: finish.metalness > 0.7 ? 2.1 : 1,
          clearcoat: base === finishes.porcelain ? 0.25 : 0.03,
          emissive: base === finishes.opal ? 0xf69e44 : 0,
          emissiveIntensity: 0.7,
          clearcoatRoughness: 0.25,
        })
        material.name = finish.label
        materials.set(finish, material)
        const bound = !emitters.size || emitters.has(part.name)
        if (!glass && (bound || edit?.glow))
          emissions.push({
            bound,
            manual: edit?.glow,
            material,
            albedo: material.color.clone(),
            color: material.emissive.clone(),
            intensity: material.emissiveIntensity,
          })
        const options: FinishOptions = {
          metalness: finish.metalness,
          roughness: finish.roughness,
          relief: finish.relief,
          ...(finish.matter === 'brushed_steel' ? { overlay: brushed } : {}),
        }
        if (glass) {
          material.color.setHex(0x302b25)
          material.metalness = 0
          material.roughness = 0.2
          material.transparent = true
          material.opacity = 0.28
          material.depthWrite = false
          material.side = THREE.DoubleSide
        } else releases.push(bindFinish(ctx, material, finish.matter, options))
      }
      for (const [index, primitive] of part.primitives.entries()) {
        // Measure the lower silhouette, ignoring projecting handles and eaves.
        const p = primitive.positions
        for (let i = 0; i < p.length; i += 3)
          if (p[i + 1] < extent * 0.07) footprint.expandByPoint(new THREE.Vector3(p[i], 0, p[i + 2]))
        const geometry = geometryFor(primitive, scale)
        geometries.push(geometry)
        const mesh = new THREE.Mesh(geometry, material)
        mesh.name = `${part.name} / ${index + 1}`
        mesh.userData.partKey = part.key
        mesh.userData.partName = part.name
        mesh.castShadow = mesh.receiveShadow = !glass
        group.add(mesh)
      }
      if (part.name === 'cavity_light' && emitters.has(part.name)) {
        const box = new THREE.Box3()
        for (const primitive of part.primitives) {
          const points = primitive.positions
          for (let i = 0; i < points.length; i += 3)
            box.expandByPoint(new THREE.Vector3(points[i], points[i + 1], points[i + 2]))
        }
        if (!box.isEmpty()) {
          cavityLight = new THREE.PointLight(0xffb36b, 0, 0.42, 2)
          cavityLight.name = 'Cavity light'
          cavityLight.position.copy(box.getCenter(new THREE.Vector3()))
          cavityLight.position.z += 0.068
          group.add(cavityLight)
        }
      }
    }
    if (!footprint.isEmpty()) {
      const size = footprint.getSize(new THREE.Vector3())
      const shadow = contactFalloff()
      const material = new THREE.MeshBasicMaterial({
        color: 0x24140e,
        map: shadow,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
      })
      const shape = new THREE.PlaneGeometry(size.x * 2.2, size.z * 2.2)
      const patch = new THREE.Mesh(shape, material)
      patch.name = 'Contact shadow'
      patch.raycast = () => {}
      patch.position.copy(footprint.getCenter(new THREE.Vector3()))
      patch.position.y = 0.001 / scale
      patch.rotation.x = -Math.PI / 2
      group.add(patch)
      geometries.push(shape)
      releases.push(() => {
        shadow.dispose()
        material.dispose()
      })
    }
  } catch (error) {
    dispose()
    throw error
  }
  if (edits?.length) setGlow(null)
  return { group, dispose, setGlow }
}
