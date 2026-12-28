import { readFile } from 'node:fs/promises'
import { AssetHub, githubStore } from '../src/assets-hub/store'
import { simreadyStore } from '../src/assets-hub/simready'

/** Search metadata only: never download an external asset. */
export async function searchAssets(query: string, simreadyOnly = false) {
  if (!query.trim() || query.length > 280) throw Error('请输入 1–280 字的查询')
  const simready = simreadyStore().page(query, { limit: 20 })
  const forma = simreadyOnly
    ? []
    : await new AssetHub([
        githubStore(async (path) =>
          JSON.parse(await readFile(new URL('../public' + path, import.meta.url), 'utf8')),
        ),
      ]).search(query)
  return {
    total: forma.length + simready.total,
    limit: 20,
    entries: [...forma, ...simready.entries].slice(0, 20),
  }
}
