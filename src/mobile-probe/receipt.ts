export const scenes = {
  'co-built-home': '共建家',
  'project-island': '我的项目之岛',
  'golden-meadow': '黄金草坡',
  'living-mechanics': '活体工坊',
}
export type Scene = keyof typeof scenes
export const ids = Object.keys(scenes) as Scene[]
export const sources = {
  unknown: '未声明',
  desktop: '桌面浏览器',
  emulated: '桌面触控模拟',
  ios: 'iOS 真机自报',
  android: '安卓真机自报',
}
export type Source = keyof typeof sources
export type Mode = 'wheel' | 'drag'

const round = (n: number) => Math.round(n * 100) / 100
// Nearest rank on the individual samples, not reciprocals of interval percentiles.
function percentiles(values: number[]) {
  values.sort((a, b) => a - b)
  const at = (p: number) => round(values[Math.ceil(values.length * p) - 1])
  return values.length ? { p50: at(0.5), p95: at(0.95) } : null
}

export function cadence(timestamps: number[]) {
  const intervals: number[] = []
  for (let i = 1; i < timestamps.length; i++) {
    const delta = timestamps[i] - timestamps[i - 1]
    if (Number.isFinite(delta) && delta > 0) intervals.push(delta)
  }
  return {
    samples: intervals.length,
    fps: percentiles(intervals.map((ms) => 1000 / ms)),
    intervalMs: percentiles(intervals),
  }
}

// Retain the original 12 s observation and collect more real frames only if
// needed. A slow renderer remains slow in both the first and extended result.
export function continueWheelSampling(elapsedMs: number, stamps: number, renderedFrames: number) {
  return elapsedMs < 1600 || (elapsedMs < 30_000 && (stamps < 8 || renderedFrames < 6))
}

export function wheelWindow(
  elapsedMs: number,
  events: number,
  renderedFrames: number,
  stamps: number[],
) {
  return { durationMs: Math.round(elapsedMs), events, renderedFrames, ...cadence(stamps) }
}

export function device() {
  const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean } }
  return {
    userAgent: nav.userAgent,
    platform: nav.platform,
    mobileHint: nav.userAgentData?.mobile ?? null,
    automated: nav.webdriver === true,
    maxTouchPoints: nav.maxTouchPoints,
    language: nav.language,
    hardwareConcurrency: nav.hardwareConcurrency ?? null,
    deviceMemoryGiB: nav.deviceMemory ?? null,
    screen: {
      width: screen.width,
      height: screen.height,
      orientation: screen.orientation ? screen.orientation.type : null,
    },
    secureContext: window.isSecureContext,
  }
}

export function viewport(w: Window) {
  const { innerWidth, innerHeight, devicePixelRatio, document: doc, visualViewport: v } = w
  const scrollWidth = Math.max(doc.documentElement.scrollWidth, doc.body.scrollWidth)
  return {
    innerWidth,
    innerHeight,
    devicePixelRatio,
    scrollWidth,
    overflow: scrollWidth > innerWidth,
    visual: v ? { width: round(v.width), height: round(v.height), scale: v.scale } : null,
  }
}

export function targets(w: Window) {
  const doc = w.document
  const small = [],
    obscured = []
  let total = 0
  const selector = 'button, a[href], input, select, textarea, summary, [role="button"]'
  for (const [i, el] of doc.querySelectorAll<HTMLElement>(selector).entries()) {
    if (el.matches(':disabled,[aria-disabled="true"]') || el.closest('[hidden],[inert]')) continue
    const { x, y, right, bottom } = el.getBoundingClientRect()
    const left = Math.max(0, x),
      top = Math.max(0, y)
    const width = Math.min(right, w.innerWidth) - left,
      height = Math.min(bottom, w.innerHeight) - top
    if (width <= 0 || height <= 0 || w.getComputedStyle(el).visibility !== 'visible') continue
    // No label text or user data in the receipt. Indices follow the selector above.
    const id = el.id ? '#' + el.id : el.localName + '[' + i + ']'
    const hit = doc.elementFromPoint(left + width / 2, top + height / 2)
    if (!hit || !el.contains(hit)) {
      obscured.push(id)
      continue
    }
    total++
    if (width < 44 || height < 44) small.push({ id, width: round(width), height: round(height) })
  }
  return { minCssPx: 44, total, small, obscured }
}

export type Measurement = {
  scene: Scene
  started: string
  source: Source
  mode: Mode
  hostViewport: ReturnType<typeof viewport>
  entryScript?: string
  outcome: 'measured' | 'error' | 'cancelled'
  error?: string
  viewport?: ReturnType<typeof viewport>
  rendererDpr?: number
  webgl: {
    available: boolean | null
    extensions: string[] | null
    lostEvents: number
    restoredEvents: number
    contextLost: boolean | null
  }
  targets?: ReturnType<typeof targets>
  interaction?: ReturnType<typeof cadence> & {
    input: string
    events: number
    durationMs: number
    renderedFrames: number
    initialWindow?: ReturnType<typeof wheelWindow>
  }
  idle?: {
    durationMs: number
    settled: boolean
    requests: number
    callbacks: number
    renderedFrames: number
    zeroRaf: boolean
  }
}

export function issues(m: Measurement) {
  if (m.outcome !== 'measured') return [m.error || m.outcome]
  const warnings = []
  if (m.viewport?.overflow) warnings.push('横向溢出')
  if (!m.webgl.available || m.webgl.contextLost || m.webgl.lostEvents) warnings.push('WebGL2 异常')
  if (!m.idle?.zeroRaf) warnings.push('静止未达标')
  if (!m.targets?.total) warnings.push('未测到可点击控件')
  if (m.targets?.small.length) warnings.push('有小热区')
  if (!m.interaction || m.interaction.samples < 5 || m.interaction.renderedFrames < 6)
    warnings.push('帧样本不足')
  if ((m.source === 'ios' || m.source === 'android') && m.interaction?.input !== 'touch')
    warnings.push('未采到直接触控')
  return warnings
}

export type Results = Partial<Record<Scene, Measurement>>
export function receipt(results: Results) {
  const rows = ids.map((id) => results[id]).filter((row): row is Measurement => !!row)
  return {
    format: 'forma.mobile-probe/1',
    notice:
      '桌面 Chrome 触控模拟 ≠ 实体手机实测。设备来源由操作人声明，UA 和触控事件不能独立证明真机。自动缩放是脚本输入。',
    physicalDeviceVerified: false,
    exported: new Date().toISOString(),
    device: device(),
    measured: rows.filter((row) => row.outcome === 'measured').length,
    missing: ids.filter((id) => !results[id]),
    scenes: rows.map((row) => ({ ...row, declared: sources[row.source], issues: issues(row) })),
  }
}

export type Report = ReturnType<typeof receipt>
const pair = (p?: { p50: number; p95: number } | null) =>
  p ? p.p50.toFixed(1) + ' / ' + p.p95.toFixed(1) : '—'
export function values(m?: Measurement) {
  const v = m?.viewport,
    gl = m?.webgl,
    idle = m?.idle,
    targets = m?.targets
  return [
    v ? v.innerWidth + ' × ' + v.innerHeight + (v.overflow ? ' 溢出' : ' 正常') : '—',
    gl?.lostEvents || gl?.contextLost
      ? '丢失'
      : gl?.available == null
        ? '—'
        : gl.available
          ? '可用'
          : '不可用',
    pair(m?.interaction?.fps),
    idle ? String(idle.requests) + (idle.zeroRaf ? '' : ' 异常') : '—',
    targets ? targets.small.length + ' / ' + targets.total : '—',
  ]
}

export function markdown(report: Report) {
  const { device: d } = report
  const lines = [
    '# Forma 手机自检回执',
    '',
    report.notice,
    '',
    report.exported +
      '，已测 ' +
      report.measured +
      ' / ' +
      ids.length +
      '，未测 ' +
      (report.missing.join('、') || '无'),
    '',
    '    ' + d.userAgent.replace(/[\r\n]/g, ' '),
    '',
    '平台 ' +
      d.platform +
      '，触点上限 ' +
      d.maxTouchPoints +
      '，屏幕 ' +
      d.screen.width +
      ' × ' +
      d.screen.height +
      '，自动化 ' +
      (d.automated ? '是' : '未报告') +
      '，物理设备未经程序认证。',
    '',
    '| 入口 | 设备自报 | 输入 | 视口 | WebGL2 | FPS p50 / p95 | 帧间隔 ms p50 / p95 | 静止请求 | 小热区 / 总数 | 结果 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ]
  for (const m of report.scenes) {
    const [view, gl, fps, idle, target] = values(m)
    lines.push(
      '| ' +
        [
          '#' + m.scene,
          m.declared,
          m.interaction?.input ?? m.mode,
          view,
          gl,
          fps,
          pair(m.interaction?.intervalMs),
          idle,
          target,
          m.outcome + ' ' + m.issues.join('、'),
        ]
          .map((s) => s.replace(/[|\r\n]/g, ' '))
          .join(' | ') +
        ' |',
    )
  }
  for (const m of report.scenes) {
    const { viewport: v, webgl: gl, targets: t, interaction: i, idle } = m
    lines.push('', '## ' + scenes[m.scene], '', m.started, '')
    if (v)
      lines.push(
        '- 内容宽 ' +
          v.scrollWidth +
          ' CSS px，设备 DPR ' +
          v.devicePixelRatio +
          '，渲染 DPR ' +
          (m.rendererDpr ?? '未测'),
      )
    if (i)
      lines.push(
        '- 交互 ' +
          i.durationMs +
          ' ms，输入 ' +
          i.events +
          ' 次，' +
          i.samples +
          ' 个间隔，渲染 ' +
          i.renderedFrames +
          ' 帧',
      )
    if (i?.initialWindow)
      lines.push(
        '- 原始窗口 ' +
          i.initialWindow.durationMs +
          ' ms，' +
          i.initialWindow.samples +
          ' 个间隔，渲染 ' +
          i.initialWindow.renderedFrames +
          ' 帧，FPS P50 ' +
          (i.initialWindow.fps?.p50 ?? '未测') +
          '；其后继续采样',
      )
    if (idle)
      lines.push(
        '- 静止 ' +
          idle.durationMs +
          ' ms，回调 ' +
          idle.callbacks +
          ' 次，渲染 ' +
          idle.renderedFrames +
          ' 帧，' +
          (idle.zeroRaf ? '达到 0 rAF' : '未达到 0 rAF'),
      )
    if (t)
      lines.push(
        '- 小于 44 CSS px 的控件　' +
          (t.small.map((s) => s.id + ' ' + s.width + ' × ' + s.height).join('、') || '无'),
      )
    lines.push('- 上下文丢失 ' + gl.lostEvents + ' 次，恢复 ' + gl.restoredEvents + ' 次')
    if (gl.extensions) lines.push('- WebGL2 扩展　' + (gl.extensions.join('、') || '无'))
  }
  return lines.join('\n') + '\n'
}
