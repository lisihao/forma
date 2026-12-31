import { ObjectAppController } from '../composer/object-app'
import type { StudioSession } from '../composer/studio'
import {
  assemblyReviewData,
  reviewRecord,
  validateReviewState,
  type ReviewState,
} from './assembly-review-data'

/** Host callbacks keep ownership mutually exclusive with other object apps. */
export type AssemblyReviewHost = {
  dock: HTMLElement
  overlay: HTMLElement
  current(): StudioSession
  selectedObject(): string | undefined
  stage():
    | { inspectParts(id: string, open: boolean, part?: string): void; frameWidget(id: string): void }
    | undefined
  canTakeControl(): boolean
  controlChanged(active: boolean): void
}

export function mountAssemblyReview(host: AssemblyReviewHost) {
  const launch = document.createElement('button')
  launch.type = 'button'
  launch.className = 'assembly-review-launch'
  launch.textContent = '部件审阅'
  launch.hidden = true
  const hint = document.createElement('span')
  hint.className = 'assembly-review-hint'
  hint.setAttribute('role', 'status')
  host.dock.append(launch, hint)
  const panel = document.createElement('section')
  panel.className = 'assembly-review'
  panel.setAttribute('aria-label', '部件审阅')
  panel.hidden = true
  panel.innerHTML =
    '<h2>部件审阅</h2><p class="assembly-review-caption"></p><label>工序<select class="assembly-review-step"></select></label><label>构件<select class="assembly-review-piece"></select></label><output class="assembly-review-size"></output><p class="assembly-review-status" role="status"></p><div class="assembly-review-actions"><button type="button" data-action="toggle">暂停</button><button type="button" data-action="save">保存记录</button><label>打开记录<input type="file" accept=".json,application/json" data-action="load"></label><button type="button" data-action="close">交还</button></div>'
  host.overlay.append(panel)
  const caption = panel.querySelector<HTMLElement>('.assembly-review-caption')!
  const step = panel.querySelector<HTMLSelectElement>('.assembly-review-step')!
  const piece = panel.querySelector<HTMLSelectElement>('.assembly-review-piece')!
  const dimensions = panel.querySelector<HTMLOutputElement>('.assembly-review-size')!
  const status = panel.querySelector<HTMLElement>('.assembly-review-status')!
  const toggle = panel.querySelector<HTMLButtonElement>('[data-action=toggle]')!
  const save = panel.querySelector<HTMLButtonElement>('[data-action=save]')!
  const load = panel.querySelector<HTMLInputElement>('[data-action=load]')!
  const close = panel.querySelector<HTMLButtonElement>('[data-action=close]')!
  let owner: StudioSession | undefined
  let currentState: ReviewState | undefined
  const active = () => controller.phase === 'active'
  const shapeLabels: Record<string, string> = {
    box: '方体',
    cylinder: '圆柱',
    ellipsoid: '椭球',
    cone: '圆锥',
    prism: '棱柱',
    pyramid: '棱锥',
  }
  const finishLabels: Record<string, string> = {
    oak: '木质',
    metal: '金属',
    stone: '石材',
    plaster: '灰泥',
    water: '水面',
    glass: '玻璃',
    matte: '哑光',
    glow: '发光',
  }
  function present(raw: unknown) {
    const checked = validateReviewState(host.current(), raw)
    currentState = checked.state
    host.stage()?.inspectParts(checked.state.objectId, false, checked.state.stepId)
    host.controlChanged(true)
    paint()
  }
  function release() {
    if (currentState) host.stage()?.inspectParts(currentState.objectId, false)
    host.controlChanged(false)
  }
  const controller = new ObjectAppController((id) =>
    id === 'assembly-review'
      ? {
          enter: present,
          pause: release,
          resume: present,
          exit: release,
          save: () => currentState,
        }
      : undefined,
  )
  function assertAvailable() {
    if (!host.stage() || !host.canTakeControl()) throw Error('请先退出当前空间应用。')
  }
  function paint() {
    if (!currentState) return
    const { data, step: selected, piece: item } = validateReviewState(host.current(), currentState)
    caption.textContent = data.title + ' · 已完成 ' + data.steps.length + ' 个工序'
    step.replaceChildren(
      ...data.steps.map((entry, index) => new Option(index + 1 + ' · ' + entry.title, entry.id)),
    )
    step.value = selected.id
    piece.replaceChildren(
      ...selected.pieces.map(
        (entry, index) =>
          new Option(
            '构件 ' + (index + 1) + ' · ' + (shapeLabels[entry.shape] ?? entry.shape),
            String(index),
          ),
      ),
    )
    piece.value = String(currentState.pieceIndex)
    const measure = item.size.map((v) => Number(v.toFixed(4))).join(' × ')
    dimensions.textContent =
      '构件设计尺寸（米） ' +
      measure +
      ' · 材质 ' +
      (finishLabels[item.finish] ?? item.finish) +
      ' · 桌面显示比例 ' +
      data.scale
    status.textContent = active()
      ? '高亮当前工序；尺寸来自此刻实际模型参数。'
      : '已暂停，控制权已交还。'
    toggle.textContent = active() ? '暂停' : '恢复'
    step.disabled = piece.disabled = !active()
  }
  function exit() {
    if (controller.phase !== 'closed') controller.close()
    owner = undefined
    currentState = undefined
    panel.hidden = true
  }
  function guarded(run: () => void) {
    try {
      hint.textContent = ''
      run()
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      status.textContent = text
      if (panel.hidden) hint.textContent = text
    }
  }
  launch.onclick = () =>
    guarded(() => {
      if (controller.phase !== 'closed') {
        panel.hidden = false
        return
      }
      assertAvailable()
      const session = host.current(),
        id = host.selectedObject()
      if (!id) throw Error('请先选择装配物件。')
      const data = assemblyReviewData(session, id),
        first = data.steps[0]
      if (!first?.pieces.length) throw Error('还没有已装配的构件。')
      owner = session
      panel.hidden = false
      try {
        controller.open({
          version: 1,
          appId: 'assembly-review',
          objectId: id,
          controller: 'userAvatar',
          state: { worldId: data.worldId, objectId: id, stepId: first.id, pieceIndex: 0 },
        })
        paint()
      } catch (error) {
        owner = undefined
        panel.hidden = true
        throw error
      }
    })
  step.onchange = () =>
    guarded(() => {
      if (!active() || !currentState) return
      currentState = { ...currentState, stepId: step.value, pieceIndex: 0 }
      validateReviewState(host.current(), currentState)
      host.stage()?.inspectParts(currentState.objectId, false, currentState.stepId)
      paint()
    })
  piece.onchange = () =>
    guarded(() => {
      if (!active() || !currentState) return
      currentState = { ...currentState, pieceIndex: Number(piece.value) }
      paint()
    })
  toggle.onclick = () =>
    guarded(() => {
      if (active()) controller.pause()
      else {
        assertAvailable()
        controller.resume()
      }
      paint()
    })
  save.onclick = () =>
    guarded(() => {
      const blob = new Blob([JSON.stringify(controller.save(), null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob),
        a = document.createElement('a')
      a.href = url
      a.download = 'forma-assembly-review.json'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      status.textContent = '已保存审阅位置（含世界和物件标识）。'
    })
  function restore(raw: unknown) {
    const snap = reviewRecord.parse(raw)
    const parsed = snap.state
    validateReviewState(host.current(), parsed)
    if (controller.phase !== 'closed') controller.close()
    owner = host.current()
    currentState = parsed
    controller.restore(snap)
    panel.hidden = false
    paint()
  }
  load.onchange = () => {
    const file = load.files?.[0]
    load.value = ''
    if (!file) return
    const chosenOwner = host.current(),
      chosenRevision = chosenOwner.revision
    void (async () => {
      try {
        if (file.size > 65536) throw Error('审阅记录超过 64 KB。')
        const raw: unknown = JSON.parse(await file.text())
        if (
          chosenOwner !== host.current() ||
          chosenRevision !== chosenOwner.revision ||
          owner !== chosenOwner
        )
          throw Error('世界已变，请重新打开记录。')
        restore(raw)
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : String(error)
      }
    })()
  }
  close.onclick = () => guarded(exit)
  return {
    sync() {
      const id = host.selectedObject()
      if (owner && (owner !== host.current() || (currentState && currentState.objectId !== id))) exit()
      let available = false
      try {
        available = !!id && assemblyReviewData(host.current(), id).steps.length > 0
      } catch {
        /* no assembly */
      }
      launch.hidden = !available
      if (currentState) {
        try {
          validateReviewState(host.current(), currentState)
          if (active()) paint()
        } catch {
          exit()
        }
      }
    },
    get phase() {
      return controller.phase
    },
    open() {
      launch.click()
    },
    save() {
      return controller.save()
    },
    restore,
    reset() {
      exit()
    },
    dispose() {
      exit()
      launch.remove()
      hint.remove()
      panel.remove()
    },
  }
}
