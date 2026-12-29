import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** A private directory per invocation. Filenames never come from a draft, target or prompt. */
export async function createWorkspace(root = tmpdir()) {
  const directory = await mkdtemp(join(root, 'forma-capability-dev-'))
  const save = (name: string, data: string | Uint8Array) =>
    writeFile(join(directory, name), data, { flag: 'wx', mode: 0o600 })
  const prefix = (round: number) => {
    if (!Number.isInteger(round) || round < 0 || round > 2) throw Error('Invalid attempt')
    return 'attempt-' + round
  }
  return {
    directory,
    async build(round: number, source: string, binary: Uint8Array) {
      await save(prefix(round) + '.source.json', source)
      await save(prefix(round) + '.wasm', binary)
    },
    record: (round: number, report: unknown) =>
      save(prefix(round) + '.tests.json', JSON.stringify(report, null, 2) + '\n'),
    remove: () => rm(directory, { recursive: true, force: true }),
  }
}
