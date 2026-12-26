import { hasLocalBackend } from '../site-url'
import { measureRule } from '../composer/measure-rule'
import { el, button, byId, close, sheet, model, report, type Receipt } from '../studio/controls'
import { previewLaw } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import { amountText } from './layout'
import { measureOf, readHabitat } from '../composer/habitat'
import { plugins } from '../plugins/catalog'
import { planWithModel } from '../plugins/plan'

const duration = (ms: number) => ms.toFixed(2) + ' ms'
type LawReceipt = Omit<Receipt, 'source' | 'usage'> & {
  source: Receipt['source'] | '远程模型'
  usage?: { input: number; output: number; cached?: number }
}
const example = '月结余超过 3000 时，窗外雨停天晴，院里柿子树多结一颗果子'

/** Only this dialog owns its outstanding turn. Closing the dialog aborts it.
 * Keep usage even for rejected responses. Unknown usage must never look free. */
export function createLawDialog(refresh: () => void) {
  const dialog = byId<HTMLDialogElement>('sheet')
  const bill = { input: 0, output: 0, unknown: 0, calls: 0 }
  let last:
    Pick<LawReceipt, 'source' | 'elapsed' | 'usage' | 'modelMs' | 'compileMs' | 'outcome'> | undefined
  function account(r: LawReceipt) {
    if (r.source === '本机模型' || r.source === '远程模型') {
      bill.calls++
      if (r.usage) {
        bill.input += r.usage.input
        bill.output += r.usage.output
      } else bill.unknown++
    }
    last = {
      source: r.source,
      elapsed: r.elapsed,
      usage: r.usage,
      modelMs: r.modelMs,
      compileMs: r.compileMs,
      outcome: r.outcome,
    }
    byId('cost').textContent =
      '本页已知输入 ' +
      bill.input +
      ' / 输出 ' +
      bill.output +
      ' token' +
      (bill.unknown ? '，另有 ' + bill.unknown + ' 次未收到用量' : '')
    byId('timing').textContent = '上次' + r.source + ' ' + duration(r.elapsed) + '，' + r.outcome
  }
  byId('cost').textContent = '本页输入 0 / 输出 0 token'
  function open(owner: StudioSession, guided = false) {
    const prompt = el('textarea'),
      choice = el('select'),
      proof = el('div'),
      settingsFields = el('div', undefined, 'model-settings'),
      actions = el('div', undefined, 'row')
    prompt.id = 'prompt'
    prompt.maxLength = 500
    prompt.rows = 3
    const view = readHabitat(owner.current)
    const labels = measureOf(view.spec)
    prompt.value = view.spec.meta.measure
      ? labels.amount + '超过' + view.facts.budget + '时，桌面起雾'
      : example
    prompt.setAttribute('aria-label', '环境规则')
    choice.id = 'channel'
    choice.setAttribute('aria-label', '生成方式')
    const available = plugins.models
      .list()
      .filter(
        (entry) =>
          entry.mode === 'offline' ||
          (!guided &&
            !document.getElementById('portable') &&
            (entry.mode !== 'device' ||
              (hasLocalBackend() &&
                ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)))),
      )
    for (const entry of available) choice.add(new Option(entry.title, entry.id))
    if (available.some((entry) => entry.id === 'rules')) choice.value = 'rules'
    else choice.selectedIndex = -1
    const fields = new Map<string, HTMLInputElement>()
    const updateSettings = () => {
      fields.clear()
      settingsFields.replaceChildren()
      const selected = available.find((entry) => entry.id === choice.value)
      for (const setting of selected?.settings ?? []) {
        const label = el('label', setting.title)
        const input = el('input')
        input.type = setting.secret ? 'password' : 'text'
        input.autocomplete = 'off'
        if (setting.placeholder) input.placeholder = setting.placeholder
        label.append(input)
        fields.set(setting.key, input)
        settingsFields.append(label)
      }
    }
    choice.addEventListener('change', updateSettings)
    updateSettings()
    const cancel = () => {
      if (!dialog.open) {
        for (const input of fields.values()) input.value = ''
        settingsFields.replaceChildren()
        fields.clear()
      }
      if (owner.status !== 'idle') {
        owner.cancel()
        refresh()
      }
    }
    dialog.addEventListener('close', cancel, { once: true })
    const prepare = button(
      '验算并预览',
      async () => {
        if (owner.status !== 'idle') return
        const request = prompt.value.trim().replace(/[\r\n]+/g, ' ')
        if (!request) throw Error('请先写下规则')
        const selected = available.find((entry) => entry.id === choice.value)
        if (!selected) throw Error('请选择可用的生成方式')
        const receipt: LawReceipt = {
          source:
            selected.mode === 'offline'
              ? '本地规则'
              : selected.mode === 'device'
                ? '本机模型'
                : '远程模型',
          request,
          elapsed: 0,
          outcome: '未采纳',
        }
        const turn = owner.begin(),
          start = performance.now()
        prompt.readOnly = choice.disabled = prepare.disabled = true
        byId('panel').querySelector('[role=alert]')?.remove()
        proof.textContent = selected.mode === 'offline' ? '正在校验规则…' : '模型正在解析规则…'
        try {
          const settings = Object.fromEntries([...fields].map(([key, input]) => [key, input.value]))
          const raw = await planWithModel(
            selected.id,
            measureRule(request, view.spec.meta.measure),
            turn.signal,
            {
              settings,
              usage: (value) => {
                receipt.usage = value
              },
              device: async (text, signal) => {
                const deviceReceipt: Receipt = {
                  source: '本机模型',
                  request,
                  elapsed: 0,
                  outcome: '未采纳',
                }
                try {
                  return await model(text, 'environment', signal, deviceReceipt)
                } finally {
                  if (!signal.aborted) {
                    receipt.usage = deviceReceipt.usage
                    receipt.modelMs = deviceReceipt.modelMs
                  }
                }
              },
            },
          )
          if (!owner.awaiting(turn)) return
          const compile = performance.now()
          const law = previewLaw(owner, turn, request, raw)
          receipt.compileMs = performance.now() - compile
          receipt.elapsed = performance.now() - start
          receipt.outcome = '3 组验算通过'
          const formula = el(
            'code',
            law.tool.when +
              ' → ' +
              law.bindings
                .map((b) => b.target + (b.operation === 'add' ? ' += ' : ' = ') + b.value)
                .join(', '),
          )
          const cases = el('div', undefined, 'cases')
          for (const c of law.checks) {
            const input = c.facts[law.slot.metric]
            const row = el('div')
            row.append(
              el('strong', law.slot.metric === 'pending' ? input + ' 项' : amountText(view, input)),
              el('span', c.observed ? '触发' : '不触发'),
            )
            cases.append(row)
          }
          const usage = receipt.usage
          proof.replaceChildren(
            formula,
            el('h3', receipt.outcome),
            cases,
            el(
              'p',
              (usage
                ? '输入 ' + usage.input + ' / 输出 ' + usage.output + ' token'
                : selected.mode === 'offline'
                  ? '离线规则，0 token'
                  : '模型用量未知') +
                '，用时 ' +
                duration(receipt.elapsed),
            ),
          )
          const accept = button(
            '采纳规则',
            () => {
              owner.adopt(law.approval)
              close()
              refresh()
            },
            undefined,
            'primary',
          )
          accept.id = 'accept-law'
          actions.replaceChildren(
            button('返回修改', () => {
              cancel()
              proof.replaceChildren()
              prompt.readOnly = choice.disabled = prepare.disabled = false
              actions.replaceChildren(choice, prepare)
              prompt.focus()
            }),
            accept,
          )
          refresh()
          accept.focus()
        } catch (e) {
          // A verifier rejection closes its own turn too. Only dismissals
          // and superseding turns may suppress the error and the retry UI.
          if (!dialog.open || !prompt.isConnected || (turn.signal.aborted && owner.status !== 'idle'))
            return
          owner.cancel(turn)
          proof.replaceChildren()
          prompt.readOnly = choice.disabled = prepare.disabled = false
          receipt.outcome = '未通过'
          report(e)
        } finally {
          if (!receipt.elapsed) receipt.elapsed = performance.now() - start
          if (turn.signal.aborted && receipt.outcome === '未采纳') receipt.outcome = '已取消'
          account(receipt)
        }
      },
      undefined,
      'primary',
    )
    prepare.id = 'test-law'
    proof.id = 'proof'
    proof.setAttribute('aria-live', 'polite')
    actions.append(choice, prepare)
    // During a tour the stage must still accept the first takeover gesture.
    if (guided) dialog.show()
    sheet(
      '立规矩',
      el('p', '写下触发条件和窗外、桌面的变化。先试算，采纳后生效。'),
      prompt,
      settingsFields,
      proof,
      actions,
    )
  }
  return { open, diagnostics: () => ({ bill: { ...bill }, last }) }
}
