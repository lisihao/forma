import type { ActorSource, SelectActor } from './splat-package'
import { Check, RotateCcw, Shirt, Trash2, Upload, X } from 'lucide'
import { homeConfig } from '../../plugins/world-co-built-home/config'
import { readLook, type ActorAppearance, type ActorLook } from '../composer/appearance'
import { CompanionLooks, editableLook, fittingDraft, lookIdentity, lookScope } from './companion-looks'
import type { HabitatView } from '../composer/habitat'
import { supportsWorldResource } from '../composer/world-resources'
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
  const room = byId('room')
  launch.prepend(icon(Shirt))
  status.setAttribute('role', 'status')
  function close() {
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
    const cue = lastActor && plugins.actors.get(lastActor)?.customize?.fittingCue
    if (cue && preview?.metrics().presence?.id === cue.cue.id) preview.cue(null)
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
  launch.onclick = open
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
  function editor(
    desc: NonNullable<ReturnType<typeof editableLook>>,
    binding: Room,
    done: HTMLButtonElement,
    owner: AbortController,
  ) {
    const { draft, store } = binding
    const sync: ((look: ActorLook, style: ActorLook) => void)[] = []
    const nav = row('look-nav', '试衣间分区')
    const body = el('div', undefined, 'look-scroll')
    const tools = row('look-actions', '试穿草稿')
    const note = el('p', binding.error || store.warning, 'companion-note')
    note.setAttribute('role', 'status')
    const sections: { host: HTMLElement; button: HTMLButtonElement }[] = []
    const section = (id: string, title: string, label = title) => {
      const host = el('section', undefined, 'look-section')
      host.id = 'look-' + id
      host.append(el('h3', title))
      const go = button(label, () => {
        body.scrollTop = host.offsetTop
        if (id === 'sculpt') frameAt('face')
        if (id === 'wardrobe') frameAt('full')
      })
      go.id = 'look-nav-' + id
      go.setAttribute('aria-controls', host.id)
      sections.push({ host, button: go })
      nav.append(go)
      body.append(host)
      return host
    }
    const indicate = () => {
      const selected = sections.findLast((s) => s.host.offsetTop <= body.scrollTop + 8)
      for (const item of sections) item.button.setAttribute('aria-pressed', String(item === selected))
    }
    body.onscroll = indicate
    const commit = () => {
      if (draft.apply()) refresh()
    }
    const cancel = button('取消', () => {
      draft.cancel()
      update()
    })
    cancel.id = 'look-cancel'
    const compare = button('', () => {
      draft.compare(draft.phase !== 'original')
      update()
    })
    compare.id = 'look-compare'
    const confirm = button('确认应用', commit, Check, 'primary')
    confirm.id = 'look-apply'
    tools.append(compare, cancel, confirm)
    done.onclick = () => {
      if (draft.phase === 'preview') commit()
      close()
    }
    // During try-on, Undo shows the original and Redo returns to the trial.
    // This comparison never appends to or consumes the Workspace history.
    const undo = btn('undo'),
      redo = btn('redo')
    const history = (b: HTMLButtonElement, original: boolean) => {
      const title = b.title
      const reset = () => {
        b.title = title
        b.setAttribute('aria-label', title)
        b.disabled = current().status !== 'idle' || !(original ? current().canUndo : current().canRedo)
      }
      owner.signal.addEventListener('abort', reset, { once: true })
      b.addEventListener(
        'click',
        (event) => {
          if (draft.phase === 'idle') return
          event.stopImmediatePropagation()
          draft.compare(original)
          update()
        },
        { capture: true, signal: owner.signal },
      )
      sync.push(() => {
        if (draft.phase === 'idle') return reset()
        b.disabled = (draft.phase === 'original') === original
        b.title = original ? '对比原造型' : '回到试穿'
        b.setAttribute('aria-label', b.title)
      })
    }
    history(undo, true)
    history(redo, false)
    function update() {
      const current = draft.look
      const style = desc.resolve?.(current) ?? current
      for (const show of sync) show(current, style)
      panel.dataset.trial = draft.phase
      body.inert = draft.phase === 'original'
      confirm.disabled = draft.phase !== 'preview'
      compare.disabled = cancel.disabled = draft.phase === 'idle'
      compare.textContent = draft.phase === 'original' ? '回到试穿' : '对比原样'
      compare.setAttribute('aria-pressed', String(draft.phase === 'original'))
      done.textContent = draft.phase === 'preview' ? '应用并返回' : '返回空间'
      done.setAttribute('aria-label', done.textContent)
    }
    function change(patch: ActorLook) {
      if (!draft.valid()) return
      const next = { ...draft.look, ...patch }
      delete next.profileId
      draft.change(next)
      update()
    }
    if (desc.morphGroups.length) {
      const sculpt = section('sculpt', '塑形')
      for (const group of desc.morphGroups) {
        const set = row('look-sliders', group.label)
        for (const field of group.sliders) {
          const input = el('input')
          input.type = 'range'
          input.id = 'morph-' + field.id
          input.dataset.morph = field.id
          input.min = String(field.min)
          input.max = String(field.max)
          input.step = String(field.step)
          const name = el('label', field.label)
          name.htmlFor = input.id
          const slide = (value: number) => {
            const morphs = { ...draft.look.morphs, [field.id]: value }
            if (value === field.default) delete morphs[field.id]
            change({ morphs: Object.keys(morphs).length ? morphs : undefined })
            if (group.id === 'body' && frame === 'face') frameAt('half', angle)
          }
          const reset = button('', () => slide(field.default))
          reset.title = '复原' + field.label
          reset.setAttribute('aria-label', reset.title)
          reset.dataset.reset = field.id
          input.oninput = () => slide(input.valueAsNumber)
          const line = el('div', undefined, 'look-slider')
          line.append(name, input, reset)
          set.append(line)
          sync.push((look) => {
            const value = look.morphs?.[field.id] ?? field.default
            input.value = String(value)
            reset.textContent = (value > 0 ? '+' : '') + value.toFixed(2)
            reset.disabled = value === field.default
          })
        }
        sculpt.append(set)
      }
    }
    if (desc.garmentSlots.length || desc.toggle || desc.palette.length) {
      const wardrobe = section('wardrobe', '衣橱')
      for (const slot of desc.garmentSlots) {
        const options = row('look-slot', slot.label)
        options.append(el('span', slot.label))
        const missing = el('p', undefined, 'companion-note')
        for (const item of slot.options) {
          const pick = button(item.label, () => {
            change({ garments: { ...draft.look.garments, [slot.id]: item.id } })
            if (slot.id === 'outerwear' && frame === 'face') frameAt('full', angle)
          })
          pick.id = 'garment-' + item.id
          pick.dataset.slot = slot.id
          pick.dataset.garment = item.id
          options.append(pick)
          sync.push((look) => {
            const value = look.garments?.[slot.id] ?? slot.default
            pick.setAttribute('aria-pressed', String(value === item.id))
            missing.textContent = slot.options.some((opt) => opt.id === value)
              ? ''
              : slot.label + '“' + value + '”暂不可用，已保留原引用并显示默认款。'
          })
        }
        wardrobe.append(options, missing)
      }
      if (desc.palette.length) {
        const outfits = row('companion-outfits', '外套配色')
        for (const item of desc.palette) {
          const b = button(item.label, () => change({ outfit: item.value }))
          b.id = 'companion-outfit-' + item.id
          b.dataset.outfit = item.id
          sync.push((_, style) => b.setAttribute('aria-pressed', String(style.outfit === item.value)))
          outfits.append(b)
        }
        wardrobe.append(outfits)
      }
      const toggle = desc.toggle
      if (toggle) {
        const state = el('span')
        const b = button(toggle.label, () =>
          change({ [toggle.id]: b.getAttribute('aria-pressed') !== 'true' }),
        )
        b.id = 'companion-' + toggle.id
        b.className = 'companion-pistol'
        b.append(state)
        sync.push((_, style) => {
          b.setAttribute('aria-pressed', String(!!style[toggle.id]))
          state.textContent = style[toggle.id] ? '已显示' : '已隐藏'
        })
        wardrobe.append(b)
      }
    }
    if (desc.colors.length || desc.presets.length) {
      const colors = section('colors', '配色')
      const presets = row('companion-presets', '整套预设')
      for (const item of desc.presets) {
        const b = button(item.label, () => {
          const next = { ...draft.look }
          for (const c of desc.colors) delete next[c.id]
          delete next.outfit
          delete next.profileId
          draft.change({ ...next, ...item.value })
          update()
        })
        b.id = 'companion-preset-' + item.id
        b.dataset.preset = item.id
        sync.push((look) => b.setAttribute('aria-pressed', String(look.preset === item.id)))
        if (item.sample) b.style.setProperty('--sample', item.sample)
        presets.append(b)
      }
      if (desc.presets.length) colors.append(presets)
      const hint = el('p', undefined, 'companion-note')
      for (const { id, label, options } of desc.colors) {
        const group = row('companion-colors', label)
        const picker = el('input')
        picker.type = 'color'
        picker.id = 'look-color-' + id
        picker.setAttribute('aria-label', '试选' + label)
        picker.oninput = () => change({ [id]: picker.value })
        const caption = el('label', label)
        caption.htmlFor = picker.id
        group.append(caption)
        for (const { id: hex, label: name } of options) {
          const swatch = button('', () => change({ [id]: hex }))
          swatch.title = name + ' ' + hex
          swatch.setAttribute('aria-label', label + ' ' + name)
          swatch.id = 'companion-' + id + '-' + hex.slice(1)
          swatch.dataset[id] = hex
          swatch.style.setProperty('--sample', hex)
          swatch.append(icon(Check, 15))
          sync.push((_, style) =>
            swatch.setAttribute('aria-pressed', String(hex === style[id]?.toLowerCase())),
          )
          group.append(swatch)
        }
        // Keep the classic paste-a-code shortcut. Inside a trial even a full
        // hex code belongs to the draft; swatches and pickers always preview.
        const input = el('input')
        input.id = 'companion-' + id
        input.autocomplete = 'off'
        input.spellcheck = false
        input.maxLength = 7
        input.setAttribute('aria-label', label + '十六进制色号')
        input.setAttribute('aria-describedby', 'look-hex-help')
        const valid = () => /^#[0-9a-f]{6}$/i.test(input.value)
        input.oninput = () => {
          if (!input.isConnected || !valid()) return
          const quick = draft.phase === 'idle'
          const value = input.value.toLowerCase()
          if (value === picker.value) return
          change({ [id]: value })
          if (quick) commit()
        }
        input.onchange = () => {
          if (input.isConnected && !valid()) {
            input.value = picker.value
            hint.textContent = '请填写 # 加六位十六进制色号。'
          }
        }
        input.onkeydown = (e) => {
          if (e.key === 'Enter') input.blur()
        }
        sync.push((_, style) => {
          picker.value = input.value = style[id]?.toLowerCase() ?? options[0].id
        })
        group.append(picker, input)
        colors.append(group)
      }
      hint.id = 'look-hex-help'
      sync.push(() => {
        hint.textContent =
          draft.phase === 'idle'
            ? '点色块试穿。直接输入完整色号会立即应用，可撤销。'
            : '色号随当前试穿一起确认。'
      })
      colors.append(hint)
    }
    const profiles = section('profiles', '本机造型', '造型')
    const name = el('input')
    name.id = 'look-name'
    name.placeholder = '为造型取名'
    name.setAttribute('aria-label', '造型名称')
    name.maxLength = 40
    const save = button('保存造型', () => {
      try {
        const item = store.save(name.value, draft.look)
        name.value = ''
        draft.change(item.look)
        note.textContent = store.warning || '已保存“' + item.name + '”。确认应用后穿上。'
        listLooks()
        update()
      } catch (e) {
        note.textContent = message(e)
      }
    })
    save.id = 'look-save'
    name.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing) save.click()
    }
    const form = el('div', undefined, 'look-form')
    form.append(name, save)
    const list = el('div', undefined, 'look-list')
    const defaults = button(
      '试穿默认造型',
      () => {
        draft.change({})
        update()
      },
      RotateCcw,
    )
    defaults.id = 'look-default'
    profiles.append(form, note, list, defaults)
    function listLooks() {
      list.replaceChildren()
      for (const item of store.items) {
        const line = el('div', undefined, 'look-saved')
        const id = item.look.profileId
        const use = button(item.name, () => {
          draft.change(item.look)
          update()
        })
        use.dataset.look = id
        use.title = item.name
        const remove = button(
          '',
          () => {
            if (!window.confirm('从本机删除造型“' + item.name + '”？')) return
            try {
              store.remove(id)
              note.textContent = '已从本机移除“' + item.name + '”，当前穿着不变。'
              listLooks()
              update()
            } catch (e) {
              note.textContent = message(e)
            }
          },
          Trash2,
        )
        remove.setAttribute('aria-label', '删除造型 ' + item.name)
        remove.dataset.deleteLook = id
        line.append(use, remove)
        list.append(line)
      }
    }
    listLooks()
    sync.push((look) => {
      for (const b of list.querySelectorAll<HTMLButtonElement>('[data-look]'))
        b.setAttribute('aria-pressed', String(b.dataset.look === look.profileId))
    })
    const models = section('actors', '伴侣形象', '形象')
    panel.append(nav, body, tools)
    update()
    return { models, body, indicate }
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
      const label = id === key && staticGlb ? 'GLB 静态' : (actorLabels[key] ?? actor.title)
      const b = button(label, () => useActor(key))
      if (actor.customize && actor.resources && !actor.resources.every(supportsWorldResource)) {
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
    const fitting = desc && active ? editor(desc, active, done, owner) : undefined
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
