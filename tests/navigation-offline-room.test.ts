import { test } from 'node:test'
import { execFileSync } from 'node:child_process'

test('WebGL2 detour exports the real furniture and replays it in a fresh offline room', () => {
  const software = process.env.FORMA_CI_SWIFTSHADER === '1'
  execFileSync(process.execPath, ['tools/navigation/check.mjs', '--lane=offline'], {
    stdio: 'inherit',
    timeout: 420000,
    env: { ...process.env, OUT: '.local/navigation-offline' + (software ? '-software' : '') },
  })
})
