import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

test('the same room and director seat a fitted GNM actor and reopen the VRMA archive', () => {
  const deliver = !process.env.CI && process.env.FORMA_GNM_MOTION_OUTPUT
  const output = deliver || '.local/motion-gnm'
  const run = (...args: string[]) =>
    execFileSync(process.execPath, args, {
      stdio: 'inherit',
      env: { ...process.env, OUT: output },
      timeout: process.env.FORMA_CI_SWIFTSHADER === '1' ? 420_000 : 180_000,
    })
  run('tools/motion/check.mjs', '--gnm', ...(deliver ? ['--deliver'] : []))
  const host = JSON.parse(readFileSync(join(output, 'host.json'), 'utf8'))
  assert.ok(host.liveBinding.clips.includes('accad-walk-cycle'))
  assert.ok(!host.liveBinding.clips.includes('mesh-walk-female'))
  assert.ok(host.walk.stanceDriftMm < 0.1)
  run('--import', 'tsx', 'tools/motion/gnm-contacts.mjs')
  const d = JSON.parse(readFileSync(join(output, 'contacts.json'), 'utf8'))
  assert.deepEqual(d.canGrip, false)
  assert.equal(d.binding.clips.length, 12)
  assert.equal(d.binding.heelPitch, 0.563)
  for (const shoe of d.poses.standing.shoes) {
    for (const y of [shoe.heelMm, shoe.forefootMm])
      assert.ok(Number.isFinite(y) && Math.abs(y) <= 0.01, JSON.stringify(shoe))
  }
  for (const key of ['closed', 'sideL', 'anklesL', 'crossL', 'crossR', 'other-seat']) {
    const p = d.poses[key]
    assert.ok(p.reachable)
    assert.ok(Number.isFinite(p.jointReplayErrorMm) && p.jointReplayErrorMm < 0.5, JSON.stringify(p))
    assert.ok(
      Number.isFinite(p.seatMinimumMm) && p.seatMinimumMm >= -2 && p.seatMinimumMm <= 5,
      JSON.stringify(p),
    )
    assert.ok(p.shoes.filter(Boolean).length > 0)
    for (const shoe of p.shoes)
      if (shoe)
        for (const y of [shoe.heelMm, shoe.forefootMm])
          assert.ok(Number.isFinite(y) && Math.abs(y) <= 0.01, JSON.stringify(p))
    if (key.startsWith('cross'))
      for (const gap of [p.palmOnKnee, p.palmOnHand])
        assert.ok(
          gap.samples > 0 &&
            Number.isFinite(gap.nearestMm) &&
            gap.nearestMm <= 5 &&
            gap.minSignedMm >= -2,
          JSON.stringify(p),
        )
  }
})
