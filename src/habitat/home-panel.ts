import {
  BookOpen,
  Check,
  Gamepad2,
  Moon,
  Pause,
  Play,
  Settings2,
  Sparkles,
  Sun,
  Sunset,
  X,
} from 'lucide'
import { Vector3 } from 'three'
import { homeConfig, type HomeConfig } from '../../plugins/world-co-built-home/config'
import type { StudioSession } from '../composer/studio'
import type { HabitatView } from '../composer/habitat'
import { plugins } from '../plugins/catalog'
import {
  btn,
  button,
  byId,
  close,
  el,
  feedback,
  icon,
  message,
  report,
  sheet,
} from '../studio/controls'
import type { WorldIR } from '../world-ir/ir'
import { worldQueryPanel } from './world-query-panel'
import { CompanionRoutine } from '../world-companion'
import { queryWorld } from '../world-query'
import { roomRegistry } from './home-room'
import { skillActivity } from '../world-skills'
import { intentPanel } from './intent-panel'
import { hideSeekPanel } from './hide-seek-panel'
import { mountFerry } from './ferry'
import { loadMemories, saveWorld, storeMemories } from './home-save'
import {
  changeHome,
  emptyMemories,
  HomeVisit,
  memoryKey,
  nightLaw,
  party,
  previewWindow,
  requestText,
  resolveReward,
  type ModelSettings,
  type ProposalReceipt,
} from './home-runtime'
import type { HabitatStage } from './stage'

type Proposal = Awaited<ReturnType<typeof previewWindow>>
type Draft = { phase: 'editing' | 'waiting' } | { phase: 'review'; proposal: Proposal }
type Context = {
  current(): StudioSession
  stage(): HabitatStage | undefined
  refresh(): void
  source(): WorldIR | undefined
  useRoomTools?(request: string): void
  reviseDesign?(request: string, target: string): Promise<void>
  portable: boolean
}
const shots = ['全景', '书桌', '窗边', '近颜', '背面'] as const
type Shot = (typeof shots)[number]

function frame(stage: HabitatStage, view: HabitatView, config: HomeConfig, shot: Shot) {
  const { x, z, yaw } = view.guide.pose
  const [wx, wy, wz] = config.anchors.window_hook
  const [cx, cy, cz] = config.anchors.home_console
  const narrow = byId('scene').clientWidth < 780
  switch (shot) {
    case '近颜':
      return stage.frameAt([x, 1.555, z], Math.PI - yaw, 0.065, narrow ? 3.2 : 4.6)
    case '背面':
      return stage.frameAt([x, 1.26, z], Math.PI * 2 - yaw + 0.44, 0.09, 0.79)
    case '窗边':
      return stage.frameAt(
        [wx - 0.315, wy - 0.453, wz + 0.39],
        narrow ? -0.19 : 0.085,
        0.073,
        narrow ? 1.72 : 1.91,
      )
    case '书桌':
      return stage.frameAt([cx + 0.12, cy - 0.08, cz], 0.25, 0.19, narrow ? 1.95 : 1.73)
    case '全景':
      return stage.frameAt(
        [narrow ? 2.95 : 3.1, 1.3, 1.67],
        narrow ? -0.11 : 0.075,
        0.153,
        narrow ? 0.91 : 0.86,
      )
  }
}

function providerName(receipt?: ProposalReceipt) {
  if (!receipt || receipt.source === '本地离线提案器') return '本地离线提案器，0 token'
  const model = receipt.model ?? receipt.requested + '（请求名，服务未返回模型名）'
  const cost = receipt.usage
  return (
    receipt.source +
    ' ' +
    model +
    (cost ? '，输入 ' + cost.input + ' / 输出 ' + cost.output + ' token' : '，用量未报告')
  )
}

export function homePanel(ctx: Context) {
  const time = byId('home-time'),
    styles = byId('home-styles'),
    camera = byId('home-shots')
  const play = btn('home-play'),
    make = btn('home-build'),
    form = byId('home-compose')
  const prompt = byId<HTMLInputElement>('home-request'),
    game = byId<HTMLDialogElement>('home-game')
  const send = btn('home-preview'),
    accept = btn('home-adopt'),
    cancel = btn('home-cancel')
  const provider = btn('home-provider'),
    credit = byId('home-credit'),
    diff = byId('home-diff')
  const values = byId('home-voice'),
    canvas = byId('scene')
  const initialLabel = canvas.getAttribute('aria-label')!
  let visit = new HomeVisit()
  let cue: string | undefined
  const routineButton = button('自主整理', () => {
    const routine = visit.routine
    if (!active || active !== ctx.current() || !routine || visit.current.place !== 'home') return
    if (routine.running) return takeOver()
    if (active.status !== 'idle' || draft) return
    if (routine.snapshot().phase === 'paused') routine.resume()
    else routine.start()
    if (routine.running) look('全景')
    ctx.refresh()
  })
  routineButton.id = 'routine-control'
  routineButton.hidden = true
  values.after(routineButton)
  const badge = el('span')
  badge.id = 'routine-status'
  function takeOver() {
    if (!visit.routine?.pause()) return false
    ctx.refresh()
    return true
  }
  let active: StudioSession | undefined,
    savedRevision = 0,
    shot: Shot = '全景'
  let profile = emptyMemories(),
    privateKey = '',
    fileScope = ''
  let scene: { view: HabitatView; config: HomeConfig } | undefined
  let draft: Draft | undefined, settings: ModelSettings | undefined
  let ferry: ReturnType<typeof mountFerry> | undefined
  let guideStart: AbortController | undefined
  let lastReceipt: ProposalReceipt | undefined
  let storageWarning = ''
  const storageIssue = (e: unknown) => {
    storageWarning = '未写入本机，当前更改仅本次有效。' + message(e)
    feedback(storageWarning, true)
  }
  function look(next: Shot) {
    const stage = ctx.stage()
    if (!scene || !stage) return
    shot = next
    frame(stage, scene.view, scene.config, next)
    for (const b of camera.querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(b.textContent === shot))
  }
  const query = worldQueryPanel(ctx, () => look(shot))
  const intent = intentPanel(
    ctx,
    () => look(shot),
    configure,
    takeOver,
    () => !!visit.routine?.running,
  )
  const hideSeek = hideSeekPanel(
    ctx,
    () => look('全景'),
    () => {
      takeOver()
      query.close(false)
      intent.close(false)
    },
  )
  // Drawer actions that obscure the pause button also yield to the user.
  const lifetime = new AbortController()
  for (const id of [
    'world-query-open',
    'companion',
    'world-open',
    'export',
    'inspect',
    'home-build',
    'assets-open',
    'choose-domain',
  ]) {
    btn(id).addEventListener('click', takeOver, { capture: true, signal: lifetime.signal })
  }

  for (const name of shots) {
    const b = button(name, () => look(name))
    b.dataset.shot = name
    camera.append(b)
  }
  for (const [key, title, symbol] of [
    ['day', '白天', Sun],
    ['dusk', '暮色', Sunset],
    ['night', '夜晚', Moon],
  ] as const) {
    const b = button(
      title,
      () => {
        changeHome(ctx.current(), { time: key })
        ctx.refresh()
      },
      symbol,
    )
    b.dataset.time = key
    time.append(b)
  }
  for (const [key, title] of [
    ['anime', '赛璐璐'],
    ['cinema', '电影'],
    ['glamour', '写真'],
  ] as const) {
    const b = button(title, () => {
      changeHome(ctx.current(), { style: key })
      ctx.refresh()
    })
    b.title = key
    b.dataset.style = key
    styles.append(b)
  }
  provider.prepend(icon(Settings2, 16))
  make.prepend(icon(Sparkles))
  accept.prepend(icon(Check))
  cancel.prepend(icon(X, 16))
  function configure(
    existing: ModelSettings | undefined,
    update: (next?: ModelSettings) => void,
    disclosure: string,
    replay?: (next: ModelSettings) => void,
  ) {
    const model = plugins.models.get('openai-compat')
    if (ctx.portable || !model) return
    const fields = new Map<string, HTMLInputElement>()
    const section = el('div', undefined, 'model-settings')
    for (const option of model.settings ?? []) {
      const label = el('label', option.title)
      const input = el('input')
      input.id = 'home-model-' + option.key
      input.type = option.secret ? 'password' : 'text'
      input.autocomplete = 'off'
      if (option.placeholder) input.placeholder = option.placeholder
      input.value = existing?.[option.key] ?? ''
      fields.set(option.key, input)
      label.append(input)
      section.append(label)
    }
    const finish = (next?: ModelSettings) => {
      close()
      update(next)
    }
    const read = () => {
      const next = Object.fromEntries([...fields].map(([key, input]) => [key, input.value.trim()]))
      if (!next.model || !next.baseUrl) throw Error('请填写模型名称和 API 地址')
      return next
    }
    const actions = el('div', undefined, 'row')
    actions.append(
      button(replay ? '本地离线解析器' : '使用本地离线提案器', () => finish()),
      button('使用模型', () => finish(read()), undefined, 'primary'),
    )
    if (replay) {
      actions.id = 'intent-providers'
      actions.append(
        button('本机回放', () => {
          const next = read()
          delete next.apiKey
          close()
          replay(next)
        }),
      )
    }
    sheet('选择提案方式', el('p', '设置只在本次会话使用。' + disclosure), section, actions)
    byId('sheet').addEventListener(
      'close',
      () => {
        for (const input of fields.values()) input.value = ''
        section.replaceChildren()
      },
      { once: true },
    )
  }
  provider.onclick = () =>
    configure(
      settings,
      (next) => {
        settings = next
        renderDraft()
      },
      '点击预览才会把这句话和纪念物名称、标识发给模型服务。',
    )
  function renderDraft() {
    const review = draft?.phase === 'review' ? draft.proposal : undefined
    const waiting = draft?.phase === 'waiting'
    form.hidden = !draft
    byId('home-input').hidden = !!review
    diff.hidden = !review
    accept.hidden = !review
    send.hidden = !!review
    send.disabled = waiting
    btn('home-example').disabled = waiting
    prompt.readOnly = waiting
    provider.hidden = ctx.portable || !plugins.models.get('openai-compat') || !!review
    provider.disabled = waiting
    credit.textContent = review
      ? providerName(review.receipt)
      : settings
        ? 'OpenAI 兼容模型 ' + settings.model
        : providerName()
    send.textContent = waiting ? '正在准备…' : '预览'
    if (review && scene) {
      const name = scene.view.spec.character.name
      diff.replaceChildren(
        el('strong', name + ' 的提案'),
        el('span', '新增挂件　' + review.entry.title.zh + ' 挂到窗边'),
        el('code', review.entry.uri + ' → window_hook'),
        el('span', '新增规则　夜晚点亮，白天和暮色熄灭'),
        el('code', nightLaw.when + ' → lampGlow = ' + nightLaw.value),
      )
    }
  }
  make.onclick = () => {
    if (!scene || !profile.earned.length || ctx.current().status !== 'idle') return
    if (!byId('inspector').hidden) btn('hide').click()
    if (!byId('companion-panel').hidden) btn('companion-close').click()
    draft = { phase: 'editing' }
    prompt.value = requestText(profile.earned[0])
    look('窗边')
    ctx.refresh()
    prompt.focus()
  }
  btn('home-example').onclick = () => {
    prompt.value = requestText(profile.earned[0])
    prompt.focus()
  }
  async function propose() {
    const source = ctx.source()
    if (!source || !scene || draft?.phase !== 'editing' || !active) return
    const owner = active,
      turn = visit.propose()
    draft = { phase: 'waiting' }
    const review = previewWindow(owner, source, profile, prompt.value, settings)
    ctx.refresh()
    try {
      const proposal = await review
      if (visit.current !== turn || owner !== ctx.current()) return
      lastReceipt = proposal.receipt
      draft = { phase: 'review', proposal }
      visit.reset(turn)
      ctx.refresh()
      ctx.stage()?.cue({
        id: 'home-preview',
        targetId: 'window_hook',
        intent: 'look',
        mood: 'happy',
        durationMs: 1100,
      })
      accept.focus({ preventScroll: true })
    } catch (error) {
      if (visit.current !== turn || owner !== ctx.current()) return
      visit.reset(turn)
      draft = { phase: 'editing' }
      ctx.refresh()
      report(error)
    }
  }
  send.onclick = () => void propose().catch(report)
  prompt.onkeydown = (e) => {
    if (!e.isComposing && e.key === 'Enter') {
      e.preventDefault()
      send.click()
    }
  }
  accept.onclick = () => {
    if (draft?.phase !== 'review') return
    try {
      draft.proposal.accept()
      draft = undefined
      ctx.refresh()
      time.querySelector<HTMLButtonElement>('[data-time="night"]')?.focus({ preventScroll: true })
    } catch (e) {
      report(e)
    }
  }
  cancel.onclick = () => {
    if (!draft) return
    if (draft.phase !== 'editing') active?.cancel()
    visit.reset(visit.current)
    draft = undefined
    ctx.stage()?.cue(null)
    ctx.refresh()
    make.focus()
  }
  function release() {
    guideStart?.abort()
    guideStart = undefined
    ferry?.dispose()
    ferry = undefined
    if (game.open) game.close()
    visit.reset(visit.current)
  }
  async function startGame(cardId: string) {
    if (!scene || !active || draft || active.status !== 'idle') return
    const { config, view } = scene
    const owner = active,
      revision = owner.revision
    const trip = visit.enter(config, cardId)
    if (cue) ctx.stage()?.cue(null)
    cue = undefined
    routineButton.disabled = true
    play.disabled = true
    try {
      const reward = await resolveReward(trip.cartridge.reward)
      if (
        visit.current !== trip ||
        ctx.current() !== owner ||
        owner.revision !== revision ||
        owner.status !== 'idle'
      ) {
        visit.reset(trip)
        return
      }
      const cast = party(config, view.spec, trip)
      game.setAttribute('aria-label', trip.cartridge.title)
      game.showModal()
      ferry = mountFerry(game, {
        title: trip.cartridge.title,
        userAvatar: cast.userAvatar,
        aiCompanion: cast.aiCompanion,
        rewardTitle: reward.title.zh,
        canGuide: config.aiCompanion.capabilities.skills.includes('guide'),
        onControl: (mode) => {
          visit.control(trip, config, mode)
        },
        onFinish(result) {
          if (visit.current !== trip) return
          try {
            if (owner !== ctx.current() || owner.revision !== revision) return
            const after = visit.leave(trip, result, config, reward, profile)
            if (after !== profile) {
              profile = after
              try {
                storeMemories(privateKey, profile)
              } catch (e) {
                storageIssue(e)
              }
              ctx.stage()?.cue({ id: 'ferry-return', intent: 'react', mood: 'happy', durationMs: 1100 })
            }
          } catch (e) {
            report(e)
          } finally {
            release()
            ctx.refresh()
            if (result.outcome === 'won' && !make.hidden) make.focus({ preventScroll: true })
            else play.focus({ preventScroll: true })
          }
        },
      })
      // The cartridge owns its mode. When leaving a paused chore, offer a guided
      // start using its real guide control, only after the player accepts Start.
      if (
        visit.routine?.snapshot().pausedGoal &&
        config.aiCompanion.capabilities.skills.includes('guide')
      ) {
        const start = game.querySelector<HTMLButtonElement>('[data-ferry="action"]')!
        start.textContent = '请' + cast.aiCompanion.name + '指路出发'
        guideStart = new AbortController()
        game.addEventListener(
          'click',
          (e) => {
            if (e.target !== start || visit.current !== trip) return
            guideStart?.abort()
            game
              .querySelector<HTMLButtonElement>(
                '[data-ferry="guide"][aria-pressed="false"]:not([hidden])',
              )
              ?.click()
          },
          { signal: guideStart.signal },
        )
      }
    } catch (e) {
      if (visit.current === trip) {
        release()
        report(e)
      }
    } finally {
      if (active === owner && visit.current.place === 'home') ctx.refresh()
    }
  }
  function launch() {
    if (!scene || draft || visit.current.place !== 'home' || active?.status !== 'idle') return false
    query.close(true)
    intent.close(true)
    const cards = scene.config.cartridges
    if (cards.length === 1) void startGame(cards[0].id).catch(report)
    else
      sheet(
        '选择卡带',
        ...cards.map((c) =>
          button(c.title, () => {
            close()
            return startGame(c.id)
          }),
        ),
      )
    return true
  }
  play.onclick = launch
  function renderRoutine(view: HabitatView, ready: boolean) {
    const routine = visit.routine!
    routine.sync()
    const state = routine.snapshot()
    const paused = state.phase === 'paused'
    const running = routine.running
    routineButton.hidden = false
    routineButton.disabled = !ready || visit.current.place !== 'home'
    routineButton.dataset.command = running ? 'pause' : paused ? 'resume' : 'start'
    routineButton.title = running
      ? '等一下，交给我'
      : paused
        ? '再看看房间，按现状继续'
        : '合上摊开的书，或把茶杯收到窗边'
    routineButton.replaceChildren(
      icon(running ? Pause : paused ? Play : BookOpen, 16),
      document.createTextNode(running ? '暂停 / 接管' : paused ? '继续整理' : '自主整理'),
    )
    const key = state.target && state.phase + '/' + state.target
    if (state.target && key && cue !== key) {
      const [item] = queryWorld(roomRegistry(view).snapshot(), { id: state.target })
      if (item) {
        // Book and cup are existing world props, not widget IDs. Supply the live
        // action anchor as a transient ActorPerformance target for gaze and pointing.
        const acting = state.phase === 'acting'
        const performance = {
          id: 'living/' + key,
          intent: acting ? ('point' as const) : ('look' as const),
          mood: 'focused' as const,
          durationMs: acting ? 2700 : 2300,
          target: () => new Vector3(...item.position),
        }
        ctx.stage()?.cue(performance)
        cue = key
      }
    } else if (!running && cue) {
      ctx.stage()?.cue(null)
      cue = undefined
    }
    if (state.phase === 'idle' || state.phase === 'disposed') return
    badge.dataset.phase = state.phase
    badge.textContent =
      state.phase === 'approaching'
        ? state.on === 'window_shelf'
          ? '走向窗边'
          : '走向书桌'
        : state.phase === 'acting'
          ? state.goal === 'close_book'
            ? '准备收书'
            : '准备收杯'
          : paused
            ? state.pausedGoal === 'close_book'
              ? '收书已暂停'
              : '收杯已暂停'
            : state.outcome === 'blocked'
              ? '已停下'
              : state.outcome === 'skipped'
                ? '无需整理'
                : '整理完成'
    values.replaceChildren(el('strong', view.spec.character.name), badge, el('span', state.reason))
  }
  function render(view: HabitatView, visible: boolean, worldVisible = false) {
    const config = visible && homeConfig(view.spec)
    document.body.toggleAttribute('data-home', !!config)
    if (!config) {
      routineButton.hidden = true
      query.render(undefined, false)
      intent.render(undefined, ctx.current().status === 'idle', worldVisible ? view : undefined)
      hideSeek.render(undefined, false)
      if (active) {
        visit.routine?.dispose()
        if (cue) ctx.stage()?.cue(null)
        cue = undefined
        release()
        if (draft && draft.phase !== 'editing') active.cancel()
        draft = undefined
        active = scene = undefined
        canvas.setAttribute('aria-label', initialLabel)
      }
      return
    }
    const session = ctx.current()
    const key = memoryKey(fileScope + view.spec.meta.id, config)
    const opening = active !== session || !scene || (session.status === 'idle' && privateKey !== key)
    if (opening) {
      visit.routine?.dispose()
      if (cue) ctx.stage()?.cue(null)
      cue = undefined
      release()
      active = session
      visit = new HomeVisit(
        new CompanionRoutine(session, {
          changed: () => {
            if (active === session && ctx.current() === session) ctx.refresh()
          },
        }),
      )
      savedRevision = session.revision
      draft = undefined
      canvas.setAttribute(
        'aria-label',
        '窗畔书房。点电视或手柄进入游戏，拖动空白处环视。也可用下方按钮开始。',
      )
    }
    if (privateKey !== key) {
      privateKey = key
      try {
        profile = loadMemories(privateKey)
      } catch (e) {
        profile = emptyMemories()
        storageIssue(e)
      }
    }
    scene = { view, config }
    if (opening || !camera.querySelector('[aria-pressed=true]')) look('全景')
    const ready = session.status === 'idle' && !draft
    const installed = view.spec.widgets?.find((w) => w.id === 'window_hook')
    const item = profile.earned[0]
    const owned =
      item && config.cartridges.some((c) => c.id === item.cartridge && c.reward === item.asset)
    const chosen = config.cartridges[0]
    for (const b of time.querySelectorAll('button')) {
      b.setAttribute('aria-pressed', String(config.time === b.dataset.time))
      b.disabled = !ready
    }
    for (const b of styles.querySelectorAll('button')) {
      b.setAttribute('aria-pressed', String(config.style === b.dataset.style))
      b.disabled = !ready
    }
    play.disabled = !ready || visit.current.place !== 'home'
    query.render(view, !play.disabled)
    intent.render(view, !play.disabled && !!ctx.source())
    hideSeek.render(view, !play.disabled)
    play.replaceChildren(
      icon(Gamepad2),
      el('span', config.cartridges.length === 1 ? chosen.title : '选择卡带'),
    )
    make.hidden = !!installed || !owned || !ctx.source()
    play.classList.toggle('primary', make.hidden)
    const text = installed
      ? installed.title +
        (view.environment.lampGlow ? '亮了，回家就能看见。' : '已经挂好，切到夜晚试试吧。')
      : owned
        ? '我们' + profile.sharedMemory + '把它挂到窗边吧。'
        : view.spec.character.greeting
    const last = skillActivity(session)
    const event = last.revision === session.revision && last.traces.at(-1)
    values.replaceChildren(el('strong', view.spec.character.name), el('span', text))
    renderRoutine(view, ready)
    if (
      event &&
      event.trigger.type !== 'skill_invoke' &&
      !visit.routine?.running &&
      !visit.routine?.snapshot().pausedGoal
    ) {
      const note = event.status === 'ok' ? '已执行事件规则' : '规则未执行。' + event.reason
      values.replaceChildren(el('strong', '0 token'), el('span', note))
    }
    const summary = byId('numbers')
    summary.replaceChildren(
      el('span', config.userAvatar.name + '的化身（第一人称）'),
      el('span', installed ? '窗边挂有' + installed.title : '窗边挂钩空着'),
      el(
        'span',
        storageWarning ||
          (owned
            ? '本机已收藏' + item.title
            : installed
              ? '这件摆设来自分享，本机未收藏'
              : '尚未获得纪念物'),
      ),
    )
    renderDraft()
    if (session.status === 'idle' && !ctx.portable && savedRevision !== session.revision) {
      const ir = ctx.source()
      if (ir) {
        try {
          saveWorld(session, ir)
          savedRevision = session.revision
        } catch (e) {
          storageIssue(e)
        }
      }
    }
  }
  return {
    render,
    launch,
    pickKeepsake: () => hideSeek.pickKeepsake(),
    clockChanged: intent.clockChanged,
    player: () => hideSeek.opened() || intent.opened() || query.player(),
    get composing() {
      return !!draft && active === ctx.current()
    },
    reframe() {
      look('全景')
    },
    scope(value: string) {
      fileScope = value + '/'
    },
    diagnostics() {
      if (!scene) return
      const cast = party(scene.config, scene.view.spec, visit.current)
      const routine = visit.routine!.snapshot()
      const selection = query.diagnostics()
      const game = cast.place === 'ferry'
      return {
        ...cast,
        userAvatar: {
          ...cast.userAvatar,
          stance: game
            ? { at: 'boat', origin: scene.config.userAvatar.ferry.origin }
            : roomRegistry(scene.view).snapshot().actor,
          held: null,
          target: game ? null : (selection?.selected ?? null),
        },
        aiCompanion: {
          ...cast.aiCompanion,
          stance: game ? { at: 'beacon', origin: scene.config.anchors.ferry_pickup } : routine.stance,
          held: routine.held,
          target: routine.target,
          goal: cast.control === 'companion-guided' ? 'guide' : routine.goal,
        },
        routine,
        style: scene.config.style,
        time: scene.config.time,
        earned: profile.earned.map((i) => i.asset),
        shot,
        game: ferry?.diagnostics(),
        query: selection,
        intent: intent.diagnostics(),
        intentBill: intent.bill(),
        hideSeek: hideSeek.diagnostics(),
        skills: { items: scene.config.skills?.items ?? [], ...skillActivity(ctx.current()) },
        receipt: lastReceipt,
        proposal: draft?.phase,
      }
    },
    dispose() {
      lifetime.abort()
      visit.routine?.dispose()
      routineButton.remove()
      query.dispose()
      intent.dispose()
      hideSeek.dispose()
      release()
      if (draft && draft.phase !== 'editing') active?.cancel()
      settings = undefined
    },
  }
}
