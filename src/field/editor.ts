import { hasLocalBackend } from '../site-url'
import { CircleCheck, History, RefreshCw, Download } from 'lucide'
import {
  bindStackPolicy,
  prepareStackPrompt,
  readStackPolicy,
  stackReceiptSchema,
  type StackReceipt,
} from '../composer/stack-plan'
import { checkStack, stackPlanSchema, type StackPlan, type StackSession } from '../spatial/stacks'
import replay from '../../examples/field/replay.json'
import {
  button,
  el,
  entry,
  present,
  leave,
  facts,
  more,
  modal,
  message,
  siteName,
  download,
  icon,
} from './ui'

export type Source = {
  source: '模型回放' | '本机生成' | '手动修改' | '打开文件'
  prompt?: string
  receipt?: StackReceipt
  ms?: number
  compileMs?: number
  readyMs?: number
  outcome?: string
  edits?: string[]
}
export type Revision = { app: StackSession; origin: Source }
export const replaySource = (): Source => ({
  source: '模型回放',
  prompt: replay.prompt,
  receipt: stackReceiptSchema.parse(replay.receipt),
  ms: replay.elapsedMs,
  outcome: '来自冻结测试的公开开发题',
})
type Options = {
  current: () => Revision
  preview: (app?: StackSession) => void
  commit: (next: Revision) => void
  canEdit: () => boolean
}
const numKeys = ['columns', 'tiers', 'cellLimitT', 'balanceT'] as const
const names = {
  columns: '每排格数',
  tiers: '最高层数',
  cellLimitT: '每垛限重（吨）',
  balanceT: '两排差额上限（吨）',
  site: '作业场地',
  order: '先取在上',
  heavyBelow: '重在下',
  kind: '类型',
}
const bounds = { columns: [2, 5], tiers: [1, 3], cellLimitT: [8, 60], balanceT: [0, 20] }
const clock = () => performance.now()
export function describePlan(plan: StackPlan) {
  return facts([
    ['场地', siteName[plan.site]],
    ['布局', '2 排 × ' + plan.columns + ' 格，最多 ' + plan.tiers + ' 层'],
    ['每垛限重', plan.cellLimitT + ' 吨'],
    ['两排总重差', '≤ ' + plan.balanceT + ' 吨'],
    ['取用次序', plan.order ? '先取的放在上层' : '不限制'],
    ['轻重次序', plan.heavyBelow ? '上层不得重于下层' : '不限制'],
  ])
}

export function createEditor(o: Options) {
  type Transaction = { phase: 'request'; abort: AbortController } | { phase: 'review'; source: Source }
  let active: Transaction | undefined
  const log: Source[] = []
  function cancel() {
    if (active?.phase === 'request') active.abort.abort()
    if (active?.phase === 'review') {
      if (!active.source.outcome) active.source.outcome = '取消预览'
      o.preview()
    }
    active = undefined
  }
  function review(
    origin: Source,
    plan: StackPlan,
    original: Revision,
    warnings: string[] = [],
    begin?: number,
  ) {
    const session = original.app,
      version = session.revision
    const tx: Transaction = { phase: 'review', source: origin }
    active = tx
    const form = el('div', undefined, 'fields')
    const info = el('p')
    const alert = el('p', undefined, 'warn')
    const values = structuredClone(plan)
    const site = el('select'),
      siteField = el('label', names.site, 'wide')
    siteField.append(site)
    for (const [key, value] of Object.entries(siteName)) {
      const opt = el('option', value)
      opt.value = key
      site.append(opt)
    }
    site.value = plan.site
    site.onchange = () => {
      values.site = site.value as StackPlan['site']
      refresh()
    }
    form.append(siteField)
    for (const key of numKeys) {
      const lab = el('label', names[key]),
        v = el('input')
      v.type = 'number'
      v.step = '1'
      v.required = true
      v.min = String(bounds[key][0])
      v.max = String(bounds[key][1])
      v.value = String(values[key])
      v.name = key
      v.oninput = () => {
        values[key] = v.valueAsNumber
        refresh()
      }
      lab.append(v)
      form.append(lab)
    }
    const toggles = el('div', undefined, 'row')
    for (const key of ['order', 'heavyBelow'] as const) {
      const lab = el('label', names[key]),
        v = el('input')
      v.type = 'checkbox'
      v.checked = plan[key]
      v.name = key
      v.onchange = () => {
        values[key] = v.checked
        refresh()
      }
      lab.prepend(v)
      toggles.append(lab)
    }
    let candidate: StackSession | undefined
    const ack = el('label', '已核对场地、数字和两条叠放规则')
    const confirm = el('input')
    confirm.type = 'checkbox'
    confirm.id = 'acceptPlan'
    ack.prepend(confirm)
    const adopt = button(
      '采用这版应用',
      () => {
        if (
          active !== tx ||
          !o.canEdit() ||
          o.current() !== original ||
          session.revision !== version ||
          !candidate ||
          !confirm.checked
        )
          throw Error('预览已失效，请重新核对')
        const next = candidate
        origin.edits = (Object.keys(plan) as (keyof StackPlan)[])
          .filter((k) => plan[k] !== values[k])
          .map((k) => names[k])
        origin.outcome = '已采用'
        active = undefined
        leave()
        o.commit({ app: next, origin })
      },
      'primary',
      CircleCheck,
    )
    adopt.id = 'adoptPlan'
    confirm.onchange = () => {
      adopt.disabled = !candidate || !confirm.checked
    }
    function refresh() {
      confirm.checked = false
      adopt.disabled = true
      candidate = undefined
      const config = stackPlanSchema.safeParse(values)
      if (!config.success) {
        const key = config.error.issues[0].path[0] as (typeof numKeys)[number]
        alert.textContent = names[key] + '的范围是 ' + bounds[key].join('–') + '，请输入整数。'
        alert.hidden = false
        info.textContent = ''
        o.preview()
        return
      }
      const t = clock()
      const { app, returned } = bindStackPolicy(session.spec, config.data)
      candidate = app
      const count = checkStack(app.spec)
      if (origin.compileMs === undefined) origin.compileMs = clock() - t
      info.textContent =
        '沿用 ' +
        app.spec.items.length +
        ' 件货物，' +
        count.pending.length +
        ' 件待装，' +
        count.issues.length +
        ' 项垛内冲突。'
      const problems = [...warnings]
      if (returned.length) problems.push('格位缩减，' + returned.join('、') + ' 回到待装区。')
      if (app.spec.items.length > values.columns * 2 * values.tiers)
        problems.push('全部格位也放不下当前清单。')
      alert.textContent = problems.join(' ')
      alert.hidden = !problems.length
      o.preview(app)
    }
    refresh()
    if (begin !== undefined && candidate) origin.readyMs = clock() - begin
    const use = origin.receipt?.usage
    const source = el(
      'small',
      use
        ? '本机模型 · ' +
            use.input +
            ' 入 / ' +
            use.output +
            ' 出 tokens · ' +
            (origin.ms! / 1000).toFixed(2) +
            ' 秒'
        : '改字段、编译和重新预览都在本机执行，无需模型。',
    )
    const rows: HTMLElement[] = [source]
    if (origin.prompt) rows.push(el('p', origin.prompt, 'text'))
    rows.push(form, toggles, info, alert, ack, adopt)
    if (origin.receipt) rows.push(more('原始模型回执', origin.receipt))
    present('预览装载应用', rows, { close: cancel })
  }
  function adjust() {
    if (active || !o.canEdit()) return
    const source: Source = { source: '手动修改' }
    log.unshift(source)
    review(source, o.current().app.spec.plan, o.current())
  }
  async function request(input: string) {
    if (active || !o.canEdit()) return
    if (!input.trim()) throw Error('请先描述场地、格数、层数和装载规则')
    const prompt = prepareStackPrompt(input)
    if (!hasLocalBackend()) {
      present('打开本机模型', [
        el(
          'p',
          '单文件应用保留全部试排和核验功能。实时生成需要在支持系统模型的 Mac 上，从 Forma SDK 运行 node start.mjs 后打开配载工作台。',
        ),
        button(
          '手动设置规则',
          () => {
            leave()
            adjust()
          },
          'primary',
        ),
      ])
      return
    }
    const original = o.current(),
      version = original.app.revision
    const tx: Transaction = { phase: 'request', abort: new AbortController() }
    const origin: Source = { source: '本机生成', prompt: input }
    log.unshift(origin)
    active = tx
    const t = clock()
    const abort = () => {
      origin.outcome = '已取消，未采用'
      origin.ms = clock() - t
      cancel()
    }
    present(
      '正在本机生成',
      [
        el('p', input, 'text'),
        el('p', '只发送这段需求。货物清单、当前布局和评分答案都不会发给模型。'),
        button('停止生成', leave),
      ],
      { close: abort },
    )
    try {
      const res = await fetch('/api/models/author', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'stack', prompt }),
        signal: tx.abort.signal,
      })
      const body = await res.json()
      if (active !== tx) return
      origin.ms = clock() - t
      if (!res.ok) throw Error(typeof body?.error === 'string' ? body.error : '模型没有返回完整草案')
      const receipt = stackReceiptSchema.parse(body)
      origin.receipt = receipt
      const result = readStackPolicy(input, receipt.stack)
      if (original !== o.current() || version !== original.app.revision)
        throw Error('工作区已经变化，请重新生成')
      if (result.decision !== 'apply') {
        origin.outcome = result.decision === 'reject' ? '已拒绝外部操作' : '待澄清'
        active = undefined
        const fields = result.decision === 'clarify' && result.fields
        const actions: HTMLElement[] = []
        if (fields) {
          const repair = button(
            '本地核对并修正',
            () => {
              if (
                active ||
                !o.canEdit() ||
                o.current() !== original ||
                original.app.revision !== version
              )
                throw Error('工作区已经变化，请重新核对。')
              review(origin, fields, original, ['原草案的数值超出范围，请逐项核对。无需再次请求模型。'])
            },
            'primary',
          )
          repair.id = 'repairPlan'
          actions.push(repair)
        }
        present(origin.outcome, [
          el('p', result.reason),
          el(
            'small',
            '保留原有应用。此次使用 ' +
              receipt.usage.input +
              ' 入 / ' +
              receipt.usage.output +
              ' 出 tokens。',
          ),
          more('原始模型回执', receipt),
          ...actions,
          button('返回编辑', leave, fields ? '' : 'primary'),
        ])
        return
      }
      review(origin, result.plan, original, result.warnings, t)
    } catch (e) {
      if (active !== tx) return
      active = undefined
      origin.ms = clock() - t
      origin.outcome = '未生成'
      present('本次没有生成应用', [
        el('p', message(e), 'warn'),
        el('p', '现有布局未改动。可以手动改规则或打开已保存的模型回放。'),
        button('手动改规则', () => {
          leave()
          adjust()
        }),
        button('关闭并保留需求', leave, 'primary'),
      ])
    }
  }
  function history(current: Source) {
    const rows: HTMLElement[] = []
    const sources = [
      ...new Set(
        [current, ...log, replaySource()].filter(
          (e, i) => i === 0 || e.source !== '模型回放' || current.source !== '模型回放',
        ),
      ),
    ]
    const actual = log.filter((l) => l.source === '本机生成')
    const input = actual.reduce((n, a) => n + (a.receipt?.usage.input ?? 0), 0)
    const output = actual.reduce((n, a) => n + (a.receipt?.usage.output ?? 0), 0)
    rows.push(
      facts([
        ['本次打开后请求', actual.length],
        ['已知输入 / 输出', input + ' / ' + output + ' tokens'],
        ['无用量回执', actual.filter((a) => !a.receipt).length],
      ]),
    )
    rows.push(
      el(
        'p',
        '模型只填写场地和约束。库存、几何、动作、试算、撤销与导出由框架执行。搬箱和计时对照不请求模型。',
      ),
    )
    for (const source of sources.slice(0, 12)) {
      const receipt = source.receipt
      const block = el('details')
      block.open = source === current
      const label = el(
        'summary',
        source.source + ' · ' + (source.outcome ?? '预览') + (source === current ? ' · 当前' : ''),
      )
      label.prepend(icon(History, 15), ' ')
      block.append(label)
      if (source.prompt) block.append(el('p', source.prompt, 'text'))
      const metrics: [string, string][] = []
      if (receipt) {
        metrics.push([
          source.source === '模型回放' ? '原次生成输入 / 输出' : '输入 / 输出',
          receipt.usage.input + ' / ' + receipt.usage.output + ' tokens',
        ])
        metrics.push([
          '回执规则大小',
          new TextEncoder().encode(JSON.stringify(receipt.stack)).length + ' 字节',
        ])
      }
      if (source.ms !== undefined) metrics.push(['本机推理与传输', Math.round(source.ms) + ' ms'])
      if (source.compileMs !== undefined)
        metrics.push(['框架编译与检查', source.compileMs.toFixed(2) + ' ms'])
      if (source.readyMs !== undefined)
        metrics.push(['提交至预览准备完毕', Math.round(source.readyMs) + ' ms'])
      if (source.edits?.length) metrics.push(['确认前本地修改', source.edits.join('、')])
      if (source.source === '模型回放') metrics.push(['这次回放', '0 tokens'])
      if (metrics.length) block.append(facts(metrics))
      if (receipt) block.append(more('结构化原始输出', receipt.stack))
      rows.push(block)
    }
    rows.push(
      entry(
        '导出本次生成记录',
        '包含你的需求和已知用量，只写入你选择的文件。',
        () =>
          download('forma-generation.json', {
            format: 'forma.generation/1',
            history: log,
            initial: replaySource(),
          }),
        Download,
      ),
    )
    rows.push(button('回到工作台', leave, 'primary', RefreshCw))
    present('生成记录', rows)
  }
  return {
    adjust,
    request,
    history,
    get busy() {
      return !!active
    },
    cancel() {
      if (modal.open && active) leave()
    },
  }
}
