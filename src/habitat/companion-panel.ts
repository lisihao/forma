import type { ActorSource, SelectActor } from './splat-package'
import { Shirt, Upload, X } from 'lucide'
import { homeConfig } from '../../plugins/world-co-built-home/config'
import { readLook, type ActorAppearance, type ActorLook } from '../composer/appearance'
import { CompanionLooks, editableLook, fittingDraft, lookIdentity, lookScope } from './companion-looks'
import type { HabitatView } from '../composer/habitat'
import { actorResourcePaths, supportsWorldResource } from '../composer/world-resources'
import type { StudioSession } from '../composer/studio'
import { plugins } from '../plugins/catalog'
import { btn, button, byId, el, icon, message } from '../studio/controls'
import type { Framing } from './portrait'
import type { HabitatStage } from './stage'
import { companionShelf, type LibraryActions } from './companion-shelf'

// Capture the original payloads before the offline loader replaces a
// user-supplied VRM with the stock resource in its reusable export template.
const portable = document.getElementById('portable')?.textContent ?? undefined
const initialScope =
  portable === undefined
    ? undefined
    : lookScope(
        portable,
        location.pathname,
        ['forma-world-resources', 'forma-splat-companion', 'forma-remote-companion'].map(
          (id) => document.getElementById(id)?.textContent ?? '',
        ),
      ).catch(() => 'unavailable')

const actorLabels: Record<string, string> = {
  'anime-code': '赛璐璐 3D',
  'gnm-real': '写实伴侣（GNM）',
  turntable: '360° 转盘',
  vrm: 'VRM',
  lin: '经典 GNM',
  'splat-gnm': '3DGS 真人',
}
export function companionPanel(
  current: () => StudioSession,
  stage: () => HabitatStage | undefined,
  refresh: () => void,
  useActor: SelectActor,
  cancelFile: () => void,
  actions: LibraryActions,
) {
  const shelf = companionShelf(actions)
  const support = el('div', undefined, 'splat-support')
  const stand = el('input')
  stand.type = 'checkbox'
  stand.id = 'splat-pedestal'
  const control = el('label')
  control.append(stand, el('strong', '落地底座'))
  const standText = el('p', undefined, 'companion-note')
  standText.id = 'splat-pedestal-note'
  stand.setAttribute('aria-describedby', standText.id)
  support.append(control, standText)
  let ownSplat = false
  function showPedestal() {
    const state = stage()?.pedestal()
    support.hidden = !state
    if (!state) return
    stand.checked = state.visible
    standText.textContent =
      (ownSplat ? '检测到半身模型（底部离地 ' : '自检占位体（底部离地 ') +
      state.height.toFixed(2) +
      ' m），' +
      (state.visible ? '已自动配落地底座。' : '已隐藏落地底座。') +
      '导入完整全身 .spz 可直接踩地漫游。'
  }
  const panel = byId('companion-panel')
  const launch = btn('companion')
  const status = el('p', undefined, 'companion-note')
  const canvas = byId('scene')
  const label = canvas.getAttribute('aria-label')!
  let imports: AbortController | undefined
  let frame: Framing = 'face'
  let angle = 0
  let lastActor = ''
  let openingToken = 0
  const room = byId('room')
  if (!launch.querySelector('svg')) launch.prepend(icon(Shirt))
  status.setAttribute('role', 'status')
  function close() {
    openingToken++
    if (panel.hidden) return
    stopGesture()
    roomLook?.draft.cancel()
    delete panel.dataset.trial
    imports?.abort()
    cancelFile()
    launch.setAttribute('aria-expanded', 'false')
    panel.hidden = true
    delete room.dataset.fitting
    canvas.setAttribute('aria-label', label)
    stage()?.portrait()
    launch.focus({ preventScroll: true })
  }
  function stopGesture() {
    const preview = stage()
    const descriptor = plugins.actors.get(lastActor)?.customize
    const current = preview?.metrics().presence?.id
    if (
      current &&
      (current === descriptor?.fittingCue?.cue.id ||
        descriptor?.expressions?.some((item) => item.cue.id === current))
    )
      preview?.cue(null)
  }
  function indicateCamera() {
    for (const b of panel.querySelectorAll<HTMLButtonElement>('[data-frame],[data-angle]')) {
      const active = b.dataset.frame
        ? b.dataset.frame === frame
        : Number(b.dataset.angle) === Math.round((angle * 180) / Math.PI)
      b.setAttribute('aria-pressed', String(active))
    }
  }
  function frameAt(next: Framing, radians = 0) {
    frame = next
    angle = radians
    stage()?.portrait(frame, angle)
    indicateCamera()
  }
  function open() {
    if (!stage() || launch.disabled) return
    if (!panel.hidden) return close()
    launch.setAttribute('aria-expanded', 'true')
    panel.hidden = false
    room.dataset.fitting = 'true'
    canvas.setAttribute('aria-label', '伴侣预览，拖动环视，滚轮或双指缩放')
    lastActor = ''
    status.textContent = ''
    refresh()
    btn('companion-close').focus({ preventScroll: true })
  }
  let editor: typeof import('./companion-editor').editor | undefined
  let editorLoading: Promise<void> | undefined
  launch.onclick = () => {
    if (!stage() || launch.disabled) return
    if (!panel.hidden) return close()
    if (editor) return open()
    if (editorLoading) return
    const token = ++openingToken
    editorLoading ??= import('./companion-editor')
      .then((module) => {
        editor = module.editor
      })
      .finally(() => {
        editorLoading = undefined
      })
    void editorLoading
      .then(() => {
        if (token === openingToken) open()
      })
      .catch((error) => console.error('打开试衣间失败', error))
  }
  document.addEventListener('keydown', (e) => {
    if (!panel.hidden && e.key === 'Escape' && !document.querySelector('dialog[open]')) close()
  })
  type Draft = ReturnType<typeof fittingDraft>
  type Room = { draft: Draft; store: CompanionLooks; key: string; error: string }
  let scope = initialScope ? '' : 'forma.looks.v1/web'
  void initialScope?.then((key) => {
    scope = key
    if (stage()) refresh()
  })
  // A portable player reopens its original archive. Layer this browser's last
  // private selection over that initial look without inventing an undo step.
  // In the live home, the existing Workspace save already owns this state.
  const bindings = new WeakMap<
    StudioSession,
    Map<
      string,
      {
        store: CompanionLooks
        initial: string
        restored?: ActorLook
        seen: string
      }
    >
  >()
  let roomLook: Room | undefined
  function syncLooks(view: HabitatView, id: string, desc: ReturnType<typeof editableLook>) {
    const session = current()
    if (!desc || !stage() || session.status !== 'idle' || !scope) {
      roomLook = undefined
      return
    }
    const identity = lookIdentity(view.spec)
    const key = JSON.stringify([identity, id])
    const adapter = desc.portable ? undefined : id
    const appearance = view.spec.character.appearance
    const canonical = readLook(appearance, adapter)
    const value = JSON.stringify([appearance?.version, canonical])
    let slots = bindings.get(session)
    if (!slots) bindings.set(session, (slots = new Map()))
    let entry = slots.get(key)
    if (!entry) {
      const store = new CompanionLooks(
        scope,
        identity,
        id,
        'aiCompanion',
        scope === 'unavailable' ? null : undefined,
      )
      const restored = portable !== undefined || !homeConfig(view.spec) ? store.active : undefined
      slots.set(key, (entry = { store, initial: value, restored, seen: value }))
    }
    const local = entry.initial === value ? entry.restored : undefined
    if (roomLook?.key !== key || roomLook.draft.session !== session || !roomLook.draft.valid()) {
      const apply = (draft: ActorAppearance | undefined) => stage()?.previewAppearance(draft)
      roomLook = {
        key,
        store: entry.store,
        error: '',
        draft: fittingDraft(session, appearance, apply, adapter, local),
      }
    }
    if (value !== entry.seen) {
      try {
        entry.store.activate(local ?? canonical)
        entry.seen = value
        roomLook.error = ''
      } catch (e) {
        roomLook.error = message(e)
      }
    }
    if (local || roomLook.draft.phase !== 'idle') roomLook.draft.display()
    return roomLook
  }
  function row(className: string, name: string) {
    const group = el('div', undefined, className)
    group.setAttribute('role', 'group')
    group.setAttribute('aria-label', name)
    return group
  }
  function render(view: HabitatView, enabled: boolean, asset?: ActorSource) {
    const fileName = asset?.file?.name
    const staticGlb = asset?.remote && new URL(asset.remote.url).pathname.toLowerCase().endsWith('.glb')
    imports?.abort()
    launch.title = asset?.remote && !asset.file ? '远程伴侣尚未载入，点击查看链接' : '伴侣外观'
    launch.disabled = !enabled || !stage()
    const id = view.spec.character.actor ?? 'lin'
    const declaration = plugins.actors.get(id)?.customize
    const supported =
      declaration && enabled && !panel.hidden ? stage()?.previewAppearance(undefined) : undefined
    const desc = editableLook(declaration, supported)
    const active = syncLooks(view, id, desc)
    if (panel.hidden) return
    if (launch.disabled) return close()
    const previousScroll = lastActor === id ? (panel.querySelector('.look-scroll')?.scrollTop ?? 0) : 0
    delete panel.dataset.trial
    const focus =
      document.activeElement instanceof HTMLElement && panel.contains(document.activeElement)
        ? document.activeElement.id
        : ''
    const heading = el('div', undefined, 'companion-heading')
    const done = button('', close, X)
    done.id = 'companion-close'
    done.setAttribute('aria-label', '返回空间')
    heading.append(el('h2', view.guide.name + '的外观'))
    const gesture = desc?.fittingCue
    if (gesture) {
      const raise = button(gesture.label, () => {
        const preview = stage()
        if (!preview || preview.manipulating()) return
        if (preview.metrics().presence?.id === gesture.cue.id) return stopGesture()
        if (frame !== 'full') frameAt('full', angle)
        preview.cue(gesture.cue)
      })
      raise.id = 'look-gesture'
      heading.append(raise)
    }
    heading.append(done)
    const choices = row('companion-options', '伴侣形象')
    const actors = plugins.actors.list()
    const keys = Object.keys(actorLabels)
    for (const actor of actors.sort((a, b) => keys.indexOf(a.id) - keys.indexOf(b.id))) {
      const key = actor.id
      const label =
        id === key && asset?.private
          ? '绑骨 GLB'
          : id === key && staticGlb
            ? 'GLB 静态'
            : (actorLabels[key] ?? actor.title)
      const b = button(label, () => useActor(key))
      if (!actorResourcePaths(key).every(supportsWorldResource)) {
        b.disabled = true
        b.title = '此离线文件未包含' + label + '模型'
        b.textContent = label + '未打包'
      }
      b.dataset.actor = key
      b.id = 'select-' + key
      b.setAttribute('aria-pressed', String(id === key))
      choices.append(b)
    }
    if (id !== lastActor) {
      stopGesture()
      lastActor = id
      frameAt(desc ? 'face' : 'full', 0)
    }
    const camera = row('companion-camera', '快捷视角')
    const orbit = row('companion-camera', '环视角度')
    for (const [name, key] of [
      ['近颜', 'face'],
      ['半身', 'half'],
      ['全身', 'full'],
    ] as const) {
      const b = button(name, () => frameAt(key))
      b.dataset.frame = key
      b.id = 'companion-view-' + key
      camera.append(b)
    }
    const back = button('背面', () => frameAt('full', Math.PI))
    back.dataset.angle = '180'
    back.id = 'companion-view-back'

    for (const [name, radians] of [
      ['正面', 0],
      ['3/4 侧', 0.645],
      ['侧面', Math.PI / 2],
    ] as const) {
      const b = button(name, () => frameAt(frame, radians))
      b.dataset.angle = String(Math.round((radians * 180) / Math.PI))
      orbit.append(b)
    }
    orbit.append(back)
    const cameras = el('div', undefined, 'look-cameras')
    cameras.append(camera, orbit)
    panel.replaceChildren(heading, cameras)
    if (asset?.remote && !asset.file)
      for (const b of panel.querySelectorAll<HTMLButtonElement>('.companion-camera button'))
        b.disabled = true
    indicateCamera()
    // A panel owns one replaceable import. Changing actor, starting another
    // import or closing the panel invalidates downloads and late validators.
    const owner = (imports = new AbortController())
    const fitting =
      desc && active && editor
        ? editor(desc, active, done, owner, {
            panel,
            refresh,
            current,
            close,
            frameAt,
            emote: (cue) => {
              const view = stage()
              if (!view || view.manipulating()) return
              if (frame !== 'face') frameAt('face', angle)
              view.cue(cue)
            },
            frame: () => frame,
            angle: () => angle,
          })
        : undefined
    const models = fitting?.models ?? panel
    models.append(choices)
    if (declaration && supported === false)
      models.append(el('p', '当前模型无法试穿，已保留原造型。可切换形象后重试。', 'companion-note'))
    else if (!desc)
      models.append(el('p', '此形象使用原模型，不提供试穿。切回原形象可继续编辑。', 'companion-note'))
    let pending: AbortController | undefined
    const begin = () => {
      pending?.abort()
      return (pending = new AbortController())
    }
    owner.signal.addEventListener('abort', () => pending?.abort(), { once: true })
    const failed = (error: unknown) => {
      if (!owner.signal.aborted) {
        status.textContent = message(error)
        panel.append(status)
      }
    }
    for (const ext of actors) {
      const spec = ext.file?.privateImport
      if (!spec) continue
      const host = el('section', undefined, 'private-actor')
      const input = el('input')
      input.type = 'file'
      input.hidden = true
      input.accept = spec.accept
      input.dataset.privateActor = ext.id
      const pick = button(spec.label, () => input.click(), Upload)
      pick.id = 'private-import-' + ext.id
      const result = el('p', '仅存此浏览器的伴侣库。分享时使用内置形象。', 'companion-note')
      result.setAttribute('role', 'status')
      input.onchange = async () => {
        const file = input.files?.[0]
        if (!file || !input.isConnected) return
        input.value = ''
        pick.disabled = true
        result.textContent = '正在本机检查蒙皮、骨骼与材质…'
        try {
          await useActor(ext.id, file, { signal: begin().signal })
        } catch (err) {
          if (input.isConnected) result.textContent = message(err)
        } finally {
          pick.disabled = false
        }
      }
      host.append(input, pick, result)
      const mirror = document.getElementById('room-apps-open')
      if (mirror && !mirror.hidden) {
        const visit = button('打开本机更衣镜', () => {
          close()
          mirror.dispatchEvent(new CustomEvent('mirror'))
        })
        visit.id = 'companion-mirror'
        host.append(visit)
      }
      models.append(host)
      void spec.guidance?.(host, owner.signal).catch(failed)
    }
    models.append(shelf(asset, begin))
    if (id === 'splat-gnm') {
      ownSplat = !!asset?.file
      stand.onchange = () => {
        stage()?.setPedestal(stand.checked)
        actions.library.update(asset, { pedestal: stand.checked })
        showPedestal()
      }
      showPedestal()
      panel.append(support)
    }
    const pinned =
      !!document.getElementById('portable') &&
      !document.querySelector('meta[name="forma-public-imports"][content="1"]')
    if (asset?.remote || !pinned) {
      const host = el('div', undefined, 'remote-tools')
      models.append(host)
      void import('./remote-panel')
        .then(({ remotePanel }) => {
          if (!owner.signal.aborted)
            remotePanel(
              host,
              asset,
              useActor,
              owner.signal,
              begin,
              id === 'splat-gnm' || id === 'vrm',
              pinned,
            )
        })
        .catch(failed)
    }
    if (id === 'splat-gnm') {
      void import('./splat-panel')
        .then(({ splatPanel }) => {
          if (!owner.signal.aborted)
            splatPanel(panel, asset, useActor, owner.signal, begin, actions.importFiles)
        })
        .catch(failed)
      if (focus) document.getElementById(focus)?.focus({ preventScroll: true })
      return
    }
    const source = plugins.actors.get(id)?.file
    if (source) {
      const file = el('input')
      file.type = 'file'
      file.hidden = true
      file.multiple = id === 'vrm'
      file.accept = source.accept
      file.dataset.importActor = id
      const load = button(
        id === 'turntable' ? '导入 360° 图集包' : '导入 VRM 模型',
        () => file.click(),
        Upload,
        'primary',
      )
      file.onchange = async () => {
        const files = Array.from(file.files ?? [])
        const next = files[0]
        if (!next || !file.isConnected) return
        file.value = ''
        load.disabled = true
        status.textContent = '正在校验本地文件…'
        try {
          if (files.length > 1) await actions.importFiles(files, begin().signal)
          else await useActor(id, next, { signal: begin().signal })
        } catch (error) {
          if (file.isConnected) status.textContent = message(error)
        } finally {
          load.disabled = false
        }
      }
      panel.append(file, load)
      if (asset) panel.append(button('恢复内置形象', () => useActor(id, null)))
    }
    status.textContent = document.body.hasAttribute('data-home')
      ? '外观和本机模型仅供自己使用。分享房间使用内置赛璐璐形象。'
      : asset?.private
        ? '已载入本机私有绑骨模型，导出时自动剥离。'
        : asset?.remote
          ? staticGlb
            ? '静态 GLB 仅供展示，不支持骨骼动作和抓握。'
            : '只在本次会话中保留下载的 VRM。'
          : source
            ? fileName
              ? '导出将包含 ' + fileName
              : '文件仅在本机读取，分享前请确认使用权。'
            : '拖动环视，双指或滚轮缩放。改动可撤销。'
    models.append(status)
    if (fitting) {
      fitting.body.scrollTop = previousScroll
      fitting.indicate()
    }
    if (focus) document.getElementById(focus)?.focus({ preventScroll: true })
  }
  return {
    render,
    close,
    showPedestal() {
      showPedestal()
      // A delayed decode can narrow the mounted capabilities after opening.
      if (!panel.hidden && roomLook) {
        if (!stage()?.previewAppearance(undefined)) refresh()
        else roomLook.draft.display()
      }
    },
  }
}
