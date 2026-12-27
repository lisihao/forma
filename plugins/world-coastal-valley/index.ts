import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { FormaPlugin } from '../../src/plugins/types'
import manifest from './plugin.json'
import { elevation, landscape, seaLevel } from './landscape'

// A still scene: generated geometry is owned here; furnished objects remain host-owned.
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    host.worlds.register({
      id: 'coastal-valley',
      title: '临海山谷',
      scale: 'world',
      exposure: 1.08,
      reflection: 0.3,
      audio: { air: 0.35, rain: 0, birds: 0.38, wind: 0.3 },
      navigation: {
        bird: { eye: [10.2, 14.5, 25.8], target: [1.4, 4.55, -10] },
        bounds: [-0.8, 8.8, -7.8, 4.8],
        paths: [
          [-5.5, 0, -8.8, -6.8],
          [-5.24, -3.85, -10.98, -7],
          [7.6, 8.56, -8.48, -7.5],
          [8.2, 9.01, -8.89, -8.38],
          [8.74, 9.51, -9.31, -8.8],
          [9.22, 10.02, -9.73, -9.17],
          [9.78, 12.2, -10.88, -9.2],
        ],
      },
      mount(ctx) {
        const furnished = ctx.furnish({ modern: true })
        furnished.room.visible = false
        furnished.garden.visible = false
        const own = new THREE.Group()
        own.name = 'coastal-valley'
        ctx.root.add(own)
        const geometries = new Set<THREE.BufferGeometry>()
        const materials = new Set<THREE.Material>()
        const standard = (color: number, options: THREE.MeshStandardMaterialParameters = {}) => {
          const value = new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...options })
          materials.add(value)
          return value
        }
        const basic = (color: number, options: THREE.MeshBasicMaterialParameters = {}) => {
          const value = new THREE.MeshBasicMaterial({ color, ...options })
          materials.add(value)
          return value
        }
        const add = (geometry: THREE.BufferGeometry, material: THREE.Material, name: string) => {
          geometries.add(geometry)
          materials.add(material)
          const mesh = new THREE.Mesh(geometry, material)
          mesh.name = name
          own.add(mesh)
          return mesh
        }
        const batch = (parts: THREE.BufferGeometry[], mat: THREE.Material, name: string) => {
          const merged = mergeGeometries(parts)
          for (const part of parts) part.dispose()
          if (!merged) throw Error(`Unable to merge ${name}`)
          return add(merged, mat, name)
        }
        const box = (w: number, h: number, d: number, x: number, y: number, z: number) =>
          new THREE.BoxGeometry(w, h, d).translate(x, y, z)
        const wood = standard(0xa77650),
          edge = standard(0x694d39)
        const deck: THREE.BufferGeometry[] = []
        for (let z = -7.9; z < 5; z += 0.32) deck.push(box(10, 0.16, 0.305, 4, -0.08, z))
        for (let z = -8.8; z < -6.8; z += 0.3) deck.push(box(5.5, 0.16, 0.285, -2.75, -0.08, z))
        for (let z = -12.8; z < -8.8; z += 0.3) deck.push(box(1.8, 0.16, 0.285, -4.6, -0.08, z))
        // Continue the house's oak scan over the pier without taking a texture lease.
        const table = furnished.table.getObjectByName('desk')
        const grain = table instanceof THREE.Mesh ? table.material.map : null
        const decking = batch(
          deck,
          standard(0xedd7c0, { map: grain, roughness: 0.68 }),
          'deck-and-path',
        )
        const uv = decking.geometry.getAttribute('uv'),
          pos = decking.geometry.getAttribute('position')
        for (let i = 0; i < uv.count; i++)
          uv.setXY(i, pos.getX(i) * 0.235 + Math.sin(Math.floor(i / 24) * 31), pos.getZ(i) * 0.39)
        decking.receiveShadow = true
        const rails: THREE.BufferGeometry[] = [],
          caps: THREE.BufferGeometry[] = []
        const post = (x: number, z: number, h = 0.72) => {
          rails.push(box(0.136, h + 0.25, 0.136, x, (h - 0.25) / 2, z))
          caps.push(box(0.167, 0.053, 0.167, x, h + 0.026, z))
        }
        for (const x of [-0.96, 8.96]) {
          for (let i = 0; i <= 7; i++) post(x, 4.98 - i * 1.61)
          for (const y of [0.23, 0.62]) rails.push(box(0.079, 0.069, 11.35, x, y, -0.65))
        }
        for (let i = 0; i < 6; i++) post(0.2 + i * 1.4, -8, 0.54)
        for (let i = 0; i < 5; i++) post(-5.45, -7.12 - i * 1.37, 0.62)
        for (const y of [0.17, 0.48]) {
          rails.push(box(7, 0.064, 0.08, 3.7, y, -8))
          rails.push(box(0.076, 0.06, 5.5, -5.45, y, -9.85))
        }
        for (let i = 0; i < 5; i++) {
          const x = 7.95 + 0.48 * i,
            z = -7.9 - 0.42 * i
          rails.push(box(1.5, 0.21, 0.66, x, -0.09 + i * 0.05, z))
        }
        batch(rails, edge, 'timber-rail').castShadow = true
        batch(caps, standard(0xf4b04e, { metalness: 0.42, roughness: 0.4 }), 'brass-caps')
        batch(
          [box(10.2, 0.35, 0.18, 4, -0.18, -8.1), box(10.2, 0.35, 0.18, 4, -0.18, 5.1)],
          edge,
          'deck-edge',
        )
        const clusters = landscape(add)
        for (const m of clusters) {
          own.add(m)
          geometries.add(m.geometry)
          materials.add(m.material)
        }
        // A small red-and-white beacon is deliberately visible from the desk.
        const white = standard(0xfff3d8),
          red = standard(0xd03925),
          dark = standard(0x1a3740)
        const foot = add(new THREE.CylinderGeometry(1, 1.22, 2, 12), dark, 'beacon-foundation')
        foot.position.set(-5, -0.78, -12)
        const tower = add(new THREE.CylinderGeometry(0.55, 0.84, 3.6, 18), white, 'lighthouse-tower')
        tower.position.set(-5, 2.0, -12)
        const stripe = add(new THREE.CylinderGeometry(0.67, 0.73, 0.69, 18), red, 'lighthouse-stripe')
        stripe.position.set(-5, 2.15, -12)
        const lantern = add(
          new THREE.CylinderGeometry(0.58, 0.58, 0.75, 8),
          standard(0xffe4a0, { emissive: 0xffbd5a, emissiveIntensity: 0.8 }),
          'lighthouse-lantern',
        )
        lantern.position.set(-5, 4.15, -12)
        const roof = add(new THREE.ConeGeometry(0.9, 0.65, 8), red, 'lighthouse-roof')
        roof.position.set(-5, 4.85, -12)
        const rail: THREE.BufferGeometry[] = []
        const gallery = add(new THREE.CylinderGeometry(0.96, 0.85, 0.17, 16), dark, 'beacon-gallery')
        gallery.position.set(-5, 3.69, -12)
        const mast = add(new THREE.CylinderGeometry(0.018, 0.054, 0.68, 8), dark, 'beacon-mast')
        mast.position.set(-5, 5.14, -12)
        const door = add(box(0.55, 1.04, 0.18, -5, 0.74, -11.29), dark, 'beacon-door')
        door.castShadow = true
        for (let i = 0; i < 8; i++) {
          const a = (i * Math.PI) / 4
          rail.push(box(0.06, 0.55, 0.06, -5 + Math.cos(a) * 0.75, 3.85, -12 + Math.sin(a) * 0.75))
        }
        for (let i = 0; i < 8; i++) {
          const a = (i * Math.PI) / 4,
            b = ((i + 1) * Math.PI) / 4
          const segment = box(2 * 0.75 * Math.sin(Math.PI / 8), 0.06, 0.06, 0, 0, 0)
          segment
            .rotateY(-((a + b) / 2 + Math.PI / 2))
            .translate(-5 + Math.cos((a + b) / 2) * 0.69, 4.1, -12 + Math.sin((a + b) / 2) * 0.69)
          rail.push(segment)
        }
        batch(rail, dark, 'lighthouse-rail')
        const windows: THREE.BufferGeometry[] = []
        for (let i = 0; i < 8; i++) {
          const a = (i * Math.PI) / 4
          windows.push(
            box(0.16, 0.34, 0.08, 0, 0, 0)
              .rotateY(-a)
              .translate(-5 + Math.sin(a) * 0.7, 1.4, -12 + Math.cos(a) * 0.7),
          )
        }
        batch(windows, dark, 'lighthouse-windows')
        const beacon = add(
          new THREE.SphereGeometry(1.05, 16, 10),
          basic(0xffe4a2, { transparent: true, opacity: 0.15, depthWrite: false }),
          'lighthouse-glow',
        )
        beacon.position.copy(lantern.position)
        // Soften the projected edge of the halo without a texture or frame loop.
        beacon.material.onBeforeCompile = (shader) => {
          shader.vertexShader =
            'varying float falloff;\n' +
            shader.vertexShader.replace(
              '#include <project_vertex>',
              '#include <project_vertex>\n falloff = max(0., dot(normalize(normalMatrix * normal), -normalize(mvPosition.xyz)));',
            )
          shader.fragmentShader =
            'varying float falloff;\n' +
            shader.fragmentShader.replace(
              '#include <opaque_fragment>',
              'diffuseColor.a *= pow(falloff, 3.);\n #include <opaque_fragment>',
            )
        }
        // Open-sided pavilion at the water's edge, outside the camera's central desk view.
        const pavilion: THREE.BufferGeometry[] = [box(3.4, 0.18, 2.6, 11, 0.2, -10)]
        for (const x of [9.5, 12.5])
          for (const z of [-11.1, -8.9]) pavilion.push(box(0.13, 2.1, 0.13, x, 1.25, z))
        for (const x of [9.5, 12.5])
          for (const z of [-11.1, -8.9]) {
            const bottom = Math.min(elevation(x, z), seaLevel)
            pavilion.push(box(0.18, 0.2 - bottom, 0.18, x, (0.2 + bottom) / 2, z))
          }
        for (const z of [-11.1, -8.9]) {
          pavilion.push(box(3.68, 0.15, 0.18, 11, 2.24, z))
          for (const x of [9.62, 12.38]) {
            pavilion.push(box(0.36, 0.11, 0.33, x, 2.11, z))
            pavilion.push(box(0.26, 0.12, 0.24, x, 0.32, z))
          }
        }
        for (const x of [9.5, 12.5]) pavilion.push(box(0.14, 0.14, 2.6, x, 2.24, -10))
        batch(pavilion, wood, 'waterside-pavilion')
        batch(
          [9.74, 12.26].map((x) =>
            new THREE.SphereGeometry(0.19, 10, 8).scale(1, 1.38, 1).translate(x, 1.89, -8.92),
          ),
          standard(0xe34421, { emissive: 0xf44c08, emissiveIntensity: 0.7 }),
          'paper-lanterns',
        )
        const pavilionRoof = add(new THREE.ConeGeometry(2.95, 1.38, 4), dark, 'pavilion-roof')
        pavilionRoof.rotation.y = Math.PI / 4
        pavilionRoof.position.set(11, 3, -10)
        const roofCap = add(new THREE.ConeGeometry(1.34, 0.76, 4), dark, 'pavilion-roof-cap')
        roofCap.rotation.y = Math.PI / 4
        roofCap.position.set(11, 3.61, -10)
        const supports: THREE.BufferGeometry[] = []
        for (let x = -4.9; x < 0; x += 2.2) supports.push(box(0.15, 2.35, 0.15, x, -1.2, -7.88))
        for (const z of [-9.1, -11.15]) supports.push(box(0.15, 2.35, 0.15, -4.72, -1.2, z))
        for (const x of [-0.5, 2, 5, 8.5])
          for (const z of [-7.6, -3, 1, 4.6]) {
            const ground = elevation(x, z),
              height = Math.max(0.1, -ground - 0.12)
            supports.push(box(0.22, height, 0.22, x, -0.15 - height / 2, z))
          }
        batch(supports, edge, 'deck-supports')
        // Two lateen sails and a few gulls make the depth of the channel legible.
        const canvas: number[] = [],
          keels: THREE.BufferGeometry[] = []
        for (const [x, z, s] of [
          [2, -29, 1.07],
          [-2, -40, 0.73],
        ]) {
          const y = seaLevel + 0.17 * s
          keels.push(
            new THREE.CylinderGeometry(1, 0.73, 0.32, 10)
              .scale(1.34 * s, s, 0.43 * s)
              .translate(x, y - 0.1, z),
            box(0.035, 3.28 * s, 0.035, x, y + 1.6 * s, z),
          )
          for (const dir of [-1, 1])
            canvas.push(
              x + dir * 0.05,
              y + 0.23 * s,
              z,
              x + dir * (dir < 0 ? 1.35 : 1.02) * s,
              y + 0.24 * s,
              z + 0.14,
              x + dir * 0.05,
              y + (dir < 0 ? 3.05 : 2.34) * s,
              z,
            )
        }
        const sails = new THREE.BufferGeometry()
        sails.setAttribute('position', new THREE.Float32BufferAttribute(canvas, 3))
        add(sails, basic(0xffefd2, { side: THREE.DoubleSide }), 'bay-sails')
        batch(keels, dark, 'sailing-boats')
        const gulls: number[] = []
        for (const [x, y, z, s] of [
          [-3, 7, -25, 0.75],
          [-4.5, 7.4, -29, 0.62],
          [0.2, 6.7, -30, 0.52],
          [3, 7.6, -35, 0.6],
          [5, 7.2, -37, 0.46],
        ])
          for (const d of [-1, 1])
            gulls.push(
              x,
              y,
              z,
              x + 0.33 * s * d,
              y + 0.18 * s,
              z + 0.2,
              x + s * d,
              y + 0.09 * s,
              z,
              x,
              y,
              z,
              x + 0.33 * s * d,
              y + 0.18 * s,
              z + 0.2,
              x + 0.44 * s * d,
              y + 0.1 * s,
              z + 0.3,
            )
        const wings = new THREE.BufferGeometry()
        wings.setAttribute('position', new THREE.Float32BufferAttribute(gulls, 3))
        add(wings, basic(0x142e38, { side: THREE.DoubleSide }), 'gulls')
        let manual = true
        let boundGlow: number | undefined
        let signalColor: number | undefined
        function beaconLight() {
          const strength = boundGlow ?? Number(manual)
          const alarm = signalColor !== undefined && strength > 0
          const lens = lantern.material as THREE.MeshStandardMaterial
          const halo = beacon.material as THREE.MeshBasicMaterial
          beacon.visible = strength > 0
          lens.emissive.setHex(alarm ? signalColor! : 0xffbd5a)
          lens.color.setHex(alarm ? signalColor! : 0xffe4a0)
          lens.emissiveIntensity = strength * (alarm ? 1.7 : 0.8)
          halo.color.setHex(alarm ? signalColor! : 0xffe4a2)
          halo.opacity = alarm ? 0.53 : 0.15
          beacon.scale.setScalar(alarm ? 1.45 : 1)
        }
        const update = (sun = 1) => {
          const { sun: light, hemi, fill, lamp, sky, fog } = ctx.lighting
          ctx.atmosphere?.(sun, 0)
          sky.setHex(0xc8e2ec)
          fog.color.setHex(0x87b3c9)
          fog.near = 26
          fog.far = 119
          light.color.setHex(0xffdfaa)
          light.position.set(-1.8, 6.9, -1.25)
          light.intensity = 1.05 + 3 * sun
          hemi.color.setHex(0xd5ebed)
          hemi.groundColor.setHex(0x9d8d69)
          hemi.intensity = 1.44
          fill.color.setHex(0xd3ece7)
          fill.intensity = 0.42
          lamp.intensity = 0
        }
        update()
        let disposed = false
        return {
          signalPosition: () => lantern.getWorldPosition(new THREE.Vector3()),
          update(frame, bound, color) {
            signalColor = color
            boundGlow = bound?.includes('lampGlow') ? frame.lampGlow : undefined
            beaconLight()
            update(bound?.includes('weather') ? frame.weather : 1)
          },
          activate(ray: THREE.Raycaster) {
            if (disposed || !ray.intersectObjects([tower, stripe, lantern, roof], false).length)
              return false
            if (signalColor !== undefined) return 'signal' as const
            if (boundGlow !== undefined) return true
            manual = !manual
            beaconLight()
            ctx.request()
            return true
          },
          dispose() {
            if (disposed) return
            disposed = true
            own.removeFromParent()
            for (const cluster of clusters) cluster.dispose()
            for (const geometry of geometries) geometry.dispose()
            for (const material of materials) material.dispose()
          },
        }
      },
    })
  },
}
export default plugin
