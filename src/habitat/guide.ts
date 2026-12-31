import { Play, Pause, RotateCcw, X } from 'lucide'
import { btn, byId, icon, report } from '../studio/controls'
import type { HabitatStage } from './stage'
import { liveTour, type TourCue, type TourState } from './tour'

type Host = {
  stage: () => HabitatStage
  begin: () => void
  restore: () => void
  law: () => void
  drop: (key: string, included: boolean) => void
  select: (index: number, key?: string) => void
  dismiss: () => void
}

/** Only the choreography knows the example IDs. Every edit still runs through
 * the same Workspace and the same undo, rule and portal paths as direct input. */
export function installTour(host: Host) {
  const play = btn('tour'),
    strip = byId('tour-strip'),
    pause = btn('tour-stop'),
    replay = btn('tour-replay'),
    exit = btn('tour-exit'),
    caption = byId('tour-caption'),
    dialog = byId<HTMLDialogElement>('sheet'),
    meter = byId('tour-meter')
  if (!play.querySelector('svg')) play.prepend(icon(Play, 16))
  replay.prepend(icon(RotateCcw, 16))
  exit.prepend(icon(X, 16))
  pause.prepend(icon(Pause, 16))
  const click = (id: string) => {
    const control = btn(id)
    if (control.disabled) throw Error('当前无法执行演示步骤 ' + control.textContent)
    control.click()
  }
  const apply = (cue: TourCue) => {
    const stage = host.stage()
    switch (cue) {
      case 'table':
        host.begin()
        break
      case 'enter':
        click('enter')
        stage.orbit(-0.13, 0.84, 1.24)
        stage.travel([0.04, 0.32, 1.02], 3300)
        break
      case 'balance':
        stage.travel([0.13, 0.49, 1.28], 2350)
        break
      case 'window':
        stage.travel([-0.085, 0.065, 1.05], 1600)
        break
      case 'clean':
      case 'real':
        if (stage.opticsAvailable) click('camera')
        break
      case 'wide':
        stage.travel([0, 0.335, 1], 2200)
        break
      case 'law':
        host.law()
        break
      case 'proof':
        if (byId<HTMLSelectElement>('channel').value !== 'rules') throw Error('演示只使用离线规则')
        click('test-law')
        break
      case 'accept':
        // The shared planner may finish asynchronously. Check the actual proof
        // at the adoption boundary, never in the click's initiating stack.
        if (
          !document.getElementById('accept-law') ||
          document.querySelectorAll('#proof .cases > div').length !== 3
        )
          throw Error('规则未通过三组验算')
        click('accept-law')
        stage.travel([0.085, 0.41, 1.17], 2100)
        break
      case 'remove':
        host.drop('entry/camera', false)
        break
      case 'harvest':
        stage.travel([0.09, 0.11, 1.39], 2400)
        break
      case 'return':
        stage.travel([0, 0.335, 1], 2100)
        break
      case 'doors':
        click('compare')
        break
      case 'orbit':
        stage.travel([-0.38, 0.44, 1.085], 3100)
        break
      case 'align':
        stage.travel([0, 0.335, 1], 1850)
        break
      case 'book':
        host.select(1)
        host.drop('task/edit', true)
        break
      case 'carry':
        host.select(0, 'entry/camera')
        stage.carry('entry/camera', 0, 2000)
        break
      case 'mix':
        stage.stopDirection(false)
        click('transfer-0')
        if (byId('choice-1').querySelector('strong')?.textContent !== 'C') throw Error('跨门迁入未完成')
        break
      case 'adopt':
        click('live')
        if (!byId('portal-ui').hidden) throw Error('未来未采纳')
        break
      case 'undo':
        click('undo')
        break
      case 'studio':
        click('skin')
        stage.travel([0.22, 0.395, 1.06], 3100)
        break
      case 'sprint':
        click('sprint')
        stage.travel([-0.12, 0.42, 1.08], 2600)
        break
      case 'inspect':
        stage.home()
        click('inspect')
        if (btn('plugins').getAttribute('aria-pressed') === 'true') click('plugins')
        break
      case 'source':
      case 'idle':
      case 'end':
        break
    }
  }
  const publish = ({ phase, cue, caption: text }: TourState) => {
    document.body.dataset.tour = phase
    document.body.dataset.cue = cue
    strip.hidden = phase === 'idle'
    pause.hidden = phase !== 'playing'
    replay.hidden = !pause.hidden
    play.hidden = phase !== 'idle'
    const comparing = ['window', 'clean', 'real'].includes(cue)
    meter.hidden = phase !== 'playing' || !comparing || !host.stage().opticsAvailable
    caption.textContent = comparing && !host.stage().opticsAvailable ? '此设备使用标准 3D。' : text
    updateMeter()
  }
  function updateMeter() {
    if (meter.hidden) return
    const { ae, camera } = host.stage().metrics()
    meter.textContent =
      camera === 'clean'
        ? '标准 3D'
        : 'handheld-real　AE ' + (ae.ev >= 0 ? '+' : '') + ae.ev.toFixed(2) + ' EV'
  }
  const player = liveTour(apply, publish, report)
  const interrupt = (event?: Event) => {
    if (player.read().phase !== 'playing') return
    host.stage().stopDirection()
    if (dialog.open && (!(event?.target instanceof Node) || !dialog.contains(event.target)))
      host.dismiss()
    player.interrupt()
  }
  const takeOver = (event: Event) => {
    if (
      event.type !== 'keydown' &&
      event.target instanceof Element &&
      event.target.closest('#tour-controls')
    )
      return
    interrupt(event)
  }
  for (const name of ['pointerdown', 'wheel', 'keydown', 'paste', 'drop', 'beforeinput'])
    document.addEventListener(name, takeOver, { capture: true })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) interrupt()
  })
  play.onclick = replay.onclick = () => player.play()
  pause.onclick = () => interrupt()
  exit.onclick = () => {
    player.exit()
    host.restore()
  }
  return { read: player.read, interrupt, updateMeter }
}
