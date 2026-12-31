import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { FormaPlugin } from '../../src/plugins/types'
import { contactFalloff } from '../../src/spatial/daylight'
import type { EnvironmentFrame } from '../../src/spatial/environment'
import manifest from './plugin.json'
import { atelierFinishes } from './finishes'

/** A still, self-contained night scene. All geometry and materials below belong
 * to this mount; the furnished room and its resources remain host-owned. */
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: manifest.apiVersion as 1,
  register(host) {
    host.worlds.register({
      id: 'night-atelier',
      title: '深夜暖灯工坊',
      scale: 'desk',
      furnishing: { kind: 'room' },
      exposure: 1.05,
      reflection: 0.24,
      audio: { air: 0.24, rain: 0.12, birds: 0, wind: 0.36 },
      mount(ctx) {
        const furnished = ctx.furnish({ modern: true })
        // The daylight courtyard would read as a lit garden behind the night sky.
        furnished.garden.visible = false
        // The room is freshly furnished for this world; tint its own materials
        // once, leaving their textures and the host's disposal ownership intact.
        const tinted = new Set<THREE.Material>()
        furnished.room.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return
          for (const mat of Array.isArray(object.material) ? object.material : [object.material]) {
            if (mat instanceof THREE.MeshStandardMaterial && !tinted.has(mat)) {
              tinted.add(mat)
              mat.color.multiply(new THREE.Color(0xb2a7a2))
            }
          }
        })
        const own = new THREE.Group()
        own.name = 'night-atelier'
        ctx.root.add(own)
        const geometries = new Set<THREE.BufferGeometry>()
        const materials = new Set<THREE.Material>()
        const material = (color: number, options: THREE.MeshStandardMaterialParameters = {}) => {
          const m = new THREE.MeshStandardMaterial({ color, roughness: 0.78, ...options })
          materials.add(m)
          return m
        }
        const basic = (color: number) => {
          const m = new THREE.MeshBasicMaterial({ color, fog: false })
          materials.add(m)
          return m
        }
        const mesh = (geometry: THREE.BufferGeometry, mat: THREE.Material, name: string) => {
          geometries.add(geometry)
          const m = new THREE.Mesh(geometry, mat)
          m.name = name
          own.add(m)
          return m
        }
        const block = (
          mat: THREE.Material,
          name: string,
          x: number,
          y: number,
          z: number,
          w: number,
          h: number,
          d: number,
        ) => {
          const m = mesh(new THREE.BoxGeometry(w, h, d), mat, name)
          m.position.set(x, y, z)
          m.castShadow = m.receiveShadow = true
          return m
        }
        const brass = material(0xb28a53, { metalness: 0.72, roughness: 0.35 })
        const ink = material(0x263b37, { metalness: 0.35, roughness: 0.45 })
        const lining = material(0xf0d8aa, {
          emissive: 0x806036,
          emissiveIntensity: 0.45,
          side: THREE.DoubleSide,
        })
        const bulb = basic(0xffdfad)
        const sky = basic(0x0a1528)
        sky.onBeforeCompile = (shader) => {
          const varying = 'varying float vSkyY;\n'
          shader.vertexShader =
            varying +
            shader.vertexShader.replace(
              '#include <begin_vertex>',
              '#include <begin_vertex>\nvSkyY = uv.y;',
            )
          shader.fragmentShader =
            varying +
            shader.fragmentShader.replace(
              '#include <color_fragment>',
              `
              #include <color_fragment>
              float haze = 1.0 - smoothstep(.23, .73, vSkyY);
              diffuseColor.rgb += vec3(.007, .023, .041) * haze;
            `,
            )
        }
        // Three independent depth planes are batched by layer and color.
        block(sky, 'night-sky', 3.2, 1.8, -2.25, 9, 4.4, 0.03)
        const merged = (parts: THREE.BufferGeometry[], mat: THREE.Material, name: string) => {
          const geometry = mergeGeometries(parts)
          for (const part of parts) part.dispose()
          if (!geometry) throw Error('Night Atelier geometry could not be merged')
          return mesh(geometry, mat, name)
        }
        for (let layer = 0; layer < 3; layer++) {
          const rooftops: THREE.BufferGeometry[] = []
          const windows: THREE.BufferGeometry[][] = [[], [], []]
          const depth = -1.85 + layer * 0.32
          for (let i = 0; i < 28; i++) {
            const x = -0.25 + i * 0.25 + layer * 0.06
            const width = 0.19 + ((i * 13 + layer * 11) % 7) * 0.014
            const h = 0.38 + ((i * 31 + layer * 19) % 61) / 100 + (2 - layer) * 0.06
            rooftops.push(new THREE.BoxGeometry(width, h, 0.04).translate(x, h / 2, depth))
            if (i % 4 === layer) {
              rooftops.push(
                new THREE.BoxGeometry(width * 0.35, 0.065, 0.05).translate(x, h + 0.03, depth),
              )
            }
            for (let row = 0; row < Math.floor((h - 0.15) / 0.13); row++)
              for (let col = 0; col < 3; col++) {
                const k = (i * 19 + row * 11 + col * 7 + layer * 13) % 11
                if (k < 5) continue
                const w = 0.013 + (k % 3) * 0.003
                windows[k % 3].push(
                  new THREE.PlaneGeometry(w, 0.025 + (k % 2) * 0.008).translate(
                    x - width * 0.3 + col * width * 0.3,
                    0.12 + row * 0.13,
                    depth + 0.025,
                  ),
                )
              }
          }
          merged(rooftops, basic([0x233745, 0x172c39, 0x0e1e2b][layer]), `night-rooftops-${layer}`)
          for (let shade = 0; shade < windows.length; shade++)
            if (windows[shade].length)
              merged(
                windows[shade],
                basic([0x936742, 0xe9b770, 0x547484][shade]),
                layer === 0 && shade === 0 ? 'distant-windows' : `windows-${layer}-${shade}`,
              )
        }
        // The moon is below the top crop and between the default window mullions.
        const haloMaterial = new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          fog: false,
          uniforms: {},
          vertexShader:
            'varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
          fragmentShader:
            'varying vec2 vUv; void main(){float r=length(vUv-.5)*2.0; float a=pow(max(0.0,1.0-r),2.4)*0.24; gl_FragColor=vec4(0.72,0.78,0.72,a);}',
        })
        materials.add(haloMaterial)
        const halo = mesh(new THREE.PlaneGeometry(0.74, 0.74), haloMaterial, 'moon-halo')
        halo.position.set(3.5, 1.98, -2.19)
        const moon = mesh(new THREE.CircleGeometry(0.115, 32), basic(0xe0d8bf), 'moon')
        moon.position.set(3.5, 1.98, -2.18)
        const stars: THREE.BufferGeometry[] = []
        for (let i = 0; i < 36; i++) {
          const x = 0.08 + ((i * 83) % 613) / 100
          const y = 1.46 + ((i * 47) % 125) / 100
          const size = i % 7 ? 0.006 : 0.011
          stars.push(new THREE.PlaneGeometry(size, size).translate(x, y, -2.17))
        }
        merged(stars, basic(0x6d8996), 'stars')

        // Tall articulated task light stands behind the old balance at left.
        const lx = ctx.desk.x - 1.1,
          lz = ctx.desk.z - 0.56,
          top = ctx.desk.top
        const cylinder = (
          radiusTop: number,
          radiusBottom: number,
          height: number,
          mat: THREE.Material,
          name: string,
          x: number,
          y: number,
          z: number,
        ) => {
          const m = mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, 20), mat, name)
          m.position.set(x, y, z)
          return m
        }
        const foot = material(0x263b37, { metalness: 0.35, roughness: 0.45 })
        cylinder(0.115, 0.14, 0.035, foot, 'lamp-foot', lx, top + 0.02, lz)
        cylinder(0.085, 0.1, 0.014, brass, 'lamp-foot-trim', lx, top + 0.045, lz)
        const rod = (a: THREE.Vector3, b: THREE.Vector3) => {
          const direction = b.clone().sub(a)
          const m = cylinder(0.012, 0.012, direction.length(), brass, 'lamp-arm', 0, 0, 0)
          m.position.copy(a).add(b).multiplyScalar(0.5)
          m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize())
        }
        const a = new THREE.Vector3(lx, top + 0.05, lz)
        const b = new THREE.Vector3(lx, top + 0.63, lz)
        const c = new THREE.Vector3(lx + 0.17, top + 1.03, lz)
        const d = new THREE.Vector3(lx + 0.38, top + 1.03, lz)
        rod(a, b)
        rod(b, c)
        rod(c, d)
        for (const p of [b, c, d]) {
          const joint = mesh(new THREE.SphereGeometry(0.025, 12, 8), brass, 'lamp-joint')
          joint.position.copy(p)
        }
        const shadeX = d.x + 0.035,
          shadeY = d.y - 0.05
        const profile = [
          new THREE.Vector2(0.035, 0.12),
          new THREE.Vector2(0.075, 0.105),
          new THREE.Vector2(0.12, 0.065),
          new THREE.Vector2(0.16, 0),
          new THREE.Vector2(0.17, -0.025),
        ]
        const shade = mesh(new THREE.LatheGeometry([...profile].reverse(), 32), ink, 'lamp-shade')
        shade.position.set(shadeX, shadeY, lz)
        const inner = mesh(
          new THREE.LatheGeometry(
            profile.map((p) => new THREE.Vector2(p.x * 0.97, p.y - 0.006)),
            28,
          ),
          lining,
          'lamp-lining',
        )
        inner.position.copy(shade.position)
        const rim = mesh(new THREE.TorusGeometry(0.168, 0.007, 8, 28), brass, 'lamp-rim')
        rim.rotation.x = Math.PI / 2
        rim.position.set(shadeX, shadeY - 0.025, lz)
        const globe = mesh(new THREE.SphereGeometry(0.046, 16, 12), bulb, 'lamp-glow')
        globe.position.set(shadeX, shadeY - 0.036, lz)
        // The reserved strip between the brush pot and ledger rail is clear
        // of the moving balance pans. The lip is glazed on both sides.
        const glaze = material(0xe4ebdf, { roughness: 0.43 })
        const cupX = ctx.desk.x - 1.445,
          cupZ = ctx.desk.z - 0.095
        const cupProfile = [
          [0.001, 0.006],
          [0.052, 0.006],
          [0.054, 0.003],
          [0.061, 0.003],
          [0.062, 0.009],
          [0.07, 0.013],
          [0.082, 0.04],
          [0.089, 0.128],
          [0.09, 0.14],
          [0.089, 0.144],
          [0.085, 0.145],
          [0.082, 0.141],
          [0.073, 0.042],
          [0.061, 0.023],
          [0.001, 0.023],
        ].map(([r, y]) => new THREE.Vector2(r, y))
        const cup = mesh(new THREE.LatheGeometry(cupProfile, 56), glaze, 'atelier-cup')
        cup.position.set(cupX, top, cupZ)
        cup.castShadow = cup.receiveShadow = true
        const handle = mesh(new THREE.TorusGeometry(0.043, 0.009, 10, 32, Math.PI), glaze, 'cup-handle')
        handle.rotation.z = -Math.PI / 2
        handle.position.set(cupX + 0.08, top + 0.078, cupZ)
        const drink = material(0x25120a, { roughness: 0.18 })
        cylinder(0.082, 0.081, 0.003, drink, 'coffee', cupX, top + 0.116, cupZ)
        const lip = mesh(new THREE.TorusGeometry(0.089, 0.0016, 6, 56), brass, 'cup-lip')
        lip.rotation.x = Math.PI / 2
        lip.position.set(cupX, top + 0.138, cupZ)
        const contact = contactFalloff()
        const shadeMat = new THREE.MeshBasicMaterial({
          color: 0x261607,
          map: contact,
          transparent: true,
          depthWrite: false,
          opacity: 0.86,
        })
        materials.add(shadeMat)
        for (const [x, z, width] of [
          [cupX, cupZ, 0.36],
          [lx, lz, 0.53],
          [ctx.desk.x - 1.42, ctx.desk.z - 0.55, 0.26],
        ]) {
          const patch = mesh(new THREE.PlaneGeometry(width, width), shadeMat, 'contact')
          patch.rotation.x = -Math.PI / 2
          patch.position.set(x, top + 0.001, z)
        }
        const releaseFinishes = atelierFinishes(ctx, furnished.group, { brass, foot, glaze })
        // Soft side light and cooler skylight separate the machined lip
        // from the dark face. Both are held fixed for the material A/B.
        ctx.lighting.fill.position.set(-0.62, 3.55, 4.4)
        const warmBulb = new THREE.Color(0xffe9bf)
        const update = (frame?: EnvironmentFrame) => {
          const { sun, hemi, fill, lamp, sky: background, fog } = ctx.lighting
          ctx.atmosphere?.(0, frame?.deskFog ?? 0)
          background.setHex(0x172b3b)
          fog.color.setHex(0x253746)
          fog.near = 10
          fog.far = 32
          sun.color.setHex(0x9dbbd3)
          sun.intensity = 0.42
          hemi.color.setHex(0xb4cbdd)
          hemi.groundColor.setHex(0x9a6e4c)
          hemi.intensity = 0.58
          fill.color.setHex(0xffedd3)
          fill.intensity = 0.62
          lamp.color.setHex(0xffc579)
          const glow = THREE.MathUtils.clamp(frame?.lampGlow ?? 0, 0, 1)
          lamp.intensity = 3.75 + glow * 2.8
          lamp.position.set(shadeX, shadeY - 0.085, lz)
          lamp.distance = 2.85
          bulb.color.setHex(0xc28c58).lerp(warmBulb, 0.35 + glow * 0.65)
          lining.emissiveIntensity = 0.22 + glow * 0.9
        }
        update()
        let disposed = false
        return {
          update,
          dispose() {
            if (disposed) return
            disposed = true
            releaseFinishes()
            contact.dispose()
            own.removeFromParent()
            for (const geometry of geometries) geometry.dispose()
            for (const mat of materials) mat.dispose()
          },
        }
      },
    })
  },
}
export default plugin
