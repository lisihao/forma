import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide'
import type { StudioSession } from '../composer/studio'
import { btn, byId, icon, report } from '../studio/controls'
import { editAssembly, type AssemblyTarget } from '../world-planner/assembly'

type Run = { session: StudioSession; id: string; revision: number; timer: number; group: string }

/** A single gesture contributes one undo entry. Only the current run may
 * advance the current revision. Reopening never resumes a timer. */
export function assemblyControls(current: () => StudioSession, refresh: () => void) {
  const tray = byId('assembly-tray'),
    toggle = btn('assembly-toggle')
  const prev = btn('assembly-back'),
    next = btn('assembly-next')
  const step = byId<HTMLSelectElement>('assembly-step'),
    meter = byId('assembly-amount')
  const root = byId('room')
  let run: Run | undefined
  let selected: AssemblyTarget | undefined
  let sequence = 0
  prev.append(icon(ChevronLeft, 20))
  next.append(icon(ChevronRight, 20))
  function draw() {
    const model = selected
    tray.hidden = !model
    root.toggleAttribute('data-assembly', !!model)
    if (!model) return
    const count = model.steps.length
    const caption = model.progress === count ? '逐步建造' : model.progress ? '继续建造' : '开始建造'
    toggle.replaceChildren(
      icon(run ? Pause : Play, 16),
      document.createTextNode(run ? '暂停建造' : caption),
    )
    toggle.setAttribute('aria-pressed', String(!!run))
    step.replaceChildren(
      new Option('空工作台', '0'),
      ...model.steps.map((s, i) => new Option(s.title, String(i + 1))),
    )
    step.value = String(model.progress)
    meter.textContent = String(model.progress).padStart(2, '0') + ' / ' + String(count).padStart(2, '0')
    tray.style.setProperty('--assembled', (100 * model.progress) / count + '%')
    prev.disabled = model.progress === 0
    next.disabled = model.progress === count
  }
  function stop() {
    if (!run) return
    window.clearTimeout(run.timer)
    run = undefined
    draw()
  }
  function seek(progress: number, job?: Run) {
    const owner = current()
    if (!job) stop()
    if (!selected || owner.status !== 'idle' || progress === selected.progress) return
    try {
      editAssembly(owner, selected.id, { progress }, job?.group)
      if (job) job.revision = owner.revision
      refresh()
    } catch (error) {
      stop()
      draw()
      report(error)
    }
  }
  function allowed(job: Run) {
    return (
      job === run &&
      !document.hidden &&
      !root.hidden &&
      !root.hasAttribute('data-planning') &&
      !root.hasAttribute('data-roaming') &&
      !document.querySelector('dialog[open]') &&
      current() === job.session &&
      job.session.status === 'idle' &&
      job.revision === job.session.revision &&
      job.id === selected?.id
    )
  }
  function advance(job: Run) {
    if (job !== run) return
    if (!selected || !allowed(job)) return stop()
    seek(selected.progress === selected.steps.length ? 1 : selected.progress + 1, job)
    if (job !== run) return
    if (!selected || selected.progress === selected.steps.length) return stop()
    job.timer = window.setTimeout(() => advance(job), 1050)
  }
  toggle.onclick = () => {
    if (run) return stop()
    if (!selected) return
    const session = current()
    run = {
      session,
      id: selected.id,
      revision: session.revision,
      timer: 0,
      group: 'assembly/' + session.revision + '/' + ++sequence,
    }
    advance(run)
  }
  step.onchange = () => seek(Number(step.value))
  prev.onclick = () => {
    if (selected) seek(selected.progress - 1)
  }
  next.onclick = () => {
    if (selected) seek(selected.progress + 1)
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop()
  })
  window.addEventListener('pagehide', stop)
  byId('room').addEventListener(
    'click',
    (e) => {
      if (e.target instanceof Element && e.target.closest('#intent-open')) stop()
    },
    true,
  )
  return {
    stop,
    sync(target?: AssemblyTarget) {
      selected = target
      if (run && !allowed(run)) stop()
      draw()
    },
  }
}
