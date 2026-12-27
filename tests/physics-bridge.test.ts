import { test } from 'node:test'
import workshop from '../examples/habitat/living-mechanics.world.json'
import { publicHub } from '../tools/world-compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { assembleAssets } from '../src/world-ir/compiler'
import { physicsSceneFor } from '../src/composer/mechanics'
import assert from 'node:assert/strict'
import {
  SimulationBridgeProvider,
  SimulationRpcError,
  type SimulationTransport,
} from '../src/physics/bridge'
import { createKinematic } from '../src/physics/kinematic'
import { createDynamics } from '../plugins/physics-dynamics/index'
import { transferPhysics } from '../src/physics/transfer'
import type { PhysicsScene } from '../src/physics/types'

const scene: PhysicsScene = {
  objects: [
    {
      id: 'cabinet',
      position: [0, 0, 0],
      articulation: {
        joints: [
          {
            id: 'door',
            part: 'door',
            type: 'revolute',
            axis: [0, 1, 0],
            pivot: [0, 0, 0],
            range: [0, 90],
            initial: 0,
          },
        ],
        colliders: [],
        slots: [
          { id: 'shelf', position: [0, 0, 0], size: [1, 1, 1], requiresJoint: { id: 'door', min: 60 } },
        ],
      },
    },
    { id: 'cup', position: [3, 0, 0], size: [0.2, 0.2, 0.2] },
  ],
}

// A JSON loopback peer delegates to L1. This verifies the protocol only, not
// integration with an external simulator or a real rigid-body engine.
function loopback(): { transport: SimulationTransport; calls: string[] } {
  const peer = createKinematic(),
    calls: string[] = []
  return {
    calls,
    transport: async (text) => {
      const { jsonrpc, id, method, params } = JSON.parse(text)
      assert.equal(jsonrpc, '2.0')
      calls.push(method)
      try {
        let result: unknown = null
        switch (method) {
          case 'physics.reset':
            peer.load(params.scene)
            break
          case 'physics.act':
            peer.act(params.command)
            break
          case 'physics.step':
            peer.step(params.dtMs)
            break
          case 'physics.observe':
            result = peer.observe()
            break
          case 'physics.snapshot':
            result = peer.snapshot()
            break
          case 'physics.restore':
            peer.restore(params.state)
            break
          case 'physics.dispose':
            peer.dispose()
            break
          default:
            return JSON.stringify({
              jsonrpc: '2.0',
              id,
              error: { code: -32601, message: 'Method not found' },
            })
        }
        return JSON.stringify({ jsonrpc: '2.0', id, result })
      } catch (error) {
        return JSON.stringify({
          jsonrpc: '2.0',
          id,
          error: { code: -32000, message: (error as Error).message },
        })
      }
    },
  }
}

test('L1 → L2 → JSON loopback L3 → L1 preserves state and actions', async () => {
  const { spec } = await assembleAssets(parseWorldIR(workshop), publicHub)
  const scene = physicsSceneFor(spec)
  const first = createKinematic(),
    second = createDynamics(),
    peer = loopback()
  const bridge = new SimulationBridgeProvider(peer.transport, first.capabilities)
  first.load(scene)
  first.act({ type: 'joint', id: 'oven', joint: 'door', value: 90 })
  first.step(300)
  first.act({ type: 'place', id: 'oven', slot: 'slot', item: 'cup' })
  await transferPhysics(first, second, scene)
  assert.deepEqual(second.snapshot(), first.snapshot())
  second.act({ type: 'take', id: 'oven', slot: 'slot' })
  second.act({ type: 'joint', id: 'drawer', joint: 'slide', value: 0.26 })
  second.step(125)
  const expected = second.snapshot()
  await transferPhysics(second, bridge, scene)
  assert.deepEqual(await bridge.snapshot(), expected)
  await bridge.act({ type: 'place', id: 'oven', slot: 'slot', item: 'cup' })
  await bridge.step(300)
  assert.equal((await bridge.observe()).joints.drawer_slide, 0.26)
  const saved = await bridge.snapshot()
  await bridge.act({ type: 'take', id: 'oven', slot: 'slot' })
  await bridge.restore(saved)
  assert.deepEqual(await bridge.snapshot(), saved)
  assert.equal((await bridge.observe()).slots.oven_slot, 'cup')
  const last = createKinematic()
  await transferPhysics(bridge, last, scene)
  assert.deepEqual(last.snapshot(), saved)
  assert.deepEqual(last.observe(), await bridge.observe())
  assert.deepEqual(bridge.capabilities, first.capabilities)
  await bridge.reset()
  assert.equal((await bridge.observe()).joints.oven_door, 0)
  assert.equal((await bridge.observe()).slots.oven_slot, null)
  await bridge.dispose()
  await assert.rejects(bridge.observe(), /disposed/)
  assert.equal(peer.calls.at(-1), 'physics.dispose')
})

test('rejects errors, malformed receipts and invalid input without retries', async () => {
  const peer = loopback(),
    bridge = new SimulationBridgeProvider(peer.transport, createKinematic().capabilities)
  await bridge.load(scene)
  await assert.rejects(bridge.act({ type: 'take', id: 'cabinet', slot: 'shelf' }), SimulationRpcError)
  const count = peer.calls.length
  await assert.rejects(bridge.step(NaN))
  await assert.rejects(bridge.restore({ joints: {}, slots: {} }))
  assert.equal(peer.calls.length, count)
  let calls = 0
  const bad = new SimulationBridgeProvider(async (text) => {
    calls++
    const request = JSON.parse(text)
    if (request.method === 'physics.reset')
      return JSON.stringify({ jsonrpc: '2.0', id: request.id, result: null })
    return JSON.stringify({ jsonrpc: '2.0', id: request.id + 1, result: {} })
  }, createKinematic().capabilities)
  await bad.load(scene)
  await assert.rejects(bad.observe(), /request ID/)
  assert.equal(calls, 2)
  const lost = new SimulationBridgeProvider(async () => {
    calls++
    throw Error('receipt lost')
  }, createKinematic().capabilities)
  await assert.rejects(lost.load(scene), /receipt lost/)
  assert.equal(calls, 3)
  await assert.rejects(lost.snapshot(), /load/)
  assert.equal(calls, 3)
})

test('rejects malformed peer data and envelopes', async () => {
  let reply: (id: number) => unknown = (id) => ({ jsonrpc: '2.0', id, result: null })
  const bridge = new SimulationBridgeProvider(
    async (text) => JSON.stringify(reply(JSON.parse(text).id)),
    createKinematic().capabilities,
  )
  await bridge.load(scene)
  reply = (id) => ({
    jsonrpc: '2.0',
    id,
    result: { joints: {}, slots: {}, heights: {}, sleeping: true },
  })
  await assert.rejects(bridge.observe())
  reply = (id) => ({ jsonrpc: '2.0', id, result: {}, error: { code: -1, message: 'bad' } })
  await assert.rejects(bridge.snapshot(), /Invalid JSON-RPC/)
  reply = (id) => ({ jsonrpc: '2.0', id, error: { code: 1.5, message: 'bad' } })
  await assert.rejects(bridge.snapshot(), /Invalid JSON-RPC error/)
})

test('a lost action receipt is surfaced once and can be reconciled by snapshot', async () => {
  const peer = loopback()
  const bridge = new SimulationBridgeProvider(async (text) => {
    const response = await peer.transport(text)
    if (JSON.parse(text).method === 'physics.act') throw Error('receipt lost')
    return response
  }, createKinematic().capabilities)
  await bridge.load(scene)
  await assert.rejects(
    bridge.act({ type: 'joint', id: 'cabinet', joint: 'door', value: 90 }),
    /receipt lost/,
  )
  assert.equal(peer.calls.filter((method) => method === 'physics.act').length, 1)
  assert.equal((await bridge.snapshot()).joints.cabinet_door.target, 90)
})

test('concurrent operations reach the peer in invocation order', async () => {
  const peer = loopback()
  let release!: () => void
  let entered!: () => void
  const blocked = new Promise<void>((resolve) => {
    release = resolve
  })
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  const bridge = new SimulationBridgeProvider(async (text) => {
    if (JSON.parse(text).method === 'physics.act') {
      entered()
      await blocked
    }
    return peer.transport(text)
  }, createKinematic().capabilities)
  await bridge.load(scene)
  const action = bridge.act({ type: 'joint', id: 'cabinet', joint: 'door', value: 90 })
  const step = bridge.step(300)
  await started
  assert.deepEqual(peer.calls, ['physics.reset'])
  release()
  await Promise.all([action, step])
  assert.deepEqual(peer.calls, ['physics.reset', 'physics.act', 'physics.step'])
  assert.equal((await bridge.observe()).joints.cabinet_door, 90)
})

test('queued writes stop after a lost receipt until the caller reconciles', async () => {
  const peer = loopback()
  const bridge = new SimulationBridgeProvider(async (text) => {
    const response = await peer.transport(text)
    if (JSON.parse(text).method === 'physics.act') throw Error('receipt lost')
    return response
  }, createKinematic().capabilities)
  await bridge.load(scene)
  const action = bridge.act({ type: 'joint', id: 'cabinet', joint: 'door', value: 90 })
  const step = bridge.step(300)
  await assert.rejects(action, /receipt lost/)
  await assert.rejects(step, /Reconcile/)
  assert.equal(peer.calls.includes('physics.step'), false)
  assert.equal((await bridge.snapshot()).joints.cabinet_door.target, 90)
  bridge.acknowledgeUnknownOutcome()
  await bridge.step(300)
  assert.equal((await bridge.observe()).joints.cabinet_door, 90)
})
