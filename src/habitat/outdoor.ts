import {
  ArrowDown,
  ArrowUp,
  Camera,
  CloudLightning,
  Link2,
  Maximize,
  Sun,
  Wind,
  ListChecks,
} from 'lucide'
import { btn, byId, feedback, icon } from '../studio/controls'
import type { OutdoorSettings } from '../plugins/types'
import type { RenderMode } from '../spatial/render-inspection'
import type { HabitatStage } from './stage'
import type { NavigationMode } from './navigation'
import { encodeViewpoint, parseViewpoint, type Viewpoint } from './viewpoint'

export const overlook: Omit<Viewpoint, 'sun'> = {
  by: 'drone',
  at: [21.3, 2.73, 3.35, 0.675, 0.038, 1.24],
}

/** These are view controls. Only a lens choice edits the existing portable declaration. */
export function outdoorControls(stage: () => HabitatStage | undefined, setLens: (id: string) => void) {
  const room = byId('room')
  const scene = byId('scene')
  const tools = byId('outdoor')
  const clock = byId<HTMLInputElement>('solar-minute')
  const lens = byId<HTMLSelectElement>('outdoor-lens')
  const modes = byId('render-modes').querySelectorAll<HTMLButtonElement>('button')
  const enabled = () => !tools.hidden && !room.hidden
  const focus = () => scene.focus({ preventScroll: true })
  const format = (n: number) => String(n).padStart(2, '0')
  function display(s: OutdoorSettings) {
    clock.value = String(s.minutes)
    const text = format(Math.floor(s.minutes / 60)) + ':' + format(s.minutes % 60)
    byId('solar-time').textContent = text
    clock.setAttribute('aria-valuetext', text)
    btn('breeze').setAttribute('aria-pressed', String(s.breeze))
    btn('lightning').setAttribute('aria-pressed', String(s.lightning))
  }
  function change(value: Partial<OutdoorSettings>) {
    const setting = stage()?.outdoor(value)
    if (setting) display(setting)
  }
  btn('breeze').prepend(icon(Wind))
  btn('lightning').prepend(icon(CloudLightning))
  btn('framing').prepend(icon(Camera))
  btn('field-projects').prepend(icon(ListChecks))
  function showBoard(open: boolean) {
    room.toggleAttribute('data-field-projects', open)
    btn('field-projects').setAttribute('aria-expanded', String(open))
  }
  btn('field-projects').onclick = () => showBoard(!room.hasAttribute('data-field-projects'))
  btn('share-view').append(icon(Link2))
  btn('hide-tools').append(icon(Maximize))
  byId('solar-label').prepend(icon(Sun))
  clock.oninput = () => change({ minutes: clock.valueAsNumber })
  for (const key of ['breeze', 'lightning'] as const)
    btn(key).onclick = () => {
      change({ [key]: !stage()?.outdoor()?.[key] })
      focus()
    }
  btn('framing').onclick = () => {
    stage()?.restore(overlook, true)
    focus()
  }
  btn('share-view').onclick = async () => {
    const pose = stage()?.snapshot(),
      sky = stage()?.outdoor()
    if (!pose || !sky) return
    const hash = encodeViewpoint({ ...pose, sun: sky.minutes })
    if (location.hash !== hash) history.replaceState(null, '', hash)
    try {
      await navigator.clipboard.writeText(location.href)
      feedback(
        location.protocol === 'file:' ? '已复制本机离线机位链接' : '已复制机位和太阳时刻',
        false,
        1800,
      )
    } catch {
      feedback('机位已写入地址栏，可复制当前地址。', false, 2400)
    }
    focus()
  }
  window.addEventListener('hashchange', () => {
    const pose = parseViewpoint(location.hash)
    if (
      pose &&
      stage()?.outdoor() &&
      !room.hidden &&
      byId('portal-ui').hidden &&
      !room.hasAttribute('data-fitting') &&
      stage()?.restore(pose)
    )
      change({ minutes: pose.sun })
  })
  lens.onchange = () => {
    setLens(lens.value)
    focus()
  }
  function toggleClean(clean: boolean) {
    document.body.toggleAttribute('data-viewfinder', clean)
    if (clean) focus()
  }
  btn('hide-tools').onclick = () => {
    toggleClean(true)
    feedback('按 H、Esc 或轻点画面恢复控件', false, 1750)
  }
  scene.addEventListener('click', () => {
    if (document.body.hasAttribute('data-viewfinder')) toggleClean(false)
  })
  window.addEventListener('keydown', (e) => {
    const clean = document.body.hasAttribute('data-viewfinder')
    if (e.key === 'Escape' && clean) toggleClean(false)
    if (
      e.code === 'KeyH' &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.repeat &&
      enabled() &&
      !document.querySelector('dialog[open]') &&
      !(e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable]'))
    )
      toggleClean(!clean)
  })
  function renderMode(value: RenderMode) {
    stage()?.setRenderMode(value)
    for (const option of modes)
      option.setAttribute('aria-pressed', String(option.dataset.render === value))
  }
  for (const option of modes) option.onclick = () => renderMode(option.dataset.render as RenderMode)
  const stick = byId('stick')
  let held: number | undefined
  function drive(e: PointerEvent) {
    if (e.pointerId !== held) return
    const box = stick.getBoundingClientRect()
    const x = (e.clientX - box.left - box.width / 2) / (box.width * 0.37)
    const y = (e.clientY - box.top - box.height / 2) / (box.height * 0.37)
    const scale = Math.max(1, Math.hypot(x, y))
    stick.style.setProperty('--dx', (x / scale) * 25 + 'px')
    stick.style.setProperty('--dy', (y / scale) * 25 + 'px')
    stage()?.drive(x / scale, -y / scale)
  }
  stick.onpointerdown = (e) => {
    if (held !== undefined) return
    held = e.pointerId
    stick.setPointerCapture(held)
    drive(e)
  }
  stick.onpointermove = drive
  stick.onlostpointercapture = () => {
    held = undefined
    stick.removeAttribute('style')
    stage()?.drive(0, 0)
  }
  for (const [id, dir] of [
    ['ascend', 1],
    ['descend', -1],
  ] as const) {
    const b = btn(id)
    b.append(icon(dir > 0 ? ArrowUp : ArrowDown))
    b.onpointerdown = (e) => {
      b.setPointerCapture(e.pointerId)
      stage()?.drive(0, 0, dir)
    }
    b.onlostpointercapture = () => stage()?.drive(0, 0)
    b.onkeydown = (e) => {
      if (e.code === 'Space' || e.code === 'Enter') stage()?.drive(0, 0, dir)
    }
    b.onkeyup = b.onblur = () => stage()?.drive(0, 0)
  }
  function mode(value: NavigationMode) {
    const roaming = value !== 'orbit' && !!stage()?.outdoor()
    room.toggleAttribute('data-roaming', roaming)
    if (!roaming) {
      toggleClean(false)
      showBoard(false)
      const sky = stage()?.outdoor()
      if (sky && (sky.lightning || sky.breeze)) change({ lightning: false, breeze: false })
    }
    byId('field-aux').hidden = !roaming
    tools.hidden = stick.hidden = !roaming
    byId('lift').hidden = !roaming || value !== 'bird'
    btn('orbit').textContent = roaming ? '桌边' : '环视'
    btn('walk').textContent = roaming ? '步行' : '漫游'
    btn('bird').textContent = roaming ? '无人机' : '鸟瞰'
    const settings = stage()?.outdoor()
    if (settings) display(settings)
  }
  return {
    mode,
    sync(preset: string, showInspector: boolean, ready: boolean) {
      lens.value = preset
      btn('field-projects').hidden = !!byId('project-panel').hidden
      lens.disabled = !ready || !stage()?.opticsAvailable
      if (!showInspector && stage()?.renderMode() !== 'final') renderMode('final')
      for (const option of modes) {
        option.disabled = !!room.hidden || !stage()
        option.setAttribute('aria-pressed', String(option.dataset.render === stage()?.renderMode()))
      }
    },
  }
}
