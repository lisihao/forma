import { EyeOff, RotateCcw, SearchCheck, X } from 'lucide'
import { homeConfig } from '../../plugins/world-co-built-home/config'
import type { HabitatView } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import { btn, button, byId, el, icon, report } from '../studio/controls'
import {
  keepsakeSlots,
  type KeepsakeSpotId,
} from '../world-query'
import {
  observeKeepsakeFromStation,
  occlusionSummary,
  parseHideConstraint,
  planHideKeepsake,
  type HidePlan,
  type StationObservation,
} from '../world-spatial'
import { hideKeepsake, revealKeepsake, roomRegistry } from './home-runtime'
import type { HabitatStage } from './stage'

type Context = {
  current(): StudioSession
  stage(): HabitatStage | undefined
  refresh(): void
}

const reasonLabels: Record<string, string> = {
  excluded: '排除上次位置',
  occupied: '位置已被占用',
  'blocked-static': '固定家具阻挡',
  'visible-from-origin': '坐姿仍可见',
  'max-steps': '超过步数上限',
  'max-distance': '超过距离上限',
  'joint-budget': '无同时满足步数和距离的路线',
  'no-clear-sight': '走遍站点仍无清晰视线',
  'missing-path-data': '缺少路径数据',
  'missing-geometry': '缺少遮挡数据',
  clearance: '净空不足',
}

const spotLabels: Record<string, string> = {
  desk_book_slot: '书本原位',
  desk_cup_slot: '茶杯原位',
  desk_middle: '书桌中央',
  desk_front: '书桌前缘',
  desk_right: '书桌右侧',
  shelf_right: '窗边矮柜',
  hook_slot: '窗边挂钩',
}

const defaultPrompt = '坐着看不见、三步内能找到、不重复上次位置'

/** Orient the existing room camera to match a discrete R10 station viewpoint. */
function focusStationView(stage: HabitatStage, stationId: string, spotId?: KeepsakeSpotId) {
  const narrow = byId('scene').clientWidth < 780
  if (stationId === 'seated') {
    stage.frameAt([3.98, 1.14, 1.58], -1.59, 0.069, narrow ? 0.8 : 0.88)
    return
  }
  const slot = spotId ? keepsakeSlots[spotId] : undefined
  const target: [number, number, number] = slot
    ? [slot.anchor[0], slot.anchor[1] + 0.28, slot.anchor[2]]
    : [3.4, 1.05, 2.7]
  const views: Record<string, [number, number, number]> = {
    chair: [-1.18, 0.14, narrow ? 0.92 : 1.0],
    desk_corner: [-1.35, 0.13, narrow ? 0.96 : 1.12],
    desk: [0.06, 0.22, narrow ? 1.0 : 1.18],
    chair_side: [-1.1, 0.16, 0.94],
    window_aisle: [-1.38, 0.14, 0.92],
    console: [-0.95, 0.18, 0.96],
    entry: [-0.15, 0.2, 0.9],
    plant: [-1.05, 0.14, 0.86],
    window: [0.18, 0.22, 0.96],
    player: [0.68, 0.24, 1.05],
    shelf: [1.05, 0.22, 0.98],
  }
  const [yaw, pitch, zoom] = views[stationId] ?? [0.08, 0.18, 0.95]
  stage.frameAt(target, yaw, pitch, zoom)
}

export function hideSeekPanel(ctx: Context, reframe: () => void, beforeHide: () => void) {
  const room = byId('room')
  const panel = el('section')
  panel.id = 'hide-seek-panel'
  panel.setAttribute('aria-label', '藏星灯')
  panel.hidden = true
  room.append(panel)

  const launcher = button('藏星灯', () => toggle(), EyeOff)
  launcher.id = 'home-hide'
  launcher.hidden = true
  launcher.setAttribute('aria-controls', panel.id)
  launcher.setAttribute('aria-expanded', 'false')
  btn('home-play').after(launcher)

  const heading = el('div', undefined, 'hs-row')
  const title = el('h2', '把星灯藏起来')
  const dismiss = button('', () => close(true), X)
  dismiss.id = 'hide-seek-close'
  dismiss.setAttribute('aria-label', '关闭藏星灯')
  heading.append(title, dismiss)

  const prompt = el('textarea')
  prompt.id = 'hide-seek-prompt'
  prompt.rows = 2
  prompt.maxLength = 160
  prompt.value = defaultPrompt
  prompt.setAttribute('aria-label', '藏灯要求')

  const chips = el('div', undefined, 'hs-chips')
  let hiddenFromSeated = true
  let maxSteps = 3
  let excludeLastSpot = true
  let syncedText = prompt.value

  function applyConstraintsFromText() {
    const parsed = parseHideConstraint(prompt.value, { hiddenFromSeated, maxSteps, excludeLastSpot })
    hiddenFromSeated = parsed.hiddenFromSeated
    maxSteps = parsed.maxSteps
    excludeLastSpot = parsed.excludeLastSpot
    stepSelect.value = String(Math.max(1, Math.min(4, maxSteps)))
    syncedText = prompt.value
  }

  const hideChip = button('坐着看不见', () => {
    hiddenFromSeated = !hiddenFromSeated
    syncedText = prompt.value
    render()
  })
  hideChip.id = 'hide-seek-hidden-toggle'
  const excludeChip = button('不重复上次', () => {
    excludeLastSpot = !excludeLastSpot
    syncedText = prompt.value
    render()
  })
  excludeChip.id = 'hide-seek-exclude-toggle'
  const stepSelect = el('select')
  stepSelect.id = 'hide-seek-steps'
  stepSelect.setAttribute('aria-label', '最多步数（离散可走站点段数）')
  for (const n of [1, 2, 3, 4]) stepSelect.add(new Option(`≤ ${n} 步`, String(n)))
  stepSelect.value = '3'
  stepSelect.onchange = () => {
    maxSteps = Number(stepSelect.value)
    syncedText = prompt.value
    render()
  }
  prompt.oninput = () => {
    applyConstraintsFromText()
    hideChip.setAttribute('aria-pressed', String(hiddenFromSeated))
    excludeChip.setAttribute('aria-pressed', String(excludeLastSpot))
  }
  chips.append(hideChip, excludeChip, stepSelect)

  const status = el('p', '', 'hs-status')
  status.id = 'hide-seek-status'
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')

  const moves = el('div', undefined, 'hs-moves')
  moves.id = 'hide-seek-moves'
  const relaxBox = el('div', undefined, 'hs-relax')
  relaxBox.id = 'hide-seek-relax'
  const actions = el('div', undefined, 'hs-actions')
  actions.id = 'hide-seek-actions'
  const note = el(
    'p',
    '口径：「步」按房间声明的离散可走站点段数（含起身）计算，位置与视线均由 R10 实时重查。',
    'hs-note',
  )

  panel.append(heading, prompt, chips, status, moves, relaxBox, actions, note)

  let shown: HabitatView | undefined
  let activeStation = 'seated'
  let lastPlan: HidePlan | undefined
  let lastObs: StationObservation | undefined
  let lastMessage = ''
  let lastTone: 'idle' | 'hidden' | 'found' | 'infeasible' = 'idle'
  let lastRevision = -1

  function open() {
    if (launcher.hidden || launcher.disabled) return
    beforeHide()
    panel.hidden = false
    launcher.setAttribute('aria-expanded', 'true')
    render()
  }
  function close(restore: boolean) {
    panel.hidden = true
    launcher.setAttribute('aria-expanded', 'false')
    if (restore) reframe()
  }
  function toggle() {
    if (panel.hidden) open()
    else close(true)
  }

  function runHide(override?: Partial<{ hiddenFromSeated: boolean; maxSteps: number; excludeLastSpot: boolean }>) {
    if (!shown) return
    try {
      const session = ctx.current()
      if (session.status !== 'idle') return
      if (override) {
        if (override.hiddenFromSeated !== undefined) hiddenFromSeated = override.hiddenFromSeated
        if (override.maxSteps !== undefined) {
          maxSteps = override.maxSteps
          stepSelect.value = String(Math.max(1, Math.min(4, maxSteps)))
        }
        if (override.excludeLastSpot !== undefined) excludeLastSpot = override.excludeLastSpot
        syncedText = prompt.value
      } else if (prompt.value !== syncedText) {
        applyConstraintsFromText()
      }
      const config = homeConfig(shown.spec)
      if (!config) return
      const snapshot = roomRegistry(shown).snapshot()
      const plan = planHideKeepsake(snapshot, {
        hiddenFromSeated,
        maxSteps,
        excludeLastSpot,
        lastSpotId: config.entities?.lastKeepsakeSpot,
        requireUnoccupied: true,
      })
      lastPlan = plan
      if (plan.status === 'infeasible') {
        lastTone = 'infeasible'
        const detail = Object.entries(plan.reasonCounts)
          .map(([k, count]) => `${reasonLabels[k] ?? k} ${count} 处`)
          .join('、')
        lastMessage = `当前条件下无合适藏点（${detail}）。可点下方最小放宽选项重试。`
        render()
        return
      }
      const chosen = plan.candidates[0]
      hideKeepsake(session, chosen.id as KeepsakeSpotId)
      activeStation = 'seated'
      lastTone = 'hidden'
      lastMessage = `${shown.spec.character.name}藏好了！${hiddenFromSeated ? '坐在阅读椅上看不见' : '未限坐姿遮挡'}，沿房间站点走动找回同一盏灯（≤ ${maxSteps} 步）。`
      ctx.refresh()
      const stage = ctx.stage()
      if (stage) {
        focusStationView(stage, 'seated', chosen.id as KeepsakeSpotId)
        stage.cue({
          id: 'hide-seek/done',
          targetId: 'window_hook',
          intent: 'point',
          mood: 'happy',
          durationMs: 1200,
        })
      }
    } catch (error) {
      report(error)
    }
  }

  function stepTo(stationId: string) {
    if (!shown) return
    const spot = homeConfig(shown.spec)?.entities?.keepsakeSpot
    activeStation = stationId
    const stage = ctx.stage()
    if (stage) focusStationView(stage, stationId, spot)
    render()
  }

  function find(remember: boolean) {
    if (!shown) return
    const spot = homeConfig(shown.spec)?.entities?.keepsakeSpot
    if (!spot) return
    try {
      const session = ctx.current()
      revealKeepsake(session, remember)
      lastTone = remember ? 'found' : 'idle'
      lastMessage = remember
        ? `找到了！同一盏纪念物已挂回窗边（上次藏在「${spotLabels[spot] ?? spot}」），夜灯规则完整保留。`
        : '已取消本局，同一盏纪念物已放回窗边挂钩。'
      activeStation = 'seated'
      lastObs = undefined
      ctx.refresh()
      const stage = ctx.stage()
      if (stage) {
        reframe()
        if (remember) {
          stage.cue({
            id: 'hide-seek/found',
            targetId: 'window_hook',
            intent: 'react',
            mood: 'happy',
            durationMs: 1200,
          })
        }
      }
    } catch (error) {
      report(error)
    }
  }

  function pickKeepsake() {
    if (!shown) return false
    const spot = homeConfig(shown.spec)?.entities?.keepsakeSpot
    if (!spot) return false
    if (panel.hidden) {
      beforeHide()
      panel.hidden = false
      launcher.setAttribute('aria-expanded', 'true')
    }
    find(true)
    return true
  }

  function render() {
    if (!shown) return
    const config = homeConfig(shown.spec)
    const installed = shown.spec.widgets?.find((w) => w.id === 'window_hook' && w.asset)
    if (!config || !installed) {
      launcher.hidden = true
      panel.hidden = true
      return
    }
    const spot = config.entities?.keepsakeSpot
    const lastSpot = config.entities?.lastKeepsakeSpot
    const ready = ctx.current().status === 'idle'
    launcher.hidden = false
    launcher.disabled = !ready
    launcher.replaceChildren(
      icon(spot ? SearchCheck : EyeOff, 16),
      document.createTextNode(spot ? '找星灯' : '藏星灯'),
    )
    if (panel.hidden) return

    hideChip.setAttribute('aria-pressed', String(hiddenFromSeated))
    excludeChip.setAttribute('aria-pressed', String(excludeLastSpot))
    prompt.disabled = !!spot || !ready
    hideChip.disabled = excludeChip.disabled = stepSelect.disabled = !!spot || !ready

    moves.replaceChildren()
    relaxBox.replaceChildren()
    actions.replaceChildren()

    if (spot) {
      const snapshot = roomRegistry(shown).snapshot()
      const obs = observeKeepsakeFromStation(snapshot, activeStation, spot)
      lastObs = obs
      status.dataset.tone = obs.visibility.visible ? 'found' : 'hidden'
      status.textContent = `当前：${obs.label}（距椅 ${obs.hopsFromSeated ?? '?'} 步 / ${(obs.metersFromSeated ?? 0).toFixed(2)} m）· ${occlusionSummary(obs.visibility)}${obs.visibility.visible ? '。已看见，点画面里的星灯或点「找到并挂回」即可！' : '。'}`

      for (const next of obs.neighbors) {
        const b = button(
          `${next.label}${next.hopsFromSeated !== null ? ` (${next.hopsFromSeated} 步)` : ''}`,
          () => stepTo(next.id),
        )
        b.dataset.station = next.id
        moves.append(b)
      }
      if (obs.visibility.visible) {
        const claim = button('找到并挂回窗边', () => find(true), SearchCheck, 'primary')
        claim.id = 'hide-seek-found'
        actions.append(claim)
      }
      const recompute = button('按现状重算', () => runHide(), RotateCcw)
      recompute.id = 'hide-seek-recompute'
      const cancel = button('取消放回', () => find(false))
      cancel.id = 'hide-seek-cancel'
      actions.append(recompute, cancel)
    } else {
      lastObs = undefined
      status.dataset.tone = lastTone
      status.textContent =
        lastMessage ||
        (lastSpot
          ? `上次藏在「${spotLabels[lastSpot] ?? lastSpot}」。说一句要求，或直接让${shown.spec.character.name}藏好。`
          : `让${shown.spec.character.name}在当前房间选一处藏好同一盏纪念物。`)
      const start = button(`请${shown.spec.character.name}藏好`, () => runHide(), EyeOff, 'primary')
      start.id = 'hide-seek-start'
      start.disabled = !ready
      actions.append(start)
      if (lastPlan?.status === 'infeasible') {
        for (const r of lastPlan.relaxations.slice(0, 3)) {
          const desc =
            r.changes.maxSteps !== undefined
              ? `放宽至 ${r.changes.maxSteps} 步并重试`
              : r.changes.removeExclusion
                ? '允许重复上次位置并重试'
                : r.changes.allowMoving?.length
                  ? '允许腾出已占位置并重试'
                  : '放宽条件并重试'
          const rb = button(desc, () =>
            runHide({
              ...(r.changes.maxSteps !== undefined && { maxSteps: r.changes.maxSteps }),
              ...(r.changes.removeExclusion && { excludeLastSpot: false }),
            }),
          )
          rb.dataset.relax = r.id
          relaxBox.append(rb)
        }
      }
    }
  }

  return {
    render(view: HabitatView | undefined, visible: boolean) {
      shown = visible ? view : undefined
      if (!shown) {
        launcher.hidden = true
        panel.hidden = true
        return
      }
      const revision = ctx.current().revision
      if (revision !== lastRevision) {
        lastRevision = revision
        if (!homeConfig(shown.spec)?.entities?.keepsakeSpot) lastObs = undefined
      }
      render()
    },
    close,
    opened: () => !panel.hidden,
    pickKeepsake,
    diagnostics() {
      const config = shown && homeConfig(shown.spec)
      const spot = config?.entities?.keepsakeSpot
      return {
        open: !panel.hidden,
        hidden: !!spot,
        spot: spot ?? null,
        lastSpot: config?.entities?.lastKeepsakeSpot ?? null,
        station: activeStation,
        constraints: { hiddenFromSeated, maxSteps, excludeLastSpot },
        observation: lastObs && {
          station: lastObs.station.id,
          hopsFromSeated: lastObs.hopsFromSeated,
          metersFromSeated: lastObs.metersFromSeated,
          state: lastObs.visibility.state,
          ratio: lastObs.visibility.ratio,
          blockedBy: lastObs.visibility.blockedBy.map((b: { id: string }) => b.id),
        },
        status: lastPlan?.status ?? null,
        reasonCounts: lastPlan?.status === 'infeasible' ? lastPlan.reasonCounts : null,
        relaxations: lastPlan?.status === 'infeasible' ? lastPlan.relaxations : null,
        candidates:
          lastPlan?.status === 'ok'
            ? lastPlan.candidates.map((c) => ({
                id: c.id,
                hops: c.discoverableFrom.hops,
                path: c.discoverableFrom.path,
                pathLengthMeters: c.discoverableFrom.pathLengthMeters,
                discoverableStation: c.discoverableFrom.stationId,
              }))
            : null,
      }
    },
    dispose() {
      panel.remove()
      launcher.remove()
    },
  }
}
