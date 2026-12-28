import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { CoastalUniforms } from './uniforms'

/** Deterministic, locally owned vegetation. All animation comes from the shared clock. */
export function addGrove(
  root: THREE.Group,
  uniforms: CoastalUniforms,
  mobile: boolean,
  elevation: (x: number, z: number) => number,
  seaLevel: number,
  software = false,
) {
  const group = new THREE.Group()
  group.name = 'coastal-grove'
  root.add(group)
  const geometries: THREE.BufferGeometry[] = []
  const materials: THREE.Material[] = []
  let seed = 702143
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const ownGeometry = <T extends THREE.BufferGeometry>(geometry: T) => {
    geometries.push(geometry)
    return geometry
  }
  const ownMaterial = <T extends THREE.Material>(material: T) => {
    materials.push(material)
    return material
  }

  // Stamp hundreds of individually oriented, lit leaves around branching
  // branchlets. A separate seed keeps terrain placement invariant.
  const size = 256
  const pixels = new Uint8Array(size * size * 4)
  const leaf = (x: number, y: number, r: number, a: number, shade: number) => {
    const c = Math.cos(a),
      s = Math.sin(a)
    for (let i = Math.max(0, Math.floor(x - r)); i <= Math.min(size - 1, x + r); i++)
      for (let j = Math.max(0, Math.floor(y - r)); j <= Math.min(size - 1, y + r); j++) {
        const u = ((i - x) * c + (j - y) * s) / r
        const v = ((j - y) * c - (i - x) * s) / r
        if (Math.abs(v) * 1.91 + u * u > 1) continue
        const index = 4 * (j * size + i)
        pixels[index] = Math.min(255, shade * (0.79 + u * 0.18 + v * 0.26))
        pixels[index + 1] = Math.min(255, shade * (0.73 + u * 0.13 - v * 0.23))
        pixels[index + 2] = 130
        pixels[index + 3] = 255
      }
  }
  for (let i = 0; i < 72; i++) {
    const theta = rnd() * Math.PI * 2
    const r = Math.sqrt(rnd())
    const cx = 125 + Math.cos(theta) * r * 94,
      cy = 125 + Math.sin(theta) * r * 94
    const level = 0.28 + (0.64 * cy) / size
    const shade = 65 + 150 * level + 48 * rnd()
    for (let k = 0; k < 34; k++) {
      const a = rnd() * Math.PI * 2
      const stretch = 3 + Math.sqrt(rnd()) * (15 + 16 * rnd())
      const x = cx + stretch * Math.sin(a),
        y = cy + stretch * Math.cos(a)
      leaf(x, y, 3.3 + 4.3 * rnd(), a + 0.5 * rnd(), shade * (0.6 + 0.86 * rnd()))
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat)
  texture.needsUpdate = true
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter

  const foliage = ownMaterial(
    new THREE.ShaderMaterial({
      uniforms: { ...uniforms, leafMap: { value: texture } },
      side: THREE.DoubleSide,
      vertexShader: `
      uniform float uTime, uStorm;
      varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormal; varying float vShade;
      void main() {
        vUv=uv;
        vec4 placed=instanceMatrix*vec4(position,1.);
        vec4 world=modelMatrix*placed;
        float phase=world.x*.31+world.z*.19;
        float sway=(sin(uTime*.8+phase)+.35*sin(uTime*1.9+phase*1.7))*(.035+.11*uStorm);
        world.x+=sway*(.35+uv.y); world.z+=sway*.37*(.35+uv.y);
        vWorld=world.xyz;
        vNormal=normalize(mat3(modelMatrix)*mat3(instanceMatrix)*normal);
        vShade=fract(sin(dot(instanceMatrix[3].xz,vec2(12.9898,78.233)))*43758.5453);
        gl_Position=projectionMatrix*viewMatrix*world;
      }`,
      fragmentShader: `
      uniform sampler2D leafMap; uniform vec3 uSun, uMist;
      uniform float uDay,uGold,uStorm,uFlash;
      varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormal; varying float vShade;
      void main() {
        vec4 foliage=texture2D(leafMap,vUv,-.37);
        if(foliage.a<.43) discard;
        // Hardware mips average transparent texels too. Unpremultiply the
        // radiance so distant clusters do not acquire black outlines.
        float vein=foliage.r/foliage.a;
        vec3 n=normalize(vNormal); float lit=abs(dot(n,normalize(uSun)));
        float facing=max(0.,dot(normalize(vWorld-cameraPosition),uSun));
        vec3 base=mix(vec3(.028,.053,.031),vec3(.165,.144,.06),vShade);
        base*=.19+1.16*vein;
        float fleck=sin(vWorld.x*8.1+vWorld.z*15.4+vWorld.y*11.3+2.*sin(vWorld.y*7.7+vWorld.x*8.1));
        float canopy=(.78+.12*fleck+.15*cos(vWorld.x*3.65-vWorld.z*4.25))*(.48+.81*vUv.y);
        canopy*=.76+.22*sin(vWorld.x*.49+vWorld.z*.23)+.18*cos(vWorld.z*.78-vWorld.x*.25);
        vec3 light=vec3(.38,.46,.38)*(0.35+0.65*uDay)+vec3(1.,.69,.35)*lit*(.18+.48*uGold)*(1.-.65*uStorm);
        vec3 col=base*light*canopy+base*uFlash*.65;
        col+=vec3(.051,.036,.013)*pow(max(0.,vein),3.)*uGold*(.7+facing*facing)*(1.-uStorm);
        float fog=1.-exp(-.008*max(0.,length(cameraPosition-vWorld)-20.));
        fog=clamp(fog+(1.-smoothstep(-2.,12.,vWorld.y))*.058,0.,.91);
        col=mix(col,uMist,fog*(.73+.18*uStorm));
        gl_FragColor=vec4(col,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  )

  const woodParts: THREE.BufferGeometry[] = []
  const branch = (from: THREE.Vector3, to: THREE.Vector3, r: number) => {
    const axis = to.clone().sub(from)
    const g = new THREE.CylinderGeometry(r * 0.38, r, axis.length(), 5, 1)
    g.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.clone().normalize()),
    )
    g.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2)
    woodParts.push(g)
  }
  branch(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.05, 3.6, 0.04), 0.13)
  const twigs: Array<{ x: number; y: number; z: number; angle: number; scale: number }> = []
  for (let level = 0; level < 3; level++)
    for (let j = 0; j < 4; j++) {
      const angle = (j * Math.PI * 2) / 4 + level * 1.19
      const y = 0.65 + level * 1.02
      const radius = (1.18 - level * 0.1) * (0.8 + rnd() * 0.4)
      const end = new THREE.Vector3(
        Math.cos(angle) * radius,
        y + 0.35 + rnd() * 0.28,
        Math.sin(angle) * radius,
      )
      branch(new THREE.Vector3(0.02, y, 0.02), end, 0.055 - level * 0.005)
      twigs.push({ x: end.x, y: end.y, z: end.z, angle, scale: 0.78 + rnd() * 0.42 })
    }
  const woodGeo = ownGeometry(mergeGeometries(woodParts)!)
  woodParts.forEach((g) => g.dispose())
  // Match the canopy's aerial perspective. Applying the host's far-plane
  // fog to trunks alone makes white branches shine through distant foliage.
  const woodMat = ownMaterial(
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: `varying vec3 vWorld;
      void main(){
        vec4 world=modelMatrix*instanceMatrix*vec4(position,1.);
        vWorld=world.xyz;
        gl_Position=projectionMatrix*viewMatrix*world;
      }`,
      fragmentShader: `varying vec3 vWorld;
      uniform vec3 uMist;
      uniform float uDay,uFlash,uStorm;
      void main(){
        float fog=1.-exp(-.008*max(0.,length(cameraPosition-vWorld)-20.));
        fog=clamp(fog+(1.-smoothstep(-2.,12.,vWorld.y))*.058,0.,.91);
        vec3 wood=vec3(.025,.018,.012)*(.18+.82*uDay+uFlash);
        gl_FragColor=vec4(mix(wood,uMist,fog*(.73+.18*uStorm)),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  )
  const cardGeo = ownGeometry(new THREE.PlaneGeometry(1.93, 1.68, 2, 2))
  // A bowed branch carries leaf clusters facing several directions.
  const blade = cardGeo.getAttribute('position')
  for (let i = 0; i < blade.count; i++)
    blade.setZ(i, 0.29 * (1 - blade.getX(i) ** 2) - 0.17 * blade.getY(i) ** 2)
  cardGeo.computeVertexNormals()
  const rockGeo = ownGeometry(new THREE.IcosahedronGeometry(1, 2))
  const rp = rockGeo.getAttribute('position')
  for (let i = 0; i < rp.count; i++) {
    const x = rp.getX(i),
      y = rp.getY(i),
      z = rp.getZ(i)
    const noise =
      1 +
      0.14 * Math.sin(x * 8.1 + z * 3.7) * Math.sin(y * 7.3 - z * 4.2) +
      0.07 * Math.sin(x * 17 + y * 11)
    rp.setXYZ(i, x * noise, y * noise * 0.58, z * noise * 0.8)
  }
  rockGeo.computeVertexNormals()
  const rockMat = ownMaterial(new THREE.MeshStandardMaterial({ color: 0x474940, roughness: 1 }))

  type Placement = {
    x: number
    y: number
    z: number
    scale: number
    height: number
    width: number
    angle: number
  }
  const trees: Placement[] = [],
    shrubs: Placement[] = [],
    rocks: Placement[] = []
  const clear = (x: number, z: number) =>
    (x > -17 && x < 29 && z > 3 && z < 25) ||
    (x > 7 && x < 29 && z > -8 && z < 8) ||
    (x > -9 && x < 15 && z > -16 && z < 7) ||
    (z < 2 && z > -28 && x > -13 && x < 18)
  for (let i = 0; i < (software ? 355 : mobile ? 2100 : 3400); i++) {
    const x = rnd() * 128 - 64,
      z = rnd() * 112 - 84
    const y = elevation(x, z)
    if (clear(x, z)) continue
    const p = {
      x,
      y: y - 0.12,
      z,
      scale: 0.48 + rnd() * 0.67,
      height: 0.49 + rnd() * 0.56,
      width: 0.85 + rnd() * 0.4,
      angle: rnd() * Math.PI * 2,
    }
    const slope = Math.hypot(elevation(x + 0.3, z) - y, elevation(x, z + 0.3) - y) / 0.3
    if (y > seaLevel + 0.18 && y < 17 && slope < 2.1 && (Math.abs(x) > 25 || z < -30)) {
      if (rnd() < 0.72) trees.push(p)
      else if (rnd() < 0.3) shrubs.push({ ...p, scale: p.scale * 0.42 })
    } else if (y > seaLevel - 0.35 && y < seaLevel + 2.5 && slope < 1.7 && rnd() < 0.52) rocks.push(p)
  }
  // Keep the cliff faces broken up by narrow, irregular lines of low scrub.
  for (let k = 0; k < (software ? 60 : mobile ? 350 : 670); k++) {
    const x = k % 2 ? -8 - rnd() * 20 : 16 + rnd() * 21
    const z = -7 - rnd() * 33,
      y = elevation(x, z)
    if (y < seaLevel + 0.16 || y > 7) continue
    shrubs.push({
      x,
      y,
      angle: rnd() * 6.28,
      scale: 0.19 + rnd() * 0.43,
      height: 0.59 + rnd() * 0.44,
      width: 0.8 + rnd() * 0.75,
      z,
    })
  }
  // Sparse vegetation around the meadow edges; never inside its walkable area.
  for (let i = 0; i < 90; i++) {
    const x = i < 66 ? -17.6 - rnd() * 3.4 : 29.5 + rnd() * 3
    const z = -2 + rnd() * 28,
      y = elevation(x, z)
    if (y > seaLevel + 0.3 && !clear(x, z))
      shrubs.push({
        x,
        y,
        z,
        scale: 0.24 + rnd() * 0.23,
        height: 0.35 + rnd() * 0.22,
        width: 1.2 + rnd() * 0.35,
        angle: rnd() * 6.28,
      })
  }
  const transform = new THREE.Object3D()
  const trunks = new THREE.InstancedMesh(woodGeo, woodMat, trees.length)
  trunks.name = 'grove-trunks'
  trees.forEach((p, i) => {
    transform.position.set(p.x, p.y, p.z)
    transform.rotation.set(0, p.angle, 0)
    transform.scale.set(p.scale * p.width, p.scale * p.height, p.scale * p.width)
    transform.updateMatrix()
    trunks.setMatrixAt(i, transform.matrix)
  })
  trunks.computeBoundingSphere()
  group.add(trunks)
  const all = [...trees, ...shrubs]
  // A blurred footprint of each crown attenuates the light between leaf cards
  // and the slope. Its sun-facing sample moves along with the solar clock.
  const dim = 320
  const cover = new Uint8Array(dim * dim)
  for (const p of all) {
    const x = (p.x + 80) * 2,
      z = (p.z + 96) * 2,
      r = 5.85 * p.scale * p.width
    for (let j = Math.max(0, Math.floor(z - r)); j < Math.min(dim, z + r); j++)
      for (let i = Math.max(0, Math.floor(x - r)); i < Math.min(dim, x + r); i++) {
        const d = ((i + 0.5 - x) ** 2 + (j + 0.5 - z) ** 2) / (r * r)
        const k = j * dim + i
        cover[k] = Math.max(cover[k], Math.round(255 * (1 - THREE.MathUtils.smoothstep(d, 0.025, 1))))
      }
  }
  const canopy = new THREE.DataTexture(cover, dim, dim, THREE.RedFormat)
  canopy.minFilter = canopy.magFilter = THREE.LinearFilter
  canopy.needsUpdate = true
  const cards = new THREE.InstancedMesh(cardGeo, foliage, all.length * twigs.length * 2)
  cards.name = 'grove-leaf-clusters'
  let count = 0
  for (const p of all)
    for (const t of twigs)
      for (let plane = 0; plane < 2; plane++) {
        const c = Math.cos(p.angle),
          s = Math.sin(p.angle)
        transform.position.set(
          p.x + (t.x * c + t.z * s) * p.scale * p.width,
          p.y + t.y * p.scale * p.height,
          p.z + (-t.x * s + t.z * c) * p.scale * p.width,
        )
        transform.rotation.set(
          0.48 + plane * 0.53 + 0.27 * Math.cos(p.angle * 15 + t.angle),
          p.angle + t.angle + (plane * Math.PI) / 2,
          Math.sin(t.angle * 3 + p.angle) * 0.82,
        )
        transform.scale.set(
          p.scale * p.width * t.scale,
          p.scale * p.width * t.scale,
          p.scale * p.width * t.scale,
        )
        transform.updateMatrix()
        cards.setMatrixAt(count++, transform.matrix)
      }
  cards.computeBoundingSphere()
  group.add(cards)
  const stones = new THREE.InstancedMesh(rockGeo, rockMat, rocks.length)
  stones.name = 'coastal-reef-stones'
  rocks.forEach((p, i) => {
    transform.position.set(p.x, p.y - 0.1, p.z)
    transform.rotation.set(rnd() * 0.3, p.angle, rnd() * 0.3)
    transform.scale.set(p.scale * 1.4, p.scale * (0.6 + rnd() * 0.5), p.scale * (1 + rnd() * 0.7))
    transform.updateMatrix()
    stones.setMatrixAt(i, transform.matrix)
    stones.setColorAt(i, new THREE.Color().setHSL(0.12, 0.06, 0.26 + rnd() * 0.13))
  })
  stones.computeBoundingSphere()
  group.add(stones)
  let disposed = false
  return {
    canopy,
    dispose() {
      if (disposed) return
      disposed = true
      group.removeFromParent()
      trunks.dispose()
      cards.dispose()
      stones.dispose()
      geometries.forEach((g) => g.dispose())
      materials.forEach((m) => m.dispose())
      canopy.dispose()
      texture.dispose()
    },
  }
}
