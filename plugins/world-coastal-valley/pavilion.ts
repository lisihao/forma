import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { elevation, seaLevel, type AddMesh } from './landscape'

// All coordinates are metres in the coastal world. Temporary pieces are merged by material.
export function landmarks(add: AddMesh, grain: THREE.Texture | null) {
  const mat = (color: number, options: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.88, ...options })
  const dark = mat(0x303b3a, { metalness: 0.42 })
  const timber = mat(0xbda08a, { map: grain, roughness: 0.79 })
  const trim = mat(0x765641, { map: grain })
  for (const wood of [timber, trim]) {
    // Sun-bleached edges and fine grain over the existing scan. Preserve cool
    // diffuse bounce even where the scan itself contains baked dark pores.
    wood.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
        #include <map_fragment>
        #ifdef USE_MAP
          float u=vMapUv.x, v=vMapUv.y;
          float axis=v+.0018*sin(u*17.+v*18.)+.003*cos(u*8.+v*52.);
          float fibres=.85+.095*sin(412.*axis)+.055*cos(193.*axis+u*27.);
          diffuseColor.rgb=diffuseColor.rgb*1.36+vec3(.123,.086,.063)*fibres;
        #endif
      `,
      )
    }
  }
  const tile = mat(0x515957, { roughness: 0.86 })
  const tileEdge = mat(0x747b74)
  const iron = mat(0x303735, { metalness: 0.7, roughness: 0.6 })
  const white = mat(0xc5c0aa)
  const red = mat(0x79493e)
  // Salt, uneven old paint and vertical streaks; no additional texture allocation.
  const weather = (material: THREE.MeshStandardMaterial) => {
    material.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'varying vec3 weatherPos;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n weatherPos = position;',
        )
      shader.fragmentShader =
        'varying vec3 weatherPos;\n' +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
        float n = fract(sin(dot(floor(weatherPos * vec3(13., 8., 13.)), vec3(12.9898,78.233,37.719))) * 43758.5453);
        float streak = sin(atan(weatherPos.z, weatherPos.x) * 47. + sin(weatherPos.y * 1.7) * 0.8);
        diffuseColor.rgb *= 0.69 + 0.22 * n + 0.062 * streak + .068*sin(weatherPos.y*5.1+3.*streak);`,
        )
    }
  }
  weather(white)
  weather(red)
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) =>
    new THREE.BoxGeometry(w, h, d).translate(x, y, z)
  const batch = (pieces: THREE.BufferGeometry[], material: THREE.Material, name: string) => {
    const geometry = mergeGeometries(pieces)
    pieces.forEach((piece) => piece.dispose())
    if (!geometry) throw new Error(`Unable to merge ${name}`)
    return add(geometry, material, name)
  }
  const beam = (a: THREE.Vector3, b: THREE.Vector3, width: number, depth = width) => {
    const dir = b.clone().sub(a)
    const g = new THREE.BoxGeometry(width, dir.length(), depth)
    g.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()),
    )
    return g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2)
  }
  const foot = add(new THREE.CylinderGeometry(1, 1.22, 2, 16), dark, 'beacon-foundation')
  foot.position.set(-5, -0.78, -12)
  const tower = add(new THREE.CylinderGeometry(0.55, 0.84, 3.6, 24), white, 'lighthouse-tower')
  tower.position.set(-5, 2, -12)
  const stripe = add(new THREE.CylinderGeometry(0.67, 0.73, 0.69, 24), red, 'lighthouse-stripe')
  stripe.position.set(-5, 2.15, -12)
  const lantern = add(
    new THREE.CylinderGeometry(0.48, 0.48, 0.73, 12),
    mat(0xffe4a0, { emissive: 0xffbd5a, emissiveIntensity: 0.8, roughness: 0.4 }),
    'lighthouse-lantern',
  )
  lantern.position.set(-5, 4.15, -12)
  const roof = add(new THREE.CylinderGeometry(0.12, 0.81, 0.34, 12), red, 'lighthouse-roof')
  roof.position.set(-5, 4.73, -12)
  const beacon = add(
    new THREE.SphereGeometry(1.05, 16, 10),
    new THREE.MeshBasicMaterial({
      color: 0xffe4a2,
      transparent: true,
      opacity: 0.15,
      depthWrite: false,
    }),
    'lighthouse-glow',
  )
  beacon.position.copy(lantern.position)
  ;(beacon.material as THREE.MeshBasicMaterial).onBeforeCompile = (shader) => {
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
  const metal: THREE.BufferGeometry[] = [
    new THREE.CylinderGeometry(0.868, 0.889, 0.14, 32).translate(-5, 0.228, -12),
    new THREE.CylinderGeometry(0.842, 0.86, 0.048, 32).translate(-5, 0.347, -12),
    new THREE.CylinderGeometry(0.652, 0.598, 0.084, 32).translate(-5, 3.46, -12),
    new THREE.CylinderGeometry(0.77, 0.64, 0.127, 32).translate(-5, 3.552, -12),
    new THREE.CylinderGeometry(0.96, 0.85, 0.15, 32).translate(-5, 3.69, -12),
    new THREE.CylinderGeometry(0.817, 0.81, 0.032, 24).translate(-5, 4.56, -12),
    new THREE.CylinderGeometry(0.14, 0.22, 0.075, 12).translate(-5, 4.923, -12),
    new THREE.CylinderGeometry(0.025, 0.055, 0.38, 8).translate(-5, 5.05, -12),
    new THREE.CylinderGeometry(0.52, 0.52, 0.07, 12).translate(-5, 3.79, -12),
    new THREE.CylinderGeometry(0.54, 0.54, 0.07, 12).translate(-5, 4.53, -12),
    box(0.49, 1.04, 0.134, -5, 0.75, -11.21),
    box(0.56, 0.063, 0.17, -5, 1.288, -11.19),
    box(0.037, 0.84, 0.07, -5.257, 0.75, -11.18),
    box(0.037, 0.84, 0.07, -4.743, 0.75, -11.18),
    box(0.025, 0.86, 0.025, -4.82, 0.75, -11.19),
  ]
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6,
      b = ((i + 1) * Math.PI) / 6
    metal.push(box(0.035, 0.72, 0.035, -5 + Math.cos(a) * 0.49, 4.15, -12 + Math.sin(a) * 0.49))
    metal.push(box(0.045, 0.51, 0.045, -5 + Math.cos(a) * 0.86, 3.99, -12 + Math.sin(a) * 0.86))
    if (i % 2 === 0)
      metal.push(
        beam(
          new THREE.Vector3(-5 + Math.cos(a) * 0.55, 3.22, -12 + Math.sin(a) * 0.55),
          new THREE.Vector3(-5 + Math.cos(a) * 0.91, 3.66, -12 + Math.sin(a) * 0.91),
          0.042,
        ),
      )
    for (const y of [3.78, 4.03, 4.22])
      metal.push(
        beam(
          new THREE.Vector3(-5 + Math.cos(a) * 0.86, y, -12 + Math.sin(a) * 0.86),
          new THREE.Vector3(-5 + Math.cos(b) * 0.86, y, -12 + Math.sin(b) * 0.86),
          0.035,
        ),
      )
  }
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    for (const [height, r] of [
      [1.52, 0.752],
      [3.02, 0.633],
    ]) {
      const piece = (w: number, h: number, d: number, y: number, dr: number) =>
        box(w, h, d, 0, 0, 0)
          .rotateY(a)
          .translate(-5 + Math.sin(a) * (r + dr), height + y, -12 + Math.cos(a) * (r + dr))
      metal.push(
        piece(0.118, 0.238, 0.031, 0, 0),
        piece(0.157, 0.019, 0.074, 0.125, 0),
        piece(0.15, 0.022, 0.058, -0.125, 0),
      )
    }
  }
  batch(metal, iron, 'lighthouse-ironwork')

  const structure: THREE.BufferGeometry[] = []
  for (let i = 0; i < 16; i++)
    structure.push(box(3.4, 0.16, 0.157, 11, 0.2, -11.3 + ((i + 0.5) * 2.6) / 16))
  const details: THREE.BufferGeometry[] = []
  for (const x of [9.5, 12.5])
    for (const z of [-11.1, -8.9]) {
      const bottom = Math.min(elevation(x, z), seaLevel)
      structure.push(
        box(0.17, 2.1, 0.17, x, 1.25, z),
        box(0.19, 0.2 - bottom, 0.19, x, (0.2 + bottom) / 2, z),
      )
      details.push(
        box(0.31, 0.12, 0.31, x, 0.32, z),
        box(0.34, 0.1, 0.3, x, 2.13, z),
        box(0.53, 0.09, 0.22, x, 2.23, z),
        box(0.22, 0.09, 0.48, x, 2.23, z),
      )
    }
  for (const z of [-11.1, -8.9]) structure.push(box(3.6, 0.18, 0.2, 11, 2.29, z))
  for (const x of [9.5, 12.5]) structure.push(box(0.2, 0.18, 2.55, x, 2.29, -10))
  // Back and seaward side railings leave the approach and centre open.
  for (const z of [-11.1]) {
    for (const y of [0.59, 0.95]) details.push(box(2.95, 0.07, 0.08, 11, y, z))
    for (let x = 9.75; x < 12.4; x += 0.3) details.push(box(0.045, 0.36, 0.045, x, 0.76, z))
  }
  for (const y of [0.59, 0.95]) details.push(box(0.08, 0.07, 2.1, 12.5, y, -10))
  for (let z = -10.85; z < -9; z += 0.3) details.push(box(0.045, 0.36, 0.045, 12.5, 0.76, z))
  // Furniture sits toward the waterside, keeping a passage from the pier.
  details.push(box(0.82, 0.08, 0.52, 11.55, 0.78, -10.28))
  for (const x of [11.23, 11.87])
    for (const z of [-10.45, -10.11]) details.push(box(0.055, 0.48, 0.055, x, 0.51, z))
  for (const z of [-10.9, -9.64]) {
    details.push(box(0.48, 0.07, 0.3, 11.57, 0.48, z))
    for (const x of [11.39, 11.75])
      for (const dz of [-0.1, 0.1]) details.push(box(0.04, 0.25, 0.04, x, 0.34, z + dz))
  }
  // Timber sockets carry the swept eaves; the underside is closed, including
  // when the visitor looks up from below the roof.
  for (const z of [-11.18, -8.82]) {
    structure.push(box(3.74, 0.17, 0.22, 11, 2.435, z))
    for (let k = -9; k <= 9; k++) {
      const x = 11 + k * 0.192
      details.push(box(0.085, 0.17, 0.47, x, 2.53, z))
      details.push(box(0.13, 0.15, 0.18, x, 2.38, z))
    }
  }
  for (const x of [9.23, 12.77]) structure.push(box(0.17, 0.23, 2.42, x, 2.47, -10))
  details.push(box(3.76, 0.133, 2.92, 11, 2.505, -10))
  for (const [pieces, material, name] of [
    [structure, timber, 'waterside-pavilion'],
    [details, trim, 'pavilion-joinery'],
  ] as const) {
    const mesh = batch(pieces, material, name)
    const { position: p, normal: n, uv } = mesh.geometry.attributes
    for (let i = 0; i < p.count; i++) {
      const horizontal = Math.abs(n.getY(i)) > 0.5
      const u = horizontal ? p.getX(i) : p.getY(i)
      const v = horizontal ? p.getZ(i) : p.getX(i) + p.getZ(i)
      uv.setXY(i, u * 0.41 + Math.sin(Math.floor(i / 24) * 37.4), v * 0.71)
    }
  }

  // Four swept hip slopes. The shallow reverse curve lifts the outer corners.
  const roofHeight = (x: number, z: number) => {
    const u = Math.abs(x) / 2.05,
      v = Math.abs(z) / 1.66
    const t = Math.max(u, v)
    return 3.58 - 1.21 * t + 0.205 * t * t * t + 0.13 * Math.pow(u * v, 3)
  }
  const vertices: number[] = [],
    uvs: number[] = [],
    indices: number[] = []
  const n = 24
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const x = ((i / n) * 2 - 1) * 2.05,
        z = ((j / n) * 2 - 1) * 1.66
      vertices.push(11 + x, roofHeight(x, z), -10 + z)
      uvs.push(i / n, j / n)
    }
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i,
        b = a + 1,
        c = a + n + 1,
        d = c + 1
      indices.push(a, c, b, b, c, d)
    }
  const roofGeometry = new THREE.BufferGeometry()
  roofGeometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  roofGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  roofGeometry.setIndex(indices)
  roofGeometry.computeVertexNormals()
  tile.side = THREE.DoubleSide
  add(roofGeometry, tile, 'pavilion-roof')
  const ridges: THREE.BufferGeometry[] = []
  // Fine tile rolls follow each slope, converging gently near the hip.
  for (const side of [-1, 1])
    for (let k = -9; k <= 9; k++) {
      const points: THREE.Vector3[] = []
      for (let s = 0; s <= 12; s++) {
        const t = 0.1 + (0.9 * s) / 12,
          x = (k / 9) * 2.04 * t,
          z = side * 1.65 * t
        points.push(new THREE.Vector3(11 + x, roofHeight(x, z) + 0.018, -10 + z))
      }
      ridges.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 12, 0.018, 4, false))
    }
  for (const side of [-1, 1])
    for (let k = -6; k <= 6; k++) {
      const points: THREE.Vector3[] = []
      for (let s = 0; s <= 12; s++) {
        const t = 0.1 + (0.9 * s) / 12,
          x = side * 2.04 * t,
          z = (k / 6) * 1.65 * t
        points.push(new THREE.Vector3(11 + x, roofHeight(x, z) + 0.018, -10 + z))
      }
      ridges.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 12, 0.018, 4, false))
    }
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      const points: THREE.Vector3[] = []
      for (let i = 0; i <= 12; i++) {
        const t = i / 12,
          px = x * 2.05 * t,
          pz = z * 1.66 * t
        points.push(new THREE.Vector3(11 + px, roofHeight(px, pz) + 0.05, -10 + pz))
      }
      ridges.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 12, 0.045, 6, false))
    }
  batch(ridges, tileEdge, 'pavilion-roof-cap')
  const paper = mat(0xd49b60, { emissive: 0xb9692a, emissiveIntensity: 0.55, roughness: 0.8 })
  paper.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      float rib = smoothstep(0.87, 0.98, cos(vUv.x * 75.398));
      float print = smoothstep(0.45, 0.6, sin(vUv.x * 25.133) * sin(vUv.y * 37.699));
      diffuseColor.rgb *= 1.0 - rib * 0.18 - print * 0.12;`,
    )
  }
  // USE_UV is enabled for the procedural printed paper, without allocating a map.
  paper.defines = { USE_UV: '' }
  const papers: THREE.BufferGeometry[] = [],
    lanternTrim: THREE.BufferGeometry[] = []
  for (const x of [9.8, 12.2]) {
    papers.push(new THREE.SphereGeometry(0.16, 16, 12).scale(1, 1.3, 1).translate(x, 1.91, -8.94))
    lanternTrim.push(
      new THREE.CylinderGeometry(0.085, 0.085, 0.045, 12).translate(x, 2.11, -8.94),
      new THREE.CylinderGeometry(0.075, 0.075, 0.045, 12).translate(x, 1.71, -8.94),
      box(0.015, 0.16, 0.015, x, 2.2, -8.94),
    )
  }
  batch(papers, paper, 'paper-lanterns')
  batch(lanternTrim, trim, 'lantern-trim')
  return { tower, stripe, lantern, roof, beacon, dark }
}
