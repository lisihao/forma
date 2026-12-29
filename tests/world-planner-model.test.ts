import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { modelPlan } from '../src/world-planner/model'
import { PlannerMeter, type PlannerMode } from '../src/world-planner/telemetry'
import { planInstruction } from '../src/world-planner/schema'

const plan = { steps: [{ op: 'query', target: 'desk_cup' }] }

test('model planner uses loopback transport with honest accounting and scoped text', async () => {
  const bodies: Array<Record<string, unknown>> = []
  let receivedSlow!: () => void
  const slowReceived = new Promise<void>((resolve) => {
    receivedSlow = resolve
  })
  const server = createServer(async (req, res) => {
    let input = ''
    for await (const chunk of req) input += chunk
    bodies.push(JSON.parse(input))
    if (req.url?.startsWith('/slow')) {
      receivedSlow()
      return
    }
    if (req.url?.startsWith('/error')) {
      res.statusCode = 503
      return res.end()
    }
    if (req.url?.startsWith('/bad-envelope')) return res.end('{')
    const content = req.url?.startsWith('/bad-json')
      ? '{'
      : JSON.stringify(req.url?.startsWith('/bad-plan') ? { steps: [{ op: 'invalid' }] } : plan)
    res.end(
      JSON.stringify({
        choices: [{ message: { content } }],
        ...(req.url?.startsWith('/no-usage')
          ? {}
          : { usage: { prompt_tokens: 12, completion_tokens: 8 } }),
      }),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const baseUrl = `http://127.0.0.1:${address.port}`
    const mode = (path: string): PlannerMode => ({
      source: 'replay',
      loopback: { baseUrl: baseUrl + path, model: 'fixture' },
    })
    const invoke = async (path: string) => {
      const selected = mode(path) as Exclude<PlannerMode, { source: 'offline_rule' }>
      const meter = new PlannerMeter(selected)
      meter.measure(42, 9999)
      try {
        const result = await modelPlan(
          selected,
          'inspect cup',
          { entities: ['desk_cup'] },
          new AbortController().signal,
          meter,
        )
        return { result, telemetry: meter.finish() }
      } catch (error) {
        return { error, telemetry: meter.finish(String(error)) }
      }
    }
    const ok = await invoke('/ok')
    assert.deepEqual(ok.result, plan)
    assert.equal(ok.telemetry.calls, 0)
    assert.equal(ok.telemetry.requests, 1)
    assert.deepEqual(ok.telemetry.simulatedUsage, { input: 12, output: 8 })
    assert.equal(ok.telemetry.bill, null)
    const messages = bodies[0].messages as Array<{ role: string; content: string }>
    assert.equal(messages[0].content, planInstruction)
    assert.equal(typeof messages[1].content, 'string')
    assert.deepEqual(JSON.parse(messages[1].content), {
      request: 'inspect cup',
      slice: { entities: ['desk_cup'] },
    })
    assert.ok(!JSON.stringify(bodies[0]).includes('fullWorldIR'))
    const noUsage = await invoke('/no-usage')
    assert.equal(noUsage.telemetry.simulatedUsage, null)
    for (const path of ['/error', '/bad-envelope', '/bad-json', '/bad-plan']) {
      const bad = await invoke(path)
      assert.ok(bad.error, path)
      assert.equal(bad.telemetry.failures, 1)
      assert.equal(bad.telemetry.requests, 1)
    }
    const invalidPlan = await invoke('/bad-plan')
    assert.deepEqual(invalidPlan.telemetry.simulatedUsage, { input: 12, output: 8 })
    const selected = mode('/slow') as Exclude<PlannerMode, { source: 'offline_rule' }>
    const meter = new PlannerMeter(selected)
    const controller = new AbortController()
    const pending = modelPlan(selected, 'cancel', {}, controller.signal, meter)
    await slowReceived
    controller.abort()
    await assert.rejects(pending)
    assert.equal(meter.finish('cancelled').requests, 1)
    const blocked = {
      source: 'replay',
      loopback: { baseUrl: 'http://example.com', model: 'fixture' },
    } as const
    await assert.rejects(
      modelPlan(blocked, '', {}, new AbortController().signal, new PlannerMeter(blocked)),
      /本机/,
    )
    const locationDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'location')
    Object.defineProperty(globalThis, 'location', { value: { protocol: 'file:' }, configurable: true })
    try {
      const fileMeter = new PlannerMeter(selected)
      await assert.rejects(modelPlan(selected, '', {}, new AbortController().signal, fileMeter), /离线/)
      assert.equal(fileMeter.finish().requests, 0)
    } finally {
      if (locationDescriptor) Object.defineProperty(globalThis, 'location', locationDescriptor)
      else Reflect.deleteProperty(globalThis, 'location')
    }
    const replay = { source: 'replay', plan } as const
    const replayMeter = new PlannerMeter(replay)
    assert.deepEqual(await modelPlan(replay, '', {}, new AbortController().signal, replayMeter), plan)
    assert.equal(replayMeter.finish().requests, 0)
    await assert.rejects(
      modelPlan({ source: 'replay', plan: {} }, '', {}, new AbortController().signal, replayMeter),
    )
    const aborted = new AbortController()
    aborted.abort()
    await assert.rejects(modelPlan(selected, '', {}, aborted.signal, new PlannerMeter(selected)))
    // The real-model path is exercised against the same local fixture, never an external service.
    const real = {
      source: 'real_model',
      settings: { baseUrl: baseUrl + '/no-usage', model: 'fixture', apiKey: 'private-secret' },
    } as const
    const realMeter = new PlannerMeter(real)
    await modelPlan(real, 'private request', {}, new AbortController().signal, realMeter)
    const receipt = realMeter.finish()
    assert.equal(receipt.calls, 1)
    assert.equal(receipt.inputTokens, null)
    assert.equal(receipt.outputTokens, null)
    assert.equal(receipt.bill?.calls[0].usage, null)
    assert.ok(!JSON.stringify(receipt).includes('private'))
    const realUsed = {
      source: 'real_model',
      settings: { baseUrl: baseUrl + '/ok', model: 'fixture' },
    } as const
    const usedMeter = new PlannerMeter(realUsed)
    await modelPlan(realUsed, '', {}, new AbortController().signal, usedMeter)
    assert.equal(usedMeter.finish().inputTokens, 12)
    assert.deepEqual(usedMeter.finish().bill?.calls[0].usage, { input: 12, output: 8 })
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    )
  }
})
