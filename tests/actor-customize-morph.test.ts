import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { pilotFixture } from '../plugins/actor-anime-code/fixture'
import { sculptPilot } from '../plugins/actor-anime-code/morph'

const samples = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) =>
  Float32Array.from({ length: a.count * 3 }, (_, i) => a.getComponent(Math.floor(i / 3), i % 3))

test('Pilot morphs are bounded, continuous and always return to authored rest', async () => {
  const { body } = await pilotFixture()
  try {
    const meshes: THREE.Mesh[] = []
    body.model.traverse((o) => {
      if (o instanceof THREE.Mesh && !o.name.endsWith(' outline')) meshes.push(o)
    })
    const face = meshes.find((m) => m.name === 'Face')!
    const torso = meshes.find((m) => m.name === 'Torso')!
    const coat = meshes.find((m) => m.name === 'Coat')!
    const hair = meshes.find((m) => m.name === 'Hair')!
    const all = [face, torso, coat, hair]
    const rest = all.map((m) => samples(m.geometry.getAttribute('position')))
    const normals = all.map((m) => samples(m.geometry.getAttribute('normal')))
    const sculpt = sculptPilot(meshes)
    assert.deepEqual(
      sculpt({
        cheekWidth: 9,
        jawContour: -8,
        eyeShape: NaN,
        shoulderWidth: Infinity,
        waistCurve: 0.5,
      }),
      { cheekWidth: 1, jawContour: -1, eyeShape: 0, shoulderWidth: 0, waistCurve: 0.5 },
    )
    const fields = ['cheekWidth', 'jawContour', 'shoulderWidth', 'waistCurve'] as const
    for (const field of fields) {
      sculpt({ [field]: 1 })
      const target = field === 'cheekWidth' || field === 'jawContour' ? 0 : 1
      const full = samples(all[target].geometry.getAttribute('position'))
      let peak = 0
      for (let i = 0; i < full.length; i += 3)
        peak = Math.max(peak, Math.abs(full[i] - rest[target][i]))
      assert.ok(peak > 0.0005 && peak < 0.05, `${field} displacement ${peak}`)
      sculpt({ [field]: -1 })
      const inverse = samples(all[target].geometry.getAttribute('position'))
      for (let i = 0; i < full.length; i += 3)
        assert.ok(Math.abs(inverse[i] - rest[target][i] + (full[i] - rest[target][i])) < 1e-7)
      sculpt({ [field]: 0.5 })
      const half = samples(all[target].geometry.getAttribute('position'))
      for (let i = 0; i < full.length; i += 3)
        assert.ok(Math.abs(half[i] - rest[target][i] - (full[i] - rest[target][i]) / 2) < 1e-7)
      console.log(`${field} peak ${(peak * 1000).toFixed(3)} mm`)
    }
    sculpt({ cheekWidth: 1, jawContour: 1, shoulderWidth: 1, waistCurve: 1 })
    const movedFace = samples(face.geometry.getAttribute('position'))
    for (let i = 0; i < movedFace.length; i += 3)
      if (rest[0][i + 1] >= 1.525) assert.equal(movedFace[i], rest[0][i])
    assert.ok(
      movedFace.some((v, i) => i % 3 === 1 && v - rest[0][i] > 0.0039),
      'chin contour changes vertically',
    )
    assert.deepEqual(samples(hair.geometry.getAttribute('position')), rest[3])
    const movedTorso = samples(torso.geometry.getAttribute('position'))
    for (let i = 0; i < movedTorso.length; i += 3)
      if (rest[1][i + 1] < 1.034 || Math.abs(rest[1][i]) >= 0.3) assert.equal(movedTorso[i], rest[1][i])
    const movedCoat = samples(coat.geometry.getAttribute('position'))
    assert.ok(movedCoat.some((value, i) => value !== rest[2][i]))
    for (const m of [face, torso, coat])
      for (const n of samples(m.geometry.getAttribute('normal'))) assert.ok(Number.isFinite(n))
    sculpt()
    for (let i = 0; i < all.length; i++) {
      assert.deepEqual(samples(all[i].geometry.getAttribute('position')), rest[i])
      assert.deepEqual(samples(all[i].geometry.getAttribute('normal')), normals[i])
    }
    sculpt({ waistCurve: 1 })
    const first = samples(torso.geometry.getAttribute('position'))
    for (let i = 0; i < 5; i++) {
      sculpt({ waistCurve: -1 })
      sculpt({ waistCurve: 1 })
    }
    assert.deepEqual(samples(torso.geometry.getAttribute('position')), first)
  } finally {
    body.dispose()
  }
})

test('matching body and jacket vertices share displacement without affecting other meshes', () => {
  const make = (name: string) => {
    const g = new THREE.BufferGeometry()
    g.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([0.12, 1.08, 0, 0.14, 1.08, 0, 0.12, 1.1, 0], 3),
    )
    g.setIndex([0, 1, 2])
    g.computeVertexNormals()
    const m = new THREE.Mesh(g)
    m.name = name
    return m
  }
  const body = make('Torso'),
    coat = make('cropped-jacket'),
    hand = make('Hand')
  const restHand = samples(hand.geometry.getAttribute('position'))
  sculptPilot([body, coat, hand])({ waistCurve: 1, shoulderWidth: 1 })
  assert.deepEqual(
    samples(body.geometry.getAttribute('position')),
    samples(coat.geometry.getAttribute('position')),
  )
  assert.deepEqual(samples(hand.geometry.getAttribute('position')), restHand)
  for (const m of [body, coat, hand]) m.geometry.dispose()
})

test('unchanged groups skip writes and inverse-transpose normals follow the deformed surface', () => {
  const make = (name: string, points: number[]) => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
    g.setIndex([0, 1, 2])
    g.computeVertexNormals()
    const mesh = new THREE.Mesh(g)
    mesh.name = name
    return mesh
  }
  // Tiny planar triangle in the active waist field, z = -x-y plus a constant.
  const h = 0.0001
  const body = make('Torso', [0.12, 1.07, 0, 0.12 + h, 1.07, -h, 0.12, 1.07 + h, -h])
  const face = make('Face', [0.05, 1.47, 0, 0.051, 1.47, 0, 0.05, 1.471, 0])
  const sculpt = sculptPilot([body, face])
  const bp = body.geometry.getAttribute('position') as THREE.BufferAttribute
  const fp = face.geometry.getAttribute('position') as THREE.BufferAttribute
  sculpt({ waistCurve: 0.8 })
  const firstBody = bp.version,
    firstFace = fp.version
  sculpt({ waistCurve: 0.8, eyeShape: 1 })
  assert.equal(bp.version, firstBody)
  assert.equal(fp.version, firstFace)
  sculpt({ waistCurve: 0.8, cheekWidth: 0.7 })
  assert.equal(bp.version, firstBody)
  assert.equal(fp.version, firstFace + 1)
  const p = (i: number) => new THREE.Vector3().fromBufferAttribute(bp, i)
  const geometric = p(1)
    .sub(p(0))
    .cross(p(2).sub(p(0)))
    .normalize()
  const transported = new THREE.Vector3().fromBufferAttribute(body.geometry.getAttribute('normal'), 0)
  assert.ok(geometric.dot(transported) > 0.9999)
  body.geometry.dispose()
  face.geometry.dispose()
})

test('actual Pilot lower-face contour changes smoothly at all cheek and jaw extremes', async () => {
  const { body } = await pilotFixture()
  try {
    const face = body.model.getObjectByName('Face') as THREE.Mesh
    const position = face.geometry.getAttribute('position')
    // Track real silhouette vertices in narrow horizontal bands, keeping the
    // same vertex across poses so the original topology is not mistaken for a crease.
    const silhouette: number[] = []
    for (let row = 0; row <= 32; row++) {
      const y = 1.448 + row * 0.002
      let best = -Infinity,
        index = -1
      for (let i = 0; i < position.count; i++) {
        if (Math.abs(position.getY(i) - y) < 0.0008 && position.getX(i) > best) {
          best = position.getX(i)
          index = i
        }
      }
      assert.notEqual(index, -1)
      silhouette.push(index)
    }
    const rest = silhouette.map((i) => position.getX(i))
    const sculpt = sculptPilot([face])
    for (const cheekWidth of [-1, 1])
      for (const jawContour of [-1, 1]) {
        sculpt({ cheekWidth, jawContour })
        const delta = silhouette.map((i, k) => position.getX(i) - rest[k])
        const second = delta.slice(1, -1).map((v, i) => Math.abs(delta[i] - 2 * v + delta[i + 2]))
        const max = Math.max(...second)
        assert.ok(
          max < (cheekWidth === jawContour ? 0.0007 : 0.00025),
          `contour second difference ${max}`,
        )
      }
  } finally {
    body.dispose()
  }
})
