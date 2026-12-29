#!/usr/bin/env node
// Only "witness" writes a file, exclusively. Neither checksum authenticates a person or hardware.
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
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

const automation = /Headless|Playwright|Puppeteer|Selenium|WebDriver|Emulat(?:or|ed)|Simulator/i

// The exact same eligibility gate runs before issuing a witness and when reading it back.
function measurement(value) {
  const parsed = receipt.safeParse(value)
  if (!parsed.success)
    return {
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
    /^(iPhone|iPad|iPod)$/i.test(r.device.platform) &&
    !/Android|CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|DuckDuckGo|YaBrowser|Yandex|FBAN|FBAV|Instagram|Macintosh/i.test(
      ua,
    )
  const android =
    /Android/i.test(ua) &&
    /Chrome\/[\d.]+.*Mobile.*Safari\//i.test(ua) &&
    /^(Linux arm|Linux aarch64)/i.test(r.device.platform) &&
    !/iPhone|iPad|iPod|;\s*wv\)|Version\/4\.0|SamsungBrowser|EdgA|OPR|Opera|UCBrowser|YaBrowser|Yandex|DuckDuckGo/i.test(
      ua,
    )
  if (r.physicalDeviceVerified !== false)
    reasons.push('原始回执必须保留 physicalDeviceVerified: false，拒绝改写的标记')
  if (r.device.automated !== false || automation.test(ua)) reasons.push('自动化或无头浏览器')
  if (/desktop|Windows NT|X11|x86[_-]64/i.test(ua)) reasons.push('桌面浏览器 UA')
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
  return { source: source ?? 'unknown', reasons }
}

const notice =
  'SHA-256 见证只关联见证后未篡改的原件与操作人实名记录，无法核实身份、现场或发现成对伪造。它不是密码学硬件远程证明（hardware attestation）。'
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const evidenceFile = (name) => /\.json$/i.test(name) && !/\.(?:asset|world|skills)\.json$/i.test(name)
const detail = z
  .string()
  .refine((s) => !/^(?:未知|待填|未测|不适用|无|unknown|N\/A|[-—])?$/i.test(s.trim()))
const witnessFormat = 'forma.field-witness/1'
const payload = z.strictObject({
  format: z.literal(witnessFormat),
  source: z.enum(['ios', 'android']),
  rawReceiptFile: z.string().refine((s) => !/[/\\]/.test(s) && evidenceFile(s)),
  rawReceiptBytes: count.positive(),
  rawReceiptSha256: digest,
  deviceModel: detail,
  osVersion: detail,
  browserVersion: detail,
  operator: detail,
  observedAt: z.iso.datetime({ offset: true }),
  networkMode: detail,
  evidenceRef: detail,
  attestationMethod: z.literal('in-person'),
  notes: z.string(),
})
const witness = payload.extend({ witnessSha256: digest })

// Hash the original buffer, including whitespace and the final line ending.
function rawRecord(file, bytes, value) {
  return {
    file,
    value,
    binding: { rawReceiptFile: file, rawReceiptBytes: bytes.length, rawReceiptSha256: sha256(bytes) },
    ...measurement(value),
  }
}

function witnessIssues(raw, value) {
  const parsed = witness.safeParse(value)
  if (!parsed.success)
    return ['见证字段无效: ' + parsed.error.issues.map((e) => e.path.join('.') || 'schema').join(', ')]
  // Zod returns the declared field order. This detects edits, not a forged replacement.
  const { witnessSha256, ...body } = parsed.data
  const reasons = []
  if (sha256(JSON.stringify(body)) !== witnessSha256) reasons.push('见证内容已变更，witnessSha256 不符')
  for (const key of Object.keys(raw.binding))
    if (body[key] !== raw.binding[key]) reasons.push(key + ' 与原件不符')
  if (body.source !== raw.source) reasons.push('见证来源与原件不符')
  const ios = body.source === 'ios'
  const os = (ios ? /^(?:iOS|iPadOS)\s+(\d+)(?:\.\d+)*$/i : /^Android\s+(\d+)(?:\.\d+)*$/i).exec(
    body.osVersion,
  )
  const browser = (ios ? /^Safari\s+(\d+)(?:\.\d+)*$/i : /^Chrome\s+(\d+)(?:\.\d+)*$/i).exec(
    body.browserVersion,
  )
  const ua = raw.value.device.userAgent
  const osMajor = (ios ? /\bOS (\d+)/i : /Android (\d+)/i).exec(ua)?.[1]
  const browserMajor = (ios ? /Version\/(\d+)/i : /Chrome\/(\d+)/i).exec(ua)?.[1]
  // Some mobile UAs freeze the OS independently of the installed browser version.
  const reduced = ios
    ? /\bOS 18_6\b/i.test(ua) && Number(browserMajor) >= 26
    : /Android 10; K\)/i.test(ua)
  if (!os || (osMajor && !reduced && os[1] !== osMajor)) reasons.push('osVersion 与来源或系统不符')
  if (!browser || browser[1] !== browserMajor) reasons.push('browserVersion 与来源或浏览器不符')
  if (automation.test(body.deviceModel) || /desktop|模拟|桌面/i.test(body.deviceModel))
    reasons.push('见证机型为桌面或模拟设备')
  if ((ios ? /Android|Pixel|Galaxy/i : /iPhone|iPad|iPod/i).test(body.deviceModel))
    reasons.push('见证机型与来源不符')
  return reasons
}

function mobileResult(raw, claims) {
  const reasons = [...raw.reasons]
  if (!claims.length) reasons.push('缺少独立现场见证')
  else if (claims.length > 1) reasons.push('重复见证，同一原件只能有一份见证')
  else if (!reasons.length) reasons.push(...witnessIssues(raw, claims[0].value))
  return {
    file: raw.file,
    source: raw.source,
    witnessFiles: claims.map((claim) => claim.file),
    status: reasons.length ? 'incomplete' : 'pass',
    reasons,
  }
}

async function loadJson(path) {
  const bytes = await readFile(path)
  const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  return { file: basename(path), bytes, value }
}

async function readRaw(path) {
  const { file, bytes, value } = await loadJson(path)
  return rawRecord(file, bytes, value)
}

async function issueWitness([path, ...args]) {
  const options = {}
  const allowed = [
    'out',
    'device-model',
    'os-version',
    'browser-version',
    'operator',
    'observed-at',
    'network',
    'evidence',
    'notes',
  ]
  if (!path || !evidenceFile(path)) throw Error('witness 需要原始回执 JSON 的路径')
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].slice(2)
    const value = args[i + 1]
    if (
      !args[i].startsWith('--') ||
      !allowed.includes(key) ||
      Object.hasOwn(options, key) ||
      value === undefined ||
      value.startsWith('--')
    )
      throw Error('见证选项无效或重复: ' + args[i])
    options[key] = value
  }
  if (!options.out || !evidenceFile(options.out)) throw Error('请用 --out 指定新的见证 JSON 文件')
  const raw = await readRaw(path)
  if (raw.reasons.length) throw Error('拒绝签发: ' + raw.reasons.join('，'))
  const body = payload.safeParse({
    format: witnessFormat,
    source: raw.source,
    ...raw.binding,
    deviceModel: options['device-model'],
    osVersion: options['os-version'],
    browserVersion: options['browser-version'],
    operator: options.operator,
    observedAt: options['observed-at'] ?? new Date().toISOString(),
    networkMode: options.network,
    evidenceRef: options.evidence,
    attestationMethod: 'in-person',
    notes: options.notes ?? '',
  })
  if (!body.success)
    throw Error('见证字段缺失或无效: ' + body.error.issues.map((e) => e.path.join('.')).join(', '))
  const value = { ...body.data, witnessSha256: sha256(JSON.stringify(body.data)) }
  const reasons = witnessIssues(raw, value)
  if (reasons.length) throw Error('拒绝签发: ' + reasons.join('，'))
  await writeFile(options.out, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  console.log('已另存见证 ' + basename(options.out) + '，原件 SHA-256 ' + raw.binding.rawReceiptSha256)
  console.log(notice)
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
const relayIds = ['原作者编号', '改作者编号', '第三人编号']
const relayFields = [...relayIds, '三人均为真人', '第三人断网重开与验证', '第三人复核记录与证据路径']
const anonymousId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/
const placeholder = /^(待填|待定|未填写|N\/A|-|—)$/i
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
    if (!m || (!fields.includes(m[1]) && !ruleChecks.includes(m[1]) && !relayFields.includes(m[1])))
      continue
    if (rows.has(m[1])) duplicates.push(m[1])
    rows.set(m[1], m[2].trim())
  }
  const reasons = []
  for (const field of fields)
    if (!rows.get(field) || placeholder.test(rows.get(field))) reasons.push('缺少字段 ' + field)
  if (duplicates.length) reasons.push('重复字段 ' + duplicates.join('、'))
  const task = rows.get('任务')
  const result = rows.get('最终结果')
  const receiver = rows.get('接收者类型')
  const completed = ['独立完成', '提示后完成'].includes(result)
  const id = rows.get('匿名编号')
  if (id && !anonymousId.test(id)) reasons.push('匿名编号须为字母、数字、下划线或连字符')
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
  // A finished exercise and a real three-person handoff are different claims.
  const relayReasons = []
  const people = relayIds.map((key) => rows.get(key)?.toLowerCase())
  if (task === 'S0 控件' || receiver !== '真人' || rows.get('三人均为真人') !== '是')
    relayReasons.push('缺少真人改作接力')
  if (
    people.some((person) => !person || !anonymousId.test(person) || placeholder.test(person)) ||
    new Set(people).size !== 3 ||
    !people.slice(0, 2).includes(id?.toLowerCase())
  )
    relayReasons.push('须有三个不同的匿名编号，试做者应为原作者或改作者')
  const proof = '第三人复核记录与证据路径'
  if (
    rows.get('第三人断网重开与验证') !== '通过' ||
    !rows.get(proof) ||
    placeholder.test(rows.get(proof)) ||
    missing(proof)
  )
    relayReasons.push('缺少第三人断网复核证据')
  return {
    file,
    id,
    eligible,
    task,
    result,
    receiver,
    prompted: rows.get('是否提示') === '是',
    relayStatus: reasons.length || relayReasons.length ? 'pending' : 'pass',
    relayReasons,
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
  const originals = [],
    claims = [],
    trials = []
  for (const name of names.sort()) {
    const file = join(dir, name)
    if (/^trial-.*\.md$/i.test(name)) trials.push(trialResult(await readFile(file, 'utf8'), name))
    else if (evidenceFile(name)) {
      try {
        const { bytes, value } = await loadJson(file)
        if (value?.format === witnessFormat) claims.push({ file: name, value })
        else originals.push(rawRecord(name, bytes, value))
      } catch (e) {
        // JSON parser errors may quote private data. Report the file and error class only.
        originals.push({ file: name, reasons: ['JSON 无法读取: ' + (e.code ?? e.name)] })
      }
    }
  }
  // A renamed copy of a witness must not bypass the one-witness rule. Never
  // follow a path supplied by a witness, even when reporting an orphan.
  const mobiles = originals.map((raw) =>
    mobileResult(
      raw,
      claims.filter(
        ({ value }) =>
          value.rawReceiptFile === raw.file ||
          (raw.binding && value.rawReceiptSha256 === raw.binding.rawReceiptSha256),
      ),
    ),
  )
  const witnesses = claims.map(({ file, value }) => {
    const raw = mobiles.find((item) => item.file === value.rawReceiptFile)
    return {
      file,
      source: raw?.source,
      status: raw?.status ?? 'incomplete',
      reasons: raw?.reasons ?? ['见证找不到对应的原件 rawReceiptFile'],
    }
  })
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
  const authorStatus = trials.some((trial) => trial.relayStatus === 'pass') ? 'pass' : 'pending'
  const ok = mobileSystems.ios === 'pass' && mobileSystems.android === 'pass' && authorStatus === 'pass'
  return {
    ok,
    mobileSystems,
    authorStatus,
    authorCounts,
    duplicateIds: [...duplicates],
    mobiles,
    witnesses,
    trials,
    notice,
  }
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(`node tools/q5-field-check.mjs [check] [--dir .local/q5] [--json]
node tools/q5-field-check.mjs witness <raw.json> --out <witness.json> --device-model <机型> --os-version <系统及版本> --browser-version <浏览器及版本> --operator <操作人实名> --network <网络> --evidence <证据引用> [--observed-at <ISO-8601>] [--notes <备注>]
node tools/q5-field-check.mjs verify <raw.json> <witness.json> [--json]
${notice}`)
    return
  }
  if (args[0] === 'witness') return issueWitness(args.slice(1))
  if (args[0] === 'verify') {
    const [, rawPath, witnessPath, option] = args
    if (!rawPath || !witnessPath || (option && option !== '--json') || args.length > 4)
      throw Error('用法: node tools/q5-field-check.mjs verify <原件.json> <见证.json> [--json]')
    const result = mobileResult(await readRaw(rawPath), [await loadJson(witnessPath)])
    const ok = result.status === 'pass'
    console.log(
      option
        ? JSON.stringify({ ok, ...result, notice }, null, 2)
        : [result.status, result.file, result.reasons.join('，'), notice].join(' '),
    )
    if (!ok) process.exitCode = 1
    return
  }
  if (args[0] === 'check') args = args.slice(1)
  let dir = '.local/q5',
    json = false,
    seenDir = false
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--json' && !json) json = true
    else if (args[i] === '--dir' && !seenDir && args[i + 1] && !args[i + 1].startsWith('--')) {
      dir = args[++i]
      seenDir = true
    } else throw Error('请运行 node tools/q5-field-check.mjs --help 查看用法')
  }
  const summary = await checkDirectory(dir)
  if (json) console.log(JSON.stringify(summary, null, 2))
  else {
    console.log(
      `iOS Safari: ${summary.mobileSystems.ios}\nAndroid Chrome: ${summary.mobileSystems.android}\n陌生作者: ${summary.authorStatus}（去重 ${summary.authorCounts.distinct} 人，独立 ${summary.authorCounts.independent}，提示后 ${summary.authorCounts.prompted}，未完成或中止 ${summary.authorCounts.unfinished}）`,
    )
    if (summary.duplicateIds.length)
      console.log('重复匿名编号（已去重）: ' + summary.duplicateIds.join(', '))
    for (const item of [...summary.mobiles, ...summary.witnesses, ...summary.trials]) {
      const reasons = [...item.reasons, ...(item.relayReasons ?? [])]
      const note = reasons.length
        ? reasons.join('，')
        : item.result
          ? item.result + '，接收者' + item.receiver
          : item.source
      const status = item.relayStatus ? `练习 ${item.status}，接力 ${item.relayStatus}` : item.status
      console.log(`${status}  ${item.file}  ${note}`)
    }
    console.log(summary.notice)
  }
  if (!summary.ok) process.exitCode = 1
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.argv.slice(2))
  } catch (e) {
    console.error(e instanceof SyntaxError ? 'JSON 无法解析' : e.message)
    process.exitCode = 1
  }
}
