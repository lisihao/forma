import test from 'node:test'
import { execFileSync } from 'node:child_process'

test('B3 dresses the mounted GNR1, settles, and replays on a disconnected recipient', () => {
  execFileSync(process.execPath, ['--import', 'tsx', 'tools/garment/check.mjs'], {
    stdio: 'inherit',
    timeout: 360_000,
  })
})
