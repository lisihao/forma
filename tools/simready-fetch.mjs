#!/usr/bin/env node
/** Fetch exactly one indexed package. No model bytes enter public/ or the index. */
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream, createWriteStream } from 'node:fs'
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { tsImport } from 'tsx/esm/api'
import { findExecutable } from './capabilities.mjs'
import { simreadyTree, useCliProxy } from './simready-tree.mjs'

const project = fileURLToPath(new URL('../', import.meta.url))
const cache = path.join(project, '.local/simready-cache')
const hex256 = /^[a-f0-9]{64}$/
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"

export function safePath(p) {
  if (
    typeof p !== 'string' ||
    !p ||
    /[\\:\x00-\x1f\x7f]/.test(p) ||
    p.split('/').some((x) => !x || x === '.' || x === '..')
  )
    throw Error('无效包路径: ' + p)
  return p
}
export function parseInput(input) {
  const match =
    typeof input === 'string' &&
    /^(?:asset:\/\/nvidia-simready\/([a-z0-9][a-z0-9_-]{0,79})@1|([a-z0-9][a-z0-9_-]{0,79}))$/.exec(
      input,
    )
  if (!match) throw Error('无效 SimReady 资产标识')
  const slug = match[1] ?? match[2]
  return { slug, uri: 'asset://nvidia-simready/' + slug + '@1' }
}

function verifier(row) {
  if (
    !Number.isSafeInteger(row.size) ||
    row.size < 0 ||
    !/^[a-f0-9]{40}$/.test(row.oid) ||
    (row.lfs && (!hex256.test(row.lfs.oid) || row.lfs.size !== row.size))
  )
    throw Error('无效文件清单: ' + row.path)
  const sha256 = createHash('sha256')
  const git = row.lfs ? undefined : createHash('sha1').update('blob ' + row.size + '\0')
  let size = 0
  return {
    update(chunk) {
      size += chunk.length
      if (size > row.size) throw Error('文件过长: ' + row.path)
      sha256.update(chunk)
      git?.update(chunk)
    },
    finish() {
      if (size !== row.size) throw Error('文件大小不匹配: ' + row.path)
      const digest = sha256.digest('hex')
      if (row.lfs ? digest !== row.lfs.oid : git.digest('hex') !== row.oid)
        throw Error('HF 文件哈希不匹配: ' + row.path)
      return { size, digest }
    },
  }
}

export function verifyFile(bytes, row) {
  const check = verifier(row)
  check.update(bytes)
  check.finish()
}

async function materialize(entry, dir, reused) {
  const { id, resolveBase } = entry.simready
  // Cached packages must also work disconnected. Recheck the saved HF file
  // hashes and NVIDIA BOM before using any bytes, including for conversion.
  const rows = reused
    ? JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'))
    : (await simreadyTree(id)).entries.filter((row) => row.type === 'file')
  if (!Array.isArray(rows) || !rows.length) throw Error('SimReady 文件清单为空')
  const files = new Map(),
    blobs = new Map()
  for (const row of rows) {
    if (row?.type !== 'file' || typeof row.path !== 'string' || !row.path.startsWith(id + '/'))
      throw Error('SimReady 清单目录不匹配')
    const rel = safePath(row.path.slice(id.length + 1))
    if (files.has(rel)) throw Error('SimReady 清单路径重复: ' + rel)
    const target = path.join(dir, 'package', rel)
    const check = verifier(row)
    const key = row.lfs?.oid ?? row.oid
    if (!reused) await mkdir(path.dirname(target), { recursive: true })
    if (reused || blobs.has(key)) {
      if (!reused)
        await copyFile(blobs.get(key), target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
      if ((await realpath(target)) !== target) throw Error('缓存文件路径不匹配: ' + rel)
      for await (const chunk of createReadStream(target)) check.update(chunk)
    } else {
      const url = resolveBase + rel.split('/').map(encodeURIComponent).join('/')
      const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(300_000) })
      if (!response.ok || !response.body) throw Error(`HTTP ${response.status}: ${url}`)
      await pipeline(
        response.body,
        async function* (source) {
          for await (const chunk of source) {
            check.update(chunk)
            yield chunk
          }
        },
        createWriteStream(target, { flags: 'wx' }),
      )
      blobs.set(key, target)
    }
    files.set(rel, check.finish())
  }
  return { rows, files }
}

export function verifyManifest(files, packaging, roots, bom) {
  if (!Array.isArray(packaging?.metadata) || !Array.isArray(bom?.items) || !bom.items.length)
    throw Error('缺少 SimReady 包清单')
  const metadata = new Set()
  for (const item of packaging.metadata) {
    const name = safePath(item.name)
    const file = files.get('.metadata/' + name)
    if (name.includes('/') || metadata.has(name) || !file || file.digest !== item.hash?.sha256)
      throw Error('包装元数据哈希不匹配: ' + name)
    metadata.add(name)
  }
  if (!metadata.has('com.nvidia.simready.packaging.bom.json')) throw Error('包装元数据缺少 BOM')
  const seen = new Set()
  for (const item of bom.items) {
    const p = safePath(item.relative_path)
    const file = files.get(p)
    if (!file || seen.has(p) || file.size !== item.size || file.digest !== item.hash?.sha256)
      throw Error('BOM 校验失败: ' + p)
    seen.add(p)
  }
  if (
    !Array.isArray(roots?.entries) ||
    !roots.entries.length ||
    roots.entries.some((p) => !seen.has(safePath(p)))
  )
    throw Error('无效根 USD 清单')
  return { files: files.size, metadata: metadata.size, bom: seen.size }
}

export function parseUsd(source) {
  if (!source.startsWith('#usda '))
    return { format: 'binary-or-unknown', note: '需要 USD 工具读取该文件' }
  const one = (re) => source.match(re)?.[1]
  const number = (re) => {
    const v = one(re)
    return v === undefined ? undefined : Number(v)
  }
  const ext = one(/\basset_extents\s*=\s*\(([^)]+)\)/)
    ?.split(',')
    .map(Number)
  const metersPerUnit = number(/\bmetersPerUnit\s*=\s*([\d.eE+-]+)/)
  const upAxis = one(/\bupAxis\s*=\s*"([YZ])"/)
  const fields = {}
  for (const k of ['asset_name', 'asset_license', 'author', 'category', 'qcode', 'asset_type']) {
    const v = one(new RegExp(`\\b${k}\\s*=\\s*"([^"\\n]*)"`))
    if (v !== undefined) fields[k] = v
  }
  for (const k of ['mass', 'rigid_body_count']) {
    const v = number(new RegExp(`\\b${k}\\s*=\\s*([\\d.eE+-]+)`))
    if (Number.isFinite(v)) fields[k] = v
  }
  return {
    format: 'usda',
    metersPerUnit: Number.isFinite(metersPerUnit) ? metersPerUnit : null,
    upAxis: upAxis ?? null,
    assetExtents: ext?.length === 3 && ext.every((x) => Number.isFinite(x) && x > 0) ? ext : null,
    fields,
    physicsMentions: [
      ...new Set(source.match(/(?:Physics|PhysX|MuJoCo|Newton|RigidBody|Collision|Mass)\w*/g) ?? []),
    ],
    physicsProperties: [...source.matchAll(/^\s*[^\n]*(?:physics:|physx[A-Za-z]*:)[^\n]*$/gim)]
      .map((m) => m[0].trim())
      .slice(0, 100),
    semantics: [...source.matchAll(/^\s*[^\n]*semantics:[^\n]*$/gim)]
      .map((m) => m[0].trim())
      .slice(0, 100),
  }
}

async function readUsd(dir, root) {
  const file = path.join(dir, 'package', root)
  const bytes = await readFile(file)
  if (bytes.subarray(0, 6).toString() === '#usda ')
    return { path: root, ...parseUsd(bytes.toString('utf8')) }
  const cat = spawnSync('usdcat', [file], { encoding: 'utf8', maxBuffer: 32_000_000, timeout: 60_000 })
  if (cat.status !== 0)
    return {
      path: root,
      format: 'binary-or-unknown',
      note: cat.error?.message || cat.stderr?.slice(-1000) || 'usdcat 读取失败',
    }
  return { path: root, reader: 'usdcat', ...parseUsd(cat.stdout) }
}

export function checkGlb(data) {
  if (
    data.length < 20 ||
    data.toString('ascii', 0, 4) !== 'glTF' ||
    data.readUInt32LE(4) !== 2 ||
    data.readUInt32LE(8) !== data.length ||
    data.toString('ascii', 16, 20) !== 'JSON'
  )
    throw Error('无效的 GLB 2.0 文件')
  const end = 20 + data.readUInt32LE(12)
  const json = JSON.parse(data.toString('utf8', 20, end))
  const references = [...(json.buffers ?? []), ...(json.images ?? [])]
  if (references.some((r) => r.uri && !r.uri.startsWith('data:'))) throw Error('GLB 引用了未内嵌的资源')
  if (
    end > data.length ||
    !json.meshes?.some((m) =>
      m.primitives?.some((p) => json.accessors?.[p.attributes?.POSITION]?.count > 0),
    )
  )
    throw Error('GLB 缺少网格顶点')
  return {
    meshes: json.meshes.length,
    bytes: data.length,
    sha256: createHash('sha256').update(data).digest('hex'),
  }
}

async function exists(file) {
  try {
    await lstat(file)
    return true
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
    return false
  }
}

async function convert(dir, dest, root) {
  const input = path.join(dir, 'package', root)
  const output = path.join(dir, 'model.glb')
  const glb = path.join(dest, 'model.glb')
  const win = process.platform === 'win32'
  const blender = await findExecutable(
    win ? 'blender.exe' : 'blender',
    [
      process.env.BLENDER_BIN,
      process.env.BLENDER,
      '/Applications/Blender.app/Contents/MacOS/Blender',
    ].filter(Boolean),
  )
  const alternate = !blender && (await findExecutable(win ? 'usd2gltf.exe' : 'usd2gltf'))
  // Use the converter's own environment. Its CLI skips instance proxies
  // and expects every physics-only material to have a visual surface.
  const python =
    alternate &&
    (await findExecutable(win ? 'python.exe' : 'python3', [
      path.join(path.dirname(await realpath(alternate)), win ? 'python.exe' : 'python'),
    ]))
  const program = blender || python || 'blender'
  const args = (source, result) =>
    python
      ? [path.join(project, 'tools/simready-usd2gltf.py'), source, result]
      : [
          '--background',
          '--factory-startup',
          '--disable-autoexec',
          '--python-exit-code',
          '1',
          '--python',
          path.join(project, 'tools/simready-blender.py'),
          '--',
          source,
          result,
        ]
  const command = [program, ...args(path.join(dest, 'package', root), glb)].map(quote).join(' ')
  if (await exists(output)) {
    if ((await realpath(output)) !== output) throw Error('缓存 GLB 路径不匹配')
    const info = checkGlb(await readFile(output))
    const previous = JSON.parse(await readFile(path.join(dir, 'metadata.json'), 'utf8')).conversion
    if (previous?.sha256 && previous.sha256 !== info.sha256) throw Error('缓存 GLB 校验失败')
    return { status: 'cached', glb, ...info }
  }
  if (!blender && !python)
    return {
      status: 'unavailable',
      reason: '未找到 Blender 或可用的 usd2gltf 环境，保留已校验的 USD 包。',
      command,
    }
  const temp = path.join(dir, randomUUID() + '.glb')
  try {
    const result = spawnSync(program, args(input, temp), {
      encoding: 'utf8',
      maxBuffer: 4_000_000,
      timeout: 300_000,
      cwd: dir,
    })
    if (result.status !== 0)
      throw Error(
        (
          result.error?.message ||
          result.stderr ||
          result.stdout ||
          '转换进程退出 ' + result.status
        ).slice(-4000),
      )
    const info = checkGlb(await readFile(temp))
    await rename(temp, output)
    return { status: 'converted', tool: blender ? 'blender' : 'usd2gltf', glb, ...info, command }
  } catch (error) {
    await rm(temp, { force: true })
    return { status: 'failed', command, error: error.message }
  }
}

export async function fetchSimready(input) {
  const { slug, uri } = parseInput(input)
  const { simreadyStore, withSimreadyMetadata } = await tsImport(
    '../src/assets-hub/simready.ts',
    import.meta.url,
  )
  const { assetPackage } = await tsImport('../src/assets-hub/store.ts', import.meta.url)
  const entry = await simreadyStore().resolve(uri)
  if (!entry?.simready) throw Error('资产不在 SimReady 清单: ' + uri)
  const dest = path.join(cache, slug)
  await mkdir(cache, { recursive: true })
  const reused = await exists(dest)
  if ((await realpath(cache)) !== cache || (reused && (await realpath(dest)) !== dest))
    throw Error('请使用工作树内的 SimReady 缓存目录')
  const dir = reused ? dest : await mkdtemp(path.join(cache, '.' + slug + '-'))
  try {
    const { rows, files } = await materialize(entry, dir, reused)
    const get = async (p) => {
      if (!files.has(p)) throw Error('清单缺少 ' + p)
      return readFile(path.join(dir, 'package', p), 'utf8')
    }
    const packaging = JSON.parse(await get('com.nvidia.simready.packaging.json'))
    const roots = JSON.parse(await get('.metadata/com.nvidia.simready.root_usds.json'))
    const bom = JSON.parse(await get('.metadata/com.nvidia.simready.packaging.bom.json'))
    const verified = verifyManifest(files, packaging, roots, bom)
    const enriched = withSimreadyMetadata(entry, packaging, roots)
    const licenseFile = '.metadata/LICENSE.txt'
    if (!(await get(licenseFile)).includes('Attribution 4.0 International'))
      throw Error('未能确认 CC BY 4.0 许可文件')
    const details = []
    for (const root of roots.entries) details.push(await readUsd(dir, root))
    // Physics variants and semantic labels can live on separate payload layers.
    // Preserve the authoring layer, never merge competing engine variants.
    const layers = []
    for (const [file, info] of files) {
      if (
        !file.startsWith('simready_usd/payloads/') ||
        !file.endsWith('.usda') ||
        info.size > 4_000_000
      )
        continue
      const { physicsProperties, semantics } = parseUsd(await get(file))
      if (physicsProperties?.length || semantics?.length)
        layers.push({ path: file, physicsProperties, semantics })
    }
    const first = details[0]
    if (first.assetExtents && first.metersPerUnit === 1 && first.upAxis) {
      const [x, y, z] = first.assetExtents
      enriched.size = first.upAxis === 'Z' ? [x, z, y] : [x, y, z]
    }
    const validated = assetPackage.parse({ version: 'forma.asset.v1', entry: enriched })
    const conversion = await convert(dir, dest, roots.entries[0])
    const bytes = rows.reduce((sum, row) => sum + row.size, 0)
    const metadata = {
      source: entry.simready.pageUrl,
      packaging,
      roots: details,
      layers,
      licenseFile: 'package/' + licenseFile,
      verified,
      files: rows.length,
      bytes,
      conversion,
    }
    for (const [name, data] of [
      ['manifest', rows],
      ['asset', validated],
      ['metadata', metadata],
    ]) {
      const temp = path.join(dir, randomUUID() + '.json')
      await writeFile(temp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
      await rename(temp, path.join(dir, name + '.json'))
    }
    if (!reused) await rename(dir, dest)
    return {
      uri,
      cache: dest,
      asset: path.join(dest, 'asset.json'),
      metadata: path.join(dest, 'metadata.json'),
      files: rows.length,
      bytes,
      verified,
      conversion,
      reused,
    }
  } catch (e) {
    if (!reused) await rm(dir, { recursive: true, force: true })
    throw e
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw Error('用法: node tools/simready-fetch.mjs <slug|asset-uri>')
    useCliProxy()
    const result = await fetchSimready(process.argv[2])
    console.log(JSON.stringify(result, null, 2))
    if (result.conversion.status === 'failed') process.exitCode = 1
  } catch (e) {
    console.error(JSON.stringify({ ok: false, error: e.message }))
    process.exitCode = 1
  }
}
