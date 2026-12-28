import type { ActorSource, SelectActor } from './splat-package'
import { Check, Shirt, Upload, X } from 'lucide'
import { palette, cuts, styles } from '../../plugins/actor-anime-code/palette'
import type { ActorAppearance } from '../composer/appearance'
import type { HabitatView } from '../composer/habitat'
import { editHabitat } from '../composer/habitat-session'
import { supportsWorldResource } from '../composer/world-resources'
import type { StudioSession } from '../composer/studio'
import { plugins } from '../plugins/catalog'
import { btn, button, byId, el, icon, message } from '../studio/controls'
import type { Framing } from './portrait'
import type { HabitatStage } from './stage'
import { companionShelf, type LibraryActions } from './companion-shelf'

const actorLabels: Record<string, string> = {
  'anime-code': '赛璐璐 3D',
  turntable: '360° 转盘',
  vrm: 'VRM',
  lin: '经典 GNM',
  'splat-gnm': '3DGS 真人',
}
const irisOptions = {
  '#8c9bcf': '原色',
  '#4f86f7': '星海蓝',
  '#c97b3e': '琥珀金',
  '#3eb89a': '薄荷青',
}
const hairOptions = {
  '#373f60': '原色',
  '#35416b': '海夜',
  '#78433e': '栗棕',
  '#386268': '青黛',
}
const highlightOptions = {
  '#3f62b6': '原色',
  '#d6a77a': '暖茶',
  '#81c6bb': '薄荷',
  '#ad8bce': '雾藤',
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
    imports?.abort()
    cancelFile()
    launch.setAttribute('aria-expanded', 'false')
    panel.hidden = true
    delete room.dataset.fitting
    canvas.setAttribute('aria-label', label)
    stage()?.portrait()
    launch.focus({ preventScroll: true })
  }
  function indicateCamera() {
    for (const b of panel.querySelectorAll<HTMLButtonElement>('[data-frame],[data-angle]')) {
      const active = b.dataset.frame
        ? b.dataset.frame === frame && angle === 0
        : Number(b.dataset.angle) === Math.round((angle * 180) / Math.PI) && angle !== 0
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
  function change(before: ActorAppearance | undefined, value: ActorAppearance) {
    if (panel.hidden || current().status !== 'idle') return
    const a = palette(before)
    const b = palette(value)
    if (
      before?.preset === value.preset &&
      a.iris.toLowerCase() === b.iris.toLowerCase() &&
      a.hair.toLowerCase() === b.hair.toLowerCase() &&
      a.highlight.toLowerCase() === b.highlight.toLowerCase() &&
      a.outfit === b.outfit &&
      a.pistol === b.pistol
    )
      return
    editHabitat(current(), (draft) => {
      draft.character.appearance = value
    })
    refresh()
  }
  function row(className: string, name: string) {
    const group = el('div', undefined, className)
    group.setAttribute('role', 'group')
    group.setAttribute('aria-label', name)
    return group
  }
  function swatches(view: HabitatView, key: 'iris' | 'hair' | 'highlight') {
    const appearance = view.spec.character.appearance
    const label = key === 'iris' ? '瞳色' : key === 'hair' ? '发色' : '挑染'
    const color = palette(appearance)[key].toLowerCase()
    const group = row('companion-colors', label)
    group.append(el('span', label))
    const edit = (value: string) => change(appearance, { ...appearance, [key]: value.toLowerCase() })
    for (const [hex, name] of Object.entries(
      key === 'iris' ? irisOptions : key === 'hair' ? hairOptions : highlightOptions,
    )) {
      const swatch = button('', () => edit(hex))
      swatch.title = name + ' ' + hex
      swatch.setAttribute('aria-label', label + ' ' + name)
      swatch.id = 'companion-' + key + '-' + hex.slice(1)
      swatch.setAttribute('aria-pressed', String(hex === color))
      swatch.dataset[key] = hex
      swatch.style.setProperty('--sample', hex)
      if (hex === color) swatch.append(icon(Check, 15))
      group.append(swatch)
    }
    const input = el('input')
    input.id = 'companion-' + key
    input.autocomplete = 'off'
    input.spellcheck = false
    input.maxLength = 7
    input.value = color
    input.setAttribute('aria-label', label + '十六进制色号')
    // Only input owns a revision. Replacing the focused field during refresh
    // also fires change synchronously in Chrome, before it is disconnected.
    const valid = () => /^#[0-9a-f]{6}$/i.test(input.value)
    input.oninput = () => {
      if (valid()) edit(input.value)
    }
    input.onchange = () => {
      if (input.isConnected && !valid()) status.textContent = '请填写 # 加六位十六进制色号。'
    }
    input.onkeydown = (e) => {
      if (e.key === 'Enter') input.blur()
    }
    group.append(input)
    return group
  }
  function render(view: HabitatView, enabled: boolean, asset?: ActorSource) {
    const fileName = asset?.file?.name
    const staticGlb = asset?.remote && new URL(asset.remote.url).pathname.toLowerCase().endsWith('.glb')
    imports?.abort()
    launch.title = asset?.remote && !asset.file ? '远程伴侣尚未载入，点击查看链接' : '伴侣外观'
    launch.disabled = !enabled || !stage()
    if (panel.hidden) return
    if (launch.disabled) return close()
    const id = view.spec.character.actor ?? 'lin'
    const focus =
      document.activeElement instanceof HTMLElement && panel.contains(document.activeElement)
        ? document.activeElement.id
        : ''
    const heading = el('div', undefined, 'companion-heading')
    const done = button('', close, X)
    done.id = 'companion-close'
    done.setAttribute('aria-label', '返回空间')
    heading.append(el('h2', view.guide.name + '的外观'), done)
    const choices = row('companion-options', '伴侣形象')
    for (const key of Object.keys(actorLabels)) {
      const actor = plugins.actors.get(key)
      if (!actor) continue
      const label = id === key && staticGlb ? 'GLB 静态' : actorLabels[key]
      const b = button(label, () => useActor(key))
      if (key === 'anime-code' && !actor.resources?.every(supportsWorldResource)) {
        b.disabled = true
        b.title = '此离线文件未包含赛璐璐模型'
        b.textContent = '赛璐璐未打包'
      }
      b.dataset.actor = key
      b.id = 'select-' + key
      b.setAttribute('aria-pressed', String(id === key))
      choices.append(b)
    }
    if (id !== lastActor) {
      lastActor = id
      frameAt(id === 'anime-code' ? 'face' : 'full', 0)
    }
    const camera = row('companion-camera', '快捷视角')
    const orbit = row('companion-camera', '环视角度')
    for (const [name, key] of [
      ['全景', 'full'],
      ['近颜', 'face'],
      ['半身', 'half'],
    ] as const) {
      const b = button(name, () => frameAt(key))
      b.dataset.frame = key
      b.id = 'companion-view-' + key
      ;(key === 'half' ? orbit : camera).append(b)
    }
    const back = button('背面', () => frameAt('full', Math.PI))
    back.dataset.angle = '180'
    back.id = 'companion-view-back'
    camera.append(back)
    for (const [name, radians] of [
      ['正面', 0],
      ['3/4 侧脸', 0.645],
      ['侧面', Math.PI / 2],
    ] as const) {
      const b = button(name, () => frameAt(frame, radians))
      b.dataset.angle = String(Math.round((radians * 180) / Math.PI))
      orbit.append(b)
    }
    panel.replaceChildren(heading, choices, camera, orbit)
    if (asset?.remote && !asset.file)
      for (const b of panel.querySelectorAll<HTMLButtonElement>('.companion-camera button'))
        b.disabled = true
    indicateCamera()
    // A panel owns one replaceable import. Changing actor, starting another
    // import or closing the panel invalidates downloads and late validators.
    const owner = (imports = new AbortController())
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
    panel.append(shelf(asset, begin))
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
      panel.append(host)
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
    if (id === 'anime-code') {
      const appearance = view.spec.character.appearance
      const style = palette(appearance)
      const presets = row('companion-presets', '整套预设')
      for (const key of Object.keys(styles) as (keyof typeof styles)[]) {
        const b = button(styles[key].title, () =>
          change(appearance, { preset: key, pistol: appearance?.pistol }),
        )
        b.id = 'companion-preset-' + key
        b.dataset.preset = key
        b.setAttribute('aria-pressed', String(appearance?.preset === key))
        b.style.setProperty('--sample', styles[key].iris)
        presets.append(b)
      }
      const outfits = row('companion-outfits', '服装')
      for (const key of Object.keys(cuts) as (keyof typeof cuts)[]) {
        const b = button(cuts[key].label, () => change(appearance, { ...appearance, outfit: key }))
        b.id = 'companion-outfit-' + key
        b.dataset.outfit = key
        b.setAttribute('aria-pressed', String(style.outfit === key))
        outfits.append(b)
      }
      const pistol = button('手枪配件', () =>
        change(appearance, { ...appearance, pistol: !style.pistol }),
      )
      pistol.id = 'companion-pistol'
      pistol.setAttribute('aria-pressed', String(style.pistol))
      pistol.className = 'companion-pistol'
      pistol.append(el('span', style.pistol ? '已显示' : '已隐藏'))
      panel.append(
        presets,
        swatches(view, 'iris'),
        swatches(view, 'hair'),
        swatches(view, 'highlight'),
        outfits,
        pistol,
      )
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
    panel.append(status)
    if (focus) document.getElementById(focus)?.focus({ preventScroll: true })
  }
  return { render, close, showPedestal }
}
