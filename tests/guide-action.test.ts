import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFurniture } from '../src/spatial/furniture-page'
import { assemble } from '../src/spatial/upholstery'
import { planObstruction } from '../src/spatial/guide-action'
import { GuideMotion } from '../src/spatial/motion'
import type { Room } from '../src/spatial/floor'
import type { Actor } from '../src/spatial/interior'
const item = readFurniture(
  readFileSync('examples/products.html', 'utf8'),
  'https://catalog.example.org/',
).items[0]
const room: Room = {
  w: 7,
  d: 7,
  obstacles: [],
  route: [
    { x: 0, z: 3.5 },
    { x: 7, z: 3.5 },
  ],
  clearance: 1,
}
const actor: Actor = { owner: 1, alert: true, pose: { x: 3.5, z: 3.5, yaw: 0 }, model: assemble(item) }
const start = { x: 1, z: 1 }
test('finds a reachable unobstructed view of the actual obstruction and faces it', () => {
  const plan = planObstruction(room, [actor], start, 1)
  assert.ok(plan)
  const distance = Math.hypot(plan.at.x - plan.point.x, plan.at.z - plan.point.z)
  assert.ok(distance >= 0.64 && distance <= 1.16)
  assert.deepEqual(plan.path[0], start)
  const motion = new GuideMotion(
    { room, actors: [actor], eye: { ...start, y: 1.5 }, revision: 1 },
    start,
  )
  motion.act('point', 1, 0)
  let frame = motion.frame(0)
  for (let t = 0; t < 30 && frame.phase !== 'pointing'; t += 0.05) frame = motion.frame(t)
  assert.equal(frame.phase, 'pointing')
  assert.ok(frame.point)
  const aim = Math.atan2(frame.point.x - frame.pose.origin.x, frame.pose.origin.z - frame.point.z)
  assert.ok(Math.abs(Math.atan2(Math.sin(aim - frame.pose.yaw), Math.cos(aim - frame.pose.yaw))) < 1e-6)
})
test('clear and unreachable cases never claim a reachable obstruction', () => {
  const clear = {
    ...room,
    route: [
      { x: 0, z: 0.5 },
      { x: 7, z: 0.5 },
    ],
  }
  assert.equal(planObstruction(clear, [actor], start, 1), undefined)
  const enclosed = { ...room, obstacles: [{ x: 1, z: 1, w: 1, d: 1, yaw: 0 }] }
  assert.equal(planObstruction(enclosed, [actor], start, 1), undefined)
})
test('stop and revision invalidate walking and suppress the old pointing', () => {
  const scene = { room, actors: [actor], eye: { ...start, y: 1.5 }, revision: 1 }
  for (const event of ['stop', 'change'] as const) {
    const motion = new GuideMotion(scene, start)
    motion.act('point', 1, 0)
    if (event === 'stop') motion.act('stop', 1, 0.3)
    else motion.update({ ...scene, revision: 2 }, 0.3)
    assert.equal(motion.frame(30).phase, 'standing')
    assert.equal(motion.frame(30).point, undefined)
  }
})

test('a loose cushion retains its owner and is the indicated obstruction', () => {
  const a = structuredClone(actor)
  a.pose = { x: 5, z: 5.5, yaw: 0 }
  const index = a.model.pieces.findIndex((p) => p.role === 'seat')
  assert.ok(index >= 0)
  a.model.pieces[index] = { ...a.model.pieces[index], x: -1.5, z: -2, y: 0.25, ground: true }
  const target = planObstruction(room, [a], start, a.owner, index)
  assert.ok(target)
  assert.ok(Math.hypot(target.point.x - 3.5, target.point.z - 3.5) < 0.7)
  assert.equal(planObstruction(room, [a], start, a.owner, index + 100), undefined)
  const enclosed = { ...room, obstacles: [{ x: 3.5, z: 3.5, w: 2.4, d: 2.4, yaw: 0 }] }
  assert.equal(planObstruction(enclosed, [a], start, a.owner, index), undefined)
  const blockedMotion = new GuideMotion(
    { room: enclosed, actors: [a], eye: { ...start, y: 1.5 }, revision: 1 },
    start,
  )
  assert.throws(() => blockedMotion.act(`point-part:${index}`, a.owner, 0), /无法安全走到挡路处/)
  assert.equal(blockedMotion.frame(20).phase, 'standing')
  const noPassage = { ...room, route: [] }
  assert.equal(planObstruction(noPassage, [a], start, a.owner, index), undefined)
  const scene = { room, actors: [a], eye: { ...start, y: 1.5 }, revision: 1 }
  const motion = new GuideMotion(scene, start)
  motion.act(`point-part:${index}`, a.owner, 0)
  let frame = motion.frame(0)
  for (let t = 0; t < 30 && frame.phase !== 'pointing'; t += 0.05) frame = motion.frame(t)
  assert.equal(frame.phase, 'pointing')
  assert.deepEqual(frame.point, target.point)
  motion.update({ ...scene, revision: 2 }, 31)
  assert.equal(motion.frame(32).point, undefined)
})
