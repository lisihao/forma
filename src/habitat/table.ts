import { Plus, Trash2, Upload } from 'lucide'
import { btn, button, byId, close, el, report, sheet } from '../studio/controls'
import { parseTaskTable } from '../composer/habitat-table'
import { changeTask, editHabitat, includeEntry, replaceLedger } from '../composer/habitat-session'
import { widgetOnly, measureOf, type HabitatSpec, type HabitatView } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import { amountText } from './layout'

type Kind = 'ledger' | 'tasks'
const label = { ledger: '账目', tasks: '待办' }
const example = {
  ledger: '名称,金额,类别,计入\n车票,128.50,出行,是',
  tasks: '名称,紧急度,标签,完成\n整理相册,2,家庭|影像,否',
}
type Edit = (s: HabitatSpec) => void
const uniqueId = (rows: { id: string }[]) => {
  let i = 1
  while (rows.some((row) => row.id === 'item' + i)) i++
  return 'item' + i
}

/** Keep controls mounted across edits so a change on blur never eats the next click. */
export function createTable(session: () => StudioSession, refresh: () => void) {
  const rows = byId('rows'),
    summary = byId('summary')
  const edit = (op: Edit) => {
    editHabitat(session(), op)
    refresh()
  }
  function importTable() {
    const owner = session(),
      revision = owner.revision
    const data = el('textarea'),
      kind = el('select'),
      file = el('input')
    kind.setAttribute('aria-label', '导入内容')
    for (const key of ['ledger', 'tasks'] as const) kind.add(new Option(label[key], key))
    const update = () => {
      data.placeholder = example[kind.value as Kind]
    }
    kind.onchange = update
    update()
    data.rows = 6
    data.maxLength = 200000
    data.setAttribute('aria-label', '粘贴 CSV 或表格')
    file.type = 'file'
    file.accept = '.csv,.tsv,.txt,text/csv,text/tab-separated-values'
    file.hidden = true
    file.onchange = async () => {
      const input = file.files?.[0]
      if (!input) return
      file.value = ''
      const before = data.value
      try {
        if (input.size > 200000) throw Error('表格不能超过 200 KB')
        const text = new TextDecoder('utf-8', { fatal: true }).decode(await input.arrayBuffer())
        if (data.isConnected && data.value === before) data.value = text
      } catch (e) {
        if (data.isConnected) report(e)
      }
    }
    const actions = el('div', undefined, 'row')
    actions.append(
      kind,
      button('读取文件', () => file.click(), Upload),
      file,
    )
    sheet(
      '导入 CSV 或粘贴表格',
      actions,
      el('p', '支持逗号和制表符分列。导入将替换所选表格，可撤销。'),
      data,
      button(
        '替换表格',
        () => {
          if (owner !== session() || owner.revision !== revision) throw Error('应用已更改，请重新导入')
          if (kind.value === 'ledger') {
            replaceLedger(owner, data.value)
            refresh()
          } else {
            const tasks = parseTaskTable(data.value)
            edit((d) => {
              d.tasks = tasks
            })
          }
          close()
        },
        undefined,
        'primary',
      ),
    )
    data.focus()
  }
  btn('import').onclick = importTable
  let signature = ''
  const sync: ((v: HabitatView) => void)[] = []
  function field(
    parent: HTMLElement,
    name: string,
    type: string,
    get: (v: HabitatView) => string | number | boolean,
    commit: (val: string, checked: boolean) => void,
  ) {
    const control = type === 'urgency' ? el('select') : el('input')
    control.setAttribute('aria-label', name)
    if (control instanceof HTMLSelectElement) {
      for (const [i, t] of ['一般', '重要', '紧急'].entries()) control.add(new Option(t, String(i + 1)))
    } else {
      control.type = type
      if (type === 'number') {
        control.min = '0'
        control.step = '0.01'
        control.max = '9999999'
        control.inputMode = 'decimal'
      }
    }
    control.onchange = () => {
      try {
        if (type === 'number' && !control.value.trim()) throw Error('请填写金额')
        commit(control.value.trim(), control instanceof HTMLInputElement && control.checked)
      } catch (e) {
        refresh()
        report(e)
      }
    }
    control.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing) control.blur()
    }
    sync.push((v) => {
      const value = get(v)
      if (control instanceof HTMLInputElement && type === 'checkbox') control.checked = Boolean(value)
      else if (control.value !== String(value)) control.value = String(value)
    })
    parent.append(control)
  }
  function build(v: HabitatView) {
    rows.replaceChildren()
    summary.replaceChildren()
    sync.length = 0
    const labels = measureOf(v.spec)
    if (!labels.income) {
      const cell = el('div', '已计入条目'),
        count = el('strong')
      cell.append(count)
      sync.push((x) => {
        count.textContent = x.ledger.filter((r) => r.included).length + ' / ' + x.ledger.length
      })
      summary.append(cell)
    }
    for (const [key, name] of [
      ['monthlyIncome', labels.income],
      ['budget', labels.budget],
    ] as const) {
      if (!name) continue
      const cell = el('label', name + ' (' + labels.unit + ')')
      field(
        cell,
        name,
        'number',
        (x) => (key === 'monthlyIncome' ? x.facts.income : x.facts.budget),
        (val) =>
          edit((d) => {
            if (key === 'monthlyIncome' && d.meta.measure) d.meta.measure.reference = Number(val)
            else d.meta[key] = Number(val)
          }),
      )
      summary.append(cell)
    }
    for (const [key, name] of [
      ['spent', '已计入'],
      ['surplus', labels.surplus],
    ] as const) {
      const cell = el('div', name),
        amount = el('strong')
      sync.push((x) => {
        amount.textContent = amountText(x, x.facts[key])
      })
      cell.append(amount)
      summary.append(cell)
    }
    for (const kind of ['ledger', 'tasks'] as const) {
      const ledger = kind === 'ledger',
        name = ledger ? (v.spec.meta.measure ? labels.amount : label.ledger) : labels.tasks
      const section = el('section'),
        top = el('div', undefined, 'row heading')
      top.append(
        el('h3', name),
        button(
          '添加' + name,
          () => {
            const id = uniqueId(v[kind])
            edit((d) => {
              if (ledger)
                d.ledger.push({
                  id,
                  name: v.spec.meta.measure ? '新条目' : '新账目',
                  amount: 0,
                  category: '其他',
                  included: true,
                })
              else
                d.tasks.push({
                  id,
                  name: '新待办',
                  urgency: 2,
                  done: false,
                  tags: [],
                  ...(d.board ? { project: d.board.cups[0] } : {}),
                })
            })
            const input = document.querySelector<HTMLInputElement>(
              '#' + kind + '-table tr:last-child td:nth-child(2) input',
            )
            input?.focus()
            input?.select()
          },
          Plus,
        ),
      )
      const table = el('table')
      table.setAttribute('aria-label', name)
      table.id = kind + '-table'
      const head = table.createTHead().insertRow(),
        body = table.createTBody()
      for (const title of ledger
        ? [
            '计入',
            '名称',
            '类别',
            (v.spec.meta.measure ? '数值' : '金额') + ' (' + labels.unit + ')',
            '',
          ]
        : ['完成', '名称', v.projects ? '所属项目' : '标签 (用 | 分隔)', '紧急度', ''])
        head.append(el('th', title))
      v[kind].forEach(({ id }, i) => {
        const tr = body.insertRow()
        tr.dataset.id = id
        const desc = name + (i + 1)
        const act = (fn: () => void) => {
          fn()
          refresh()
        }
        field(
          tr.insertCell(),
          (ledger ? '计入' : '完成') + desc,
          'checkbox',
          (x) => (ledger ? x.ledger[i].included : x.tasks[i].done),
          (_, on) =>
            act(() => (ledger ? includeEntry(session(), id, on) : changeTask(session(), id, on))),
        )
        field(
          tr.insertCell(),
          desc + '名称',
          'text',
          (x) => x[kind][i].name,
          (val) =>
            edit((d) => {
              d[kind][i].name = val
            }),
        )
        if (ledger) {
          field(
            tr.insertCell(),
            desc + '类别',
            'text',
            (x) => x.ledger[i].category,
            (val) =>
              edit((d) => {
                d.ledger[i].category = val
              }),
          )
          field(
            tr.insertCell(),
            desc + (v.spec.meta.measure ? '数值' : '金额'),
            'number',
            (x) => x.ledger[i].amount,
            (val) =>
              edit((d) => {
                d.ledger[i].amount = Number(val)
              }),
          )
        } else {
          if (v.projects) {
            const project = el('select')
            project.setAttribute('aria-label', desc + '所属项目')
            for (const item of v.projects) project.add(new Option(item.title, item.id))
            project.onchange = () => {
              try {
                edit((d) => {
                  d.tasks[i].project = project.value
                })
              } catch (e) {
                refresh()
                report(e)
              }
            }
            tr.insertCell().append(project)
            sync.push((x) => {
              project.value = x.tasks[i].project ?? ''
            })
          } else
            field(
              tr.insertCell(),
              desc + '标签',
              'text',
              (x) => x.tasks[i].tags.join(' | '),
              (val) =>
                edit((d) => {
                  d.tasks[i].tags = val
                    .split('|')
                    .map((t) => t.trim())
                    .filter(Boolean)
                }),
            )
          field(
            tr.insertCell(),
            desc + '紧急度',
            'urgency',
            (x) => x.tasks[i].urgency,
            (val) =>
              edit((d) => {
                d.tasks[i].urgency = Number(val) as 1 | 2 | 3
              }),
          )
        }
        const remove = button(
          '',
          () =>
            edit((d) => {
              d[kind].splice(i, 1)
            }),
          Trash2,
        )
        remove.title = '删除' + desc
        remove.setAttribute('aria-label', remove.title)
        tr.insertCell().append(remove)
      })
      if (!v[kind].length) {
        const empty = body.insertRow().insertCell()
        empty.colSpan = 5
        empty.textContent = '暂无' + name + '，可添加或导入表格。'
      }
      section.append(top, table)
      rows.append(section)
    }
  }
  return (v: HabitatView) => {
    const key = JSON.stringify([
      v.spec.meta.id,
      { ...measureOf(v.spec), reference: undefined },
      v.ledger.map((r) => r.id),
      v.tasks.map((t) => t.id),
      v.projects?.map((p) => [p.id, p.title]),
    ])
    if (signature !== key) {
      build(v)
      signature = key
    }
    for (const update of sync) update(v)
    btn('import').hidden = !!v.projects
    const minimal = widgetOnly(v.spec)
    summary.hidden = minimal
    byId('ledger-table').closest('section')!.hidden = minimal
    byId('period').textContent =
      v.spec.meta.measure || v.projects
        ? v.spec.meta.title
        : (v.spec.meta.period === 'quarter' ? '季度' : '月度') + '收支与待办'
  }
}
