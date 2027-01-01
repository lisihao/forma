#!/usr/bin/env node
// Forma · MIT + NO CLAUDE License (MITNC-1.0) · LicenseRef-MITNC-1.0
// Read data only. Use the same Zod contracts and animation decoder as the player.
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { register } from 'tsx/esm/api'
import { z } from 'zod'

register()
const { recipeSchema } = await import('../../plugins/actor-gnm-real/recipes.ts')
const { garmentSchema, houseSilk } = await import('../../plugins/actor-gnm-real/garment.ts')
const { skillSchema } = await import('../../src/showcase/contracts.ts')
const { packSchema } = await import('../../src/motion/community.ts')
const types = new Map([
  ['aesthetic-packs', ['recipe.json', recipeSchema, 8192]],
  ['garment-packs', ['garment.json', garmentSchema, 4096]],
  ['showcase-packs', ['skill.json', skillSchema, 4096]],
  ['motion-packs', ['motion.json', packSchema, 8192]],
])
const usage =
  '用法：node tools/community/check-pack.mjs [public/plugins/<类别>/<包名> …]\n不带路径时校验全部四类包。'
const roots = [...types.keys()].map((name) => join('public/plugins', name))
function read(dir, file, limit) {
  const path = join(dir, file)
  const s = lstatSync(path, { throwIfNoEntry: false })
  if (!s?.isFile() || !s.size || s.size > limit)
    throw Error(file + ' 需要 1 至 ' + limit + ' 字节的普通文件，不能用软链接。')
  return readFileSync(path)
}
function issueText(issue) {
  const field = issue.path.join('.') || '根对象'
  const key = issue.path.at(-1)
  if (issue.code === 'unrecognized_keys') return field + ' 含未知字段 ' + issue.keys.join('、')
  if (issue.code === 'invalid_format') {
    if (key === 'file') return 'file 请填写同目录的 .vrma 文件名，例如 clip.vrma'
    if (key === 'tint' || key === 'color') return field + ' 应为六位十六进制色号，例如 #653147'
    if (key === 'id') return 'id 请用小写字母开头，只含小写字母、数字和短横线'
  }
  return field + ' → ' + issue.message
}
async function check(folder) {
  const dir = resolve(folder),
    type = basename(dirname(dir)),
    entry = types.get(type)
  if (!entry) throw Error('未知包类别。请指定 ' + roots.join('、') + ' 下的一个文件夹。')
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory())
    throw Error('找不到包目录，或该目录使用了软链接。')
  const [file, schema, max] = entry
  const bytes = read(dir, file, max)
  let json
  try {
    json = JSON.parse(bytes.toString('utf8'))
  } catch (e) {
    throw Error(file + ' 的 JSON 语法有误，请检查逗号和双引号。' + e.message)
  }
  const result = schema.safeParse(json, { error: z.locales.zhCN().localeError })
  if (!result.success) throw Error(file + '  ' + result.error.issues.map(issueText).join('\n  '))
  const pack = result.data
  if (pack.id !== basename(dir)) throw Error(file + ' 的 id 必须等于目录名 ' + basename(dir))
  if (schema === garmentSchema && pack.id === houseSilk.id)
    throw Error('id ' + pack.id + ' 已被内置礼服占用。')
  const allowed = new Set([file, '.DS_Store'])
  let extra = ''
  if (schema === packSchema) {
    const { decodeVrma } = await import('../../src/motion/pose/vrma.ts')
    const { mapping, maskAllows } = await import('../../src/motion/pose/clips.ts')
    allowed.add(pack.file).add('NOTICE.txt')
    if (!read(dir, 'NOTICE.txt', 65536).toString('utf8').trim())
      throw Error('NOTICE.txt 请填写作者、许可和改动说明。')
    const data = read(dir, pack.file, 4 * 1024 * 1024)
    let clip
    try {
      clip = await decodeVrma(data)
    } catch (e) {
      throw Error('file → ' + pack.file + ' 不是可用的标准 VRMA。' + e.message)
    }
    if (Math.abs(clip.duration - pack.seconds) > 0.035)
      throw Error('seconds 与实测时长不符，文件时长为 ' + clip.duration.toFixed(3) + ' 秒。')
    const n = clip.tracks.filter(
      (t) => t.rotation && mapping[t.bone] && maskAllows(pack.mask, mapping[t.bone]),
    ).length
    if (!n) throw Error('mask 选中的骨区没有可播放的旋转轨道。')
    extra = ' · ' + clip.duration.toFixed(2) + ' 秒 · ' + n + ' 条旋转轨道'
  }
  const unknown = readdirSync(dir).filter((f) => !allowed.has(f))
  if (unknown.length) throw Error('请移出包内的额外文件或目录：' + unknown.join('、'))
  return pack.title + extra
}
const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) console.log(usage)
else {
  const dirs = args.length
    ? args
    : roots.flatMap((d) =>
        lstatSync(d, { throwIfNoEntry: false })?.isDirectory()
          ? readdirSync(d, { withFileTypes: true })
              .filter((f) => f.isDirectory() || f.isSymbolicLink())
              .map((f) => join(d, f.name))
          : [],
      )
  let passed = 0
  for (const dir of dirs) {
    try {
      const label = await check(dir)
      console.log('通过  ' + dir + ' · ' + label)
      passed++
    } catch (e) {
      console.error('未通过  ' + dir + '\n  ' + e.message)
    }
  }
  if (!dirs.length) console.error('没有找到社区包。' + usage)
  console.log('校验 ' + passed + '/' + dirs.length + ' 通过')
  if (!dirs.length || passed !== dirs.length) process.exitCode = 1
}
