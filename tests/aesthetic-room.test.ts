import test from 'node:test'
import { execFileSync } from 'node:child_process'

// Production studio + offline recipient. Apple is opt-in and never reached here.
test('B1 keeps a single pose across five views, repaints without compiling and reopens offline', () => {
  execFileSync(process.execPath, ['--import', 'tsx', 'tools/aesthetic/check.mjs'], {
    stdio: 'inherit',
    timeout: 420_000,
  })
})
