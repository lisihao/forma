import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
test('WebGL2 room routes, replans, refuses a sealed path, and reopens the actual offline export', () => {
  execFileSync(process.execPath, ['tools/navigation/check.mjs'], {
    stdio: 'inherit',
    timeout: 420000,
    env: {
      ...process.env,
      OUT:
        process.env.FORMA_CI_SWIFTSHADER === '1' ? '.local/navigation-software' : '.local/navigation',
    },
  })
})
