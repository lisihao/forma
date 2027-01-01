import test from 'node:test'
import { execFileSync } from 'node:child_process'

test('sunset stage → finish → draw → teach → offline replay and forget', () => {
  execFileSync(process.execPath, ['tools/showcase/check.mjs'], { stdio: 'inherit', timeout: 380000 })
})
