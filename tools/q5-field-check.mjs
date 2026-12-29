#!/usr/bin/env node
// Read-only summary of local, self-reported field evidence. JSON is not authenticated.
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'

// Mirror src/mobile-probe/receipt.ts. A well-formed failed measurement still isn't a pass.
const ids = ['co-built-home', 'project-island', 'golden-meadow', 'living-mechanics']
const declared = { ios: 'iOS 真机自报', android: '安卓真机自报' }
const nonempty = z.string().trim().min(1)
const finite = z.number().finite()
const count = finite.int().nonnegative()
const positive = finite.positive()
const instant = z.iso.datetime()
const nullablePositive = positive.nullable()
const visual = z.strictObject({ width: positive, height: positive, scale: positive }).nullable()
const viewport = z.strictObject({
  innerWidth: positive,
  innerHeight: positive,
  devicePixelRatio: positive,
  scrollWidth: positive,
  overflow: z.boolean(),
  visual,
})
const pair = z.strictObject({ p50: positive, p95: positive }).nullable()
const device = z.strictObject({
  userAgent: nonempty,
  platform: z.string(),
  mobileHint: z.boolean().nullable(),
  automated: z.boolean(),
  maxTouchPoints: count,
  language: z.string(),
  hardwareConcurrency: nullablePositive,
  deviceMemoryGiB: nullablePositive,
  screen: z.strictObject({ width: positive, height: positive, orientation: z.string().nullable() }),
  secureContext: z.boolean(),
})
const row = z.strictObject({
  scene: z.enum(ids),
  started: instant,
  source: z.enum(['unknown', 'desktop', 'emulated', 'ios', 'android']),
  mode: z.enum(['wheel', 'drag']),
  hostViewport: viewport,
  entryScript: z.string().optional(),
  outcome: z.enum(['measured', 'error', 'cancelled']),
  error: z.string().optional(),
  viewport: viewport.optional(),
  rendererDpr: positive.optional(),
  webgl: z.strictObject({
    available: z.boolean().nullable(),
    extensions: z.array(z.string()).nullable(),
    lostEvents: count,
    restoredEvents: count,
    contextLost: z.boolean().nullable(),
  }),
  targets: z
    .strictObject({
      minCssPx: positive,
      total: count,
      small: z.array(
        z.strictObject({ id: nonempty, width: finite.nonnegative(), height: finite.nonnegative() }),
      ),
      obscured: z.array(nonempty),
    })
    .optional(),
  interaction: z
    .strictObject({
      input: nonempty,
      events: count,
      durationMs: finite.nonnegative(),
      renderedFrames: count,
      samples: count,
      fps: pair,
      intervalMs: pair,
    })
    .optional(),
  idle: z
    .strictObject({
      durationMs: finite.nonnegative(),
      settled: z.boolean(),
      requests: count,
      callbacks: count,
      renderedFrames: count,
      zeroRaf: z.boolean(),
    })
    .optional(),
  declared: nonempty,
  issues: z.array(z.string()),
})
const receipt = z.strictObject({
  format: z.literal('forma.mobile-probe/1'),
  notice: nonempty,
  physicalDeviceVerified: z.boolean(),
  exported: instant,
  device,
  measured: count,
  missing: z.array(z.enum(ids)),
  scenes: z.array(row),
})

function mobileResult(value, file) {
  const parsed = receipt.safeParse(value)
  if (!parsed.success)
    return {
      file,
      status: 'incomplete',
      reasons: [
        'schema: ' + parsed.error.issues.map((e) => e.path.join('.') + ' ' + e.message).join('; '),
      ],
    }
  const r = parsed.data
  const reasons = []
  const sources = new Set(r.scenes.map((s) => s.source))
  const source = sources.size === 1 ? [...sources][0] : undefined
  const ua = r.device.userAgent
  const ios =
    /iPhone|iPad|iPod/i.test(ua) &&
    /Version\/[\d.]+.*Mobile\/.*Safari\//i.test(ua) &&
    /^(iPhone|iPad|iPod)/i.test(r.device.platform) &&
    !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|DuckDuckGo|YaBrowser|Yandex|FBAN|FBAV|Instagram|Headless|Macintosh/i.test(
      ua,
    )
  const android =
    /Android/i.test(ua) &&
    /Chrome\/[\d.]+.*Mobile.*Safari\//i.test(ua) &&
    /^(Linux arm|Linux aarch64)/i.test(r.device.platform) &&
    !/;\s*wv\)|Version\/4\.0|SamsungBrowser|EdgA|OPR|Opera|UCBrowser|YaBrowser|Yandex|DuckDuckGo|Headless/i.test(
      ua,
    )
  if (r.physicalDeviceVerified !== true)
    reasons.push('physicalDeviceVerified 不是 true，实体设备待核验')
  if (r.device.automated !== false || /Headless|Playwright|Puppeteer|Selenium/i.test(ua))
    reasons.push('自动化或无头浏览器')
  if (!Object.hasOwn(declared, source)) reasons.push('非真机来源或混合来源')
  else if (source === 'ios' ? !ios : !android) reasons.push('来源与浏览器 UA 或平台不一致')
  if (r.device.maxTouchPoints < 1 || r.device.mobileHint === false || !r.device.secureContext)
    reasons.push('触点、移动设备提示或安全上下文不符合现场采集')
  if (
    r.measured !== 4 ||
    r.missing.length !== 0 ||
    r.scenes.length !== 4 ||
    new Set(r.scenes.map((s) => s.scene)).size !== 4
  )
    reasons.push('未覆盖四个不同场景')
  for (const s of r.scenes) {
    if (declared[s.source] && s.declared !== declared[s.source])
      reasons.push(s.scene + ' 来源与声明不一致')
    if (
      s.outcome !== 'measured' ||
      s.error !== undefined ||
      !s.rendererDpr ||
      s.mode !== 'drag' ||
      s.interaction?.input !== 'touch'
    )
      reasons.push(s.scene + ' 未完成手动触控')
    if (
      !s.viewport ||
      s.viewport.overflow !== false ||
      s.viewport.scrollWidth > s.viewport.innerWidth ||
      s.hostViewport.overflow ||
      s.hostViewport.scrollWidth > s.hostViewport.innerWidth
    )
      reasons.push(s.scene + ' 视口溢出或缺失')
    if (
      s.webgl.available !== true ||
      s.webgl.contextLost !== false ||
      s.webgl.lostEvents ||
      s.webgl.restoredEvents
    )
      reasons.push(s.scene + ' WebGL 上下文异常或未知')
    if (
      !s.idle ||
      !s.idle.zeroRaf ||
      !s.idle.settled ||
      s.idle.durationMs < 1000 ||
      s.idle.requests ||
      s.idle.callbacks ||
      s.idle.renderedFrames
    )
      reasons.push(s.scene + ' 静止测量不合格或缺失')
    if (
      !s.targets ||
      s.targets.minCssPx !== 44 ||
      !s.targets.total ||
      s.targets.small.length ||
      s.targets.obscured.length
    )
      reasons.push(s.scene + ' 触控目标异常或缺失')
    if (
      !s.interaction ||
      s.interaction.samples < 5 ||
      s.interaction.renderedFrames < 6 ||
      !s.interaction.events ||
      !s.interaction.durationMs ||
      !s.interaction.fps ||
      s.interaction.fps.p50 > s.interaction.fps.p95 ||
      !s.interaction.intervalMs ||
      s.interaction.intervalMs.p50 > s.interaction.intervalMs.p95
    )
      reasons.push(s.scene + ' 交互采样不足')
    if (s.issues.length) reasons.push(s.scene + ' 包含探针问题')
  }
  return { file, source: source ?? 'unknown', status: reasons.length ? 'incomplete' : 'pass', reasons }
}

const ruleChecks = [
  '正确时段和主体触发',
  '错误时段或主体不触发',
  '停用不触发',
  '断网改作',
  '第二代重开并验证新规则',
]
const evidence = '完成标准、校验命令、实际输出、作品与证据路径'
const handoff = '接收者编号、断网方式、结果、二次导出与重开'
const fields = [
  '匿名编号',
  '日期与时区',
  '同意记录',
  '参与者类型',
  '首次使用 Forma',
  '相关经验',
  '系统、浏览器、Node 版本、源码提交和准备耗时',
  '任务',
  '开始、10 分钟时状态、结束、总耗时与等待时间',
  '第一次卡住的位置、错误原文和已试办法',
  '是否提示',
  '提示内容与时间、是否用了 AI',
  '最终结果',
  evidence,
  '接收者类型',
  handoff,
  '样例外改动、最想改变的一步、经同意记录的原话',
  '分享许可、隐私复核、后续负责人和复核结论',
]
function trialResult(content, file) {
  const section = content.split(/^## 陌生作者[ \t]*\r?$/m)[1]?.split(/^## /m)[0] ?? ''
  const rows = new Map()
  const duplicates = []
  for (const line of section.split('\n')) {
    const m = line.match(/^\|\s*([^|]+?)\s*\|\s*([^|]*?)\s*\|\s*$/)
    if (!m || (!fields.includes(m[1]) && !ruleChecks.includes(m[1]))) continue
    if (rows.has(m[1])) duplicates.push(m[1])
    rows.set(m[1], m[2].trim())
  }
  const reasons = []
  for (const field of fields)
    if (!rows.get(field) || /^(待填|待定|未填写|N\/A|-|—)$/i.test(rows.get(field)))
      reasons.push('缺少字段 ' + field)
  if (duplicates.length) reasons.push('重复字段 ' + duplicates.join('、'))
  const task = rows.get('任务')
  const result = rows.get('最终结果')
  const receiver = rows.get('接收者类型')
  const completed = ['独立完成', '提示后完成'].includes(result)
  const id = rows.get('匿名编号')
  if (id && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(id))
    reasons.push('匿名编号须为字母、数字、下划线或连字符')
  for (const [field, allowed] of [
    ['同意记录', ['是', '否']],
    ['是否提示', ['是', '否']],
    ['接收者类型', ['真人', '模拟', '不适用', '未测']],
    ['参与者类型', ['外部真人', '模拟']],
    ['首次使用 Forma', ['是', '否']],
    ['任务', ['S8 奖励', 'S0 控件', 'World IR 改作', '开放规则改作']],
    ['最终结果', ['独立完成', '提示后完成', '未完成', '中止']],
  ])
    if (rows.get(field) && !allowed.includes(rows.get(field))) reasons.push(field + ' 取值无效')
  if (rows.get('同意记录') !== '是') reasons.push('未确认同意记录')
  if (rows.get('参与者类型') !== '外部真人') reasons.push('非外部真人')
  if (rows.get('首次使用 Forma') !== '是') reasons.push('未确认首次使用')
  if (completed && rows.get('是否提示') !== (result === '独立完成' ? '否' : '是'))
    reasons.push('完成方式与提示记录不一致')
  const missing = (field) => /^(?:无|无接收者|未测|不适用|未完成|未通过|失败)$/.test(rows.get(field))
  for (const field of [
    '日期与时区',
    '系统、浏览器、Node 版本、源码提交和准备耗时',
    '开始、10 分钟时状态、结束、总耗时与等待时间',
  ])
    if (missing(field)) reasons.push('缺少字段 ' + field)
  if (rows.get('是否提示') === '是' && missing('提示内容与时间、是否用了 AI'))
    reasons.push('缺少提示内容与时间')
  if (task === '开放规则改作') {
    for (const field of ruleChecks) {
      const value = rows.get(field)
      if (!['通过', '失败', '未测'].includes(value)) reasons.push(field + ' 缺失或取值无效')
      else if (completed && value !== '通过') reasons.push(field + ' 未通过')
    }
  }
  if (completed) {
    if (missing(evidence)) reasons.push('缺少完成证据')
    if (task !== 'S0 控件' && (!['真人', '模拟'].includes(receiver) || missing(handoff)))
      reasons.push('缺少接收者试做结果')
  }
  const eligible = reasons.length === 0
  if (!completed) reasons.push('任务未完成')
  return {
    file,
    id,
    eligible,
    task,
    result,
    receiver,
    prompted: rows.get('是否提示') === '是',
    status: reasons.length ? 'incomplete' : 'pass',
    reasons,
  }
}

export async function checkDirectory(dir) {
  let names
  try {
    names = await readdir(dir)
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
    names = []
  }
  const mobiles = [],
    trials = []
  for (const name of names.sort()) {
    const file = join(dir, name)
    if (/^trial-.*\.md$/i.test(name)) trials.push(trialResult(await readFile(file, 'utf8'), name))
    else if (/\.json$/i.test(name) && !/\.(?:asset|world|skills)\.json$/i.test(name)) {
      try {
        mobiles.push(mobileResult(JSON.parse(await readFile(file, 'utf8')), name))
      } catch (e) {
        mobiles.push({ file: name, status: 'incomplete', reasons: ['JSON 无法读取: ' + e.message] })
      }
    }
  }
  const mobileSystems = Object.fromEntries(
    ['ios', 'android'].map((source) => [
      source,
      mobiles.some((m) => m.status === 'pass' && m.source === source) ? 'pass' : 'pending',
    ]),
  )
  const participants = new Set()
  const completed = new Set()
  const prompted = new Set()
  const seen = new Set()
  const duplicates = new Set()
  for (const trial of trials) {
    const id = trial.id?.toLowerCase()
    if (!id) continue
    if (seen.has(id)) duplicates.add(id)
    seen.add(id)
    if (trial.eligible) participants.add(id)
    if (trial.status === 'pass') completed.add(id)
    if (trial.prompted) prompted.add(id)
  }
  // Count assistance conservatively across attempts, never twice for one person.
  const assisted = [...completed].filter((id) => prompted.has(id)).length
  const authorCounts = {
    distinct: participants.size,
    independent: completed.size - assisted,
    prompted: assisted,
    unfinished: participants.size - completed.size,
  }
  const authorStatus = completed.size ? 'pass' : 'pending'
  const ok = mobileSystems.ios === 'pass' && mobileSystems.android === 'pass' && authorStatus === 'pass'
  return {
    ok,
    mobileSystems,
    authorStatus,
    authorCounts,
    duplicateIds: [...duplicates],
    mobiles,
    trials,
    notice:
      '回执和身份声明无法由此工具认证。现有探针固定导出 physicalDeviceVerified=false，原始回执必须保留，不能手改作通过。',
  }
}

async function main(args) {
  let dir = '.local/q5',
    json = false,
    seenDir = false
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--json' && !json) json = true
    else if (args[i] === '--dir' && !seenDir && args[i + 1] && !args[i + 1].startsWith('--')) {
      dir = args[++i]
      seenDir = true
    } else throw Error('用法: node tools/q5-field-check.mjs [--dir .local/q5] [--json]')
  }
  const summary = await checkDirectory(dir)
  if (json) console.log(JSON.stringify(summary, null, 2))
  else {
    console.log(
      `iOS Safari: ${summary.mobileSystems.ios}\nAndroid Chrome: ${summary.mobileSystems.android}\n陌生作者: ${summary.authorStatus}（去重 ${summary.authorCounts.distinct} 人，独立 ${summary.authorCounts.independent}，提示后 ${summary.authorCounts.prompted}，未完成或中止 ${summary.authorCounts.unfinished}）`,
    )
    if (summary.duplicateIds.length)
      console.log('重复匿名编号（已去重）: ' + summary.duplicateIds.join(', '))
    for (const item of [...summary.mobiles, ...summary.trials]) {
      const note = item.reasons.length
        ? item.reasons.join('，')
        : item.result
          ? item.result + '，接收者' + item.receiver
          : item.source
      console.log(`${item.status}  ${item.file}  ${note}`)
    }
    console.log(summary.notice)
  }
  if (!summary.ok) process.exitCode = 1
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.argv.slice(2))
  } catch (e) {
    console.error(e.message)
    process.exitCode = 1
  }
}
