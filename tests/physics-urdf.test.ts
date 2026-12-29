import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { parseDocument } from 'htmlparser2'
import { selectAll, selectOne } from 'css-select'
import type { AnyNode, Element } from 'domhandler'
import { findOne } from 'domutils'
import { exportAssetToURDF, exportWorldToURDF } from '../src/physics/urdf'
import type { PhysicsObject, PhysicsScene } from '../src/physics/types'

const object: PhysicsObject = {
  id: 'cabinet',
  position: [1, 2, 3],
  size: [2, 2, 1],
  articulation: {
    joints: [
      {
        id: 'door',
        type: 'revolute',
        part: 'panel',
        parts: ['handle'],
        axis: [0, 2, 0],
        pivot: [1, 0, 0],
        range: [-90, 45],
        initial: 0,
      },
    ],
    colliders: [
      { part: 'body', center: [0, 1, 0], size: [2, 2, 1] },
      { part: 'panel', center: [1.5, 1, 0], size: [1, 2, 0.1], rotation: [0.2, 0.3, 0.4] },
      { part: 'handle', center: [1.7, 1, 0], size: [0.1, 0.1, 0.1] },
    ],
    slots: [],
    dynamics: { mass: 6, friction: 0.2, restitution: 0.1, damping: 0.3 },
  },
}
const parse = (xml: string) => parseDocument(xml, { xmlMode: true })
const one = (selector: string, node: AnyNode) =>
  selectOne<AnyNode, Element>(selector, node, { xmlMode: true })
const all = (selector: string, node: AnyNode) =>
  selectAll<AnyNode, Element>(selector, node, { xmlMode: true })
const nums = (s: string | null | undefined) => (s ?? '').split(' ').map(Number)
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-10, `${a} != ${b}`)

test('URDF forms one tree with escaped identifiers, pivot-local boxes and positive inertias', () => {
  const xml = exportAssetToURDF(object)
  const parsed = spawnSync(
    'python3',
    [
      '-c',
      'import sys, xml.etree.ElementTree as e; print(e.parse(sys.stdin).getroot().attrib["name"])',
    ],
    { input: xml, encoding: 'utf8' },
  )
  assert.equal(parsed.status, 0, parsed.stderr)
  assert.equal(parsed.stdout.trim(), object.id)
  const doc = parse(xml)
  assert.equal(findOne(() => true, doc.children, false)?.name, 'robot')
  const links = all('link[name]', doc)
  const names = new Set(links.map((link) => link.attribs.name))
  const joints = all('joint', doc)
  assert.equal(names.size, links.length)
  assert.equal(joints.length, links.length - 1)
  const children = new Set<string>()
  const edges = new Map<string, string[]>()
  for (const joint of joints) {
    const parent = one('parent', joint)!.attribs.link
    const child = one('child', joint)!.attribs.link
    assert.ok(names.has(parent) && names.has(child))
    assert.ok(!children.has(child))
    children.add(child)
    edges.set(parent, [...(edges.get(parent) ?? []), child])
  }
  assert.deepEqual(
    [...names].filter((n) => !children.has(n!)),
    ['world'],
  )
  const reachable = new Set<string>()
  const pending = ['world']
  while (pending.length) {
    const current = pending.pop()!
    assert.ok(!reachable.has(current))
    reachable.add(current)
    pending.push(...(edges.get(current) ?? []))
  }
  assert.equal(reachable.size, links.length)
  for (const element of links) {
    const inertial = one('inertial', element)!
    assert.ok(Number(one('mass', inertial)!.attribs.value) > 0)
    const inertia = one('inertia', inertial)!
    for (const axis of ['ixx', 'iyy', 'izz']) assert.ok(Number(inertia.attribs[axis]) > 0)
  }
  const fixed = joints.find((joint) => joint.attribs.name === 'world_to_source')!
  near(nums(one('origin', fixed)!.attribs.rpy)[0], Math.PI / 2)
  const motion = joints.find((joint) => joint.attribs.type === 'revolute')!
  assert.deepEqual(nums(one('origin', motion)!.attribs.xyz), [1, 0, 0])
  assert.deepEqual(nums(one('axis', motion)!.attribs.xyz), [0, 1, 0])
  near(Number(one('limit', motion)!.attribs.lower), -Math.PI / 2)
  near(Number(one('limit', motion)!.attribs.upper), Math.PI / 4)
  assert.equal(one('dynamics', motion)!.attribs.damping, '0.3')
  const child = links.find((link) => link.attribs.name === one('child', motion)!.attribs.link)!
  assert.equal(all('visual', child).length, 2)
  assert.equal(all('collision', child).length, 2)
  assert.deepEqual(nums(one('collision origin', child)!.attribs.xyz), [0.5, 1, 0])
  // URDF RPY and source XYZ describe the same rotated X axis.
  const [roll, pitch, yaw] = nums(one('collision origin', child)!.attribs.rpy)
  const actual = [Math.cos(yaw) * Math.cos(pitch), Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch)]
  const [x, y, z] = [0.2, 0.3, 0.4]
  const expected = [
    Math.cos(y) * Math.cos(z),
    Math.cos(x) * Math.sin(z) + Math.sin(x) * Math.sin(y) * Math.cos(z),
    Math.sin(x) * Math.sin(z) - Math.cos(x) * Math.sin(y) * Math.cos(z),
  ]
  actual.forEach((v, i) => near(v, expected[i]))
  assert.ok(Number.isFinite(roll))
})

test('multiple objects and prismatic limits remain distinct', () => {
  const second: PhysicsObject = {
    id: object.id,
    position: [0, 0, 0],
    size: [1, 1, 1],
    articulation: {
      joints: [
        { id: 'drawer', type: 'prismatic', part: 'tray', axis: [1, 0, 0], range: [0, 0.4], initial: 0 },
      ],
      colliders: [{ part: 'tray', center: [0, 0.5, 0], size: [1, 1, 1] }],
      slots: [],
    },
  }
  // Duplicate object IDs are invalid scene input, so use a distinct ID.
  second.id = 'second'
  const xml = exportWorldToURDF({ objects: [object, second] }, 'room <A> & "B"')
  const parsed = spawnSync(
    'python3',
    [
      '-c',
      'import sys, xml.etree.ElementTree as e; print(e.parse(sys.stdin).getroot().attrib["name"])',
    ],
    { input: xml, encoding: 'utf8' },
  )
  assert.equal(parsed.status, 0, parsed.stderr)
  assert.equal(parsed.stdout.trim(), 'room <A> & "B"')
  const doc = parse(xml)
  assert.equal(findOne(() => true, doc.children, false)?.name, 'robot')
  const joint = one('joint[type="prismatic"]', doc)!
  assert.equal(one('limit', joint)!.attribs.upper, '0.4')
  assert.equal(
    new Set(all('link[name]', doc).map((e) => e.attribs.name)).size,
    all('link[name]', doc).length,
  )
})

test('invalid scene and XML names are rejected', () => {
  assert.throws(() => exportWorldToURDF({ objects: [{ ...object, position: [NaN, 0, 0] }] }))
  assert.throws(() => exportWorldToURDF({ objects: [object] }, 'bad\u0000name'))
  const bad = structuredClone(object)
  bad.articulation!.joints[0].axis = [0, 0, 0]
  assert.throws(() => exportAssetToURDF(bad))
  assert.throws(() => exportWorldToURDF({ objects: [object, object] } as PhysicsScene))
})
