import assert from 'node:assert/strict'
import test from 'node:test'
import { Object3D, Vector2 } from 'three'
import { Face, FACE } from '../plugins/actor-anime-code/face'

const curves = (face: Face) => face.uniforms.uCurve.value.map(({ x, y }) => [x, y])
const changed = (a: number[][], b: number[][], from: number, to: number) =>
  a.slice(from, to).some((p, i) => p[0] !== b[from + i][0] || p[1] !== b[from + i][1])

test('eye shape changes all eye strokes continuously and zero restores the exact drawing', () => {
  const face = new Face(new Object3D(), new Object3D())
  const uniform = face.uniforms.uEyeShape
  const base = curves(face)
  face.setEyeShape(1)
  const round = curves(face)
  // Opening, lash outline, tufts and crease respectively.
  for (const [from, to] of [
    [0, 32],
    [32, 75],
    [75, 90],
    [90, 98],
  ]) {
    assert.ok(changed(base, round, from, to), `${from}..${to}`)
  }
  face.setEyeShape(0.5)
  const half = curves(face)
  for (let i = 0; i < 98; i++) {
    for (let j = 0; j < 2; j++) {
      assert.ok(Math.abs(half[i][j] - (base[i][j] + round[i][j]) / 2) < 1e-10)
    }
  }
  face.setEyeShape(-1)
  assert.ok(changed(base, curves(face), 0, 98))
  face.setEyeShape(0)
  assert.equal(face.uniforms.uEyeShape, uniform)
  assert.deepEqual(curves(face), base)
  assert.match(FACE, /uniform float uEyeShape/)
  assert.match(FACE, /13\.1 \* \(1\.0 \+ 0\.16 \* uEyeShape\)/)
})

test('eye shape preserves current blink, gaze and smile across viewpoints and clamps invalid input', () => {
  const face = new Face(new Object3D(), new Object3D())
  const viewer = new Object3D()
  const expression = {
    weight: 1,
    jawOpen: 0.3,
    mouthSmile: 0.8,
    eyeBlink: 0.55,
    browInnerUp: 0.2,
    browDown: 0,
    eyeWide: 0.1,
    eyeSquint: 0.2,
  }
  for (const x of [0, 1, -1]) {
    viewer.position.set(x, 0.2, 1)
    viewer.updateMatrixWorld(true)
    face.setEyeShape(0)
    face.update(viewer, expression, new Vector2(0.4, -0.2))
    const base = curves(face)
    const side = face.uniforms.uSide.value
    face.setEyeShape(0.8)
    assert.ok(changed(base, curves(face), 0, 98))
    assert.equal(face.uniforms.uClosed.value, 0.55)
    assert.equal(face.uniforms.uSide.value, side)
    assert.deepEqual(face.uniforms.uGaze.value.toArray(), [0.4, -0.2])
    face.update(viewer, expression, new Vector2(0.4, -0.2))
    face.setEyeShape(0)
    assert.deepEqual(curves(face), base)
    assert.ok(curves(face).flat().every(Number.isFinite))
  }
  face.setEyeShape(10)
  assert.equal(face.uniforms.uEyeShape.value, 1)
  face.setEyeShape(-10)
  assert.equal(face.uniforms.uEyeShape.value, -1)
  face.setEyeShape(Number.NaN)
  assert.equal(face.uniforms.uEyeShape.value, 0)
})
