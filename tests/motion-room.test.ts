// Like the other browser lanes this runs after the production build. The
// model is deliberately not invoked by CI. The local model evidence is separate.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

test('Pilot → two mounted seats, gestures, swap, cancel, undo, offline and release to devices', () => {
  const run = (...args: string[]) =>
    execFileSync(process.execPath, args, {
      stdio: 'inherit',
      timeout: process.env.FORMA_CI_SWIFTSHADER === '1' ? 420_000 : 180_000,
    })
  const dir = process.env.FORMA_MOTION_OUTPUT
  const deliver = !!dir && !process.env.CI
  if (deliver) process.env.OUT = dir
  else delete process.env.OUT
  run('tools/motion/check.mjs', ...(deliver ? ['--deliver'] : []))
  run('--import', 'tsx', 'tools/motion/contacts.mjs')
  const result = JSON.parse(readFileSync((deliver ? dir : '.local/motion') + '/contacts.json', 'utf8'))
  for (const p of Object.values(result.poses) as (typeof result.poses.closed)[]) {
    for (const y of p.soleMm) if (y !== null) assert.ok(Number.isFinite(y) && Math.abs(y) <= 3)
    for (const gap of [p.palmOnGlove, p.palmOnKnee])
      if (gap) {
        assert.ok(gap.samples > 0 && gap.nearestMm <= 5 && gap.minSignedMm >= -2, JSON.stringify(gap))
      }
  }
})
