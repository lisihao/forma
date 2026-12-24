import { Timer, Download, ClipboardCheck, Info } from 'lucide'
import { TrialController } from './trial-controller'
import { scoreStudy, summarizeStudy, type StudyRecord, type StudyScore, type StudyEvent } from './study'
import {
  $,
  button,
  control,
  download,
  el,
  entry,
  facts,
  leave,
  modal,
  present,
  report,
  toast,
} from './ui'
const outcome = {
  passed: '通过',
  timeout: '超时',
  skipped: '跳过',
  quit: '退出',
  renderError: '绘制中断',
}
const view = { '2d': '二维', '3d': '三维' }
const duration = (n: number) => (n / 1000).toFixed(2) + ' 秒'
const shelf = 'forma.field.local-trials.v1'
function readHistory(): StudyRecord[] {
  const data = JSON.parse(localStorage.getItem(shelf) ?? '[]')
  if (!Array.isArray(data) || data.length > 100) throw Error('本地对照记录格式无效，请先备份。')
  for (const item of data) scoreStudy(item)
  return data
}
function saveRecord(record: StudyRecord) {
  try {
    const list = readHistory().filter((r) => r.session !== record.session)
    if (list.length >= 100) return false
    list.push(record)
    localStorage.setItem(shelf, JSON.stringify(list))
    return true
  } catch {
    return false
  }
}
const tag = (score: StudyScore) => (score.participant === 'automation' ? '自动化验收' : '自主试用')
function results(score: StudyScore) {
  const grid = el('table')
  const tr = el('tr')
  for (const label of ['任务', '用时', '移动', '无效', '结果']) tr.append(el('th', label))
  const head = el('thead')
  head.append(tr)
  grid.append(head)
  const body = el('tbody')
  for (const r of score.rows) {
    const row = el('tr')
    for (const label of [
      view[r.mode] + ' ' + r.pair + r.variant + (r.interrupted ? ' *' : ''),
      duration(r.elapsedMs),
      r.moves,
      r.invalid,
      outcome[r.outcome],
    ])
      row.append(el('td', String(label)))
    body.append(row)
  }
  grid.append(body)
  return grid
}
export function createStudy(o: {
  ready: () => boolean
  render: (reset: boolean) => void
  onExit: () => void
  onBefore: () => void
}) {
  let controller: TrialController | undefined
  let timer: number | undefined
  let saved = true
  let latest: StudyRecord | undefined
  const clear = () => {
    window.clearInterval(timer)
    timer = undefined
  }
  const archive = (record: StudyRecord) => {
    const score = scoreStudy(record)
    const items: HTMLElement[] = [
      el(
        'p',
        tag(score) +
          ' · 第 ' +
          (score.group + 1) +
          ' 组。移动计有效操作，无效包含被拒的尝试和未通过的提交。星号表示页面曾被切到后台。',
      ),
      results(score),
    ]
    const valid = score.rows.filter((row) => row.outcome === 'passed')
    const matches = [1, 2, 3]
      .map((i) => valid.filter((r) => r.pair === i))
      .filter((a) => a.length === 2)
    const time = (mode: '2d' | '3d') =>
      matches.reduce((sum, rs) => sum + rs.find((r) => r.mode === mode)!.elapsedMs, 0)
    items.push(
      facts([
        ['完成', valid.length + ' / ' + score.rows.length],
        ['共同通过', matches.length + ' 对'],
        ['二维配对用时', matches.length ? duration(time('2d')) : '—'],
        ['三维配对用时', matches.length ? duration(time('3d')) : '—'],
        ['推理消耗', '0 tokens'],
      ]),
    )
    if (score.participant === 'automation')
      items.push(el('p', '这是浏览器自动操作记录，只验证功能与响应，不代表人的操作速度。', 'text'))
    if (!saved && record === latest) items.push(el('p', '浏览器未能保存，请先导出。', 'warn'))
    items.push(
      button(
        '导出操作记录',
        () => download('forma-study-' + record.session + '.json', record),
        'primary',
        Download,
      ),
    )
    return items
  }
  const finish = () => {
    clear()
    const study = controller!
    const record = study.record
    latest = record
    saved = saveRecord(record)
    if (modal.open) leave()
    if (study.phase === 'done') {
      present('对照结果', [...archive(record), button('回到自由操作', exit)], { close: restore })
    } else {
      const row = study.score.rows.at(-1)!
      const next = study.task
      present(
        '第 ' + study.index + ' 项 · ' + outcome[row.outcome],
        [
          facts([
            ['本轮用时', duration(row.elapsedMs)],
            ['有效移动', row.moves],
            ['无效尝试', row.invalid],
          ]),
          el(
            'p',
            '下一项 · ' + view[next.mode] + ' / ' + next.title + '。点击继续才会开始计时。',
            'text',
          ),
          button('开始下一项', start, 'primary'),
          button('结束并查看记录', () => {
            present('已完成的项目', [...archive(record), button('回到自由操作', exit)], {
              close: restore,
            })
          }),
        ],
        { fixed: true },
      )
    }
  }
  function restore() {
    clear()
    controller = undefined
    toast('')
    o.onExit()
  }
  function exit() {
    leave()
    if (controller) restore()
  }
  function updateClock(active: TrialController, index: number) {
    if (controller !== active || active.index !== index || active.phase !== 'running') return
    const now = performance.now()
    if (active.poll(now)) {
      finish()
      return
    }
    const n = Math.ceil(active.remainingMs(now) / 1000)
    $('elapsed').textContent = Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0')
  }
  function start() {
    const c = controller
    if (!c || c.phase === 'running' || c.phase === 'done') return
    clear()
    const i = c.index
    o.onBefore()
    // Mount the surface and complete any synchronous GPU uploads before the clock.
    $('counter').textContent = i + 1 + ' / 6'
    $('taskName').textContent = c.task.title
    $('objective').textContent = c.task.goal
    o.render(true)
    if (controller !== c) return
    c.start(performance.now())
    leave()
    updateClock(c, i)
    timer = window.setInterval(() => updateClock(c, i), 250)
  }
  function dispatch(event: StudyEvent) {
    const c = controller
    if (!c || c.phase !== 'running') return { changed: false, ended: true }
    const result = c.dispatch(event, performance.now())
    if (result.ended) finish()
    return result
  }
  function launch() {
    if (controller || !o.ready()) return
    const automation = navigator.webdriver || new URLSearchParams(location.search).has('automation')
    const pick = new URLSearchParams(location.search).get('group')
    const forced = automation && pick !== null && /^[0-3]$/.test(pick) ? Number(pick) : undefined
    const seed = crypto.getRandomValues(new Uint8Array(12))
    const session = Array.from(seed, (b) => b.toString(16).padStart(2, '0')).join('')
    let group = seed[0] % 4
    try {
      const cache = readHistory().filter((r) => r.participant === (automation ? 'automation' : 'human'))
      const counts = [0, 1, 2, 3].map((x) => cache.filter((r) => x === r.group).length)
      const options = counts.flatMap((v, k) => (v === Math.min(...counts) ? [k] : []))
      group = options[seed[0] % options.length]
    } catch {
      /* Storage is optional; the result can still be exported. */
    }
    const next = new TrialController(forced ?? group, automation ? 'automation' : 'human', session)
    const intro = el(
      'p',
      '各用二维和三维完成 3 项配载任务。两边共用规则和货物操作，顺序随机平衡。限时每项 3 分钟，可随时跳过或退出。',
    )
    present('二维与三维对照', [
      intro,
      el(
        'p',
        '先点货物，再点目标格。也能直接拖动。只可拿顶层。按“提交核验”交付，答错可继续。计时期间关闭自动试算和模型生成。',
        'text',
      ),
      facts([
        ['先使用', view[next.task.mode]],
        ['首项任务', next.task.title],
        ['操作记录', automation ? '自动化验收' : '自主试用'],
      ]),
      el(
        'small',
        '开始即同意在本机保存随机编号、操作、相对用时和结果。记录不含姓名，不会自动上传。计时中切到后台会做标记。',
      ),
      button(
        '同意并开始',
        () => {
          if (controller || !o.ready()) return
          controller = next
          start()
        },
        'primary',
        Timer,
      ),
      button('查看本机记录', list),
    ])
  }
  function list() {
    const items: HTMLElement[] = []
    let groups: StudyRecord[] = []
    try {
      groups = readHistory()
    } catch (e) {
      report(e)
      return
    }
    if (latest && !groups.some((r) => r.session === latest!.session)) groups.push(latest)
    if (groups.length) {
      const total = summarizeStudy(groups)
      const block = el('div')
      block.append(
        facts([
          ['自主试用', total.human.sessions + ' 组'],
          ['自动化验收', total.automation.sessions + ' 组'],
        ]),
      )
      items.push(
        block,
        button('导出全部记录', () => download('forma-trials.json', groups), undefined, Download),
      )
      for (const record of [...groups].reverse()) {
        const r = scoreStudy(record)
        items.push(
          entry(
            tag(r) + ' · 第 ' + (r.group + 1) + ' 组',
            r.rows.filter((v) => v.outcome === 'passed').length +
              '/' +
              r.rows.length +
              ' 项通过 · 编号 ' +
              r.session.slice(0, 6),
            () => {
              present('记录详情', [...archive(record), button('返回记录列表', list)])
            },
            ClipboardCheck,
          ),
        )
      }
    } else items.push(el('p', '尚无已结束的对照回合。'))
    items.push(
      entry(
        '记录说明',
        '归档可用离线评分工具复核。匿名记录无法证明使用者身份。',
        () => {
          present('结果如何计分', [
            el(
              'p',
              '按原始任务重放每次尝试。所有货物在位、各垛合规且两排差额达标并提交才算通过。汇总用时只对比两个版本都通过的同一类题。',
            ),
            button('返回记录列表', list),
          ])
        },
        Info,
      ),
    )
    present('本机试用记录', items)
  }
  function quit() {
    if (!controller) return
    if (controller.phase !== 'running') {
      exit()
      return
    }
    const c = controller,
      i = c.index
    present('退出本轮对照？', [
      el('p', '计时仍在继续。已完成的回合和本轮退出状态将保留在本机。'),
      button('继续操作', leave, 'primary'),
      button('确认退出', () => {
        if (c === controller && i === c.index) dispatch({ type: 'quit' })
      }),
    ])
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && controller?.phase === 'running') dispatch({ type: 'hidden' })
  })
  window.addEventListener('pagehide', () => {
    if (controller?.phase === 'running') dispatch({ type: 'quit' })
  })
  control('skip').onclick = () => dispatch({ type: 'skip' })
  return {
    launch,
    list,
    quit,
    dispatch,
    get current() {
      return controller
    },
    get latest() {
      return latest ? structuredClone(latest) : undefined
    },
    failed() {
      if (controller?.phase === 'running') {
        dispatch({ type: 'renderError' })
        return
      }
      clear()
      controller = undefined
      leave()
      o.onExit()
      toast('三维绘制不可用，已停止对照。可以继续使用二维。', true)
    },
  }
}
