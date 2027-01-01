import { test } from 'node:test'
import { execFileSync } from 'node:child_process'

test('WebGL2 room replans, rejects a barrier, walks directly and disables navigation', () => {
  const software = process.env.FORMA_CI_SWIFTSHADER === '1'
  execFileSync(process.execPath, ['tools/navigation/check.mjs', '--lane=routes'], {
    stdio: 'inherit',
    timeout: 420000,
    env: { ...process.env, OUT: '.local/navigation-routes' + (software ? '-software' : '') },
  })
})
