import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
test('both rigs’ shoe surfaces, GNM full-body playback and offline recipient', () => {
  const env = {
    ...process.env,
    OUT: '.local/fullbody' + (process.env.FORMA_CI_SWIFTSHADER === '1' ? '-software' : ''),
  }
  for (const args of [
    ['--import', 'tsx', 'tools/motion/fullbody-surfaces.mjs'],
    ['tools/motion/fullbody-check.mjs', '--actor=gnm'],
  ]) {
    execFileSync(process.execPath, args, {
      env,
      stdio: 'inherit',
      timeout: process.env.FORMA_CI_SWIFTSHADER === '1' ? 420000 : 180000,
    })
  }
})
