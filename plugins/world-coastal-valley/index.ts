import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { FormaPlugin } from '../../src/plugins/types'
import manifest from './plugin.json'
import { addGround, elevation, groundHeight, scans, seaLevel } from './landscape'
import { coastalUniforms } from './uniforms'
import { addSky } from './sky'
import { addMeadow } from './meadow'
import { addGrove } from './grove'
import { outdoorWeather } from './weather'
import { landmarks } from './pavilion'

// One host clock for the entire coast: generated geometry is owned here; furnished objects remain host-owned.
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    host.worlds.register({
      id: 'coastal-valley',
      title: '临海山谷',
      scale: 'world',
      exposure: 1.08,
      resources: scans,
      reflection: 0.3,
      audio: { air: 0.35, rain: 0, birds: 0.38, wind: 0.3 },
      navigation: {
        bird: { eye: [19, 17.4, 29], target: [2, 1.3, -10] },
        walk: { eye: [15.3, 0, 5.4], target: [8.5, 2.5, -11] },
        groundHeight,
        bounds: [-0.8, 8.8, -7.8, 4.8],
        paths: [
          [0.4, 8.45, 4.5, 7],
          [-15, 23, 5.4, 23],
          [8.3, 13, 1.92, 3.18],
          [11.6, 23, -3.2, 7.2],
          [-15, -4.5, 2, 6],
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
        const edge = standard(0x635447)
        const deck: THREE.BufferGeometry[] = []
        for (let z = -7.9; z < 5; z += 0.32) deck.push(box(10, 0.16, 0.305, 4, -0.08, z))
        for (let z = -8.8; z < -6.8; z += 0.3) deck.push(box(5.5, 0.16, 0.285, -2.75, -0.08, z))
        for (let z = -12.8; z < -8.8; z += 0.3) deck.push(box(1.8, 0.16, 0.285, -4.6, -0.08, z))
        // Continue the house's oak scan over the pier without taking a texture lease.
        const table = furnished.table.getObjectByName('desk')
        const grain = table instanceof THREE.Mesh ? table.material.map : null
        const decking = batch(
          deck,
          standard(0xb3afaa, { map: grain, roughness: 0.89 }),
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
          for (const y of [0.23, 0.62]) {
            if (x < 0) rails.push(box(0.079, 0.069, 11.35, x, y, -0.65))
            else rails.push(box(0.079, 0.069, 8.05, x, y, -2.28), box(0.079, 0.069, 1.61, x, y, 4.175))
          }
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
        batch(caps, standard(0x967957, { metalness: 0.42, roughness: 0.4 }), 'brass-caps')
        batch(
          [box(10.2, 0.35, 0.18, 4, -0.18, -8.1), box(10.2, 0.35, 0.18, 4, -0.18, 5.1)],
          edge,
          'deck-edge',
        )
        const mobile =
          typeof matchMedia !== 'undefined' &&
          (matchMedia('(max-width: 720px)').matches || matchMedia('(pointer: coarse)').matches)
        const software=!!ctx.softwareRenderer
        const compact=mobile||software
        const uniforms = coastalUniforms()
        const weather = outdoorWeather(ctx, uniforms, compact)
        const skyscape = addSky(add, uniforms, compact, seaLevel, elevation,software)
        const ground = addGround(add, ctx, uniforms, compact)
        const meadow = addMeadow(add, uniforms, compact, software)
        const grove = addGrove(own, uniforms, compact, elevation, seaLevel,software)
        const { tower, stripe, lantern, roof, beacon, dark } = landmarks(add, grain)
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
          [7.5, -36, 0.92],
          [4, -46, 0.63],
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
        sails.computeVertexNormals()
        add(sails, standard(0xe9e2cb, { side: THREE.DoubleSide }), 'bay-sails')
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
        for (const part of own.children) {
          if (
            [
              'waterside-pavilion',
              'pavilion-roof',
              'pavilion-roof-cap',
              'deck-and-path',
              'lighthouse-tower',
            ].includes(part.name)
          ) {
            part.castShadow = true
            part.receiveShadow = true
          }
        }
        let disposed = false
        return {
          outdoor: weather.control,
          advance(now, camera, walking) {
            const growing = meadow.step(now * 0.001, camera, walking)
            return weather.step(now) || growing
          },
          diagnostics: () => ({ ...weather.read(), ...meadow.stats(), mapped: ground.ready(), mobile, software }),
          signalPosition: () => lantern.getWorldPosition(new THREE.Vector3()),
          update(frame, bound, color) {
            signalColor = color
            boundGlow = bound?.includes('lampGlow') ? frame.lampGlow : undefined
            beaconLight()
            weather.sync(bound?.includes('weather') ? frame.weather : 1)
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
            meadow.dispose()
            grove.dispose()
            ground.dispose()
            skyscape.dispose()
            for (const geometry of geometries) geometry.dispose()
            for (const material of materials) material.dispose()
          },
        }
      },
    })
  },
}
export default plugin
