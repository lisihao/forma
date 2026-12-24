import { checkStack, stackMove, type StackSpec } from '../spatial/stacks'

/** Render the same stack state used by the spatial view as a working bay plan. */
export function renderPlan(host: HTMLElement, spec: StackSpec, selected: string): void {
  const assessment = checkStack(spec)
  const items = new Map(spec.items.map((item) => [item.id, item]))
  const root = document.createElement('div')
  root.className = 'flat-plan'
  root.style.setProperty('--flat-columns', String(spec.plan.columns))
  root.style.setProperty('--flat-tiers', String(spec.plan.tiers))
  root.setAttribute('aria-label', '二维货位图')

  spec.slots.forEach((slot, index) => {
    const position = `${index < spec.plan.columns ? 'A' : 'B'}${(index % spec.plan.columns) + 1}`
    const mass = slot.reduce((sum, id) => sum + items.get(id)!.massT, 0)
    const issues = assessment.issues.filter((issue) => issue.slot === index)
    let moveStatus = ''
    let moveReason = ''
    if (selected) {
      try {
        stackMove(spec, selected, index)
        moveStatus = '可放入'
      } catch (error) {
        moveStatus = '不可放入'
        moveReason = error instanceof Error ? error.message : '无法放入此货位'
      }
    }

    const cell = document.createElement('section')
    cell.className = 'flat-plan__cell'
    cell.dataset.slot = String(index)
    cell.title = moveReason || moveStatus
    if (issues.length) cell.classList.add('flat-plan__cell--issue')
    if (moveStatus)
      cell.classList.add(
        moveStatus === '可放入' ? 'flat-plan__cell--available' : 'flat-plan__cell--unavailable',
      )
    cell.setAttribute('aria-label', `${position}，${mass} / ${spec.plan.cellLimitT} 吨`)

    const header = document.createElement('button')
    header.type = 'button'
    header.className = 'flat-plan__header'
    header.dataset.slot = String(index)
    header.setAttribute(
      'aria-label',
      `${position} 货位，${mass} / ${spec.plan.cellLimitT} 吨${moveStatus ? `，${moveStatus}${moveReason ? `：${moveReason}` : ''}` : ''}${issues.length ? `，${issues.map((issue) => issue.message).join('，')}` : ''}`,
    )
    const label = document.createElement('strong')
    label.textContent = position
    const weight = document.createElement('span')
    weight.textContent = `${mass} / ${spec.plan.cellLimitT} 吨`
    header.append(label, weight)
    cell.append(header)

    const stack = document.createElement('div')
    stack.className = 'flat-plan__stack'
    if (slot.length === 0) {
      const empty = document.createElement('button')
      empty.type = 'button'
      empty.className = 'flat-plan__empty'
      empty.dataset.slot = String(index)
      empty.setAttribute(
        'aria-label',
        `${position} 空货位${moveStatus ? `，${moveStatus}${moveReason ? `：${moveReason}` : ''}` : ''}`,
      )
      const mark = document.createElement('span')
      mark.className = 'flat-plan__empty-mark'
      mark.setAttribute('aria-hidden', 'true')
      const text = document.createElement('span')
      text.textContent = '空位'
      empty.append(mark, text)
      stack.append(empty)
    } else {
      ;[...slot].reverse().forEach((id, reverseIndex) => {
        const cargo = items.get(id)!
        const tier = slot.length - reverseIndex
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'flat-plan__cargo'
        if (id === selected) button.classList.add('flat-plan__cargo--selected')
        button.dataset.cargo = id
        button.dataset.slot = String(index)
        button.draggable = true
        button.style.gridRow = String(spec.plan.tiers - tier + 1)
        button.setAttribute(
          'aria-label',
          `${position} 第 ${tier} 层，${cargo.id}，${cargo.name}，${cargo.massT} 吨，批次 ${cargo.rank}${id === selected ? '，已选中' : ''}`,
        )
        button.setAttribute('aria-pressed', String(id === selected))
        const color = document.createElement('span')
        color.className = 'flat-plan__swatch'
        color.style.backgroundColor = cargo.color
        color.setAttribute('aria-hidden', 'true')
        const info = document.createElement('span')
        info.className = 'flat-plan__cargo-info'
        const name = document.createElement('strong')
        name.textContent = cargo.id
        const detail = document.createElement('span')
        detail.textContent = `${cargo.massT} 吨 · 批次 ${cargo.rank}`
        info.append(name, detail)
        button.append(color, info)
        stack.append(button)
      })
    }
    cell.append(stack)

    if (issues.length || moveStatus) {
      const status = document.createElement('div')
      status.className = 'flat-plan__status'
      if (issues.length) {
        const problem = document.createElement('span')
        problem.className = 'flat-plan__problem'
        problem.textContent = issues.map((issue) => issue.message).join('；')
        status.append(problem)
      }
      if (moveStatus) {
        const move = document.createElement('span')
        move.className = 'flat-plan__move'
        move.textContent = moveStatus
        if (moveReason) move.title = moveReason
        status.append(move)
      }
      cell.append(status)
    }
    root.append(cell)
  })
  host.replaceChildren(root)
}
