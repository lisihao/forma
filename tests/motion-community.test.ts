import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { plugins, PluginRuntime } from '../src/plugins/catalog'
import { exposeMotion } from '../src/motion/scope'
import { clipKey, motionPacks, motionPlugin, packFile, packSchema } from '../src/motion/community'
import { loadStandardClip } from '../src/motion/pose/vrma'
import { maskAllows, mapping } from '../src/motion/pose/clips'
import installed from '../tools/motion/installed'

test('every declared clip validates through the live S0 allowlist and the common VRMA reader', async (t) => {
  const probe = globalThis as unknown as { location?: URL; __formaResource?: (p: string) => Uint8Array }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(probe, 'location', { value: new URL('http://127.0.0.1'), configurable: true })
  const requests: string[] = []
  probe.__formaResource = (path) => {
    requests.push(path)
    return readFileSync('public' + path)
  }
  t.after(() => {
    delete probe.__formaResource
    if (original) Object.defineProperty(globalThis, 'location', original)
    else delete probe.location
  })
  assert.equal(motionPacks().length, installed.length)
  for (const p of installed) {
    assert.ok(plugins.resources().includes(packFile(p)))
    const anim = await loadStandardClip(clipKey(p))
    assert.ok(
      anim.tracks.length > 0 &&
        anim.tracks.every((k) =>
          k.rotation
            ? maskAllows(p.mask, mapping[k.bone])
            : k.bone === 'hips' && p.mask === 'fullBody' && p.rootMotion !== 'none',
        ),
    )
    if (p.mask === 'fullBody')
      assert.equal(anim.tracks.filter((t) => !t.rotation).length, p.rootMotion === 'none' ? 0 : 1)
    assert.ok(Math.abs(anim.duration - p.seconds) < 0.035)
    console.log(p.title, anim.duration.toFixed(2) + 's', anim.tracks.length, 'tracks', p.sha256)
  }
  assert.deepEqual(requests, installed.map(packFile))
})

test('new names appear through aiManifest and disappear on disable or removal without affecting other providers', async (t) => {
  const rt = new PluginRuntime()
  const raw = {
    format: 'forma.motion/1',
    file: 'idle.vrma',
    id: 'test-posture',
    title: '举手',
    description: '站立举手',
    phase: 'standing',
    seconds: 2,
    mask: 'torsoArms',
    credit: 'synthetic',
    sha256: '5'.repeat(64),
  }
  assert.throws(() => motionPlugin({ ...raw, file: '../remote.vrma' }))
  assert.ok(!packSchema.safeParse({ ...raw, code: 'run()' }).success)
  let seated = false
  const release = exposeMotion(() => ({
    vrma: true,
    seats: [],
    busy: false,
    ...(seated
      ? { posture: { seat: 'test', pose: 'closed' as const, hands: 'separate' as const } }
      : {}),
  }))
  t.after(() => {
    rt.dispose()
    release()
  })
  const target = motionPlugin(raw)
  assert.ok(rt.install(target))
  assert.ok(rt.install(motionPlugin({ ...raw, id: 'second' })))
  const tools = () => rt.aiManifest().flatMap((g) => g.tools.map((q) => q.id))
  assert.deepEqual(tools(), ['motion-test-posture.play', 'motion-second.play'])
  const result = await rt.invokeTool(
    tools()[0],
    {},
    { allows: () => true, effect: (id, input) => ({ id, input }) },
  )
  assert.deepEqual(result, {
    id: 'motion.clip',
    input: { key: clipKey(motionPacks(rt)[0]), strength: 1 },
  })
  seated = true
  assert.deepEqual(tools(), [])
  seated = false
  assert.ok(rt.disable(target.id))
  assert.deepEqual(tools(), ['motion-second.play'])
  assert.ok(rt.enable(target.id))
  assert.ok(rt.uninstall(target.id))
  assert.deepEqual(tools(), ['motion-second.play'])
  assert.equal(
    rt.resources().some((p) => p.includes('test-posture')),
    false,
  )
  assert.deepEqual(rt.errors, [])
})
