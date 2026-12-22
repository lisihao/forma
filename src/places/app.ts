import tokens from './tokens.css?inline'
import styles from './places.css?inline'
import { resource } from '../spatial/assets'
import { type Source, type Ticket, type Usage } from '../engine/runtime'
import {
  type Item,
  type PlaceSpec,
  type World,
  type Resident,
  type Tool,
  abilities,
  statement,
  geometry,
  hash,
  kindNames,
  kinds,
  layouts,
  people,
  readings,
  skies,
  toneNames,
  tones,
  extent,
  parsePlace,
} from './blueprint'
import {
  type Change,
  type PlaceCommand,
  type PlaceOptions,
  Place,
  getItem,
  reshape,
  surface,
} from './place'
import { type Fact } from './capability'
import { type Quality, type FrameInfo, type RenderBackendFactory, levels } from './render'
import { Stage } from './stage'
import { Overlays } from './overlays'
import { installControls } from './controls'
import {
  type Planner,
  type Receipt,
  type PlannerInput,
  type Choice,
  PlanError,
  applePlanner,
  checkedPlan,
  choices,
  alignWorld,
  consequence,
  attachOp,
  fromPrompt,
  newObjects,
  receipt,
  ruleTool,
  scriptedTalk,
  talkContext,
  facts,
} from './intent'
import { type Vessel, vesselStats, vesselSTL } from './pottery'
import { pigments } from './props'
import { type Palette } from './solid'
import {
  btn,
  control,
  describe,
  downloadJson,
  el,
  errorText,
  filename,
  form,
  group,
  itemIcon,
  pretty,
  row,
  saveFile,
  stat,
  sym,
  toolbar,
  type Icon,
} from './ui'
import { copyInto, addText, arrange } from './portable'
import { Shelf } from './storage'
import { benchPanel, type Page } from './workbench'

export type Options = PlaceOptions & {
  backend?: RenderBackendFactory
  worlds?: PlaceSpec[]
  planner?: Planner | false
  /** Separate namespace for each host. Leave unset for an in-memory session. */
  storage?: string
  restore?: boolean
  quality?: Quality
  onChange?: (
    snapshot: World,
    event: { title: string; source: Source; patch: unknown; revision: number; facts: readonly Fact[] },
  ) => void
  onFrame?: (frame: FrameInfo) => void
}
type Panel =
  | 'statement'
  | 'places'
  | 'stuff'
  | 'bag'
  | 'settings'
  | 'help'
  | 'developer'
  | 'add'
  | 'more'
  | 'menu'
  | 'make'
type Intent = 'build' | 'tool' | 'add'
const modeLabel = { build: '造个空间', tool: '添加功能', add: '添置物品' }
type Draft = (
  | { kind: 'build'; world: PlaceSpec; corrected: string[] }
  | { kind: 'tool'; id: string; tool: Tool }
  | { kind: 'add'; ops: PlaceCommand[] }
) & { source: Source; usage?: Usage; ms: number; revision: number }
type PromptState =
  | { kind: 'editing'; text: string }
  | { kind: 'planning'; text: string; ticket: Ticket }
  | { kind: 'review'; text: string; draft: Draft }
type ChatState = {
  person: Resident
  item?: string
  history: { who: string; text: string }[]
  suggested?: Choice
  ticket?: Ticket
}
function mark(label: string, k: Icon, run: () => void, action: string) {
  const b = btn(label, run, k, 'navKey', action)
  b.title = label
  return b
}
const div = () => el('span', 'divider')
const title = (s: string) => el('h3', 'section', s)
const legalPlans = new Set<Intent>(['tool', 'build', 'add'])
export class PlaceApp {
  readonly ready: Promise<void>
  readonly root: ShadowRoot
  readonly stage: Stage
  readonly host: HTMLElement
  readonly options: Options
  readonly place: Place
  readonly catalog: PlaceSpec[]
  readonly shelf: Shelf
  readonly planner?: Planner
  private currentPanel?: Panel
  private openedFrom?: HTMLElement
  private headers = el('header', 'header')
  private titleBox = el('div', 'placeName')
  private rail = el('nav', 'rail')
  private area = el('div', 'area')
  private bar = el('div', 'bottom')
  private overlay = el('div', 'overlays')
  private toolbar = el('div', 'viewbar')
  private floater = el('div', 'floater')
  private side = el('aside', 'side')
  private shade = el('div', 'shade')
  private notice = el('div', 'notice')
  private loading = el('div', 'loading')
  private saveState = el('div', 'saveState')
  private promptState: PromptState = { kind: 'editing', text: '' }
  private mode: Intent = 'build'
  private selected = ''
  private chat?: ChatState
  private noteTimer?: number
  private down: HTMLButtonElement
  private up: HTMLButtonElement
  private bag: HTMLButtonElement
  private active = false
  private changeBusy = false
  private shutdown = new AbortController()
  private marks: Overlays
  private messages: Receipt[] = []
  private recentFrames: FrameInfo[] = []
  private buildStart = performance.now()
  private startup?: number
  private clearAt?: number
  private firstStoredWarning = false
  private chatTimer?: number
  private infoText?: HTMLElement
  private page: Page = 'source'
  private detected = false
  private useLocal = false
  private busyVersion = 0
  private draftError = ''
  private lastAction = '打开空间'
  private deck = el('div', 'fp')
  private inputBox?: HTMLInputElement
  private notifications: {
    world: World
    after: (world: World) => void
    event: { title: string; source: Source; patch: unknown; revision: number; facts: readonly Fact[] }
  }[] = []
  private notifying = false
  constructor(host: HTMLElement, spec: PlaceSpec, options: Options = {}) {
    this.host = host
    this.options = options
    this.catalog = [parsePlace(spec), ...(options.worlds ?? []).map(parsePlace)]
    this.planner = options.planner === false ? undefined : (options.planner ?? applePlanner)
    const compiler = new Place(spec, options)
    this.shelf = new Shelf(options.storage, (raw) => compiler.compile(raw))
    const open = options.restore ? this.shelf.list()[0] : undefined
    this.place = open ? new Place(open, options) : compiler
    this.root = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
    if (this.root.childNodes.length) throw Error('挂载点已被占用')
    const css = el('style')
    css.textContent = tokens + styles
    this.root.append(css, this.deck)
    const canvas = el('canvas', 'scene')
    canvas.tabIndex = 0
    canvas.setAttribute('aria-label', '三维空间。点击物件，拖动环顾，按 W A S D 行走。')
    canvas.setAttribute('role', 'application')
    this.loading.append(
      sym('Box', 34),
      el('b', '', this.place.current.title),
      el('span', 'muted', '正在布置空间'),
    )
    this.loading.setAttribute('role', 'status')
    this.area.append(canvas, this.overlay, this.toolbar, this.floater, this.bar, this.loading)
    this.notice.setAttribute('role', 'status')
    this.notice.hidden = true
    this.side.hidden = this.shade.hidden = true
    this.side.setAttribute('role', 'dialog')
    this.side.setAttribute('aria-modal', 'true')
    this.shade.addEventListener('click', () => this.close())
    this.deck.append(this.headers, this.rail, this.area, this.shade, this.side, this.notice)
    this.headers.append(control('菜单', 'Menu', () => this.panel('menu'), 'menu', 'mobile'))
    const logo = el('img', 'logo')
    logo.src = resource('/forma.svg')
    logo.alt = ''
    logo.draggable = false
    const brand = el('slot')
    brand.name = 'brand'
    brand.append(el('h1', '', 'Forma'))
    this.headers.append(group('brand', logo, brand), el('span', 'slash', '/'), this.titleBox)
    this.saveState.setAttribute('aria-live', 'polite')
    this.headers.append(this.saveState, el('span', 'stretch'))
    this.down = control('撤销', 'Undo2', () => this.history('undo'), 'undo', 'desktop')
    this.up = control('重做', 'Redo2', () => this.history('redo'), 'redo', 'desktop')
    this.bag = btn('随身包', () => this.panel('bag'), 'Backpack', 'headerBtn', 'bag')
    const dev = btn(
      '开发台',
      () => this.panel('developer'),
      'SquareCode',
      'headerBtn developer',
      'developer',
    )
    this.headers.append(this.down, this.up, div(), this.bag, dev)
    this.stage = new Stage(
      canvas,
      this.place,
      (f) => this.drawn(f),
      (msg) => this.fail(msg),
      () => this.rebuild(),
      options.backend,
    )
    const chosen = options.quality ?? (navigator.hardwareConcurrency <= 4 ? 'eco' : 'balanced')
    if (chosen !== 'balanced') this.stage.painter.setQuality(chosen)
    this.marks = new Overlays(this.overlay, this.stage, {
      select: (id) => this.select(id),
      talk: (id) => this.meet(id),
      invoke: (id, label) => this.act([['invoke', id, label]], label),
      edit: (id, v) => this.editBody(id, v),
      preview: (id, v, revision) => {
        try {
          return this.stage.previewShape(id, v, revision)
        } catch (error) {
          this.error(error)
          return false
        } finally {
          this.measurements()
        }
      },
      finish: (id, v, revision) => {
        this.stage.clearShapePreview()
        if (this.place.revision === revision) this.editBody(id, v, revision)
        else this.measurements()
      },
      cancel: () => {
        this.stage.clearShapePreview()
        this.measurements()
      },
    })
    this.buildRail()
    installControls(
      this.stage,
      {
        select: (id) => this.select(id),
        open: (id) => this.openItem(id),
        pick: (id) => this.pick(id),
        drop: () => this.drop(),
        hint: (s) => {
          if (this.infoText) this.infoText.textContent = s
        },
        hover: (id) => this.marks.highlight(id),
        escape: () => this.escape(),
        undo: (dir) => this.history(dir),
        target: () => this.selected,
        focus: () => this.openPrompt(),
        back: () => this.home(),
        blocked: () => !this.active || !!this.currentPanel || this.changeBusy,
        page: (delta) => this.turnPage(delta),
      },
      this.shutdown.signal,
    )
    this.root.addEventListener('keydown', (e) => this.trap(e as KeyboardEvent), {
      signal: this.shutdown.signal,
    })
    this.deck.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        this.deck.classList.add('dragFile')
      }
    })
    this.deck.addEventListener('dragleave', (e) => {
      if (!e.relatedTarget || !this.deck.contains(e.relatedTarget as Node))
        this.deck.classList.remove('dragFile')
    })
    this.deck.addEventListener('drop', (e) => {
      e.preventDefault()
      this.deck.classList.remove('dragFile')
      const files = e.dataTransfer?.files
      if (files?.length === 1) void this.importBook(files[0]).catch((e) => this.error(e))
      else this.toast('一次可带入一个文本文件')
    })
    this.ready = this.start()
  }
  private async start() {
    const detected = this.planner?.available().catch(() => false)
    try {
      await this.stage.start()
      if (this.shutdown.signal.aborted) return
      this.active = true
      this.rebuild()
      if (this.shelf.problem) this.toast(this.shelf.problem)
      if (this.host.ownerDocument.activeElement === document.body)
        this.stage.canvas.focus({ preventScroll: true })
      this.detected = this.useLocal = (await detected) === true
      if (!this.shutdown.signal.aborted) this.updateMode()
    } catch (e) {
      this.fail(errorText(e))
      throw e
    }
  }
  private fail(message: string) {
    this.loading.hidden = false
    this.loading.replaceChildren(
      sym('CloudOff', 30),
      el('b', '', '无法打开工作室'),
      el('span', 'muted', message),
      btn('重新载入', () => location.reload(), 'RefreshCw'),
    )
  }
  get idle() {
    return this.active && !this.changeBusy && !this.place.pending && this.stage.idle
  }
  get frame() {
    return this.stage.frame ?? null
  }
  get receipts() {
    return structuredClone(this.messages)
  }
  get recent() {
    return this.recentFrames.slice()
  }
  get timing() {
    return { first: this.startup, clear: this.clearAt }
  }
  get action() {
    return this.lastAction
  }
  get selectedId() {
    return this.selected
  }
  get plannerEnabled() {
    return this.useLocal
  }
  get capture() {
    return this.stage.canvas
  }
  get status() {
    return {
      room: this.place.current.title,
      selection: this.selected,
      view: this.stage.view.kind,
      panel: this.currentPanel,
      mode: this.mode,
    }
  }
  snapshot() {
    return this.place.snapshot()
  }
  quality(q: Quality) {
    this.stage.painter.setQuality(q)
  }
  look(yaw: number, pitch: number) {
    this.stage.look(yaw, pitch)
  }
  private drawn(f: FrameInfo) {
    if (!this.startup) {
      this.startup = performance.now() - this.buildStart
      this.loading.hidden = true
    }
    if (!this.clearAt && f.phase === 'clear') this.clearAt = performance.now() - this.buildStart
    this.recentFrames.push(f)
    if (this.recentFrames.length > 140) this.recentFrames.shift()
    this.marks.update()
    this.host.dispatchEvent(
      new CustomEvent('forma:frame', { bubbles: true, composed: true, detail: f }),
    )
    try {
      this.options.onFrame?.({ ...f })
    } catch (e) {
      this.toast('宿主的绘制回调失败 · ' + errorText(e))
    }
  }
  private toast(text: string, duration = 3500) {
    clearTimeout(this.noteTimer)
    this.notice.textContent = text
    this.notice.hidden = false
    this.noteTimer = window.setTimeout(() => (this.notice.hidden = true), duration)
  }
  private log(r: Receipt) {
    this.messages.push(r)
    if (this.messages.length > 160) this.messages.shift()
  }
  private store(w: World = this.place.current) {
    this.shelf.put(w)
    if (this.shelf.problem && !this.firstStoredWarning) {
      this.firstStoredWarning = true
      this.toast(this.shelf.problem)
    }
    this.updateSave()
  }
  private updateSave() {
    this.saveState.replaceChildren()
    if (this.changeBusy) this.saveState.append(sym('LoaderCircle', 14), '载入中')
    else if (this.shelf.persistent && this.shelf.find(this.place.current.title))
      this.saveState.append(sym('Check', 14), '已存本机')
    else this.saveState.append(sym('Circle', 9), this.shelf.persistent ? '本机空间' : '本次会话')
  }
  private publish(title: string, source: Source, patch: unknown, after: (world: World) => void) {
    const event = {
      title,
      source,
      patch: structuredClone(patch),
      revision: this.place.revision,
      facts: structuredClone(this.place.facts),
    }
    this.notifications.push({ world: this.snapshot(), event, after })
    if (this.notifying) return
    this.notifying = true
    try {
      while (this.notifications.length) {
        const notification = this.notifications.shift()!
        this.lastAction = notification.event.title
        try {
          notification.after(notification.world)
        } catch (e) {
          this.error(e)
        }
        const freeze = <T>(value: T): T => {
          if (value && typeof value === 'object' && !Object.isFrozen(value)) {
            Object.freeze(value)
            for (const child of Object.values(value)) freeze(child)
          }
          return value
        }
        const detail = freeze(structuredClone({ ...notification.event, world: notification.world }))
        this.host.dispatchEvent(
          new CustomEvent('forma:change', { bubbles: true, composed: true, detail }),
        )
        try {
          this.options.onChange?.(
            freeze(structuredClone(notification.world)),
            freeze(structuredClone(notification.event)),
          )
        } catch (e) {
          this.toast('宿主的变更回调失败 · ' + errorText(e))
        }
      }
    } finally {
      this.notifying = false
    }
  }
  /** A committed world is the only authority for transient references. */
  private reconcile(reset = false) {
    this.marks.cancel()
    this.cancelPlan()
    const w = this.place.current
    if (reset) this.resetSelection()
    else {
      if (this.selected && !w.items.some((i) => i.id === this.selected && !i.stored && !i.loaned))
        this.selected = ''
      if (
        this.chat &&
        (!people(w).some((r) => r.id === this.chat!.person.id) ||
          (this.chat.item && !w.items.some((i) => i.id === this.chat!.item)))
      )
        this.chat = undefined
      if (this.chat) this.chat.suggested = undefined
    }
  }
  private syncStage(reset = false, drag = false) {
    this.stage.reconcile()
    this.stage.sync(reset, drag)
    if (this.stage.view.kind !== 'chat') this.chat = undefined
  }
  private updateHeader() {
    const w = this.place.current
    const button = btn(w.title, () => this.panel('places'), undefined, 'titleBtn', 'places')
    button.setAttribute('aria-label', '切换空间，当前为' + w.title)
    button.append(sym('ChevronDown', 15))
    this.titleBox.replaceChildren(button)
    this.down.disabled = !this.place.canUndo || this.changeBusy
    this.up.disabled = !this.place.canRedo || this.changeBusy
    const count = w.items.filter((i) => i.stored || i.loaned).length
    this.bag.querySelector('sup')?.remove()
    if (count) this.bag.append(el('sup', '', String(count)))
    this.stage.canvas.setAttribute(
      'aria-description',
      w.title + ' · ' + w.items.map((i) => i.name).join('、'),
    )
    this.updateSave()
  }
  private buildRail() {
    this.rail.setAttribute('aria-label', '空间工具')
    this.rail.replaceChildren(
      mark('漫游', 'Compass', () => this.home(), 'home'),
      mark('物件', 'Box', () => this.panel('stuff'), 'stuff'),
      mark('添加', 'CirclePlus', () => this.panel('add'), 'add'),
      mark('人物', 'MessageCircle', () => this.nearest(), 'people'),
      el('div', 'stretch'),
      mark('画质', 'SlidersHorizontal', () => this.panel('settings'), 'settings'),
      mark('帮助', 'CircleHelp', () => this.panel('help'), 'help'),
    )
  }
  private updateMode() {
    const tag = this.root.querySelector<HTMLElement>('[data-source]')
    if (tag) {
      tag.textContent = this.mode === 'add' ? '本地指令' : this.useLocal ? '本机 AI' : '本地规则'
      tag.title =
        this.useLocal && this.mode !== 'add' ? (this.planner?.name ?? '本机模型') : '无需模型推理'
    }
  }
  private resetPrompt() {
    this.promptState = { kind: 'editing', text: '' }
    this.draftError = ''
    this.mode = 'build'
  }
  private cancelPlan() {
    if (this.promptState.kind !== 'editing')
      this.promptState = { kind: 'editing', text: this.promptState.text }
    if (this.chat?.ticket) this.chat.ticket = undefined
    this.place.cancel()
  }
  private resetSelection() {
    this.selected = ''
    this.chat = undefined
    this.resetPrompt()
  }
  private loadingState(b: boolean, refresh = true) {
    this.changeBusy = b
    this.deck.classList.toggle('waiting', b)
    this.updateHeader()
    if (refresh) this.rebuild()
  }
  private async switchWorld(spec: unknown, title: string, source: Source, usage?: Usage) {
    const start = performance.now()
    const w = this.place.compile(spec)
    const revision = this.place.revision
    this.cancelPlan()
    const ticket = this.place.start()
    const n = ++this.busyVersion
    this.loadingState(true)
    try {
      await this.stage.prepare(w, ticket.signal)
      if (!this.place.replace(w, title, { ticket, source, usage, start, expect: revision }))
        return false
      this.reconcile(true)
      if (n === this.busyVersion) this.loadingState(false, false)
      this.publish(title, source, w, (world) => {
        this.store(world)
        this.syncStage(true)
        this.close(false)
        this.log(receipt(title, '框架', start, spec, world, false))
        this.rebuild()
      })
      return true
    } finally {
      if (this.place.active(ticket)) this.place.cancel()
      if (n === this.busyVersion) this.loadingState(false)
    }
  }
  private async importBook(file: File) {
    if (!this.active || this.changeBusy) return
    if (!/\.(txt|md)$/i.test(file.name) || file.size > 48000)
      throw Error('请使用 12000 字以内的 TXT 或 Markdown 文件')
    const before = this.place.current
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    if (before !== this.place.current || this.shutdown.signal.aborted)
      throw Error('当前空间已改变，请重新带入文件')
    const next = addText(before, file.name.replace(/\.(txt|md)$/i, ''), text, this.place.options)
    if (await this.switchWorld(next.world, '本机文本成书', '导入')) {
      this.selected = next.id
      this.inspect(getItem(this.place.current, next.id), 'read')
    }
  }
  async load(spec: PlaceSpec) {
    return this.switchWorld(spec, '载入空间', '导入')
  }
  async patch(ops: PlaceCommand[], title = '修改空间', options: Change = {}) {
    if (this.changeBusy) throw Error('正在载入另一个空间')
    const revision = this.place.revision
    if (options.expect !== undefined && options.expect !== revision) return false
    const candidate = this.place.check(ops).world
    if (!this.stage.canShow(candidate)) {
      this.cancelPlan()
      const ticket = this.place.start(),
        n = ++this.busyVersion
      this.loadingState(true)
      try {
        await this.stage.prepare(candidate, ticket.signal)
        if (!this.place.active(ticket) || this.place.revision !== revision) return false
        if (n === this.busyVersion) this.loadingState(false, false)
        return this.apply(ops, title, { ...options, ticket, expect: revision })
      } finally {
        if (this.place.active(ticket)) this.place.cancel()
        if (n === this.busyVersion) this.loadingState(false)
      }
    }
    return this.apply(ops, title, options)
  }
  private apply(ops: PlaceCommand[], title: string, options: Change = {}) {
    const start = performance.now()
    if (!this.place.transact(ops, title, options)) return false
    this.reconcile()
    this.publish(title, options.source ?? '操作', ops, (world) => {
      this.store(world)
      this.syncStage()
      this.log(receipt(title, '框架', start, ops, world, false))
      this.updateHeader()
      this.rebuild()
    })
    return true
  }
  private act(ops: PlaceCommand[], title: string, done?: () => void) {
    void this.patch(ops, title)
      .then((ok) => {
        if (ok) done?.()
      })
      .catch((e) => this.error(e))
  }
  private error(e: unknown) {
    if (!(e instanceof DOMException && e.name === 'AbortError'))
      this.toast(errorText(e).slice(0, 200), 4800)
  }
  private history(dir: 'undo' | 'redo') {
    if (!this.active || this.changeBusy) return
    const w = this.place.peek(dir)
    if (!w) return
    const revision = this.place.revision
    const before = this.place.snapshot()
    this.cancelPlan()
    const ticket = this.place.start(),
      n = ++this.busyVersion
    const commit = () => {
      if (!this.place.active(ticket) || this.place.revision !== revision) return
      const ok = dir === 'undo' ? this.place.undo() : this.place.redo()
      if (!ok) return
      const action = dir === 'undo' ? '撤销' : '重做'
      const retainShape = this.stage.continueShapeHistory(before)
      this.reconcile(!retainShape)
      if (n === this.busyVersion && this.changeBusy) this.loadingState(false, false)
      this.publish(action, action, [], (world) => {
        this.store(world)
        this.syncStage(!retainShape)
        this.close(false)
        this.rebuild()
        this.toast(action + ' · ' + world.title, 1500)
      })
    }
    if (this.stage.canShow(w)) {
      try {
        commit()
      } finally {
        if (this.place.active(ticket)) this.place.cancel()
      }
      return
    }
    this.loadingState(true)
    void this.stage
      .prepare(w, ticket.signal)
      .then(commit, (e) => {
        if (this.place.active(ticket)) this.error(e)
      })
      .finally(() => {
        if (this.place.active(ticket)) this.place.cancel()
        if (n === this.busyVersion) this.loadingState(false)
      })
  }
  undo() {
    this.history('undo')
  }
  redo() {
    this.history('redo')
  }

  private rebuild() {
    if (!this.active) return
    this.infoText = undefined
    this.inputBox = undefined
    this.updateHeader()
    this.toolbar.replaceChildren()
    this.bar.replaceChildren()
    this.floater.replaceChildren()
    const s = this.stage,
      v = s.view
    this.marks.sync(this.selected)
    this.deck.dataset.view = v.kind
    this.deck.classList.toggle('holding', !!s.holding)
    this.deck.classList.toggle('engaged', !!this.selected)
    this.rail
      .querySelectorAll<HTMLButtonElement>('button')
      .forEach((b) =>
        b.classList.toggle(
          'on',
          b.dataset.action ===
            (v.kind === 'chat'
              ? 'people'
              : (this.currentPanel ?? (v.kind === 'room' && !this.selected ? 'home' : 'stuff'))),
        ),
      )
    if (s.holding) this.arrange()
    else if (v.kind === 'chat' && this.chat) this.dialogue(this.chat)
    else if (v.kind === 'shape' || v.kind === 'inspect')
      this.studio(getItem(this.place.current, v.id), v.kind)
    else if (v.kind === 'read') this.read(getItem(this.place.current, v.id), v.page)
    else if (this.mode === 'tool' || this.promptState.kind !== 'editing') this.prompt()
    else if (this.selected) this.actions(getItem(this.place.current, this.selected))
    else this.prompt()
    if (v.kind === 'room') {
      const projected = this.place.facts.filter((f) => f.surface && !f.item)
      const summaries = group('readings')
      if (projected.length) {
        const panel = group('sheet summary')
        panel.dataset.projection = ''
        for (const fact of projected) {
          const amount = fact.value / (fact.divisor ?? 1)
          panel.append(
            describe(
              fact.label,
              pretty(amount) + ' ' + fact.unit + (fact.warning ? ' · ' + fact.warning : ''),
            ),
          )
        }
        summaries.append(panel)
      }
      if (s.holding) {
        if (summaries.childElementCount) this.toolbar.append(summaries)
        return
      }
      const sum = statement(this.place.current)
      if (sum?.show) {
        const button = btn(
          sum.title,
          () => this.panel('statement'),
          'ShoppingBag',
          'sheet summary',
          'statement',
        )
        const total = sum.metrics.map((m) => pretty(m.value) + ' ' + m.unit).join(' · ')
        button.append(el('strong', '', total), sym('ChevronRight', 15))
        summaries.append(button)
      }
      if (summaries.childElementCount) this.toolbar.append(summaries)
      const controls = toolbar(
        '相机',
        'camera',
        control('回到桌边', 'Focus', () => this.home(), 'reset-view'),
        control('放大', 'Plus', () => s.zoom(-140), 'zoom-in'),
        control('缩小', 'Minus', () => s.zoom(140), 'zoom-out'),
      )
      const all = control(
        this.marks.showLabels ? '收起名称' : '显示全部名称',
        'Scan',
        () => {
          this.marks.showAll(!this.marks.showLabels)
          this.rebuild()
        },
        'labels',
      )
      all.setAttribute('aria-pressed', String(this.marks.showLabels))
      controls.append(all)
      this.toolbar.append(controls)
      if (!this.selected && this.promptState.kind === 'editing') {
        const hint = group(
          'keyhint',
          sym('MousePointer2', 15),
          el('span', '', '拖动环顾'),
          div(),
          el('span', '', '滚轮缩放'),
          div(),
          el('span', '', 'W A S D  行走'),
        )
        if (!summaries.childElementCount) this.floater.append(hint)
      }
    }
  }
  private home() {
    if (this.changeBusy) return
    this.cancelPlan()
    this.close(false)
    this.resetSelection()
    if (this.stage.holding) this.stage.release()
    this.stage.goHome()
    this.rebuild()
    this.stage.canvas.focus({ preventScroll: true })
  }
  private escape() {
    if (this.marks.cancel()) return
    if (this.currentPanel) {
      this.close()
      return
    }
    if (this.changeBusy) {
      this.place.cancel()
      return
    }
    if (this.promptState.kind !== 'editing' || this.mode !== 'build') {
      this.cancelPlan()
      this.resetPrompt()
      this.rebuild()
    } else if (this.stage.holding) {
      this.stage.release()
      this.rebuild()
    } else if (this.stage.view.kind !== 'room') this.exitObject()
    else if (this.selected) this.select('')
    else {
      this.stage.canvas.focus({ preventScroll: true })
      this.stage.stopMovement()
    }
  }
  private exitObject() {
    this.cancelPlan()
    this.chat = undefined
    this.stage.leave()
    this.close(false)
    this.resetPrompt()
    if (this.selected) {
      const i = this.place.current.items.find((q) => q.id === this.selected)
      if (!i || i.stored || i.loaned) this.selected = ''
    }
    this.rebuild()
    this.stage.canvas.focus({ preventScroll: true })
  }
  select(id: string) {
    if (!this.active || this.changeBusy) return
    if (id && !this.place.current.items.some((i) => i.id === id)) return
    this.cancelPlan()
    this.chat = undefined
    this.resetPrompt()
    if (this.stage.view.kind !== 'room') this.stage.leave()
    if (this.stage.holding) this.stage.release()
    this.selected = id
    this.close(false)
    this.rebuild()
    this.stage.canvas.focus({ preventScroll: true })
  }
  private get item() {
    return this.place.current.items.find((q) => q.id === this.selected)
  }
  private openItem(id: string) {
    if (people(this.place.current).some((r) => r.id === id)) {
      this.meet(id)
      return
    }
    const i = getItem(this.place.current, id)
    this.inspect(i, i.kind === 'book' ? 'read' : i.vessel ? 'shape' : 'inspect')
  }
  private inspect(i: Item, kind: 'shape' | 'inspect' | 'read', page = 0) {
    if ((kind === 'shape' && !i.vessel) || (kind === 'read' && i.kind !== 'book')) return
    this.cancelPlan()
    this.resetPrompt()
    this.close(false)
    this.chat = undefined
    this.selected = i.id
    this.stage.enter(kind === 'read' ? { kind, id: i.id, page } : { kind, id: i.id })
    this.rebuild()
    this.stage.canvas.focus({ preventScroll: true })
  }
  private pick(id: string) {
    if (!id || this.changeBusy) return
    this.cancelPlan()
    this.resetPrompt()
    this.chat = undefined
    this.selected = id
    this.close(false)
    try {
      this.stage.carry(id)
      this.rebuild()
      this.stage.canvas.focus({ preventScroll: true })
    } catch (e) {
      this.error(e)
    }
  }
  private arrange() {
    const s = this.stage,
      d = s.holding!,
      i = getItem(this.place.current, d.id)
    this.infoText = el('small', '', s.dropHint)
    const name = group('two', el('b', '', '已拿起 · ' + i.name), this.infoText)
    const buttons = toolbar(
      '摆放物件',
      'pickbar sheet',
      name,
      div(),
      control('向左旋转', 'RotateCcw', () => s.rotateHeld(-Math.PI / 6), 'turn-left'),
      control('向右旋转', 'RotateCw', () => s.rotateHeld(Math.PI / 6), 'turn-right'),
      btn('收起', () => this.putAway(i), 'Backpack', 'quiet', 'store'),
      btn('放下', () => this.drop(), 'ArrowDownToLine', 'fill', 'drop'),
      control('取消摆放', 'X', () => this.escape(), 'cancel'),
    )
    this.bar.append(buttons)
  }
  private drop() {
    try {
      const op = this.stage.dropCommand()
      this.apply([op], '放置物品')
      this.stage.release()
      this.rebuild()
    } catch (e) {
      this.error(e)
      if (this.infoText) this.infoText.textContent = this.stage.dropHint
    }
  }
  private putAway(i: Item) {
    this.stage.release()
    if (this.stage.view.kind !== 'room') this.stage.leave()
    this.act([[i.stored ? 'take' : 'store', i.id]], i.stored ? '放回原位' : '收进随身包', () => {
      this.select('')
      this.toast(i.stored ? i.name + ' 已放回原位' : i.name + ' 已收进随身包')
    })
  }
  private borrow(i: Item) {
    const what = i.loaned ? '归还' : '借阅'
    this.act([[i.loaned ? 'return' : 'borrow', i.id]], what + i.name, () => {
      this.select('')
      this.toast(what + '成功 · 《' + i.name + '》' + (i.loaned ? '已放回桌面' : '已放入随身包'))
    })
  }
  private primary(i: Item): HTMLButtonElement {
    if (i.kind === 'book') return btn('翻开', () => this.inspect(i, 'read'), 'BookOpen', 'fill', 'read')
    if (i.vessel) return btn('拉坯', () => this.inspect(i, 'shape'), 'Vase', 'fill', 'shape')
    if (i.kind === 'lamp')
      return btn(
        i.lit ? '关灯' : '开灯',
        () => this.act([['switch', i.id]], i.lit ? '关灯' : '开灯'),
        'SunMoon',
        'fill',
        'switch',
      )
    return btn('细看', () => this.inspect(i, 'inspect'), 'ZoomIn', 'fill', 'inspect')
  }
  private metrics(i: Item) {
    const stats = readings(this.place.current, i)
    if (!stats.length) return
    const wrap = group('readings')
    for (const m of stats) {
      const item = group(
        'measure',
        el('span', '', m.label),
        el(
          'b',
          '',
          pretty(m.value) + (m.goal !== undefined ? ' / ' + pretty(m.goal) : '') + ' ' + m.unit,
        ),
      )
      if (m.goal !== undefined && m.start !== undefined && m.start !== m.goal) {
        const progress = el('progress')
        progress.max = 1
        progress.value = (m.value - m.start) / (m.goal - m.start)
        progress.setAttribute('aria-label', m.label)
        item.append(progress)
      }
      wrap.append(item)
    }
    return wrap
  }
  private extras(i: Item) {
    const abilitiesHere = abilities(this.place.current, i)
    if (!abilitiesHere.length) return
    const wrap = toolbar('自定义动作', 'extras')
    for (const a of abilitiesHere) {
      const b = btn(
        a.label,
        () => this.act([['invoke', i.id, a.label]], a.label),
        undefined,
        'soft',
        'invoke',
      )
      b.disabled = !a.enabled
      b.dataset.label = a.label
      wrap.append(b)
    }
    return wrap
  }
  private actions(i: Item) {
    const name = describe(
      i.name,
      kindNames[i.kind] +
        (i.vessel
          ? ' · ' + pretty(i.vessel.height * 100, 1) + ' cm'
          : i.kind === 'lamp'
            ? i.lit
              ? ' · 已开启'
              : ' · 已关闭'
            : ''),
    )
    const actual = toolbar(
      i.name,
      'objectrow',
      name,
      div(),
      this.primary(i),
      btn('拿起', () => this.pick(i.id), 'Hand', 'quiet', 'pick'),
    )
    if (i.kind === 'book')
      actual.append(btn('借阅', () => this.borrow(i), 'LibraryBig', 'quiet', 'borrow'))
    actual.append(
      btn('添加功能', () => this.openPrompt('tool'), 'WandSparkles', 'quiet toolbtn', 'tool'),
      control('更多操作', 'MoreHorizontal', () => this.panel('more'), 'more'),
      control('取消选择', 'X', () => this.select(''), 'clear'),
    )
    const stack = group('stack sheet')
    const stats = this.metrics(i),
      actions = this.extras(i)
    if (stats || actions) stack.append(group('abilities', stats ?? '', actions ?? ''))
    stack.append(actual)
    this.bar.append(stack)
  }
  private editBody(id: string, v: Vessel, revision?: number) {
    try {
      const i = getItem(this.place.current, id)
      this.apply([reshape(i, v)], '调整器形', revision === undefined ? {} : { expect: revision })
    } catch (e) {
      this.error(e)
    }
  }
  private measurements() {
    const i = this.item,
      v = i && (this.stage.previewBody(i.id) ?? i.vessel)
    if (!i || !v) return
    const stats = this.floater.querySelector<HTMLElement>('.vesselData')
    if (!stats) return
    const { capacityMl, clayCm3 } = vesselStats(v)
    stats.replaceChildren(
      el('b', '', i.name),
      stat('内腔容量', pretty(capacityMl, 0) + ' mL'),
      stat('坯体体积', pretty(clayCm3, 0) + ' cm³'),
      stat('径向壁厚', pretty(v.wall * 1000) + ' mm'),
    )
  }
  private exportBody(i: Item) {
    if (!i.vessel) return
    saveFile(filename(i.name) + '.stl', vesselSTL(i.vessel), 'model/stl')
    this.toast('已导出毫米制 STL · ' + i.name)
  }
  private palette(i: Item) {
    const swatches = toolbar('釉色与材质', 'palette')
    for (const t of tones) {
      const b = control(
        toneNames[t],
        'Check',
        () => this.act([['paint', i.id, t]], '改为' + toneNames[t]),
        'tone',
        'swatch',
      )
      b.dataset.tone = t
      b.style.setProperty('--tone', '#' + pigments[t].toString(16).padStart(6, '0'))
      b.setAttribute('aria-pressed', String(t === i.tone))
      swatches.append(b)
    }
    return swatches
  }
  private back(label: string) {
    this.toolbar.append(btn(label, () => this.exitObject(), 'ChevronLeft', 'back sheet', 'back'))
  }
  private studio(i: Item, kind: 'shape' | 'inspect') {
    this.back('回到空间')
    const plain = btn(
      this.stage.plain ? '看实景' : '素色背景',
      () => {
        this.stage.backdrop(!this.stage.plain)
        this.rebuild()
      },
      'Layers',
      'sheet bgSwitch',
      'backdrop',
    )
    this.toolbar.append(plain)
    if (i.vessel) {
      const stats = group('vesselData sheet')
      this.floater.append(stats)
      this.measurements()
    } else {
      const dims = extent(geometry(this.place.current, i))
      this.floater.append(
        group(
          'vesselData sheet',
          el('b', '', i.name),
          stat('高度', pretty(dims.height * 100) + ' cm'),
          el('span', 'muted', i.info ?? '拖动查看各个角度'),
        ),
      )
    }
    const controls = toolbar('物件编辑', 'editor sheet', this.palette(i))
    if (i.vessel) {
      controls.append(div())
      if (kind === 'shape') {
        const setWall = (d: number) => {
          const wall = Math.round((i.vessel!.wall + d) * 10000) / 10000
          if (wall >= 0.002 && wall <= 0.01) this.editBody(i.id, { ...i.vessel!, wall })
        }
        const thickness = toolbar(
          '壁厚',
          'wall',
          control('减薄 0.5 毫米', 'Minus', () => setWall(-0.0005), 'thinner'),
          el('span', '', '壁厚'),
          control('加厚 0.5 毫米', 'Plus', () => setWall(0.0005), 'thicker'),
        )
        controls.append(thickness)
      } else controls.append(btn('拉坯', () => this.inspect(i, 'shape'), 'Vase', 'quiet', 'shape'))
      controls.append(btn('导出 STL', () => this.exportBody(i), 'Download', 'light', 'stl'))
    }
    controls.append(btn('完成', () => this.exitObject(), 'Check', 'fill', 'finish'))
    if (kind === 'shape') this.bar.append(el('div', 'tip', '拖动轮廓调整形状，拖动空白处旋转视角'))
    this.bar.append(controls)
  }
  private read(i: Item, page: number) {
    this.back('合上书')
    const nav = toolbar('翻页', 'reader sheet')
    const prev = control('上一页', 'ChevronLeft', () => this.turnPage(-2), 'prev'),
      next = control('下一页', 'ChevronRight', () => this.turnPage(2), 'next')
    const total = this.stage.totalPages,
      step = this.stage.pageStep
    prev.disabled = page === 0
    next.disabled = page + step >= total
    nav.append(
      el('b', 'bookTitle', i.name),
      div(),
      prev,
      el(
        'span',
        'pages',
        String(page + 1) + (step === 2 && page + 1 < total ? '–' + (page + 2) : '') + ' / ' + total,
      ),
      next,
      div(),
      btn('笔记', () => this.panel('more'), 'PencilLine', 'quiet', 'write'),
      btn(
        i.loaned ? '归还' : '借阅',
        () => this.borrow(i),
        'BookOpen',
        'fill',
        i.loaned ? 'return' : 'borrow',
      ),
    )
    this.bar.append(nav)
  }
  private turnPage(delta: number) {
    const v = this.stage.view
    delta = Math.sign(delta) * this.stage.pageStep
    if (v.kind !== 'read' || v.page + delta < 0 || v.page + delta >= this.stage.totalPages) return
    this.inspect(getItem(this.place.current, v.id), 'read', v.page + delta)
  }
  private async infer(input: PlannerInput, ticket: Ticket) {
    if (!this.planner || !this.useLocal) throw Error('未启用本机推理')
    const name = this.planner.name,
      start = performance.now()
    try {
      const result = checkedPlan(input, await this.planner.plan(input, ticket.signal))
      this.log(
        receipt(
          { build: '生成空间', tool: '生成功能', talk: '人物对话' }[input.mode],
          name,
          start,
          input,
          result,
          true,
          result.usage,
        ),
      )
      return result
    } catch (e) {
      this.log(
        receipt(
          '推理未完成',
          name,
          start,
          input,
          {},
          true,
          e instanceof PlanError ? e.usage : undefined,
          errorText(e),
        ),
      )
      throw e
    }
  }
  private async generate(prompt: string) {
    if (!prompt || this.changeBusy || this.promptState.kind === 'planning') return
    this.cancelPlan()
    const revision = this.place.revision
    const ticket = this.place.start(),
      mode = this.mode
    const start = performance.now()
    this.draftError = ''
    this.promptState = { kind: 'planning', text: prompt, ticket }
    this.rebuild()
    try {
      const byModel = mode !== 'add' && this.useLocal
      const source = byModel ? '模型' : '快捷'
      let proposal: Draft
      if (mode === 'add') {
        const ops = newObjects(prompt)
        this.place.check(ops)
        proposal = { kind: 'add', ops, source, ms: performance.now() - start, revision }
      } else if (mode === 'tool') {
        const i = this.item
        if (!i) throw Error('请先选中一件物品')
        const result = byModel
          ? await this.infer({ mode, prompt, context: '物品是' + kindNames[i.kind] + '。' }, ticket)
          : undefined
        const tool = result && 'tool' in result ? result.tool : ruleTool(prompt)
        this.place.check([attachOp(i.id, tool)])
        proposal = {
          kind: 'tool',
          id: i.id,
          tool,
          source,
          usage: result?.usage,
          ms: performance.now() - start,
          revision,
        }
      } else {
        const result = byModel ? await this.infer({ mode, prompt }, ticket) : undefined
        const { world: proposed, corrected } =
          result && 'world' in result
            ? alignWorld(prompt, { ...result.world, seed: hash(prompt) })
            : { world: fromPrompt(prompt), corrected: [] }
        const world = arrange(proposed, prompt)
        this.place.compile(world)
        proposal = {
          kind: 'build',
          world,
          corrected,
          source,
          usage: result?.usage,
          ms: performance.now() - start,
          revision,
        }
        if (corrected.length && this.place.active(ticket))
          this.log(receipt('保留指定属性', '框架', performance.now(), prompt, corrected, false))
      }
      if (!this.place.active(ticket)) return
      if (!byModel) this.log(receipt(modeLabel[mode], '本地规则', start, prompt, proposal, false))
      this.place.cancel()
      this.promptState = { kind: 'review', text: prompt, draft: proposal }
      this.rebuild()
    } catch (e) {
      if (!this.place.active(ticket)) return
      this.place.cancel()
      this.promptState = { kind: 'editing', text: prompt }
      this.draftError = errorText(e).slice(0, 150)
      this.rebuild()
    }
  }
  private async accept(draft: Draft) {
    if (this.changeBusy || this.promptState.kind !== 'review' || draft !== this.promptState.draft)
      return
    if (draft.revision !== this.place.revision) {
      this.cancelPlan()
      this.rebuild()
      return
    }
    this.promptState = { kind: 'editing', text: this.promptState.text }
    try {
      if (draft.kind === 'build') {
        const ok = await this.switchWorld(
          draft.world,
          '生成' + draft.world.title,
          draft.source,
          draft.usage,
        )
        if (!ok) return
        this.toast('已进入' + draft.world.title + ' · 可撤销回到之前的空间')
      } else {
        const ops = draft.kind === 'add' ? draft.ops : [attachOp(draft.id, draft.tool)]
        const ok = await this.patch(
          ops,
          draft.kind === 'add' ? '添置物品' : '添加' + draft.tool.label,
          { source: draft.source, usage: draft.usage, expect: draft.revision },
        )
        if (!ok) return
        const id =
          draft.kind === 'tool'
            ? draft.id
            : draft.ops.some((o) => o[0] === 'spawn')
              ? this.place.current.items.at(-1)?.id
              : ''
        this.resetPrompt()
        this.select(id ?? '')
        if (id) this.stage.center(id)
        this.toast(
          draft.kind === 'add' ? '已经摆好，可以拿起移动' : '功能已挂在物件上，直接点击即可记录',
        )
      }
    } catch (e) {
      this.error(e)
    }
  }
  private openPrompt(mode: Intent = 'build', text = '') {
    if (!legalPlans.has(mode) || this.changeBusy) return
    if (mode === 'tool' && !this.item) {
      this.toast('先点一件物品，再给它添加功能')
      return
    }
    this.cancelPlan()
    this.close(false)
    this.chat = undefined
    if (this.stage.view.kind !== 'room') this.stage.leave()
    if (this.stage.holding) this.stage.release()
    if (mode !== 'tool') this.selected = ''
    this.mode = mode
    this.promptState = { kind: 'editing', text }
    this.draftError = ''
    this.rebuild()
    this.inputBox?.focus()
  }
  private prompt() {
    const step = this.promptState,
      mode = this.mode
    if (step.kind === 'planning') {
      const waiting = group(
        'prompt sheet',
        sym('LoaderCircle', 19),
        el('span', 'stretch', mode === 'build' ? '正在设计空间…' : '正在组装功能…'),
        btn(
          '停止',
          () => {
            this.cancelPlan()
            this.rebuild()
          },
          'CircleStop',
          'quiet',
          'cancel-model',
        ),
      )
      this.bar.append(waiting)
      return
    }
    if (step.kind === 'review') {
      const d = step.draft
      const preview = group('preview sheet')
      let heading = '',
        details = ''
      if (d.kind === 'build') {
        const w = d.world
        heading = w.title
        details = [
          skies[w.sky ?? 'coast'],
          w.room ? w.room.stations.length + ' 处展台' : layouts[w.layout ?? 'pavilion'],
          w.resident,
          w.items.map((i) => i.name).join('、'),
        ]
          .filter(Boolean)
          .join(' · ')
      } else if (d.kind === 'tool') {
        const t = d.tool
        heading = (this.item?.name ?? '物件') + ' · ' + t.label
        details = `从 ${t.start} ${t.unit} 开始，每次${t.step > 0 ? '增加' : '减少'} ${Math.abs(t.step)} ${t.unit}，到 ${t.goal} ${t.unit} 停止。`
      } else {
        heading = '添加 ' + d.ops.length + ' 项'
        details = d.ops.map((o) => o[2]).join('、')
      }
      const meta = d.usage
        ? (this.planner?.name ?? '模型') +
          ' · ' +
          d.usage.input +
          ' 入 / ' +
          d.usage.output +
          ' 出 token'
        : '本地规则 · 无模型调用'
      preview.append(
        group(
          'previewTop',
          el('small', 'muted', meta + ' · ' + pretty(d.ms, 0) + ' ms'),
          control('放弃预览', 'X', () => this.escape(), 'cancel-preview'),
        ),
        el('b', '', heading),
        el('p', '', details),
      )
      if (d.kind === 'build' && d.corrected.length)
        preview.append(el('small', 'muted', '按原话校准 · ' + d.corrected.join('、')))
      const tools = row(
        btn('修改描述', () => this.openPrompt(mode, step.text), 'PencilLine', 'quiet', 'revise'),
        btn(
          d.kind === 'build' ? '进入空间' : d.kind === 'tool' ? '添加到物品' : '摆进来',
          () => void this.accept(d),
          'Check',
          'fill',
          'accept',
        ),
      )
      preview.append(tools)
      this.bar.append(preview)
      return
    }
    const placeholder =
      mode === 'tool'
        ? '每次喝 200 毫升，目标 1600 毫升'
        : mode === 'build'
          ? '描述想去的地方，或想遇见的人…'
          : '两只青釉茶杯和一盏灯…'
    const { area, input, send } = form('描述需求', step.text, placeholder, (v) => void this.generate(v))
    this.inputBox = input
    input.addEventListener('input', () => {
      if (this.promptState.kind === 'editing') this.promptState.text = input.value
    })
    const run = () => void this.generate(input.value.trim() || placeholder.replace(/…$/, ''))
    const name = btn(
      modeLabel[mode],
      () => this.panel('make'),
      mode === 'tool' ? 'WandSparkles' : mode === 'build' ? 'Sparkles' : 'CirclePlus',
      'mode',
      'intent-menu',
    )
    name.append(sym('ChevronDown', 13))
    const source = el('button', 'source')
    source.dataset.source = ''
    source.type = 'button'
    source.addEventListener('click', () => this.panel('settings'))
    const strip = group('prompt sheet', name, div(), area)
    strip.setAttribute('aria-label', modeLabel[mode])
    area.insertBefore(source, send)
    input.addEventListener('focus', () => {
      this.stage.stopMovement()
      this.deck.classList.add('composing')
    })
    input.addEventListener('blur', () => this.deck.classList.remove('composing'))
    if (mode !== 'build' || this.draftError) {
      const option = group('suggest')
      if (mode === 'tool') option.append(btn('试用喝水记录', run, 'CupSoda', 'sample', 'sample-tool'))
      if (mode === 'add') option.append(btn('试试这个组合', run, 'Plus', 'sample', 'sample-objects'))
      option.append(
        control(
          '关闭生成',
          'X',
          () => {
            this.cancelPlan()
            this.resetPrompt()
            this.rebuild()
          },
          'cancel-create',
          'sheet',
        ),
      )
      this.bar.append(option)
    }
    if (this.draftError) {
      const error = group('problem sheet', el('span', '', this.draftError))
      if (this.useLocal)
        error.append(
          btn(
            '用本地规则重试',
            () => {
              this.useLocal = false
              void this.generate(step.text)
            },
            'RefreshCw',
            'quiet',
            'retry-rule',
          ),
        )
      this.bar.append(error)
    }
    this.bar.append(strip)
    this.updateMode()
  }
  private nearest() {
    const r = people(this.place.current)[0]
    if (!r) {
      this.panel('add')
      return
    }
    this.meet(r.id)
  }
  private meet(id: string) {
    const w = this.place.current,
      r = people(w).find((r) => r.id === id)
    if (!r) return
    this.cancelPlan()
    this.resetPrompt()
    this.close(false)
    const i = this.item ?? w.items.find((i) => !i.stored && !i.loaned)
    this.chat = {
      person: r,
      item: i?.id,
      history: [
        {
          who: r.name,
          text:
            r.intro ??
            '你好，我是' +
              r.name +
              '。' +
              (i ? '想聊聊「' + i.name + '」吗？' : '这里还空着，要不要添几件东西？'),
        },
      ],
    }
    this.stage.enter({ kind: 'chat', id })
    this.rebuild()
    this.stage.canvas.focus({ preventScroll: true })
  }
  private async ask(c: ChatState, prompt: string) {
    if (c !== this.chat || c.ticket) return
    this.cancelPlan()
    const ticket = this.place.start(),
      w = this.place.current
    const i = w.items.find((q) => q.id === c.item)
    const options = i ? choices(w, i) : []
    c.suggested = undefined
    c.ticket = ticket
    c.history.push({ who: '我', text: prompt })
    this.rebuild()
    const start = performance.now()
    try {
      const result = this.useLocal
        ? await this.infer(
            {
              mode: 'talk',
              prompt,
              context: talkContext(w, c.person, i),
              actions: options.map((a) => a.label),
            },
            ticket,
          )
        : undefined
      if (!this.place.active(ticket) || c !== this.chat) return
      const reply =
        result && 'reply' in result ? result.reply : scriptedTalk(w, c.person, i, prompt, options)
      if (!result) this.log(receipt('人物回答', '本地规则', start, prompt, reply, false))
      c.history.push({ who: c.person.name, text: reply.text })
      c.suggested = options.find((a) => a.label === reply.action)
      if (c.history.length > 12) c.history.splice(0, c.history.length - 12)
      this.stage.wave(c.person.id)
    } catch (e) {
      if (!this.place.active(ticket) || c !== this.chat) return
      c.history.push({ who: '系统', text: errorText(e).slice(0, 150) })
    } finally {
      if (c === this.chat && this.place.active(ticket)) {
        this.place.cancel()
        c.ticket = undefined
        this.rebuild()
      }
    }
  }
  private takeSuggestion(a: Choice) {
    const c = this.chat
    if (!c || c.ticket || c.item !== a.id) return
    const i = getItem(this.place.current, a.id)
    if (!choices(this.place.current, i).some((opt) => JSON.stringify(opt) === JSON.stringify(a))) return
    if (a.view === 'read' || a.view === 'shape' || a.view === 'inspect') {
      this.inspect(i, a.view)
      return
    }
    if (a.op)
      this.act([a.op], a.label, () => {
        this.exitObject()
        this.select(a.op?.[0] === 'borrow' ? '' : a.id)
        this.toast('已执行 · ' + a.label)
      })
  }
  private dialogue(c: ChatState) {
    const r = c.person,
      w = this.place.current,
      i = w.items.find((i) => i.id === c.item)
    this.back('结束交谈')
    const away = this.stage.away(r.id)
    const panel = group('chat sheet')
    panel.append(
      group(
        'chatTop',
        describe(r.name, r.role ?? (r.style === 'reader' ? '图书管理员' : '陶艺师')),
        el('span', 'stretch'),
        btn(
          away ? '请回原位' : '请到身边',
          () => {
            this.exitObject()
            if (!(away ? this.stage.sendBack(r.id) : this.stage.call(r.id)))
              this.toast('附近没有足够的落脚处，试试走到空地再邀请')
            else this.toast(r.name + (away ? ' 正在回原位' : ' 正在走过来'), 1100)
          },
          'Footprints',
          'quiet',
          'come',
        ),
      ),
    )
    const list = group('transcript')
    list.setAttribute('role', 'log')
    for (const msg of c.history)
      list.append(el('p', msg.who === '我' ? 'mine' : msg.who === '系统' ? 'warning' : '', msg.text))
    if (c.ticket) list.append(el('p', 'muted', '正在想…'))
    panel.append(list)
    const options = i ? choices(w, i) : []
    if (c.suggested && i) {
      const note = consequence(w, i, c.suggested)
      if (note) panel.append(el('p', 'forecast', '采纳后 · ' + note))
      panel.append(
        btn(
          '采纳建议 · ' + c.suggested.label,
          () => this.takeSuggestion(c.suggested!),
          'Check',
          'fill',
          'accept-suggestion',
        ),
      )
    }
    if (i && !c.ticket) {
      const picks = group('chatChips')
      for (const a of options.filter((a) => a.label !== c.suggested?.label).slice(0, 2))
        picks.append(btn(a.label, () => this.takeSuggestion(a), undefined, 'soft', 'direct-action'))
      picks.append(
        btn(
          '聊聊' + i.name,
          () => void this.ask(c, '请介绍一下' + i.name),
          'MessageCircle',
          'soft',
          'ask-item',
        ),
      )
      panel.append(picks)
    }
    const entry = form('发送消息', '', '想问' + r.name + '什么？', (s) => void this.ask(c, s))
    entry.input.disabled = entry.send.disabled = !!c.ticket
    panel.append(
      entry.area,
      el(
        'small',
        'muted',
        this.useLocal ? '本机 AI 回答，建议需手动采纳' : '本地规则回答 · 点击建议才会执行',
      ),
    )
    this.bar.append(panel)
    clearTimeout(this.chatTimer)
    this.chatTimer = window.setTimeout(() => (list.scrollTop = list.scrollHeight))
  }
  private close(focus = true) {
    if (!this.currentPanel) return
    this.currentPanel = undefined
    this.side.hidden = this.shade.hidden = true
    this.headers.inert = this.rail.inert = this.area.inert = false
    this.side.replaceChildren()
    this.rail
      .querySelectorAll('button')
      .forEach((b) =>
        b.classList.toggle('on', b.dataset.action === 'home' && this.stage.view.kind === 'room'),
      )
    if (focus)
      (this.openedFrom?.isConnected ? this.openedFrom : this.stage.canvas).focus({
        preventScroll: true,
      })
  }
  private trap(e: KeyboardEvent) {
    if (!this.currentPanel || e.key !== 'Tab') return
    const all = [
      ...this.side.querySelectorAll<HTMLElement>(
        'button:not(:disabled),input:not(:disabled),select,textarea,[href]',
      ),
    ].filter((n) => n.getClientRects().length)
    if (!all.length) return
    if (e.shiftKey && this.root.activeElement === all[0]) {
      e.preventDefault()
      all.at(-1)?.focus()
    } else if (!e.shiftKey && this.root.activeElement === all.at(-1)) {
      e.preventDefault()
      all[0].focus()
    }
  }
  private panel(kind: Panel) {
    if (!this.active || this.changeBusy) return
    if (!this.currentPanel && this.root.activeElement instanceof HTMLElement)
      this.openedFrom = this.root.activeElement
    this.stage.stopMovement()
    this.currentPanel = kind
    this.side.hidden = this.shade.hidden = false
    this.headers.inert = this.rail.inert = this.area.inert = true
    const label = {
      statement: this.place.current.statement?.title ?? '清单',
      places: '切换空间',
      stuff: '空间里的物件',
      bag: '随身包',
      settings: '画面与推理',
      help: '如何操作',
      developer: '开发台',
      add: '添加物品与人物',
      more: this.item?.name ?? '物品',
      menu: '菜单',
      make: '按需生成',
    }[kind]
    this.side.dataset.panel = kind
    this.side.setAttribute('aria-label', label)
    const close = control('关闭面板', 'X', () => this.close(), 'close')
    const head = group('panelHead', el('h2', '', label), el('span', 'stretch'), close)
    const body = group('panelBody')
    this.side.replaceChildren(head, body)
    const w = this.place.current
    const go = (k: Panel) => () => this.panel(k)
    switch (kind) {
      case 'statement': {
        const sum = statement(w)
        if (!sum) break
        body.append(
          group('stats', ...sum.metrics.map((m) => stat(m.label, pretty(m.value) + ' ' + m.unit))),
        )
        for (const entry of sum.entries) {
          const b = btn(
            entry.name,
            () => {
              this.close()
              this.select(entry.id)
              this.stage.center(entry.id)
            },
            'Box',
            'listing',
            'statement-item',
          )
          b.querySelector('span')!.replaceWith(
            describe(
              entry.name,
              entry.metrics.map((m) => m.label + ' ' + pretty(m.value) + m.unit).join(' · '),
            ),
          )
          b.append(sym('ArrowUpRight', 14))
          body.append(b)
        }
        const fmt = (m: { label: string; value: number; unit: string }) =>
          m.label + ' ' + pretty(m.value) + ' ' + m.unit
        body.append(
          btn(
            '导出清单',
            () => {
              const lines = [
                w.title + ' · ' + sum.title,
                '',
                ...sum.entries.map((e) => e.name + '    ' + e.metrics.map(fmt).join('    ')),
                '',
                sum.metrics.map(fmt).join('    '),
              ]
              saveFile(
                filename(w.title + '-' + sum.title) + '.txt',
                lines.join('\n') + '\n',
                'text/plain;charset=utf-8',
              )
            },
            'Download',
            'fill wide',
            'export-statement',
          ),
          el('p', 'muted note', '清单保存在本机。演示价格仅供试用，不会下单或付款。'),
        )
        break
      }
      case 'menu': {
        for (const [name, ic, key] of [
          ['空间', 'Compass', 'places'],
          ['物件', 'Box', 'stuff'],
          ['添加', 'CirclePlus', 'add'],
          ['画面与推理', 'SlidersHorizontal', 'settings'],
          ['如何操作', 'CircleHelp', 'help'],
        ] as const)
          body.append(btn(name, go(key), ic, 'menuitem'))
        const u = btn(
          '撤销',
          () => {
            this.close()
            this.history('undo')
          },
          'Undo2',
          'menuitem',
          'undo',
        )
        u.disabled = !this.place.canUndo
        const r = btn(
          '重做',
          () => {
            this.close()
            this.history('redo')
          },
          'Redo2',
          'menuitem',
          'redo',
        )
        r.disabled = !this.place.canRedo
        body.append(
          u,
          r,
          btn('回到桌边', () => this.home(), 'Focus', 'menuitem', 'reset-view'),
        )
        break
      }
      case 'places': {
        const stored = this.shelf.list()
        const worlds = [
          ...this.catalog.map((s) => this.shelf.find(s.title) ?? s),
          ...stored.filter((s) => !this.catalog.some((t) => t.title === s.title)),
        ]
        if (!worlds.some((s) => s.title === w.title)) worlds.push(w)
        body.append(
          btn('描述一个新空间', () => this.openPrompt('build'), 'Sparkles', 'fill wide', 'new-world'),
          title('我的空间'),
        )
        for (const [index, q] of worlds.entries()) {
          const b = btn(
            q.title,
            () => {
              void this.switchWorld(q, '进入' + q.title, '快捷').catch((e) => this.error(e))
            },
            ({ coast: 'Waves', grove: 'Trees', dusk: 'Sun' } as const)[q.sky ?? 'coast'],
            'listing',
            'world',
          )
          b.dataset.name = q.title
          b.dataset.index = String(index)
          b.classList.toggle('current', q.title === w.title)
          b.querySelector('span')!.replaceWith(
            describe(
              q.title,
              [
                q.room ? '展廊' : layouts[q.layout ?? 'pavilion'],
                q.resident,
                q.items.length + ' 件物品',
              ]
                .filter(Boolean)
                .join(' · '),
            ),
          )
          b.append(sym(q.title === w.title ? 'Check' : 'ChevronRight', 16))
          body.append(b)
        }
        const original = this.catalog.find((q) => q.title === w.title)
        if (original)
          body.append(
            btn(
              '还原此空间初始布置',
              () => void this.switchWorld(original, '还原初始布置', '快捷').catch((e) => this.error(e)),
              'RotateCcw',
              'quiet wide',
              'reset-world',
            ),
          )
        body.append(
          el(
            'p',
            'muted note',
            this.shelf.persistent
              ? '当前浏览器按名称保留最近十个空间。重名会更新同一份存档，需要长期保存时可以导出。'
              : '当前会话使用内存。可在开发台导出完整空间。',
          ),
        )
        break
      }
      case 'bag':
      case 'stuff': {
        const bag = kind === 'bag'
        const list = w.items.filter((i) => (bag ? i.loaned || i.stored : !i.stored && !i.loaned))
        if (!list.length)
          body.append(
            el(
              'p',
              'note',
              bag
                ? '包里还没有物品。拿起物品后可以收进来，借走的书也会出现在这里。'
                : '房间里还没有物品。',
            ),
          )
        for (const i of list) {
          const b = btn(
            i.name,
            () => {
              this.close()
              if (bag) this.inspect(i, i.kind === 'book' ? 'read' : 'inspect')
              else {
                this.select(i.id)
                this.stage.center(i.id)
              }
            },
            itemIcon[i.kind],
            'listing',
            'locate',
          )
          b.dataset.id = i.id
          b.querySelector('span')!.replaceWith(
            describe(
              i.name,
              bag
                ? i.loaned
                  ? '借阅中 · 可阅读'
                  : '随身物品'
                : surface(this.place.room, i.surface).label + ' · ' + kindNames[i.kind],
            ),
          )
          b.append(sym('ArrowUpRight', 15))
          body.append(b)
          if (bag)
            body.append(
              btn(
                i.loaned ? '归还书籍' : '放回原位',
                () => {
                  this.close()
                  if (i.loaned) this.borrow(i)
                  else this.putAway(i)
                },
                'ArrowUpFromLine',
                'quiet bagAction',
                i.loaned ? 'return' : 'take',
              ),
            )
        }
        if (!bag) {
          body.append(title('人物'))
          for (const r of people(w))
            body.append(btn(r.name, () => this.meet(r.id), 'MessageCircle', 'menuitem', 'meet'))
          body.append(btn('添加到空间', go('add'), 'Plus', 'fill wide'))
        }
        if (bag) {
          const moved = this.shelf
            .list()
            .filter((q) => q.title !== w.title && q.items.some((i) => i.stored))
          if (moved.length)
            body.append(
              title('其他空间的随身物品'),
              el('p', 'muted note', '把物品和它的功能复制过来。两份记录各自保存。'),
            )
          for (const other of moved)
            for (const it of other.items.filter((i) => i.stored)) {
              const b = btn(
                it.name,
                async () => {
                  try {
                    const next = copyInto(w, other, it.id, this.place.options)
                    if (await this.switchWorld(next.world, '带入' + it.name, '导入')) {
                      this.select(next.id)
                      this.stage.center(next.id)
                    }
                  } catch (e) {
                    this.error(e)
                  }
                },
                itemIcon[it.kind],
                'listing',
                'bring',
              )
              b.dataset.owner = it.id
              b.querySelector('span')!.replaceWith(describe(it.name, '从' + other.title + '复制到这里'))
              b.append(sym('ArrowRightLeft'))
              body.append(b)
            }
        }
        if (bag && list.length)
          body.append(
            btn(
              '导出随身清单',
              () =>
                downloadJson(w.title + ' · 随身清单', {
                  version: 1,
                  place: w.title,
                  books: list
                    .filter((i) => i.loaned)
                    .map(({ name, author, id }) => ({ id, name, author })),
                  objects: list
                    .filter((i) => i.stored)
                    .map(({ name, id, kind }) => ({ id, name, kind })),
                }),
              'Download',
              'light wide',
              'export-bag',
            ),
          )
        break
      }
      case 'settings': {
        const mode = this.stage.painter.mode
        body.append(title('渲染档位'))
        for (const q of Object.keys(levels) as Quality[]) {
          const level = levels[q]
          const b = btn(
            { eco: '省电', balanced: '均衡', fine: '精细' }[q],
            () => {
              this.quality(q)
              this.panel('settings')
            },
            q === 'eco' ? 'Leaf' : q === 'balanced' ? 'Layers' : 'ScanLine',
            'listing',
            'quality',
          )
          b.dataset.mode = q
          b.querySelector('span')!.replaceWith(
            describe(
              b.textContent ?? q,
              '运动上限 ' + level.rate + ' 帧/秒 · 静止约 ' + pretty(level.still / 1e6, 2) + ' MP 上限',
            ),
          )
          if (mode === q) {
            b.classList.add('current')
            b.append(sym('Check', 16))
          }
          body.append(b)
        }
        body.append(
          el('p', 'muted note', '静止后只精绘一帧，等待下一次操作。实际尺寸和速度取决于视口与设备。'),
          title('本机推理'),
        )
        const choice = btn(
          this.useLocal ? '切换为本地规则' : '使用本机模型',
          () => {
            this.useLocal = !this.useLocal
            this.cancelPlan()
            this.rebuild()
            this.panel('settings')
          },
          'Sparkles',
          'light wide',
          'local',
        )
        choice.disabled = !this.detected
        body.append(
          el(
            'p',
            'note',
            this.detected
              ? this.useLocal
                ? '当前使用 ' + this.planner?.name + '。只发送描述、当前物品摘要与可用动作。'
                : '当前使用本地规则，无推理调用。'
              : '本次未连接模型。内置规则可识别空间和物品，以及带两个整数的计数需求。',
          ),
          choice,
        )
        body.append(
          title('观察场景'),
          btn(
            this.stage.normalPass ? '恢复材质' : '查看表面法线',
            () => {
              this.stage.showNormals(!this.stage.normalPass)
              this.close()
            },
            'Layers',
            'menuitem',
            'normals',
          ),
          btn(
            '旋转环境光景',
            () => {
              this.stage.rotateEnvironment(0.125)
              this.close()
            },
            'SunMoon',
            'menuitem',
            'spin',
          ),
        )
        const environment = row()
        for (const [key, label] of Object.entries(skies)) {
          const b = btn(
            label,
            () => {
              this.close()
              this.act([['sky', key as Palette]], '更换到' + label)
            },
            undefined,
            'soft',
            'sky',
          )
          b.setAttribute('aria-pressed', String(key === w.sky))
          environment.append(b)
        }
        body.append(environment)
        break
      }
      case 'help': {
        const pairs = [
          ['点击物件', '拿起、上釉、借阅或给物品添加功能。拖动物件可以直接换位置。'],
          ['点击人物', '在空间里交谈、采纳建议，或者请对方走到你身边。'],
          [
            '环顾与行走',
            '拖动空白处环顾，滚轮或双指缩放，点击地板走过去。电脑可用 W A S D 移动，方向键转身。',
          ],
          ['近看与拉坯', '双击物件细看。拖动器物的轮廓点，腹径点还可以上下移动。按住 Shift 细调。'],
          ['生成与撤销', '按 F 描述一个地方。按 H 回到桌边，Esc 返回，⌘ Z 或 Ctrl Z 撤销。'],
          ['带入自己的书', '直接拖进 TXT 或 Markdown，或在添加菜单中选择本机文本。'],
          ['开发台', '编辑空间 JSON、检查每次模型用量，或导出完整的应用数据。'],
        ]
        for (const [a, b] of pairs) body.append(describe(a, b))
        body.append(btn('回到桌边', () => this.home(), 'Focus', 'fill wide'))
        break
      }
      case 'developer':
        benchPanel(body, this, this.page, (p) => {
          this.page = p
          this.panel('developer')
        })
        break
      case 'add': {
        const file = el('input')
        file.type = 'file'
        file.accept = '.txt,.md,text/plain,text/markdown'
        file.hidden = true
        file.setAttribute('aria-label', '选择本机文本')
        file.addEventListener('change', () => {
          const f = file.files?.[0]
          if (f) void this.importBook(f).catch((e) => this.error(e))
          file.value = ''
        })
        body.append(
          file,
          btn('把本机文本做成书', () => file.click(), 'NotebookPen', 'light wide', 'open-text'),
          btn(
            '一句话添置物品',
            () => this.openPrompt('add'),
            'Sparkles',
            'fill wide',
            'describe-objects',
          ),
          title('物件'),
        )
        const tray = group('pickgrid')
        for (const k of kinds) {
          const name = kindNames[k],
            tone = tones[w.items.length % tones.length]
          const b = btn(
            name,
            () => {
              this.close()
              this.act([['spawn', k, name + ' ' + (w.items.length + 1), tone]], '添加' + name, () => {
                const i = this.place.current.items.at(-1)!
                this.select(i.id)
                this.stage.center(i.id)
              })
            },
            itemIcon[k],
            'option',
            'spawn',
          )
          b.dataset.kind = k
          tray.append(b)
        }
        body.append(tray, title('邀请来客'))
        for (const [key, label, name] of [
          ['reader', '馆员', '陆平'],
          ['potter', '陶艺师', '唐荷'],
        ] as const)
          body.append(
            btn(
              label,
              () => {
                this.close()
                this.act([['invite', key, name]], '邀请' + name, () =>
                  this.meet(people(this.place.current).at(-1)!.id),
                )
              },
              'PersonStanding',
              'menuitem',
              'invite',
            ),
          )
        break
      }
      case 'more': {
        const i = this.item
        if (!i) break
        body.append(el('p', 'note', facts(i, w)))
        if (i.kind === 'book') {
          const text = el('textarea', 'notes')
          text.placeholder = '写下你的读书笔记…'
          text.setAttribute('aria-label', '添加一段书页')
          text.maxLength = 256
          const save = btn(
            '附在书末',
            () => {
              const v = text.value.trim()
              if (!v) {
                text.focus()
                return
              }
              this.act([['write', i.id, i.pages?.length ?? 0, v]], '追加读书笔记', () => {
                this.close()
                this.toast('笔记已附在书末')
              })
            },
            'NotebookPen',
            'light wide',
            'save-note',
          )
          save.disabled = (i.pages?.length ?? 0) >= 16
          body.append(text, save)
        }
        body.append(
          btn('仔细看看', () => this.inspect(i, 'inspect'), 'ZoomIn', 'menuitem', 'inspect'),
          btn('和主理人聊聊', () => this.nearest(), 'MessageCircle', 'menuitem', 'discuss'),
        )
        if (!i.loaned)
          body.append(
            btn(
              '收进随身包',
              () => {
                this.close()
                this.putAway(i)
              },
              'Backpack',
              'menuitem',
              'store',
            ),
          )
        if (i.vessel)
          body.append(btn('导出 STL', () => this.exportBody(i), 'Download', 'menuitem', 'stl'))
        body.append(title('物品名称'))
        const rename = form(
          '物品名称',
          i.name,
          '新的物品名称',
          (s) => this.act([['name', i.id, s]], '更改名称', () => this.close()),
          32,
        )
        body.append(rename.area)
        if (!i.loaned)
          body.append(
            btn(
              '移出空间',
              () => {
                this.exitObject()
                this.select('')
                this.act([['remove', i.id]], '移出物品', () => this.toast('已移出，可撤销'))
              },
              'Trash2',
              'menuitem danger',
              'remove',
            ),
          )
        break
      }
      case 'make': {
        body.append(
          btn('造个空间', () => this.openPrompt('build'), 'Sparkles', 'menuitem', 'mode-build'),
          btn('添置物品', () => this.openPrompt('add'), 'CirclePlus', 'menuitem', 'mode-add'),
          btn(
            '添加功能',
            () => {
              if (!this.item) this.selected = w.items.find((i) => !i.stored && !i.loaned)?.id ?? ''
              if (!this.item) {
                this.toast('请先放一件物品')
                return
              }
              this.openPrompt('tool')
            },
            'WandSparkles',
            'menuitem',
            'mode-tool',
          ),
          title('试着描述'),
        )
        for (const s of [
          '海边展厅，一件雕塑、一只青色花瓶和一个白碗，分别摆上展台',
          '黄昏的庭院里有两只青瓷茶杯、一盏灯和一位陶艺师',
          '林间阁楼，一位图书管理员，三本书和一盆绿植',
          '海边的露台，摆一件雕塑和一个白碗',
        ]) {
          body.append(btn(s, () => this.openPrompt('build', s), 'ArrowUpRight', 'example', 'example'))
        }
        body.append(el('p', 'note muted', '生成后先预览。物品可以继续修改，旧空间可以通过撤销找回。'))
        break
      }
    }
    close.focus({ preventScroll: true })
  }
  destroy() {
    this.marks.cancel()
    this.active = false
    this.shutdown.abort()
    this.cancelPlan()
    this.busyVersion++
    this.stage.destroy()
    clearTimeout(this.noteTimer)
    clearTimeout(this.chatTimer)
    this.root.replaceChildren()
  }
}
