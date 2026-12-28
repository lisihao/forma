import {
  FERRY_ROUNDS,
  FERRY_ROUND_MS,
  FERRY_GOAL,
  ferryReduce,
  initialFerry,
  type FerryAction,
} from './ferry-logic'

type FerryOptions = {
  title: string
  userAvatar: { id: string; name: string }
  aiCompanion: { id: string; name: string }
  rewardTitle: string
  canGuide?: boolean
  onFinish(result: { outcome: 'won' | 'exit'; score: number }): void
  onControl(mode: 'user' | 'companion-guided' | 'autonomous'): void
}

export function mountFerry(
  root: HTMLElement,
  options: FerryOptions,
): { dispose(): void; diagnostics(): unknown } {
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  let state = initialFerry(),
    timer = 0,
    frame = 0,
    disposed = false,
    finished = false,
    flashAt = -Infinity
  root.classList.add('ferry-dialog')
  root.innerHTML = `<div class="ferry-shell"><canvas class="ferry-canvas" aria-hidden="true"></canvas><header class="ferry-header"><div><h1></h1></div><button class="ferry-close" data-ferry="close" aria-label="离开渡口">×</button></header><div class="ferry-status" aria-live="polite"><span data-ferry="round"></span><strong data-ferry="score"></strong></div><div class="ferry-identity"><span data-ferry="user"></span><span data-ferry="companion"></span></div><div class="ferry-lanes" aria-label="接住落星"><button data-ferry-lane="0">左 <kbd>1</kbd></button><button data-ferry-lane="1">中 <kbd>2</kbd></button><button data-ferry-lane="2">右 <kbd>3</kbd></button></div><div class="ferry-bottom"><p data-ferry="hint"></p><button class="ferry-guide" data-ferry="guide"></button></div><section class="ferry-overlay" data-ferry="overlay"><div class="ferry-card"><h2 data-ferry="message"></h2><p data-ferry="description"></p><button class="ferry-primary" data-ferry="action"></button></div></section></div>`
  const q = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!
  const canvas = q<HTMLCanvasElement>('canvas'),
    ctx = canvas.getContext('2d')
  const overlay = q<HTMLElement>('[data-ferry="overlay"]'),
    action = q<HTMLButtonElement>('[data-ferry="action"]')
  const lanes = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-ferry-lane]'))
  const surface = q<HTMLElement>('.ferry-shell')
  surface.tabIndex = -1
  q('h1').textContent = options.title
  q('[data-ferry="user"]').textContent = '舟手 · ' + options.userAvatar.name
  q('[data-ferry="companion"]').textContent = '同行 · ' + options.aiCompanion.name
  function finish(outcome: 'won' | 'exit') {
    if (finished || disposed) return
    finished = true
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    options.onControl('user')
    options.onFinish({ outcome, score: state.score })
  }
  function render() {
    q('[data-ferry="round"]').textContent =
      state.phase === 'playing' ? `航程 ${state.round + 1} / ${FERRY_ROUNDS.length}` : '夜航拾星'
    q('[data-ferry="score"]').textContent = `已接 ${state.score} 盏，目标 ${FERRY_GOAL} 盏`
    const guided = state.mode === 'companion-guided'
    q('[data-ferry="guide"]').textContent = guided ? '交还给我' : `请 ${options.aiCompanion.name} 指路`
    q('[data-ferry="guide"]').setAttribute('aria-pressed', String(guided))
    q<HTMLButtonElement>('[data-ferry="guide"]').hidden =
      options.canGuide === false || state.phase !== 'playing'
    const target = FERRY_ROUNDS[state.round]
    q('[data-ferry="hint"]').textContent =
      state.phase === 'playing'
        ? state.caught
          ? state.hit
            ? '接住了！星光已入舟'
            : '这盏错过了，下一盏就要来了'
          : guided
            ? `${options.aiCompanion.name}的灯照向${['左边', '中间', '右边'][target]}`
            : '看清落星，按 1 / 2 / 3 或方向键接住'
        : '与同行者一起，将星光带回家。'
    lanes.forEach((lane, i) => {
      lane.disabled = state.phase !== 'playing' || state.caught
      lane.classList.toggle(
        'is-guided',
        state.phase === 'playing' && !state.caught && guided && i === target,
      )
    })
    overlay.hidden = state.phase === 'playing'
    if (state.phase === 'ready') {
      q('[data-ferry="message"]').textContent = '一起去接住星光'
      q('[data-ferry="description"]').textContent =
        `${FERRY_ROUNDS.length} 盏星灯依次落下，接住 ${FERRY_GOAL} 盏就能带回「${options.rewardTitle}」。点击左、中、右，或按 1 / 2 / 3。${options.canGuide === false ? '' : `也可以请${options.aiCompanion.name}指路。`}`
      action.textContent = '开始夜航'
    } else if (state.phase === 'won' || state.phase === 'lost') {
      const won = state.phase === 'won'
      q('[data-ferry="message"]').textContent = won ? '把这片星光带回家' : '星光还在湖上'
      q('[data-ferry="description"]').textContent = won
        ? `你们接住了 ${state.score} 盏星灯，收获「${options.rewardTitle}」。关闭也会带回家。`
        : `接住了 ${state.score} 盏星灯，再试一次吧。`
      action.textContent = won ? '带回家' : '再航一次'
    }
  }
  function schedule() {
    clearTimeout(timer)
    if (state.phase !== 'playing' || disposed) return
    const delay = Math.max(0, state.startedAt + (state.round + 1) * FERRY_ROUND_MS - performance.now())
    timer = window.setTimeout(() => dispatch({ type: 'tick', at: performance.now() }), delay)
  }
  function dispatch(event: FerryAction) {
    if (disposed || finished) return
    const before = state.phase
    const scoreBefore = state.score
    state = ferryReduce(state, event)
    if (state.score > scoreBefore) flashAt = performance.now()
    if (before === 'playing' && state.phase !== 'playing') {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      draw()
    }
    const focus = document.activeElement
    render()
    // Hiding Start or disabling a clicked lane would otherwise return focus to
    // body. The following keyboard catch must still reach this modal.
    if (
      state.phase === 'playing' &&
      (focus === action || lanes.some((lane) => lane === focus && lane.disabled))
    )
      surface.focus({ preventScroll: true })
    if (before === 'playing' && (state.phase === 'won' || state.phase === 'lost')) action.focus()
    if (reducedMotion) draw()
    schedule()
  }
  function draw() {
    if (!ctx) return
    const w = canvas.clientWidth,
      h = canvas.clientHeight,
      dpr = Math.min(devicePixelRatio || 1, 2)
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const sky = ctx.createLinearGradient(0, 0, 0, h)
    sky.addColorStop(0, '#111e32')
    sky.addColorStop(0.52, '#566071')
    sky.addColorStop(1, '#142c38')
    ctx.fillStyle = sky
    ctx.fillRect(0, 0, w, h)
    const moonX = w * 0.73,
      moonY = h * 0.22,
      moonR = Math.min(w, h) * 0.065
    const halo = ctx.createRadialGradient(moonX, moonY, moonR * 0.5, moonX, moonY, moonR * 3.5)
    halo.addColorStop(0, 'rgba(255,226,173,.3)')
    halo.addColorStop(1, 'rgba(255,226,173,0)')
    ctx.fillStyle = halo
    ctx.fillRect(moonX - moonR * 4, moonY - moonR * 4, moonR * 8, moonR * 8)
    ctx.fillStyle = '#f4dfb8'
    ctx.beginPath()
    ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2)
    ctx.fill()
    for (let i = 0; i < 44; i++) {
      const x = (((i * 137 + 37) % 997) / 997) * w,
        y = h * (0.08 + ((i * 83) % 370) / 1000)
      ctx.fillStyle = `rgba(255,237,201,${0.25 + (i % 4) * 0.16})`
      ctx.beginPath()
      ctx.arc(x, y, i % 7 === 0 ? 1.7 : 0.8, 0, Math.PI * 2)
      ctx.fill()
    }
    // Layered, soft ridgelines and tree silhouettes.
    const ridge = (base: number, color: string, phase: number, amp: number) => {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.moveTo(0, h)
      ctx.lineTo(0, base)
      for (let x = 0; x <= w + 8; x += 8) {
        const y =
          base + Math.sin((x / w) * 8 + phase) * amp + Math.sin((x / w) * 17 + phase) * amp * 0.28
        ctx.lineTo(x, y)
      }
      ctx.lineTo(w, h)
      ctx.closePath()
      ctx.fill()
    }
    ridge(h * 0.49, '#697181', 0.4, h * 0.052)
    ridge(h * 0.54, '#435667', 2, h * 0.037)
    ridge(h * 0.58, '#283f4c', 0.7, h * 0.021)
    for (let i = 0; i < 60; i++) {
      const x = (i * w) / 59,
        ht = 5 + ((i * 19) % 20),
        y = h * 0.58 + Math.sin(i * 0.38) * h * 0.012
      ctx.fillStyle = '#243e49'
      ctx.beginPath()
      ctx.moveTo(x - 4, y)
      ctx.lineTo(x, y - ht)
      ctx.lineTo(x + 4, y)
      ctx.fill()
    }
    const water = ctx.createLinearGradient(0, h * 0.59, 0, h)
    water.addColorStop(0, '#536877')
    water.addColorStop(0.25, '#304c59')
    water.addColorStop(1, '#132f3c')
    ctx.fillStyle = water
    ctx.fillRect(0, h * 0.59, w, h * 0.41)
    // Broken horizontal moon reflection follows the water perspective.
    for (let i = 0; i < 56; i++) {
      const y = h * (0.6 + i * 0.0068),
        spread = (i + 3) * 1.2,
        x = moonX + Math.sin(i * 7.7) * spread * 0.55,
        width = 3 + (i % 7) * 2 + spread * 0.25
      ctx.strokeStyle = `rgba(255,220,166,${0.05 + (i % 5) * 0.018})`
      ctx.lineWidth = 1 + i * 0.025
      ctx.beginPath()
      ctx.moveTo(x - width, y)
      ctx.quadraticCurveTo(x, y - 1, x + width, y)
      ctx.stroke()
    }
    for (let i = 0; i < 24; i++) {
      const y = h * (0.65 + (i % 10) * 0.035),
        x = (((i * 181) % 997) / 997) * w
      ctx.strokeStyle = 'rgba(183,207,206,.12)'
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.quadraticCurveTo(x + 15, y - 2, x + 30 + (i % 5) * 8, y)
      ctx.stroke()
    }
    const bx = w * 0.5,
      by = h * 0.72,
      bw = Math.min(w * 0.45, 280),
      scale = bw / 280
    ctx.save()
    ctx.translate(bx, by)
    ctx.scale(scale, scale)
    // Canvas canopy, ribs, warm inner light and two travellers.
    ctx.fillStyle = 'rgba(5,20,27,.3)'
    ctx.beginPath()
    ctx.ellipse(0, 33, 170, 13, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#c0a47f'
    ctx.beginPath()
    ctx.moveTo(-78, -13)
    ctx.quadraticCurveTo(-70, -96, -16, -105)
    ctx.quadraticCurveTo(34, -107, 62, -21)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = '#6d5548'
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.moveTo(-78, 0)
    ctx.quadraticCurveTo(-70, -96, -16, -105)
    ctx.quadraticCurveTo(34, -107, 62, 0)
    ctx.stroke()
    ctx.strokeStyle = 'rgba(85,67,59,.5)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(-34, -101)
    ctx.quadraticCurveTo(-45, -58, -41, -12)
    ctx.moveTo(3, -101)
    ctx.quadraticCurveTo(2, -58, 17, -13)
    ctx.stroke()
    ctx.fillStyle = '#394752'
    ctx.beginPath()
    ctx.ellipse(-26, -13, 20, 30, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#e2b49a'
    ctx.beginPath()
    ctx.arc(-26, -48, 13, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#40343b'
    ctx.beginPath()
    ctx.arc(-26, -53, 14, Math.PI, Math.PI * 2)
    ctx.fill()
    // Companion holds a lantern: its warm light is also the guidance source.
    ctx.fillStyle = '#718e89'
    ctx.beginPath()
    ctx.ellipse(25, -10, 18, 27, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#e6c4a5'
    ctx.beginPath()
    ctx.arc(25, -43, 12, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#31484b'
    ctx.beginPath()
    ctx.arc(25, -48, 13, Math.PI, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#d6b08d'
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.moveTo(32, -22)
    ctx.lineTo(54, -31)
    ctx.stroke()
    ctx.fillStyle = '#ffd78a'
    ctx.shadowColor = '#ffd27c'
    ctx.shadowBlur = 18
    ctx.fillRect(50, -34, 12, 15)
    ctx.shadowBlur = 0
    ctx.strokeStyle = '#8f6449'
    ctx.lineWidth = 2
    ctx.strokeRect(50, -34, 12, 15)
    const hull = ctx.createLinearGradient(0, 0, 0, 36)
    hull.addColorStop(0, '#bb865d')
    hull.addColorStop(0.35, '#87553f')
    hull.addColorStop(1, '#4a3434')
    ctx.fillStyle = hull
    ctx.beginPath()
    ctx.moveTo(-145, -3)
    ctx.quadraticCurveTo(-120, 43, -72, 44)
    ctx.lineTo(92, 44)
    ctx.quadraticCurveTo(126, 35, 145, -3)
    ctx.quadraticCurveTo(0, 9, -145, -3)
    ctx.fill()
    ctx.strokeStyle = '#d5a477'
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.moveTo(-145, -3)
    ctx.quadraticCurveTo(0, 10, 145, -3)
    ctx.stroke()
    ctx.strokeStyle = 'rgba(245,195,139,.35)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(-110, 20)
    ctx.quadraticCurveTo(0, 34, 110, 20)
    ctx.stroke()
    ctx.restore()
    if (state.phase === 'playing' && !state.caught) {
      const lane = FERRY_ROUNDS[state.round],
        x = w * (1 / 6 + lane / 3),
        progress = Math.max(
          0,
          Math.min(
            1,
            reducedMotion
              ? 0.65
              : (performance.now() - state.startedAt - state.round * FERRY_ROUND_MS) / FERRY_ROUND_MS,
          ),
        ),
        y = h * (0.31 + progress * 0.25)
      if (state.mode === 'companion-guided') {
        ctx.fillStyle = 'rgba(255,224,155,.13)'
        ctx.beginPath()
        ctx.moveTo(bx + bw * 0.18, by - 20)
        ctx.lineTo(x - 35, y)
        ctx.lineTo(x + 35, y)
        ctx.closePath()
        ctx.fill()
      }
      const glow = ctx.createRadialGradient(x, y, 1, x, y, 32)
      glow.addColorStop(0, 'rgba(255,237,173,.95)')
      glow.addColorStop(1, 'rgba(255,211,126,0)')
      ctx.fillStyle = glow
      ctx.beginPath()
      ctx.arc(x, y, 32, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#fff1c8'
      ctx.font = '26px serif'
      ctx.textAlign = 'center'
      ctx.fillText('✦', x, y + 8)
    }
    const age = performance.now() - flashAt
    if (state.phase === 'playing' && age >= 0 && age < 700) {
      const progress = reducedMotion ? 0.3 : age / 700
      ctx.save()
      ctx.globalAlpha = 1 - progress
      ctx.fillStyle = '#ffe7a8'
      ctx.textAlign = 'center'
      ctx.font = '24px serif'
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4,
          distance = 20 + progress * 50
        ctx.fillText('✦', bx + Math.cos(angle) * distance, by - 25 + Math.sin(angle) * distance)
      }
      ctx.restore()
    }
  }
  function animate() {
    if (disposed || reducedMotion || state.phase !== 'playing') return
    draw()
    frame = requestAnimationFrame(animate)
  }
  function begin() {
    dispatch({ type: 'start', at: performance.now() })
    cancelAnimationFrame(frame)
    animate()
  }
  function click(event: Event) {
    const target = (event.target as Element).closest<HTMLElement>('button')
    if (!target || !root.contains(target)) return
    if (target.dataset.ferryLane !== undefined)
      dispatch({ type: 'catch', at: performance.now(), lane: Number(target.dataset.ferryLane) })
    else if (target.dataset.ferry === 'close') {
      if (state.phase === 'won') finish('won')
      else {
        dispatch({ type: 'exit' })
        finish('exit')
      }
    } else if (
      target.dataset.ferry === 'guide' &&
      options.canGuide !== false &&
      state.phase === 'playing'
    ) {
      const mode = state.mode === 'user' ? 'companion-guided' : 'user'
      dispatch({ type: 'mode', mode })
      options.onControl(mode)
      draw()
    } else if (target.dataset.ferry === 'action') {
      if (state.phase === 'won') finish('won')
      else begin()
    }
  }
  function key(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (state.phase === 'won') finish('won')
      else {
        dispatch({ type: 'exit' })
        finish('exit')
      }
      return
    }
    if (state.phase !== 'playing' || event.repeat) return
    const lane = (
      { '1': 0, '2': 1, '3': 2, ArrowLeft: 0, ArrowUp: 1, ArrowDown: 1, ArrowRight: 2 } as Record<
        string,
        number
      >
    )[event.key]
    if (lane !== undefined) {
      event.preventDefault()
      event.stopPropagation()
      dispatch({ type: 'catch', at: performance.now(), lane })
    }
  }
  function cancel(event: Event) {
    event.preventDefault()
    event.stopPropagation()
    if (state.phase === 'won') finish('won')
    else {
      dispatch({ type: 'exit' })
      finish('exit')
    }
  }
  function canvasClick(event: MouseEvent) {
    if (state.phase !== 'playing') return
    const bounds = canvas.getBoundingClientRect()
    const lane = Math.min(
      2,
      Math.max(0, Math.floor(((event.clientX - bounds.left) / bounds.width) * 3)),
    )
    dispatch({ type: 'catch', at: performance.now(), lane })
  }
  function sceneClick(event: MouseEvent) {
    if (event.target === root.querySelector('.ferry-shell') || event.target === canvas)
      canvasClick(event)
  }
  root.addEventListener('click', sceneClick)
  root.addEventListener('click', click)
  root.addEventListener('keydown', key)
  root.addEventListener('cancel', cancel)
  const resize = new ResizeObserver(() => {
    if (!disposed) draw()
  })
  resize.observe(surface)
  render()
  draw()
  action.focus()
  return {
    dispose() {
      if (disposed) return
      disposed = true
      resize.disconnect()
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      root.removeEventListener('click', sceneClick)
      root.removeEventListener('click', click)
      root.removeEventListener('keydown', key)
      root.removeEventListener('cancel', cancel)
      root.replaceChildren()
      root.classList.remove('ferry-dialog')
    },
    diagnostics() {
      return { ...state, finished, disposed }
    },
  }
}
