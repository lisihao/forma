import { el, button, byId, close, sheet, model, report, type Receipt } from '../studio/controls'
import { previewLaw } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import { amountText } from './layout'
import { measureOf, readHabitat } from '../composer/habitat'

const duration = (ms: number) => ms.toFixed(2) + ' ms'
const channels = ['离线规则', 'Apple 本机模型'] as const
const example = '月结余超过 3000 时，窗外雨停天晴，院里柿子树多结一颗果子'

/** Only this dialog owns its outstanding turn. Closing the dialog aborts it.
 * Keep usage even for rejected responses. Unknown usage must never look free. */
export function createLawDialog(refresh: () => void) {
  const dialog = byId<HTMLDialogElement>('sheet')
  const bill = { input: 0, output: 0, unknown: 0, calls: 0 }
  let last:
    Pick<Receipt, 'source' | 'elapsed' | 'usage' | 'modelMs' | 'compileMs' | 'outcome'> | undefined
  function account(r: Receipt) {
    if (r.source === '本机模型') {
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
    choice.add(new Option(channels[0], 'rules'))
    if (
      !guided &&
      !document.getElementById('portable') &&
      location.protocol !== 'file:' &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
    )
      choice.add(new Option(channels[1], 'device'))
    const cancel = () => {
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
        const device = choice.value === 'device'
        const receipt: Receipt = {
          source: device ? '本机模型' : '本地规则',
          request,
          elapsed: 0,
          outcome: '未采纳',
        }
        const turn = owner.begin(),
          start = performance.now()
        prompt.readOnly = choice.disabled = prepare.disabled = true
        byId('panel').querySelector('[role=alert]')?.remove()
        proof.textContent = device ? 'Apple 本机模型正在解析规则…' : '正在校验规则…'
        try {
          const raw = device ? await model(request, 'environment', turn.signal, receipt) : undefined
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
                : '离线规则，0 token') +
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
          if (turn.signal.aborted) return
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
      proof,
      actions,
    )
  }
  return { open, diagnostics: () => ({ bill: { ...bill }, last }) }
}
