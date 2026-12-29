import * as THREE from 'three'
import { z } from 'zod'
import { objectRule } from '../../src/composer/behavior'
import type { FormaPlugin } from '../../src/plugins/types'
import { homeConfig } from '../world-co-built-home/config'
import { keepsakeSlots } from '../../src/world-query/home-registry'
import manifest from './plugin.json'

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
export const keepsakeSchema = z.strictObject({
  shape: z.enum(['star', 'moon']),
  metal: color.default('#c99c54'),
  glow: color.default('#ffbd62'),
  points: z.number().int().min(5).max(8).default(5),
  tubes: z.number().int().min(3).max(7).default(5),
  anchor: z.literal('loop').optional(),
  position: z.tuple([z.number().finite(), z.number().finite()]).optional(),
  rule: objectRule.optional(),
})
type Config = z.infer<typeof keepsakeSchema>

function sculpture(config: Config) {
  const group = new THREE.Group()
  group.name = 'keepsake-sculpture'
  const metal = new THREE.MeshStandardMaterial({
    color: config.metal,
    metalness: 0.72,
    roughness: 0.42,
  })
  const cord = new THREE.MeshStandardMaterial({ color: '#694c37', roughness: 0.9 })
  const core = new THREE.MeshStandardMaterial({
    color: '#d69b4c',
    emissive: config.glow,
    emissiveIntensity: 0,
    roughness: 0.75,
  })
  const line = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    radius: number,
    material: THREE.Material,
    name?: string,
  ) => {
    const delta = b.clone().sub(a)
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, delta.length(), 10),
      material,
    )
    mesh.position.copy(a).add(b).multiplyScalar(0.5)
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize())
    if (name) mesh.name = name
    group.add(mesh)
    return mesh
  }
  const bead = (x: number, y: number, z: number, radius = 0.006) => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 8), metal)
    mesh.position.set(x, y, z)
    mesh.name = 'keepsake-fitting'
    group.add(mesh)
  }
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.003, 8, 24), metal)
  ring.position.y = 0.665
  ring.name = 'keepsake-loop'
  group.add(ring)
  const cordEnd = new THREE.Vector3(0, 0.58, 0)
  line(new THREE.Vector3(0, 0.651, 0), cordEnd, 0.002, cord, 'suspension-cord')
  bead(0, 0.58, 0, 0.007)
  let glowPosition: THREE.Vector3
  if (config.shape === 'star') {
    const points: THREE.Vector3[] = []
    for (let i = 0; i < config.points * 2; i++) {
      const angle = Math.PI / 2 + (i * Math.PI) / config.points
      const radius = i % 2 === 0 ? 0.195 : 0.09
      points.push(new THREE.Vector3(Math.cos(angle) * radius, 0.37 + Math.sin(angle) * radius, 0))
    }
    for (const z of [-0.036, 0.036])
      for (let i = 0; i < points.length; i++) {
        const a = points[i].clone().setZ(z),
          b = points[(i + 1) % points.length].clone().setZ(z)
        line(a, b, 0.0045, metal)
        if (i % 2 === 0) line(a, points[i].clone().setZ(-z), 0.003, metal)
      }
    // Both faces meet the suspension and the centre is supported by a fine stem.
    for (const z of [-0.036, 0.036])
      line(cordEnd, points[0].clone().setZ(z), 0.0025, metal, 'star-top-link')
    line(points[0], new THREE.Vector3(0, 0.37, 0), 0.002, metal, 'star-core-stem')
    bead(0, 0.37, 0.045, 0.005)
    const shade = new THREE.Shape()
    for (let i = 0; i < config.points * 2; i++) {
      const angle = Math.PI / 2 + (i * Math.PI) / config.points
      const radius = i % 2 === 0 ? 0.078 : 0.047
      const x = Math.cos(angle) * radius,
        y = 0.37 + Math.sin(angle) * radius
      if (i === 0) shade.moveTo(x, y)
      else shade.lineTo(x, y)
    }
    shade.closePath()
    const glass = new THREE.Mesh(
      new THREE.ExtrudeGeometry(shade, {
        depth: 0.036,
        bevelEnabled: true,
        bevelThickness: 0.006,
        bevelSize: 0.004,
        bevelSegments: 2,
      }),
      core,
    )
    glass.position.z = -0.018
    glass.name = 'keepsake-core'
    group.add(glass)
    const lower = points
      .filter((_, i) => i % 2 === 0)
      .sort((a, b) => a.y - b.y)
      .slice(0, 2)
    const knot = new THREE.Vector3(0, 0.145, 0)
    for (const tip of lower) line(tip, knot, 0.0025, metal, 'star-tassel-link')
    bead(0, knot.y, 0, 0.006)
    line(knot, new THREE.Vector3(0, 0.095, 0), 0.002, cord, 'tassel-cord')
    for (let i = -4; i <= 4; i++)
      line(
        new THREE.Vector3(0, 0.095, 0),
        new THREE.Vector3(i * 0.003, 0.025 + Math.abs(i) * 0.002, 0),
        0.0015,
        cord,
      )
    bead(0, 0.095, 0, 0.005)
    glowPosition = new THREE.Vector3(0, 0.37, 0.2)
  } else {
    const moon = new THREE.Shape()
    moon.moveTo(0.06, 0.55)
    moon.bezierCurveTo(-0.42, 0.56, -0.42, 0.24, 0.06, 0.22)
    moon.bezierCurveTo(-0.12, 0.29, -0.12, 0.48, 0.06, 0.55)
    const crescent = new THREE.Mesh(
      new THREE.ExtrudeGeometry(moon, {
        depth: 0.025,
        bevelEnabled: true,
        bevelThickness: 0.004,
        bevelSize: 0.004,
        bevelSegments: 2,
        curveSegments: 24,
      }),
      metal,
    )
    crescent.name = 'keepsake-crescent'
    crescent.position.z = -0.0125
    group.add(crescent)
    line(cordEnd, new THREE.Vector3(0.06, 0.55, 0), 0.0025, metal, 'moon-top-link')
    bead(0.06, 0.55, 0)
    const heart = new THREE.Mesh(new THREE.SphereGeometry(0.028, 24, 16), core)
    heart.name = 'keepsake-core'
    heart.position.set(-0.19, 0.385, 0.018)
    group.add(heart)
    const half = ((config.tubes - 1) * 0.047) / 2
    const beamY = 0.215
    line(
      new THREE.Vector3(0.06, 0.22, 0),
      new THREE.Vector3(0.06, beamY, 0),
      0.003,
      metal,
      'moon-beam-link',
    )
    line(
      new THREE.Vector3(-half - 0.012, beamY, 0),
      new THREE.Vector3(half + 0.012, beamY, 0),
      0.0035,
      metal,
      'chime-beam',
    )
    bead(0.06, beamY, 0)
    for (let i = 0; i < config.tubes; i++) {
      const x = (i - (config.tubes - 1) / 2) * 0.047
      const bottom = 0.025 + Math.abs(i - (config.tubes - 1) / 2) * 0.025
      line(new THREE.Vector3(x, beamY, 0), new THREE.Vector3(x, 0.19, 0), 0.0015, cord, 'chime-cord')
      line(new THREE.Vector3(x, 0.19, 0), new THREE.Vector3(x, bottom, 0), 0.008, metal, 'chime-tube')
      bead(x, 0.19, 0, 0.004)
    }
    glowPosition = new THREE.Vector3(-0.16, 0.385, 0.2)
  }
  const haloMaterial = new THREE.ShaderMaterial({
    uniforms: { tint: { value: new THREE.Color(config.glow) }, strength: { value: 0 } },
    vertexShader:
      'varying vec2 uv0; void main() { uv0 = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader:
      'uniform vec3 tint; uniform float strength; varying vec2 uv0; void main() { float r = length((uv0 - 0.5) * 2.0); float a = pow(max(0.0, 1.0 - r), 2.5) * strength; gl_FragColor = vec4(tint, a); }',
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(0.43, 0.43), haloMaterial)
  halo.name = 'keepsake-halo'
  halo.position.copy(glowPosition).setZ(0.065)
  group.add(halo)
  const light = new THREE.PointLight(config.glow, 0, 2.4, 2)
  light.name = 'keepsake-light'
  light.position.copy(glowPosition)
  group.add(light)
  return { group, core, light, haloMaterial }
}
function release(group: THREE.Group) {
  group.removeFromParent()
  const geometries = new Set<THREE.BufferGeometry>(),
    materials = new Set<THREE.Material>()
  group.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      geometries.add(object.geometry)
      for (const material of Array.isArray(object.material) ? object.material : [object.material])
        materials.add(material)
    }
  })
  geometries.forEach((g) => g.dispose())
  materials.forEach((m) => m.dispose())
}
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    host.widgets.register<Config>({
      id: 'keepsake',
      title: '窗边纪念物',
      schema: keepsakeSchema,
      summary: (config) => (config.shape === 'star' ? '拾星灯' : '月光风铃'),
      rule: (config) => config.rule,
      mount(ctx) {
        let drawing: ReturnType<typeof sculpture> | undefined
        let signature = ''
        let disposed = false
        let currentGlow = 0
        let shape: Config['shape'] | undefined
        const dispose = () => {
          if (disposed) return
          disposed = true
          ctx.signal.removeEventListener('abort', dispose)
          if (drawing) release(drawing.group)
          drawing = undefined
        }
        ctx.signal.addEventListener('abort', dispose, { once: true })
        return {
          update({ config, view }) {
            if (disposed || ctx.signal.aborted) return
            const next = JSON.stringify([
              config.shape,
              config.metal,
              config.glow,
              config.points,
              config.tubes,
            ])
            if (!drawing || signature !== next) {
              if (drawing) release(drawing.group)
              drawing = sculpture(config)
              shape = config.shape
              ctx.root.add(drawing.group)
              signature = next
              ctx.geometryChanged?.()
            }
            const home = ctx.id === 'window_hook' ? homeConfig(view.spec) : undefined
            const spot = home?.entities?.keepsakeSpot
            const slot = spot ? keepsakeSlots[spot] : undefined
            const anchor = !slot && config.anchor === 'loop' ? home?.anchors.window_hook : undefined
            const [x, z] = config.position ?? [0, 0]
            const position = slot
              ? new THREE.Vector3(slot.anchor[0], slot.anchor[1] - 0.025, slot.anchor[2])
              : anchor
                ? new THREE.Vector3(anchor[0], anchor[1] - 0.665, anchor[2])
                : new THREE.Vector3(ctx.desk.x + x, ctx.desk.top, ctx.desk.z + z)
            if (!drawing.group.position.equals(position)) {
              drawing.group.position.copy(position)
              ctx.geometryChanged?.()
            }
            const glow = THREE.MathUtils.clamp(view.environment.lampGlow, 0, 1)
            currentGlow = glow
            drawing.core.emissiveIntensity = glow * 0.6
            drawing.light.intensity = glow * 0.3
            drawing.haloMaterial.uniforms.strength.value = glow * 0.38
          },
          pick(ray) {
            if (disposed || !drawing) return
            const hits = ray.intersectObject(drawing.group, true)
            if (hits.some((h) => h.object.name !== 'keepsake-halo')) return 'find'
          },
          diagnostics() {
            const loop = drawing?.group.getObjectByName('keepsake-loop')
            loop?.updateWorldMatrix(true, false)
            return {
              shape,
              lit: currentGlow > 0,
              glow: currentGlow,
              lightIntensity: drawing?.light.intensity ?? 0,
              topAttach: loop?.getWorldPosition(new THREE.Vector3()).toArray(),
              position: drawing?.group.position.toArray(),
            }
          },
          dispose,
        }
      },
    })
  },
}
export default plugin
