#!/usr/bin/env node
/** Convert a declaration or a replayable local app save into one HTML on stdout. */
import { readFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
try {
  if (process.argv.length !== 3)
    throw Error('用法：node tools/pack-app.mjs <应用文件.json|-> > 应用.html')
  const input = process.argv[2],
    chunks = []
  let size = 0
  for await (const chunk of input === '-' ? process.stdin : createReadStream(input)) {
    size += chunk.length
    if (size > 2_000_000) throw Error('请输入 2 MB 以内的应用数据')
    chunks.push(chunk)
  }
  const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  const { SpatialApplication, packageApplication, requiredWorldResources, compileRoomKit } =
    await import('../dist/composer.mjs')
  const archive =
    raw?.format === 'forma.room-kit/1'
      ? new SpatialApplication(compileRoomKit(raw).project).save()
      : raw?.format !== undefined
        ? raw
        : new SpatialApplication(raw?.kind ? raw : { kind: 'scene', plan: raw }).save()
  const shell = await readFile(new URL('../dist/forma-runtime.html', import.meta.url), 'utf8')
  const paths = requiredWorldResources(archive)
  const resources = Object.fromEntries(
    await Promise.all(
      paths.map(async (path) => [path, await readFile(new URL('../dist' + path, import.meta.url))]),
    ),
  )
  process.stdout.write(packageApplication(archive, shell, resources))
} catch (e) {
  process.stderr.write(
    JSON.stringify({ ok: false, error: e instanceof Error ? e.message : '无法打包应用' }) + '\n',
  )
  process.exitCode = 1
}
