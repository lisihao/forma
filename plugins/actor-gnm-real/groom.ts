import * as THREE from 'three'
import type { Pack } from './pack'

const V = THREE.Vector3
type Vec = THREE.Vector3
const point = (x: number, y: number, z: number) => new V(x, y, z)
const { sin, cos, PI } = Math
const tau = 2 * PI
const shaped = (v: number) => THREE.MathUtils.smoothstep(v, 0, 1)
function randomSequence() {
  let n = 4517
  return () => {
    n = (Math.imul(1664525, n) + 1013904223) >>> 0
    return n / 4294967296
  }
}

function hairSurface(scalp: Uint16Array) {
  const surface = (v: Vec, pad: number) => {
    const x = v.x / 78,
      y = v.y / 110,
      z = v.z / 98
    const length = Math.hypot(x, y, z)
    const t = ((Math.atan2(x, z) / tau + 1) * 144) % 144
    const f = Math.min(83.99, (Math.acos(Math.min(1, y / length)) / PI) * 100)
    const a = Math.floor(t),
      b = (a + 1) % 144,
      c = Math.floor(f)
    const sample = (row: number) =>
      THREE.MathUtils.lerp(scalp[row * 144 + a], scalp[row * 144 + b], t - a)
    const r = THREE.MathUtils.lerp(sample(c), sample(c + 1), f - c) * 0.0001
    v.multiplyScalar(r / length)
    return v.addScaledVector(v.clone().normalize(), pad)
  }
  // Millimetres relative to the centre of the head. Locks have curved
  // sections, varying widths and a continuous fibre coordinate. No cards
  // facing the camera or downloaded hair assets.
  const pos: number[] = [],
    tri: number[] = [],
    fiber: number[] = [],
    tangent: number[] = []
  const rnd = randomSequence()
  function strip(
    path: (t: number) => Vec,
    outward: (p: Vec, t: number) => Vec,
    width: (t: number) => number,
    bulge: number,
    steps: number,
    cols: number,
    shade: number,
    seed = rnd() * 100,
    twist = 0,
  ) {
    let last: Vec | undefined
    const first = pos.length / 3
    for (let i = 0; i <= steps; i++) {
      const t = i / steps,
        p = path(t)
      const axis = path(Math.min(1, t + 0.002))
        .sub(path(Math.max(0, t - 0.002)))
        .normalize()
      const normal = outward(p, t).normalize(),
        direction = axis.clone().cross(normal).normalize()
      if (direction.lengthSq() < 0.5) direction.copy(last ?? point(1, 0, 0))
      if (last && last.dot(direction) < 0) direction.negate()
      last = direction.clone()
      direction.applyAxisAngle(axis, twist * sin(t * 3.7 + seed))
      const n = direction.clone().cross(axis).normalize()
      if (n.dot(normal) < 0) n.negate()
      const span = width(t)
      for (let j = 0; j <= cols; j++) {
        const u = (j / cols) * 2 - 1
        const q = p
          .clone()
          .addScaledVector(direction, u * span)
          .addScaledVector(n, bulge * (1 - u * u) * Math.min(1, span * 0.3))
        pos.push(q.x, q.y, q.z)
        tangent.push(axis.x, axis.y, axis.z)
        fiber.push(j / cols, t, seed, shade)
        if (!i || !j) continue
        const d = first + i * (cols + 1) + j,
          a = d - cols - 2
        tri.push(a, d - 1, d, a, d, a + 1)
      }
    }
  }
  // Opaque undergrowth, with an irregular widow's peak, temples and nape.
  const count = 144,
    rows = 32
  for (let i = 0; i <= rows; i++) {
    for (let k = 0; k <= count; k++) {
      const t = i / rows,
        phi = (k / count) * tau
      const u = cos(phi)
      const line =
        -70 +
        67 * shaped((u + 0.55) / 0.67) +
        63 * shaped((u - 0.26) / 0.62) +
        2.8 * sin(4.5 * phi) ** 2 -
        2 * cos(6 * phi) +
        1.35 * sin(31 * phi)
      const angle = 0.007 + t * Math.acos(line / 110)
      const pad = 7.2 + sin(17 * phi) * 0.36 - 9 * shaped((t - 0.83) / 0.17)
      const v = surface(
        point(78 * sin(angle) * sin(phi), 110 * cos(angle), 98 * sin(angle) * cos(phi)),
        pad,
      )
      pos.push(v.x, v.y, v.z)
      fiber.push(k / 5, t, 15, 0.73)
      tangent.push(0, -sin(angle), -cos(angle))
      if (i && k) {
        const a = i * (count + 1) + k
        tri.push(a - count - 2, a - count - 1, a, a - count - 2, a, a - 1)
      }
    }
  }
  // A soft part runs over the crown. Project all guide points onto a
  // cranial ellipsoid before lifting the sweep, then gather behind the ears.
  const curve = (values: Vec[]) => {
    const line = new THREE.CatmullRomCurve3(values, false, 'centripetal')
    return (t: number) => line.getPoint(t)
  }
  const outward = (p: Vec) => point(p.x, p.y * 0.63, p.z * 0.76)
  for (const side of [-1, 1]) {
    for (let n = 0; n < 64; n++) {
      const t = (n + rnd() * 0.76) / 64,
        fwd = 1 - t
      const angle = 0.978 - t * 2.17
      const root = point(
        -11 + side * (0.55 + rnd() * 2) + sin(angle * 2) * 2,
        110 * cos(angle),
        97 * sin(angle),
      )
      const offset = rnd() * 5
      const pad = 3 + 3 * fwd + offset
      const path = curve([
        surface(root, -2.35 + rnd() * 3.5),
        surface(point(side * (12 + 12 * t), 103 - 18 * fwd, 81 - 149 * t), pad + 1 + fwd * 4),
        surface(point(side * (59 - 31 * t), 49 + 42 * t, 78 - 156 * t), pad),
        surface(point(side * (79 - 36 * t), 20 + 44 * t, 42 - 144 * t), pad * 0.81),
        surface(point(side * (76 - 41 * t), -3 + 23 * t, -22 - 79 * t), 5 + offset * 0.67),
        surface(point(side * (47 - 36 * t), -22 - 6 * t, -76), 5 + offset * 0.69),
        point(side * (12 + 9 * rnd()), -30 + rnd() * 18, -101 - rnd() * 5),
      ])
      strip(
        path,
        outward,
        (u) => (4.8 + rndWidth(n)) * Math.min(1, 0.19 + u * 13) * (1 - 0.47 * u),
        1.1,
        33,
        4,
        0.83 + rnd() * 0.42,
        10 + rnd() * 90,
        0.14,
      )
      for (let k = 0; k < 4; k++) {
        const sx = (rnd() - 0.5) * 7,
          jump = rnd() * 2.8 + 1.1
        const loose = (u: number) => {
          const q = path(u),
            normal = outward(q).normalize()
          return q
            .addScaledVector(normal, jump * sin(PI * u) + 0.37 * sin(15 * u + n))
            .add(point(sx * cos(2 * u), sx * sin(3 * u), sx * 1.2 * cos(4 * u)))
        }
        strip(loose, outward, (u) => 0.061 + 0.087 * sin(PI * u), 0.02, 19, 1, 0.8 + rnd() * 0.79)
      }
    }
    // Fine roots sweep from the actual forehead toward the temple, in
    // staggered bands. Avoid one continuous hard, cap-like hairline.
    for (let m = 0; m < 292; m++) {
      const t = rnd(),
        k = rnd() * 4
      const a = t * 1.45,
        h = cos(a)
      const height =
        -4 + 64 * shaped((h - 0.23) / 0.63) + 3 * sin(3.8 * a) ** 2 - 2 * cos(5 * a) + rnd() * 8 - 6
      const x = side * 76 * sin(a),
        z = 97 * h
      const path = curve([
        surface(point(x, height, z), -6 - rnd() * 3),
        surface(point(x + side * 3, height + 5, z - 3), 2 + rnd()),
        surface(point(x + side * (16 + 9 * rnd()), height + 17 + k, z - 18), 7 + rnd() * 3),
        surface(point(x + side * 45, height + 15, z - 44), 7 + rnd() * 4),
        surface(point(x + side * 50, height - 6, z - 115), 3),
      ])
      const span = 0.049 + rnd() * 0.138
      strip(
        path,
        outward,
        (u) => span * (0.13 + sin(Math.PI * u * 0.86)),
        0.16,
        15,
        1,
        0.76 + rnd() * 0.83,
      )
    }
    // Loose half waves at the temples, independent from the tied back mass.
    for (let i = 0; i < 16; i++) {
      const t = i / 16,
        x = side * (62 + 13 * t),
        n = 21 * rnd()
      const p = curve([
        surface(point(side * (25 + 24 * t), 92, 74), -0.6),
        surface(point(side * (54 + 8 * t), 69, 75), 2.7),
        surface(point(x + side * 3, 38, 64 - 25 * t), 3.5),
        point(side * (73 + 7 * t), 12, 41 - 14 * t),
        surface(point(side * (70 + 8 * t), -4, 12 - 19 * t), 2),
        surface(point(side * 68, -21, -31), 3),
        point(side * (29 + n), -41, -76),
        point(side * 20, -34, -96),
      ])
      strip(p, outward, (u) => 4.4 - 0.99 * u, 0.85, 25, 4, 0.78 + rnd() * 0.35)
    }
    // Face-framing tendrils. Small changes in curl and length avoid a
    // mirrored helmet at silhouettes and during head turns.
    for (let i = 0; i < 56; i++) {
      const t = rnd(),
        k = rnd() * 4,
        shift = side < 0 ? 9 : -4,
        off = rnd() * 12
      const q = curve([
        surface(point(side * (42 + off), 82, 72), -2),
        surface(point(side * (63 + off), 53, 67), 4),
        surface(point(side * (70 + off), 31, 57 + k), 3),
        surface(point(side * (71 + off), 6, 48 + k), 4.1),
        point(side * (70 + t * 9), -26, 48 + t * 23),
        point(side * (64 + off), -55 - shift, 48 + t * 32),
        point(side * (62 + off), -81 - shift - rnd() * 29, 39 + t * 33),
      ])
      const w = i < 4 ? 1.77 : 0.079 + t * 0.167
      strip(
        q,
        (p) => point(p.x * 0.32, 0, 1),
        (u) => w * (1 - 0.96 * u ** 2),
        w * 0.36,
        19,
        i < 4 ? 3 : 1,
        0.83 + rnd() * 0.65,
        10 + rnd() * 80,
        0.39,
      )
    }
  }
  // Swept undercut and six loose, fine outer arcs cross the scalp
  // boundary. All guides start below the skin, not in front of the forehead.
  for (const side of [-1, 1]) {
    for (let layer = 0; layer < 66; layer++) {
      const u = (layer + rnd() * 0.35) / 66
      const k = rnd() * 4
      const dip = side > 0 ? 6 : 3
      const root = point(-11, 62 + 42 * u, 81 - 47 * u)
      const guide = curve([
        surface(root, -3),
        surface(point(-10 + side * 6, 65 + 30 * u, 97 - 49 * u), 4 + u * 4),
        surface(point(-11 + side * 25, 65 + 39 * u, 104 - 42 * u), 7 + u * 5 + k),
        surface(point(-10 + side * 53, 63 - dip + 41 * u, 91 - 24 * u), 7 + k + u * 6),
        surface(point(-4 + side * 76, 32 + 43 * u, 59 - 17 * u), 4 + k + 4 * u),
        surface(point(side * 85, 6 + 35 * u, 21 - 25 * u), 5 + k + 5 * u),
        surface(point(side * 68, -22 + 15 * u, -45), 6 + k),
        point(side * (21 + 14 * u), -32, -94),
      ])
      const span = layer < 48 ? 2.1 + rnd() * 2.1 : 0.1 + rnd() * 0.21
      strip(
        guide,
        outward,
        (t) => span * (0.26 + 0.74 * shaped(t / 0.17)) * (1 - 0.78 * t * t),
        0.75,
        36,
        3,
        0.64 + rnd() * 0.48,
        9 + 90 * rnd(),
        0.12,
      )
      const jump = (1 + rnd() * 6) * (layer < 14 ? 1.4 : 1)
      const k2 = rnd() * 5
      const loose = (t: number) => {
        const q = guide(t)
        q.addScaledVector(outward(q).normalize(), jump * sin(PI * t * 0.96) + sin(11 * t + k2))
        q.y -= sin(t * PI) * (k2 * 0.77 + 1.7)
        return q
      }
      strip(loose, outward, (t) => 0.036 + 0.098 * sin(Math.PI * t), 0.031, 28, 1, 1 + rnd() * 0.55)
    }
  }
  // A loose side part. Each independent guide leaves the crown, crosses
  // the hairline on a shallow S and tapers behind the cheekbone.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 104; i++) {
      const k = rnd(),
        u = i / 104,
        w = rnd()
      // A few wisps cross the brow. Most of the sweep merges into the
      // crown, on slightly different paths on either side of the part.
      const lift = side > 0 ? 10 : 16
      const loose = i % 7 === 0
      const y = lift + 13 * u - (loose ? 8 + 6 * w : 0)
      const sweep = side > 0 ? 1 : 0
      const guide = curve([
        surface(point(-11 + 4 * w, 76 + 16 * u, 64), -1.7),
        surface(point(-10 + side * (6 + u * 9), 72 + u * 19, 89), 5 + 4 * k),
        surface(point(-10 + side * (19 + 12 * u), 57 + y, 94), 6 + 4 * k),
        surface(point(-6 + side * (45 + 9 * u), 41 + y, 90), 6 + 5 * k),
        surface(point(side * (63 + 10 * u), 24 + y * 0.72, 78 - 9 * u), 4 + 5 * k),
        surface(point(side * (76 + 7 * u), 4 + 22 * u, 46 - 20 * u), 5 + 4 * k),
        point(side * (77 + 5 * k), -5 + 16 * u, 46 - 21 * u),
        point(side * (74 + 8 * k), -34 - 19 * u, 59 - 21 * u),
        point(side * (75 + 6 * k), -50 - 41 * u, 62 - 20 * u),
        point(side * (79 + 4 * k), -70 - 41 * u, 47 - 23 * u),
      ])
      const bulk = !loose && i % 6 === 0
      const span = bulk ? 0.72 + 0.89 * k : 0.042 + 0.109 * w
      const end = bulk ? 0.6 + 0.12 * w : 0.65 + 0.34 * w
      const piece = (t: number) => {
        const p = guide(t * end)
        p.x += shaped(t) * side * (w * 7 - 3)
        p.y -= sin(t * PI) * (3.8 * w + 2.3 * sweep)
        return p
      }
      strip(
        piece,
        (p) => point(p.x * 0.37, Math.max(0, p.y) * 0.3, Math.max(p.z, 12)),
        (t) => span * (0.031 + 0.969 * shaped((1 - t) * 2.14)),
        bulk ? 0.64 : 0.008,
        31,
        bulk ? 4 : 1,
        0.62 + rnd() * 0.68,
        1 + 84 * rnd(),
        0.27,
      )
    }
  }
  // Layered waves from the occiput to the shoulder blades. A shared
  // low-frequency bend gives the locks weight; individual phases break
  // the silhouette and keep neighbouring specular ribbons distinct.
  for (let i = 0; i < 96; i++) {
    const lane = ((i + 0.38 + rnd() * 0.24) / 96) * 2 - 1
    const a = 1.32 * lane,
      depth = rnd()
    const root = surface(point(Math.sin(a) * 65, 78, -57 * Math.cos(a)), 2)
    const guide = curve([
      root,
      surface(point(Math.sin(a) * 84, 41, -90 * Math.cos(a)), 4 + 8 * depth),
      point(lane * 99, -44, -112 + 66 * lane * lane - 23 * depth),
      point(lane * 103 + 8 * sin(6 * lane), -112, -120 + 68 * lane * lane - 27 * depth),
      point(lane * 118 - 8 * sin(4 * lane), -169, -122 + 28 * lane * lane - 33 * depth),
      point(lane * 129 + 12 * sin(6 * lane), -237, -145 - 29 * depth + 24 * lane * lane),
      point(lane * 111 + 19 * sin(5 * lane + 1), -294, -131 - 36 * depth + 14 * sin(lane * 6)),
      point(lane * 124 + 8 * sin(lane * 7), -362 - 16 * rnd(), -155 - 32 * depth),
      point(
        lane * 95 + 24 * sin(2 + 7 * lane),
        -417 + 37 * lane * lane - 60 * rnd(),
        -148 - 36 * depth,
      ),
    ])
    const width = 11 + 8 * rnd(),
      end = 0.87 + 0.13 * rnd()
    strip(
      (t) => guide(t * end),
      (p) => point(p.x * 0.6, 10, -127),
      (t) => width * (1 - 0.966 * shaped((t - 0.62) / 0.38)),
      3.4,
      31,
      4,
      0.69 + rnd() * 0.58,
      32 + i,
      0.55,
    )
  }
  for (const side of [-1, 1]) {
    for (let layer = 0; layer < 37; layer++) {
      const u = (layer + 0.35) / 37,
        depth = rnd()
      const x = side * (0.951 + u * 0.115)
      const start = side * 45 + (u - 0.62) * 28
      const rise = side < 0 ? 1 : 0
      const guide = curve([
        surface(point(start, 82, 18 - 36 * u), -0.8),
        surface(point(x * 68, 62, 25 - 52 * u), 4 + depth * 4),
        point(x * (79 + 5 * depth), 11, 14 - 68 * u + 21 * rise),
        point(x * (91 - 2 * rise) + 4 * sin(u * 4), -47, 56 - 116 * u + 9 * depth),
        point(x * (83 + 19 * u), -101, 89 - 165 * u + 16 * depth),
        point(x * (101 + 14 * u), -150, 85 - 95 * u + 23 * depth),
        point(x * (113 + 37 * u), -186, 93 - 29 * u + 13 * depth),
        point(x * (91 + 64 * u), -230, 118 - 27 * u + 26 * depth),
        point(x * (84 + 28 * u), -267, 151 - 11 * u + 18 * depth),
        point(x * (102 + 47 * u), -302, 158 + 11 * u + 26 * depth),
        point(x * (124 + 24 * u), -348, 147 + 5 * u + 22 * depth),
        point(x * (104 + 22 * u), -382 - 25 * rise, 148 + 19 * depth),
        point(x * (90 + 21 * u), -411 - 20 * rise, 135 - 15 * u),
      ])
      const width = 6 + rnd() * 10,
        end = 0.716 + (((layer * 17) % 37) / 37) * 0.28
      const normal = (p: Vec) => point(p.x * 0.35, 14, Math.max(p.z, 83))
      const shape = (t: number) => (0.3 + 0.7 * shaped(t * 4)) * (1 - 0.974 * shaped((t - 0.56) / 0.44))
      strip(
        (t) => guide(t * end),
        normal,
        (t) => width * shape(t),
        3.3,
        41,
        5,
        0.56 + rnd() * 0.63,
        1 + rnd() * 101,
        0.82,
      )
      for (let n = 0; n < 4; n++) {
        const spread = (rnd() - 0.5) * 19,
          phase = rnd() * PI * 2
        const loose = (t: number) => {
          const q = guide(t * end)
          q.x += spread * sin(PI * t) + 2.9 * sin(t * 19 + phase)
          q.z += 3.7 + 4.6 * sin(t * 11 + phase)
          return q
        }
        strip(
          loose,
          normal,
          (t) => 0.16 * shape(t),
          0.014,
          31,
          1,
          0.77 + rnd() * 0.76,
          1 + rnd() * 63,
          0.32,
        )
      }
    }
  }
  // Lift the crown above the cranium. Keep a natural part with a taller
  // swept side and retain the fitted temple, sideburn and ear positions.
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i],
      y = pos[i + 1],
      z = pos[i + 2]
    const puff =
      shaped((y - 31) / 78) * (0.94 + 0.058 * sin(x * 0.051) + 0.011 * sin(x * 0.25 + z * 0.073))
    pos[i] += x * 0.064 * shaped((y + 8) / 88)
    pos[i + 1] += puff * (14.6 + 5 * shaped((x + 32) / 69))
    pos[i + 2] += puff * 4
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('fibre', new THREE.Float32BufferAttribute(fiber, 4))
  geometry.setAttribute('lockAxis', new THREE.Float32BufferAttribute(tangent, 3))
  geometry.setIndex(tri)
  geometry.computeVertexNormals()
  return geometry
}
function rndWidth(i: number) {
  return 1.45 + 1.3 * sin(i * 5.93)
}
function hairMaterial(lustre: { value: number }) {
  const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.82 })
  m.customProgramCacheKey = () => 'gnr1-groom'
  m.onBeforeCompile = (shader) => {
    shader.uniforms.fibreGloss = lustre
    const vary = 'varying vec4 vFibre; varying vec3 vAxis;\n'
    shader.vertexShader =
      vary +
      'attribute vec4 fibre; attribute vec3 lockAxis;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
       vFibre=fibre; vAxis=normalize(normalMatrix*lockAxis);`,
      )
    shader.fragmentShader =
      'uniform float fibreGloss;\n' +
      vary +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
     float seed=vFibre.z, along=vFibre.y;
     float x=vFibre.x+.014*sin(along*9.+seed)+.008*sin(seed*3.+along*19.);
     float strand=.5+.5*sin(377.*x+seed+.94*sin(121.*x+along*2.));
     float lock=.87+.17*sin(49.*x+seed)+.095*sin(113.*x+1.5*seed);
     float edge=min(vFibre.x,1.-vFibre.x);
     if(seed!=15. && edge<.12 && strand<.76-edge*5.6 && fwidth(x)<.19) discard;
     float strands=mix(.5,strand,1.-smoothstep(.004,.024,fwidth(x)));
     diffuseColor.rgb*=max(.28,lock)*(.74+.68*strands)*vFibre.w*(.74+.26*sin(3.14*along));
   `,
        )
        .replace(
          '#include <opaque_fragment>',
          `
     vec3 T=normalize(vAxis);
     vec3 key=normalize(vec3(-.62,.74,.56)+normalize(vViewPosition));
     float glint=dot(normalize(T+(.09+.017*sin(seed))*normal),key);
     float scatter=dot(normalize(T-.16*normal),key);
     float sheen=pow(max(0.,1.-glint*glint),28.);
     float soft=pow(max(0.,1.-scatter*scatter),9.);
     float visibility=.2+.8*max(0.,dot(normal,key));
     outgoingLight+=fibreGloss*visibility*(sheen*.048*vec3(1.,.89,.78)+soft*.078*sqrt(diffuseColor.rgb))*vFibre.w*
       (.57+.51*strands)*(.65+.35*lock);
     #include <opaque_fragment>
   `,
        )
  }
  return m
}

/** Hair is a head-local accessory. Scale/translate from deformed skull
 * landmarks rather than guessing the displacement of a particular preset. */
export function groom(pack: Pack, head: THREE.Bone) {
  const gloss = { value: 1 }
  const hair = new THREE.Mesh(hairSurface(pack.scalp), hairMaterial(gloss))
  hair.name = 'Chestnut waves'
  // Positions are millimetres in the fitted scalp chart. Roots and the
  // shoulder contact zone are fixed. Only the free part of each lock moves.
  const position = hair.geometry.getAttribute('position') as THREE.BufferAttribute
  let still: Float32Array | undefined,
    lastShift = 0,
    tipMm = 0
  function sway(metres: number) {
    const offset = metres * 1000
    if (lastShift === offset) return tipMm
    lastShift = offset
    still ??= Float32Array.from(position.array)
    tipMm = 0
    for (let i = 0; i < position.count; i++) {
      const k = i * 3,
        y = still[k + 1]
      if (y >= -183) continue
      const x = still[k],
        z = still[k + 2],
        w = shaped((-y - 183) / 243)
      const shift = w * offset * (0.94 + 0.14 * Math.cos(z * 0.021 + x * 0.008))
      // Locks slide out along the chest and back as they swing sideways.
      const out = Math.sign(z) * Math.abs(shift) * 0.32
      position.setXYZ(i, x + shift, y + shift * shift * 0.00155, z + out)
      if (Math.abs(shift) > Math.abs(tipMm)) tipMm = shift
    }
    position.needsUpdate = true
    return tipMm
  }
  hair.castShadow = true
  hair.receiveShadow = true
  head.add(hair)
  const metal = new THREE.MeshPhysicalMaterial({
    color: 0xffedde,
    metalness: 0.17,
    roughness: 0.225,
    clearcoat: 1,
    iridescence: 0.43,
    iridescenceIOR: 1.37,
  })
  const bead = new THREE.SphereGeometry(0.006, 20, 12)
  const pearls = [new THREE.Mesh(bead, metal), new THREE.Mesh(bead, metal)]
  head.add(...pearls)
  const [top, temple, rear, forehead, ear] = pack.h.scalp
  const ref = pack.positions
  function fit(rest: Float32Array, pivot: Vec, color: string) {
    const at = (src: Float32Array, i: number) => new V().fromArray(src, 3 * i)
    const diff = (id: number) => at(rest, id).sub(at(ref, id))
    const translate = diff(temple).add(diff(forehead)).multiplyScalar(0.5)
    translate.x = 0
    const center = point(0, 1.6, 0.034).add(translate)
    const scale = point(
      at(rest, temple).x / at(ref, temple).x,
      (at(rest, top).y - center.y) / (at(ref, top).y - 1.6),
      (at(rest, forehead).z - at(rest, rear).z) / (at(ref, forehead).z - at(ref, rear).z),
    )
    hair.scale.copy(scale).multiplyScalar(0.001)
    hair.position.copy(center).sub(pivot)
    hair.material.color.set(color)
    for (const [i, pearl] of pearls.entries()) {
      const e = at(rest, ear)
      e.y -= 0.004
      e.z += 0.006
      e.x = (Math.abs(e.x) + 0.002) * (i ? -1 : 1)
      pearl.position.copy(e).sub(pivot)
    }
  }
  return {
    fit,
    hair,
    sway,
    repaint(color: string, pearl: boolean) {
      hair.material.color.set(color)
      gloss.value = pearl ? 1.48 : 1
    },
    dispose() {
      hair.removeFromParent()
      hair.geometry.dispose()
      hair.material.dispose()
      pearls.forEach((p) => p.removeFromParent())
      bead.dispose()
      metal.dispose()
    },
  }
}
