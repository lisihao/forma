import './panel.css'
import { availability } from '../compute/availability'
import { providerNames } from '../compute/contract'
import {
  PanelsTopLeft,
  Radio,
  Monitor,
  Shirt,
  Armchair,
  X,
  ArrowUpRight,
  ArrowUp,
  DoorOpen,
  Undo2,
  Play,
  SkipForward,
  StopCircle,
  Volume2,
} from 'lucide'
import { button, el, byId, btn, message } from '../studio/controls'
import type { HabitatStage } from '../habitat/stage'
import type { SelectActor } from '../habitat/splat-package'
import type { Host } from '../habitat/design-dialog'
import { readHabitat, habitatProject } from '../composer/habitat'
import { assemblySchema } from '../composer/assembly'
import type { Approval } from '../composer/studio'
import { plugins } from '../plugins/runtime'
import { ensureCatalog, ensureTools } from '../plugins/activation'
import type { ToolAsset } from '../plugins/ai-manifest'
import { dresses, wear } from '../../plugins/actor-gnm-real/garment'
import { finishPlan, finishSpec, finishValues } from '../../plugins/actor-gnm-real/finish'
import { activeRecipes } from '../../plugins/actor-gnm-real/recipes'
import { glassSlots, attachRoom, type Pane } from './windows'
import { desktop, type Desktop, type Grant } from './desktop'
import { hasCompanionService, totals, type Decision } from './bridge'
import { planTools } from './planner'
import { destinations, type Destination } from '../../plugins/app-studio-devices/locations'
import {
  hydrateRooms,
  importRoom,
  registerRoom,
  readPack,
} from '../../plugins/material-depth-interior/store'
import { openRoom } from '../../plugins/material-depth-interior/archive'
import {
  furnishRoom,
  direction,
  furnishing,
} from '../../plugins/material-depth-interior/catalogue-room'
import { desk } from '../spatial/desk'

type Preview = Awaited<ReturnType<typeof attachRoom>>
type Job =
  | { kind: 'idle' }
  | { kind: 'running'; controller: AbortController; revision: number }
  | {
      kind: 'preview'
      approval: Approval
      proposal:
        | Preview
        | {
            spec: Preview['spec']
            ir: Preview['ir']
            finish: true
            tool: string
            uri: string
            lease: unknown
          }
      before: NonNullable<ReturnType<Host['source']>>
    }
type Tab = 'window' | 'devices' | 'mirror' | 'motion'
const tabNames = { motion: '仪态', window: '窗景', devices: '桌面设备', mirror: '更衣镜' }
const action = (
  id: string,
  title: string,
  cb: () => unknown,
  ico?: Parameters<typeof button>[2],
  primary = false,
) => {
  const node = button(title, cb, ico, primary ? 'primary' : '')
  node.id = 'apps-' + id
  return node
}
function field(name: string, id: string) {
  const v = el('select')
  v.id = 'apps-' + id
  v.setAttribute('aria-label', name)
  return v
}
function setOptions(box: HTMLSelectElement, rows: { label: string; value: string }[]) {
  const selected = box.value
  box.replaceChildren(...rows.map((r) => new Option(r.label, r.value)))
  if (rows.some((r) => r.value === selected)) box.value = selected
}
function row(...children: HTMLElement[]) {
  const line = el('div', undefined, 'apps-row')
  line.append(...children)
  return line
}
function download(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
  const link = el('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 12000)
}
export function studioApps(
  host: Host,
  stage: HabitatStage,
  toggle: HTMLButtonElement,
  useActor: SelectActor,
  release: () => void,
) {
  const source = () => {
    const ir = host.source()
    if (!ir) throw Error('请在可改作的世界打开。')
    return ir
  }
  let motions: ReturnType<typeof import('../motion/controls').motionControls> | undefined
  const session = host.current()
  const spec = () => readHabitat(session.current).spec
  const anchor = () => spec().widgets!.find((w) => w.type === 'assembly' && !w.shared && !w.asset)!.id
  const life = new AbortController(),
    local = hasCompanionService()
  const root = el('aside', undefined, 'studio-dock')
  root.id = 'studio-apps'
  root.setAttribute('aria-label', '房间应用')
  const status = el('output', '选择一扇窗，预览设计。也可以直接在房间里操作设备。')
  status.id = 'apps-status'
  status.setAttribute('aria-live', 'polite')
  const notify = (line: string) => {
    status.textContent = line
  }
  const log: Record<string, unknown>[] = []
  const record = (data: Record<string, unknown>) => {
    log.push(data)
    if (log.length > 64) log.shift()
  }
  let current: Job = { kind: 'idle' },
    tab: Tab = 'window',
    devices: Desktop | undefined
  let slots: Pane[] = [],
    packs: ToolAsset[] = []
  const target = field('选择窗面', 'pane'),
    room = field('选择室内设计', 'pack')
  const quality = field('烘焙模式', 'quality')
  quality.add(new Option('快速 · 浏览器', 'fast'))
  if (local) quality.add(new Option('精烘 · 本机 Lumen', 'lumen-pt'))
  const head = el('header')
  const close = action('close', '', () => dispose(), X)
  close.setAttribute('aria-label', '关闭并交还')
  const hideButton = action('hide', '收起', () => hide())
  head.append(el('strong', '房间应用'), hideButton, close)
  const tabs = el('nav'),
    content = el('section'),
    review = el('section', undefined, 'apps-review')
  const command = el('form'),
    text = el('textarea')
  text.id = 'apps-request'
  text.placeholder = '想让搭档做什么？'
  text.maxLength = 600
  text.rows = 2
  text.setAttribute('aria-label', '让搭档使用房间应用')
  const send = action('send', '', () => void submit(), ArrowUp)
  send.setAttribute('aria-label', '让搭档执行')
  const models = el(
    'small',
    local ? '按「AI 与算力」选择模型，外部请求逐次确认' : '离线工具 · 可直接选用或烘焙',
  )
  command.append(text, send, models)
  if (!local) command.replaceChildren(models)
  command.onsubmit = (e) => {
    e.preventDefault()
    void submit()
  }
  text.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing && !e.shiftKey) {
      e.preventDefault()
      void submit()
    }
  }
  const stop = action('cancel', '取消操作', cancel)
  const accept = action('adopt', '采用窗景', adopt, undefined, true)
  const abandon = action('discard', '取消预览', cancel)
  const controls = row(accept, abandon, stop)
  const cameras = el('div', undefined, 'finish-cameras')
  let cameraView = ''
  function observe(id = '') {
    if (!id) {
      stage.reviewAppearance()
      cameraView = ''
    } else if (stage.reviewAppearance(id)) cameraView = id
    else {
      notify('请等动作停稳，再进入同姿对比。')
      return false
    }
    for (const b of cameras.querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(!!id && b.id === 'apps-view-' + id))
    return true
  }
  for (const [id, label] of Object.entries({
    lip: '唇妆',
    neckline: '肩颈',
    dorsal: '背部',
    hands: '双手',
    oblique: '鞋口',
    room: '回到房间',
  })) {
    cameras.append(action('view-' + id, label, () => observe(id === 'room' ? '' : id)))
  }
  cameras.hidden = true
  review.append(status, controls)
  root.append(head, command, tabs, cameras, content, review)
  byId('room').append(root)
  for (const name of ['window', 'motion', 'devices', 'mirror'] as const) {
    const b = action(
      name,
      tabNames[name],
      () => change(name),
      name === 'window'
        ? PanelsTopLeft
        : name === 'devices'
          ? Radio
          : name === 'motion'
            ? Armchair
            : Shirt,
    )
    tabs.append(b)
  }
  const nameTab = (name: Tab) => {
    tab = name
    for (const button of tabs.querySelectorAll('button'))
      button.setAttribute('aria-pressed', String(button.id === 'apps-' + tab))
  }
  const diagnostic = () => ({
    tab,
    phase: current.kind,
    log,
    slots: slots.map((s) => [s.id, s.floor, s.uri]),
    ...devices?.diagnostic(),
  })
  function lock() {
    const active = current.kind === 'running',
      preview = current.kind === 'preview'
    hideButton.hidden = active || preview
    stop.hidden = !active
    accept.hidden = abandon.hidden = !preview
    controls.hidden = !active && !preview
    content.inert = tabs.inert = active || preview
    text.disabled = send.disabled = active || preview
    root.dataset.phase = current.kind
    accept.textContent =
      current.kind === 'preview' && 'finish' in current.proposal ? '采用造型' : '采用窗景'
    if (preview) {
      content.hidden = true
      tabs.hidden = true
      command.hidden = true
    } else {
      content.hidden = false
      tabs.hidden = false
      command.hidden = false
    }
  }
  function refresh() {
    if (life.signal.aborted) return
    if (current.kind === 'preview' && session.approval !== current.approval) {
      current = { kind: 'idle' }
      lock()
    }
    if (current.kind !== 'idle') return
    slots = glassSlots(spec())
    setOptions(
      target,
      slots.map((s) => ({ value: s.id, label: s.label })),
    )
    if (tab === 'window') drawWindows()
    if (tab === 'mirror') drawMirror()
  }
  function cancel() {
    const last = current
    current = { kind: 'idle' }
    if (last.kind === 'running') {
      last.controller.abort()
      devices?.off()
    }
    if (last.kind === 'preview' && session.approval === last.approval) {
      session.cancel()
      host.refresh()
    }
    notify('已取消，原设计保留。')
    lock()
    refresh()
  }
  function adopt() {
    if (current.kind !== 'preview') return
    const { approval, proposal, before } = current
    current = { kind: 'idle' }
    if ('finish' in proposal) {
      if (plugins.affordances.get(proposal.tool.split('.')[0]) !== proposal.lease) {
        session.cancel()
        host.refresh()
        notify('配方已停用，已撤回预览。')
        lock()
        refresh()
        return
      }
      host.adopt(session, approval, proposal, before)
      record({ type: 'adopt', uri: proposal.uri, tool: proposal.tool })
      notify('造型已采用。可一次撤销全部改动。')
      lock()
      refresh()
      return
    }
    host.adopt(session, approval, proposal, before)
    record({ type: 'adopt', uri: proposal.uri, target: proposal.slot.id })
    notify('已应用到' + proposal.slot.floor + ' 层窗面。可以撤销，或进屋查看。')
    lock()
    refresh()
  }
  function hide() {
    if (cameraView) observe()
    root.hidden = true
    toggle.setAttribute('aria-expanded', 'false')
    byId('room').removeAttribute('data-studio-tools')
  }
  function dispose() {
    if (life.signal.aborted) return
    motions?.close()
    life.abort()
    if (current.kind !== 'idle') cancel()
    devices?.dispose()
    devices = undefined
    hide()
    root.remove()
    release()
  }
  function getDesktop() {
    return (devices ??= desktop(
      stage,
      anchor,
      (name) => {
        if (current.kind !== 'idle') return
        change('devices')
        if (root.hidden) reveal()
        void run('desktop.' + name, {
          action:
            name === 'radio' && devices?.diagnostic().device.on
              ? 'next'
              : name === 'browser'
                ? 'open'
                : 'play',
        })
      },
      notify,
    ))
  }
  function focusWindow(p: Pane, angle = 0) {
    const conf = assemblySchema.parse(spec().widgets?.find((w) => w.id === p.owner)?.config)
    const [x, y, z] = p.at,
      scale = conf.scale,
      yaw = (conf.angle * Math.PI) / 180
    const width = scale * Math.max(p.span, p.height * 1.5)
    const slide = stage.workSurface()!.camera.aspect > 1 ? Math.max(0.126, width * 0.19) : 0
    stage.frameAt(
      [
        desk.x + conf.position[0] + (x * Math.cos(yaw) + z * Math.sin(yaw)) * scale + slide,
        desk.top + y * scale,
        desk.z + conf.position[1] + (z * Math.cos(yaw) - x * Math.sin(yaw)) * scale,
      ],
      yaw + angle,
      0.018,
      Math.min(5.5, Math.max(1.65, 2.75 / width)),
    )
  }
  async function list() {
    const result = await plugins.invokeTool(
      'depth-interior.list',
      {},
      {
        allows: (s) => s === 'read',
        effect() {
          throw Error('清单只读')
        },
      },
      life.signal,
    )
    packs = result as ToolAsset[]
    const embedded = !!document.getElementById('portable') || location.protocol === 'file:'
    const files = embedded
      ? new Set(
          Object.keys(
            JSON.parse(document.getElementById('forma-world-resources')?.textContent || '{}') ?? {},
          ),
        )
      : undefined
    const visible = packs.filter((p) => !files || p.private || files.has(p.uri))
    setOptions(
      room,
      visible.map((p) => ({ label: p.title, value: p.uri })),
    )
  }
  async function withTurn(task: (signal: AbortSignal) => Promise<void>) {
    if (current.kind !== 'idle' || life.signal.aborted) return
    const turn = {
      kind: 'running' as const,
      controller: new AbortController(),
      revision: session.revision,
    }
    current = turn
    const signal = AbortSignal.any([life.signal, turn.controller.signal])
    lock()
    try {
      await task(signal)
    } catch (e) {
      if (signal.aborted) return
      record({ type: 'failure', message: message(e).slice(0, 220) })
      notify(message(e))
    } finally {
      if (current === turn) {
        current = { kind: 'idle' }
        lock()
        refresh()
      }
    }
  }
  function valid(signal: AbortSignal) {
    signal.throwIfAborted()
    if (
      current.kind !== 'running' ||
      current.revision !== session.revision ||
      session !== host.current() ||
      session.status !== 'idle'
    )
      throw Error('现场已变更，请重试。')
  }
  async function submit() {
    const request = text.value.trim()
    if (!request || !local) return
    if (tab === 'devices')
      void getDesktop()
        .unlock()
        .catch(() => {})
    return withTurn(async (signal) => {
      const turns: Decision[] = []
      const provider = availability()?.routes.planning
      notify((provider ? providerNames[provider] + ' · ' : '') + '正在查找合适的工具…')
      const plan = await planTools(
        spec(),
        source(),
        stage.outdoor()?.minutes ?? 0,
        request,
        turns,
        signal,
      )
      valid(signal)
      record({ type: 'selection', tool: plan.tool, turns, ...totals(turns) })
      const args = plan.args as Record<string, unknown>
      if (plan.tool === 'depth-interior.bake') args.quality = quality.value
      await execute(
        plan.tool,
        args,
        signal,
        turns,
        undefined,
        'targetWindowIds' in plan ? plan.targetWindowIds : undefined,
      )
    })
  }
  async function run(tool: string, args: Record<string, unknown>, grant?: Grant) {
    return withTurn((s) => execute(tool, args, s, [], grant))
  }
  async function execute(
    tool: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
    turns: Decision[],
    grant?: Grant,
    postBake?: string[],
  ) {
    valid(signal)
    if (tool.startsWith('motion.') || tool.startsWith('motion-')) change('motion')
    if (tool.startsWith('desktop.')) change('devices')
    if (tool.startsWith('depth-interior.')) change('window')
    if (tool.startsWith('humanoit.')) change('mirror')
    if (tool === 'humanoit.sync') {
      notify('请在更衣镜内检查穿搭，点击「同步到房间」。')
      return
    }
    if (tool === 'depth-interior.bake') notify('正在搭建房间并拍摄 25 个视角…')
    const result = await plugins.invokeTool(
      tool,
      args,
      {
        allows: (_, id) =>
          id === tool || (id === 'depth-interior.lumen-pt' && quality.value === 'lumen-pt' && local),
        async effect(id, input, lifetime) {
          if (id === 'garment.preview') {
            const before = source(),
              next = structuredClone(spec())
            if (next.character.actor !== 'gnm-real') throw Error('请先选择写实伴侣。')
            if (cameraView) observe()
            const appearance = wear(next.character.appearance, input)
            const ir = structuredClone(before)
            ir.world.character.appearance = next.character.appearance = appearance
            valid(lifetime)
            change('mirror')
            const proposal = {
              finish: true as const,
              spec: next,
              ir,
              tool,
              uri: 'garment:' + input,
              lease: plugins.affordances.get(tool.split('.')[0]),
            }
            const approval = session.preview(session.begin(), habitatProject(next))
            current = { kind: 'preview', proposal, before, approval }
            host.refresh()
            lock()
            notify('试穿中。采用后可一步撤销。')
            return { garment: input }
          }
          if (id === 'aesthetic.preview') {
            const before = source()
            const next = structuredClone(spec())
            if (next.character.actor !== 'gnm-real') throw Error('当前角色不支持这套造型。')
            const plan = await finishPlan(next.character.appearance, input)
            valid(lifetime)
            if (plan.unchanged) {
              notify('当前已经是这套妆效。')
              return { unchanged: true }
            }
            next.character.appearance = plan.appearance
            const ir = structuredClone(before)
            ir.world.character.appearance = plan.appearance
            change('mirror')
            if (!cameraView && !observe(plan.patch.set[0].section === 'finishes' ? 'lip' : 'oblique'))
              throw Error('请先停稳再试妆。')
            const proposal = {
              finish: true as const,
              spec: next,
              ir,
              tool,
              uri: plan.ref.specUri,
              lease: plugins.affordances.get(tool.split('.')[0]),
            }
            const approval = session.preview(session.begin(), habitatProject(next))
            current = { kind: 'preview', proposal, before, approval }
            host.refresh()
            lock()
            notify(
              '正在试妆 · ' +
                lipNames[plan.values.lipFinish] +
                '唇妆 · ' +
                hoseNames[plan.values.hosiery] +
                '。可切换机位检查。',
            )
            return { patch: plan.patch, reference: plan.ref }
          }
          if (id.startsWith('motion.') && motions) return motions.effect(id, input)

          if (id.startsWith('gpu3d.')) {
            window.dispatchEvent(
              new CustomEvent('forma-compute-open', { detail: { method: id, ...(input as object) } }),
            )
            notify('请检查节点和本次内容，确认后才会提交。')
            return { phase: 'awaiting-consent' }
          }
          if (id === 'depth-interior.attach') {
            const before = source()
            const proposal = await attachRoom(spec(), before, input, turns)
            valid(lifetime)
            const approval = session.preview(session.begin(), habitatProject(proposal.spec))
            current = { kind: 'preview', proposal, before, approval }
            host.refresh()
            lock()
            target.value = proposal.slot.id
            room.value = proposal.uri
            focusWindow(proposal.slot)
            notify(
              proposal.slot.floor +
                ' 层 · ' +
                (packs.find((p) => p.uri === proposal.uri)?.title ?? '室内设计') +
                '。拖动画面查看不同角度。',
            )
            return { target: proposal.slot.id, uri: proposal.uri }
          }
          if (id === 'humanoit.open') {
            if (!local) {
              notify('离线时可导入本机的 Rigged GLB。')
              return
            }
            const { mirror } = await import('./mirror')
            await mirror(life.signal, {
              replace: async (file, active) => {
                await ensureCatalog(['actors:vrm'])
                active.throwIfAborted()
                await useActor('vrm', file, { signal: active })
                if (spec().character.actor !== 'vrm') throw Error('工作台已变化，请重新同步。')
              },
              done: notify,
              record,
            })
            notify('更衣镜已在本机打开。')
            return { connected: true }
          }
          if (id === 'desktop.browser' || id === 'desktop.radio') {
            const isRadio = id === 'desktop.radio',
              app = getDesktop()
            const output = await app.run(
              isRadio ? 'radio' : 'browser',
              input as { action: string },
              grant,
              lifetime,
            )
            if (isRadio)
              notify(
                output.stopped
                  ? '收音机已关闭。'
                  : output.paused
                    ? '已暂停。'
                    : (grant ? 'macOS 正在播放' : '正在播放') +
                      ' · ' +
                      (output.station === 'sea' ? '潮汐海风' : '晚风爵士'),
              )
            else
              notify(
                output.stopped
                  ? '工作站已关闭。'
                  : grant
                    ? '已在 Chrome 打开，屏幕显示当前站点。'
                    : local
                      ? '已打开本地参考。选择站点并授权后可打开 Chrome。'
                      : '已在工作站打开本地参考。',
              )
            return output
          }
          throw Error('此操作需要单独授权。')
        },
      },
      signal,
    )
    signal.throwIfAborted()
    if (tool === 'depth-interior.list') {
      await list()
      notify('已找到 ' + packs.length + ' 套可选窗景。')
    }
    if (tool === 'compute.inventory') {
      const inventory = result as import('../compute/contract').Availability
      notify(
        '可用模型 ' +
          inventory.models.length +
          ' 个，本机工具 ' +
          inventory.tools.length +
          ' 项' +
          (inventory.gpu ? '，GPU 已连接。' : '。'),
      )
      return
    }
    if (tool === 'depth-interior.bake') {
      const baked = result as {
        meta: { uri: string; title: string; tags: string[] }
        elapsedMs: number
        bytes: number
        persisted: boolean
        sha256: string
        receipts: unknown[]
      }
      record({
        type: 'bake',
        tool,
        uri: baked.meta.uri,
        tags: baked.meta.tags,
        bytes: baked.bytes,
        persisted: baked.persisted,
        elapsedMs: baked.elapsedMs,
        sha256: baked.sha256,
        frames: baked.receipts.length,
      })
      valid(signal)
      await list()
      room.value = baked.meta.uri
      if (postBake?.length || target.value)
        return execute(
          'depth-interior.attach',
          { packUri: baked.meta.uri, targetWindowIds: postBake ?? [target.value] },
          signal,
          turns,
        )
      notify('已制成「' + baked.meta.title + '」，在有窗的模型上即可预览。')
      return
    }
    if (tool !== 'depth-interior.list') record({ type: 'invoked', tool, result })
  }

  const site = field('只允许访问所选站点', 'site')
  for (const [key, v] of Object.entries(destinations))
    site.add(new Option(v.title + ' · ' + v.host, key))
  function drawDesktop() {
    const app = getDesktop()
    const play = action(
      'play',
      '播放',
      () => run('desktop.radio', { action: 'play', station: 'jazz' }),
      Play,
      true,
    )
    const next = action('next', '换台', () => run('desktop.radio', { action: 'next' }), SkipForward)
    const quiet = action('off', '停止', () => run('desktop.radio', { action: 'stop' }), StopCircle)
    content.replaceChildren(
      el('h3', '潮声 FM'),
      row(play, next, quiet),
      el('h3', '桌上电脑'),
      action('browse', '查看本地参考', () => run('desktop.browser', { action: 'open' }), Monitor),
    )
    if (local) {
      const launch = action(
        'chrome',
        '允许本次打开 Chrome',
        () => run('desktop.browser', { action: 'open' }, { site: site.value as Destination }),
        ArrowUpRight,
      )
      const mac = action(
        'mac',
        '允许本次用 macOS 播放',
        () => run('desktop.radio', { action: 'play', station: 'jazz' }, { speakers: true }),
        Volume2,
      )
      content.append(
        el('small', '仅本次使用所选站点。关闭应用会交还设备。'),
        site,
        launch,
        mac,
        action('revoke', '撤销授权并停止', () => {
          app.off()
          notify('已停止操作并交还设备。')
          record({ type: 'revoke' })
        }),
      )
    }
  }
  const bake = el('details')
  const choice = field('配色', 'palette')
  for (const [i, item] of direction.shape.palette.options.entries())
    choice.add(new Option(['暖琥珀', '浅海', '红陶', '森林'][i], item))
  const furnishings = furnishing.map((f, i) => {
    const b = el('input')
    b.type = 'checkbox'
    b.value = f
    b.checked = ['desk', 'plant', 'bookcase', 'pendant'].includes(f)
    const line = el('label')
    line.append(
      b,
      ['书架', '沙发', '茶几', '落地灯', '唱片', '障子', '装饰画', '绿植', '座椅', '书桌', '吊灯'][i],
    )
    return line
  })
  const checks = el('div', undefined, 'apps-choices')
  checks.append(...furnishings)
  const input = el('input')
  input.type = 'file'
  input.accept = '.json,.fdi'
  input.hidden = true
  function recipe(roomSceneIr: unknown, title: string, tags: string[], dims = [6, 3.2, 4.9]) {
    return run('depth-interior.bake', {
      roomSceneIr,
      title,
      tags,
      packId: 'room-' + crypto.randomUUID(),
      quality: quality.value,
      depthMeters: dims[2],
      windowSize: dims.slice(0, 2),
    })
  }
  input.onchange = async () => {
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    try {
      if (file.size > 12 * 1024 * 1024) throw Error('文件超过 12 MB。')
      if (file.name.endsWith('.fdi')) {
        const { record, uri } = await importRoom(new Uint8Array(await file.arrayBuffer()))
        await registerRoom(record)
        await list()
        room.value = uri
        refresh()
        notify('已导入本机资产库。')
      } else {
        const data = JSON.parse(await file.text())
        await recipe(data.worldIR ?? data, (data.worldIR ?? data).world.title, [], data.size)
      }
    } catch (e) {
      notify(message(e))
    }
  }
  bake.append(
    el('summary', '现场布置 / 导入室内模型'),
    choice,
    checks,
    quality,
    action('bake', '烘焙新内景', () => {
      const furniture = Array.from(checks.querySelectorAll<HTMLInputElement>('input:checked')).map(
        (o) => o.value,
      )
      if (furniture.length < 2) return notify('请至少选择两件家具。')
      const title = choice.selectedOptions[0].text + ' · ' + furniture.length + ' 件陈设'
      const d = direction.parse({ palette: choice.value, layout: 'left', wood: 'walnut', furniture })
      return recipe(furnishRoom(title, d), title, furniture)
    }),
    action('import-room', '导入 World IR 或内景包', () => input.click()),
    input,
  )
  function drawWindows() {
    const active = () => slots.find((p) => p.id === target.value)
    const selected = active()
    const preview = action(
      'attach',
      '预览窗景',
      () => run('depth-interior.attach', { targetWindowIds: [target.value], packUri: room.value }),
      undefined,
      true,
    )
    preview.disabled = !selected || !room.value || room.value === selected.uri
    const visit = action(
      'visit',
      '进屋',
      async () => {
        const { visitRoom } = await import('./room-view')
        await visitRoom(room.value, life.signal)
      },
      DoorOpen,
    )
    visit.disabled = !room.value
    const undo = action(
      'undo',
      '撤销',
      () => {
        btn('undo').click()
        refresh()
        notify('已撤销上一步。')
      },
      Undo2,
    )
    undo.disabled = !session.canUndo
    room.onchange = target.onchange = drawWindows
    const exportRoom = action('export-room', '导出内景', async () => {
      download(await readPack(room.value), room.value.split('://')[1] + '.fdi')
    })
    const edit = action('edit-room', '导出源场景', async () => {
      const { source, meta } = await openRoom(await readPack(room.value), room.value)
      download(
        new TextEncoder().encode(JSON.stringify({ worldIR: source, size: meta.size }, null, 2)),
        'Interior.world.json',
      )
    })
    content.replaceChildren()
    if (slots.length) content.append(target)
    else content.append(el('small', '当前模型没有玻璃窗。可以先制作室内包。'))
    if (room.options.length) content.append(room, row(preview, visit, undo))
    if (selected?.uri) {
      const angles = row(
        ...[-0.47, 0, 0.47].map((angle, i) =>
          action('angle-' + i, ['左侧', '正面', '右侧'][i], () => focusWindow(selected, angle)),
        ),
      )
      content.append(angles)
    }
    content.append(bake)
    if (room.options.length) content.append(row(edit, exportRoom))
  }
  const lipNames = { gloss: '水光', satin: '缎光', matte: '柔雾' }
  const hoseNames = { sheer15: '15D', sheer20: '20D', silk40: '40D', opaque80: '80D' }
  function drawFinishes() {
    const person = spec().character
    const available =
      person.actor === 'gnm-real' && plugins.aiManifest({ ids: ['aesthetic.paint'] }).length > 0
    cameras.hidden = !available
    if (!available) return
    const rack = dresses()
    if (rack.length) {
      const rail = row(...rack.map((g) => action(g.id, g.label, () => run(g.tool, {}), Shirt)))
      rail.append(
        action('garment-view', '看全身', () => {
          if (cameraView) observe()
          const from = stage.workSurface()?.from
          if (!from) return
          const yaw = Math.PI - (person.pose?.yaw ?? Math.PI)
          stage.frameAt([from.x, from.y + 0.885, from.z], yaw - 0.38, 0.09, 1.03)
        }),
      )
      if (stage.outdoor()) {
        const wind = action('breeze', '海风', () => {
          if (cameraView) observe()
          const next = stage.outdoor({ breeze: !stage.outdoor()?.breeze })
          wind.setAttribute('aria-pressed', String(!!next?.breeze))
        })
        wind.setAttribute('aria-pressed', String(!!stage.outdoor()?.breeze))
        rail.append(wind)
      }
      content.append(el('h3', '流动礼服'), rail)
    }
    const v = finishValues(finishSpec(person.appearance))
    const options = (key: string, values: Record<string, string>, selected: string) =>
      row(
        ...Object.entries(values).map(([id, title]) => {
          const b = action('finish-' + id, title, () =>
            id === selected
              ? observe(key === 'lipFinish' ? 'lip' : 'oblique')
              : run('aesthetic.paint', { lipFinish: 'keep', hosiery: 'keep', [key]: id }),
          )
          b.setAttribute('aria-pressed', String(id === selected))
          return b
        }),
      )
    content.append(el('h3', '唇妆'), options('lipFinish', lipNames, v.lipFinish))
    if (person.appearance?.adapterData?.['gnm-real']?.garments?.cut !== 'day')
      content.append(el('h3', '黑色丝袜 · 厚度'), options('hosiery', hoseNames, v.hosiery))
    for (const recipe of activeRecipes())
      content.append(
        action('finish-pack-' + recipe.id, recipe.title, () => run(recipe.tool, {}), Shirt, true),
      )
    content.append(el('small', '试妆仅供预览，确认后才会保存。切换机位时保持姿态。'))
  }
  function drawMirror() {
    const upload = action('private', '从本机导入 Rigged GLB', () => {
      dispose()
      if (byId('companion-panel').hidden) btn('companion').click()
      const hook = document.getElementById('private-import-vrm')
      if (hook) hook.click()
    })
    content.replaceChildren()
    drawFinishes()
    content.append(
      el('h3', '私人造型工作台'),
      el('p', '设计脸型、发型和穿搭。同步后保存在这台设备，公开分享使用内置伴侣。'),
    )
    if (local)
      content.append(
        action('launch-mirror', '打开 Humanoit', () => run('humanoit.open', {}), Shirt, true),
      )
    else content.append(el('small', '完整编辑器需要本机工作台。这里可以导入已导出的动画角色。'))
    content.append(upload)
  }
  function change(name: Tab) {
    if (name !== 'mirror') {
      if (cameraView) observe()
      cameras.hidden = true
    }
    if (name !== 'devices') {
      devices?.dispose()
      devices = undefined
    }
    nameTab(name)
    if (name === 'motion') {
      motions?.draw()
      content.replaceChildren(motions?.group ?? el('p', '当前角色或场景未提供可用座椅。'))
      if (motions) notify('可以点选，也可以直接说出你想要的姿态。')
    }
    if (name === 'window') drawWindows()
    if (name === 'devices') drawDesktop()
    if (name === 'mirror') {
      drawMirror()
      if (!cameras.hidden) notify('切换特写对照妆效，或选择整套造型试用。')
    }
  }
  function reveal() {
    toggle.setAttribute('aria-expanded', 'true')
    root.hidden = false
    byId('room').setAttribute('data-studio-tools', '')
  }
  async function show(request?: string, openMirror?: boolean) {
    reveal()
    if (current.kind !== 'idle') return
    await ensureTools(['assembly'])
    if (!motions) {
      const director = await stage.motionRoom()
      if (director && !life.signal.aborted)
        motions = (await import('../motion/controls')).motionControls(director, stage, run, notify)
    }
    await hydrateRooms()
    await list()
    if (life.signal.aborted) return
    refresh()
    change(openMirror ? 'mirror' : tab)
    lock()
    if (request) {
      text.value = request
      if (local) await submit()
    }
    if (openMirror && local) await run('humanoit.open', {})
  }
  root.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Escape') {
      if (current.kind === 'idle') hide()
      else cancel()
    }
  })
  return { show, hide, visible: () => !root.hidden, dispose, session, diagnostic, refresh }
}
