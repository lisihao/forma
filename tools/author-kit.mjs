#!/usr/bin/env node
/** The kit consumes the shipped Composer SDK and CLI. Verification never runs downloaded HTML. */
import { readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { report } from './bundle-report.mjs'

const usage = [
  'node tools/author-kit.mjs verify <asset|world|plugin|html> <路径>',
  'node tools/author-kit.mjs pack <世界.world.json> <纪念物.asset.json> <新文件.html>',
  'node tools/author-kit.mjs verify all [--deliver]',
].join('\n')
const habitat = fileURLToPath(new URL('./habitat.mjs', import.meta.url))
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'))
function cli(...args) {
  return execFileSync(process.execPath, [habitat, ...args], {
    encoding: 'utf8',
    maxBuffer: 48 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}
async function sdk() {
  return import('../dist/composer.mjs').catch((e) => {
    if (e.code === 'ERR_MODULE_NOT_FOUND') throw Error('请先运行 npm run build。' + e.message)
    throw e
  })
}

// Public S8 descriptor plus the public S0 schema of the enabled reward widget.
function reward(api, value, local = true) {
  const { entry } = api.assetPackage.parse(value)
  if (local && !entry.uri.startsWith('asset://local/'))
    throw Error('示例纪念物需要 asset://local/ 标识')
  if (
    entry.type !== 'object' ||
    !entry.widget ||
    !entry.capabilities.actions.includes('glow') ||
    entry.widget.config?.anchor !== 'loop'
  )
    throw Error('纪念物需要发光动作和吊环')
  api.widgetConfig({ id: 'window_hook', ...entry.widget })
  return entry
}

function jsonBlock(html, id) {
  const marker = '<script type="application/json" id="' + id + '">'
  const parts = html.split(marker)
  if (parts.length !== 2 || !parts[1].includes('</script>')) throw Error('需要唯一的 ' + id + ' 数据块')
  const json = parts[1].split('</script>', 1)[0]
  return { data: JSON.parse(json), start: parts[0].length + marker.length, length: json.length }
}
const cartridges = (objects) =>
  objects.find((w) => w.type === 'home-console' && w.id === 'home_console')?.config?.cartridges ?? []

export async function verifyHtml(bytes) {
  const api = await sdk()
  const bundle = report(bytes)
  const html = bytes.toString('utf8')
  const { session, worldIR } = api.openHabitat(jsonBlock(html, 'portable').data)
  if (!worldIR) throw Error('快照没有可编辑的 World IR')
  const { spec } = api.readHabitat(session.current)
  const ir = api.parseWorldIR(worldIR)
  const files = new Set(bundle.resources.map((item) => item.name))
  for (const path of api.habitatPlayerPaths(html, spec.character.actor))
    if (!files.has(path)) throw Error('缺少离线资源 ' + path)
  const catalog = jsonBlock(html, 'forma-asset-catalog').data
  if (!Array.isArray(catalog)) throw Error('资产目录格式无效')
  const playable = cartridges(spec.widgets ?? [])
  const rewards = playable.map((item) => item.reward)
  if (spec.meta.title !== ir.world.title || !isDeepStrictEqual(playable, cartridges(ir.objects)))
    throw Error('实际标题或卡带与导出的蓝图不一致，请重编译并应用后再导出')
  for (const uri of rewards) {
    const matches = catalog.filter((entry) => entry.uri === uri)
    if (matches.length !== 1) throw Error('离线目录缺少奖励或有重复条目 ' + uri)
    reward(api, { version: 'forma.asset.v1', entry: matches[0] }, false)
  }
  return {
    title: ir.world.title,
    world: spec.meta.id,
    rewards,
    resources: files.size,
    bytes: bundle.totalBytes,
  }
}

export async function pack(world, asset, output) {
  if (!/\.html$/i.test(output)) throw Error('输出须为新的 .html 文件')
  const api = await sdk()
  const entry = reward(api, await readJson(asset))
  const ir = api.parseWorldIR(await readJson(world))
  if (ir.world.id !== 'co-built-home' || !cartridges(ir.objects).some((c) => c.reward === entry.uri))
    throw Error('请让共建家的卡带 reward 与纪念物 URI 一致')
  const html = cli('pack', world)
  // Only extend the player's public descriptor list, never the code, CSP or archive.
  const { data, start, length } = jsonBlock(html, 'forma-asset-catalog')
  if (data.some((item) => item.uri === entry.uri)) throw Error('资产 URI 重复')
  const catalog = JSON.stringify([...data, entry]).replaceAll('<', '\\u003c')
  const bytes = Buffer.from(html.slice(0, start) + catalog + html.slice(start + length))
  const details = await verifyHtml(bytes)
  await writeFile(output, bytes, { flag: 'wx' })
  return { output, ...details }
}

export async function verify(kind, path) {
  if (kind === 'plugin') {
    const result = JSON.parse(cli('check-plugin', path))
    if (!result.ok || !result.selftest || !result.extensions.some((e) => e.port === 'widgets'))
      throw Error('请提交具有自测的 S0 控件')
    return result
  }
  if (kind === 'html') return verifyHtml(await readFile(path))
  const api = await sdk()
  if (kind === 'asset') return { uri: reward(api, await readJson(path)).uri }
  const ir = api.parseWorldIR(await readJson(path))
  cli('compile', path)
  return { title: ir.world.title, world: ir.world.id }
}

async function main([command, kind, path, output, ...extra]) {
  if (extra.length) throw Error(usage)
  if (command === 'pack' && kind && path && output) return pack(kind, path, output)
  if (command !== 'verify' || output) throw Error(usage)
  if (kind === 'all' && (!path || path === '--deliver')) {
    const { run } = await import('./author-kit-browser.mjs')
    return run({ pack, verify, verifyHtml }, path === '--deliver')
  }
  if (!path || !['asset', 'world', 'plugin', 'html'].includes(kind)) throw Error(usage)
  return { kind, path, ...(await verify(kind, path)), scope: '结构或原生自检，可玩性请另做浏览器验证' }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify({ ok: true, ...(await main(process.argv.slice(2))) }))
  } catch (e) {
    console.error(e.stderr?.trim() || e.message)
    process.exitCode = 1
  }
}
