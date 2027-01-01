import { test } from 'node:test'
import { execFileSync } from 'node:child_process'

test('Pilot switches in from the workbench and plays all three installed full-body motions', () => {
  const software = process.env.FORMA_CI_SWIFTSHADER === '1'
  execFileSync(process.execPath, ['tools/motion/fullbody-check.mjs', '--actor=pilot'], {
    env: { ...process.env, OUT: '.local/fullbody-pilot' + (software ? '-software' : '') },
    stdio: 'inherit',
    timeout: software ? 420000 : 180000,
  })
})
