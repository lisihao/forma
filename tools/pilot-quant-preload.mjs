// Test-only process hook. Read the experimental KHR file instead of the
// production pilot without changing a checked-in asset or another process.
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { resolve } from 'node:path'

const candidate = process.env.FORMA_PILOT_OVERRIDE
if (!candidate) throw Error('Set FORMA_PILOT_OVERRIDE to the experimental pilot GLB')
const original = fs.readFile
fs.readFile = async function (path, ...args) {
  return original(
    String(path).endsWith('/public/plugins/actor-anime-code/pilot.glb') ? resolve(candidate) : path,
    ...args,
  )
}
syncBuiltinESMExports()
