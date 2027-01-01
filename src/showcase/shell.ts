import {
  ArrowUp,
  Aperture,
  Shirt,
  PanelsTopLeft,
  Orbit,
  CircleDashed,
  Archive,
  ChevronLeft,
  RotateCcw,
  Sparkles,
  X,
  Eye,
  Repeat2,
} from 'lucide'
import { button, el, message } from '../studio/controls'
import type { HabitatStage } from '../habitat/stage'
import type { Host } from '../habitat/design-dialog'
import { plugins } from '../plugins/runtime'
import { ObjectAppController } from '../composer/object-app'
import { ensureCatalog } from '../plugins/activation'
import { readHabitat } from '../composer/habitat'
import { showcaseSchema, design, signature, solar, type Circle } from './contracts'
import { catalogue, commitLookOrSkill, selectAction, vfxPort } from './actions'
import { cameraDirector } from './camera'
import { drawOnDeck } from './ground'
import type { Decision } from '../studio-apps/bridge'
import { installGesture } from './opening'
import { wardrobeChanges } from '../../plugins/actor-gnm-real/garment'

export async function enterShowcase(
  stage: HabitatStage,
  host: Host,
  raw: unknown,
  prepare: () => Promise<void>,
) {
  const config = showcaseSchema.parse(raw)
  const surface = stage.workSurface()
  if (!surface) throw Error('场景尚未准备好。')
  const life = new AbortController(),
    signal = life.signal
  const camera = cameraDirector(stage, surface, signal)
  const root = el('div', undefined, 'dusk-controls')
  root.id = 'dusk'
  const status = el('output')
  status.setAttribute('aria-live', 'polite')
  const notice = (text: string) => {
    status.value = text
  }
  const bar = el('form')
  const chips = el('div', undefined, 'dusk-chips')
  const field = el('div', undefined, 'dusk-field')
  const input = el('input')
  input.placeholder = '和林岚说点什么…'
  input.setAttribute('aria-label', '和林岚说话')
  input.maxLength = 180
  input.autocomplete = 'off'
  const make = (
    key: string,
    label: string,
    action: () => unknown,
    glyph: typeof Orbit,
    compact = false,
  ) => {
    const b = button(compact ? '' : label, action, glyph)
    b.id = 'dusk-' + key
    b.title = label
    if (compact) b.setAttribute('aria-label', label)
    return b
  }
  const arrow = make('send', '发送', () => {}, ArrowUp, true)
  arrow.type = 'submit'
  const more = make(
    'more',
    '其他灵感',
    () => {
      page++
      paintChips()
    },
    Orbit,
    true,
  )
  const teach = make('teach', '把这个技能教给她', () => run('showcase.teach'), Sparkles)
  const opt = make(
    'optics',
    '镜头柔光',
    () => {
      camera.optics(!camera.status().optics)
      reflect()
    },
    Eye,
    true,
  )
  const home = make('wide', '回到全景', () => run('showcase.wide'), ChevronLeft, true)
  const stop = make(
    'cancel',
    '取消画圈',
    () => {
      cancel()
      notice('')
      reflect()
    },
    X,
    true,
  )
  const controller = new ObjectAppController((id) =>
    id === 'showcase'
      ? {
          enter() {
            toggle(true)
          },
          pause() {
            toggle(false)
          },
          resume() {
            toggle(true)
          },
          exit() {
            cancel()
            camera.leave()
          },
          save: () => ({ page }),
        }
      : undefined,
  )
  const exit = make('workbench', '工作台', () => controller.pause(), PanelsTopLeft)
  const share = make('share', '分享离线作品', () => shareFile(), Archive, true)
  const toolbar = el('div', undefined, 'dusk-toolbar')
  toolbar.append(home, opt, stop, share, exit)
  const hint = el('div', undefined, 'dusk-hint')
  hint.append(status, teach)
  field.append(more, input, arrow)
  bar.append(hint, chips, field)
  const back = button('回到海边', () => controller.resume(), Orbit)
  back.id = 'showcase-return'
  root.append(toolbar, bar)
  document.body.append(root)
  document.querySelector('header .tools')!.prepend(back)
  const look = 'finish-' + config.recipe + '.preview'
  const attempts: unknown[] = []
  let last: Circle | undefined,
    page = 0,
    sample: unknown
  let action: AbortController | undefined
  const widget = () =>
    readHabitat(host.current().current).spec.widgets?.find((w) => w.type === 'showcase')
  const learned = () => showcaseSchema.safeParse(widget()?.config).data?.learned
  function paintChips() {
    const stored = learned()
    const first = [
      make('look', '晚宴玫瑰', () => run(look), Shirt),
      make('draw', '画圈施法', () => run('vfx-nixie.draw'), CircleDashed),
      make('portrait', '黄昏特写', () => run('showcase.portrait'), Aperture),
    ]
    const other = catalogue().map((g) => make(g.id, g.title, () => run(g.tools[0].id), Sparkles))
    if (stored)
      other.unshift(
        make('recall', '再放一次星潮', () => run('showcase.recall'), Repeat2),
        make('forget', '忘记星潮', () => run('showcase.forget'), RotateCcw),
      )
    page %= 1 + Math.ceil(other.length / 3)
    chips.replaceChildren(...(page === 0 ? first : other.slice(3 * (page - 1), 3 * page)))
    more.disabled = !other.length
    more.setAttribute('aria-pressed', String(page > 0))
    more.title = page ? '基础灵感' : '更多灵感'
    reflect()
  }
  function reflect() {
    const c = camera.status()
    opt.hidden = c.view !== 'face' || !c.capable
    opt.setAttribute('aria-pressed', String(c.optics))
    home.hidden = c.view === 'shore'
    stop.hidden = root.dataset.phase !== 'drawing'
    teach.hidden =
      !last || JSON.stringify(last) === JSON.stringify(learned()) || root.dataset.phase !== 'idle'
  }
  async function shareFile() {
    cancel()
    try {
      await prepare()
      await host.studioAction?.('author')
      notice('这一切，都可以由你自己开发。')
      const note = el('small', 'LicenseRef-MITNC-1.0')
      status.append(note)
    } catch (e) {
      notice(message(e))
    }
  }
  function cancel() {
    action?.abort()
    action = undefined
    camera.stop()
    root.dataset.phase = 'idle'
  }
  function toggle(show: boolean) {
    cancel()
    document.body.classList.toggle('in-showcase', show)
    root.hidden = !show
    back.hidden = show
    notice('')
    if (show) {
      stage.outdoor({ minutes: config.minutes, haze: 1 })
      void camera.go('shore', 0)
      page = 0
      paintChips()
    } else {
      camera.leave()
      stage.home()
    }
  }
  function draw(signal: AbortSignal) {
    root.dataset.phase = 'drawing'
    reflect()
    notice('在她身边的木地板上画一个圈')
    drawOnDeck(
      surface!,
      notice,
      (geometry) => void run('vfx-nixie.replay', '', { ...solar, ...geometry }),
      signal,
    )
  }
  async function cast(data: Circle, signal: AbortSignal) {
    const [{ constellation }, d] = await Promise.all([
      import('../../plugins/vfx-nixie/renderer'),
      stage.motionRoom(),
    ])
    signal.throwIfAborted()
    if (!d) throw Error('请先选择支持动作的伴侣。')
    if (d.pending) d.interrupt()
    const e = await d.submit({
      v: 1,
      id: crypto.randomUUID(),
      actorId: 'aiCompanion',
      op: 'gesture',
      gesture: 'greet',
    })
    if (e.reason) throw Error('当前动作无法执行。')
    signal.throwIfAborted()
    const fx = constellation(surface!, data)
    const started = performance.now()
    root.dataset.phase = 'casting'
    reflect()
    await new Promise<void>((resolve) => {
      let frame = 0
      function done() {
        cancelAnimationFrame(frame)
        signal.removeEventListener('abort', done)
        fx.dispose()
        resolve()
      }
      function tick(now: number) {
        const t = (now - started) / 1000
        sample = fx.tick(t)
        if (t < 4.55) frame = requestAnimationFrame(tick)
        else done()
      }
      signal.addEventListener('abort', done, { once: true })
      frame = requestAnimationFrame(tick)
    })
    signal.throwIfAborted()
    last = data
  }
  async function run(id: string, text = '', payload: unknown = {}) {
    cancel()
    const turn = (action = new AbortController())
    const live = turn.signal
    const turns: Decision[] = []
    root.dataset.phase = 'running'
    notice(text ? '正在听…' : '')
    reflect()
    try {
      if (text) id = await selectAction(text, look, turns, live)
      if (id.startsWith('vfx-nixie.') || id.startsWith('circle-') || id === 'showcase.recall')
        await vfxPort()
      live.throwIfAborted()
      const invoke = (tool: string, args: unknown): Promise<unknown> =>
        plugins.invokeTool(
          tool,
          args,
          {
            allows: (_, candidate) => candidate === tool,
            async effect(name, input, lease): Promise<unknown> {
              if (name === 'garment.preview') {
                await commitLookOrSkill(host, prepare, { dress: input }, lease)
                notice('已换上' + catalogue().find((g) => g.id === input)?.title)
              } else if (name === 'aesthetic.preview') {
                await commitLookOrSkill(host, prepare, { look: input }, lease)
                notice('晚宴玫瑰已换好')
              } else if (name === 'showcase.portrait' || name === 'showcase.wide') {
                notice('')
                await camera.go(name === 'showcase.portrait' ? 'face' : 'shore')
              } else if (name === 'vfx-nixie.draw') {
                if (await camera.go('floor', 860)) draw(live)
              } else if (name === 'showcase.teach') {
                if (!last) throw Error('先画出一个法阵，我就能记住它。')
                await commitLookOrSkill(host, prepare, { learned: last }, lease)
                page = 1
                notice('记住了。下次说「再放一次星潮」。')
              } else if (name === 'showcase.forget') {
                await commitLookOrSkill(host, prepare, { learned: undefined }, lease)
                last = undefined
                notice('已忘记星潮。')
              } else if (name === 'showcase.recall') {
                const skill = learned()
                if (!skill) throw Error('还没有学会这个技能。')
                return invoke('vfx-nixie.replay', skill)
              } else if (name === 'circle.cast') {
                if (tool !== 'vfx-nixie.replay')
                  return invoke(
                    'vfx-nixie.replay',
                    signature.parse({ ...design.parse(input), x: 0.85, z: 0.28, radius: 0.67 }),
                  )
                notice('')
                if (camera.status().view !== 'floor' && !(await camera.go('floor', 850))) return
                await cast(signature.parse(input), lease)
              } else throw Error('此操作尚未开放。')
              return { completed: true }
            },
          },
          live,
        )
      const result = await invoke(id, payload)
      if (!live.aborted)
        attempts.push({
          source: turns.length ? 'real_model' : text ? 'local_rule' : 'control',
          id,
          turns,
          result,
          revision: host.current().revision,
        })
    } catch (err) {
      if (!live.aborted) {
        notice(message(err))
        attempts.push({ id, turns, error: message(err) })
      }
    } finally {
      if (action === turn && root.dataset.phase !== 'drawing') {
        root.dataset.phase = 'idle'
        paintChips()
      }
    }
  }
  bar.onsubmit = (e) => {
    e.preventDefault()
    const text = input.value.trim()
    if (!text) return
    input.value = ''
    void run('', text)
  }
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !root.hidden) {
        cancel()
        notice('')
        reflect()
      }
    },
    { signal },
  )
  controller.open({
    version: 1,
    appId: 'showcase',
    objectId: widget()!.id,
    controller: 'userAvatar',
    state: { page },
  })
  await ensureCatalog(['affordances:motion-' + config.greeting, 'affordances:finish-' + config.recipe])
  wardrobeChanges.addEventListener('change', paintChips, { signal })
  paintChips()
  const introduction = installGesture(stage, surface, config.greeting, root, life.signal, notice)
  return {
    diagnostics: () => ({
      app: controller.phase,
      attempts,
      learned: learned(),
      last,
      sample,
      camera: camera.status(),
      intro: introduction(),
      tools: plugins.aiManifest({ widgets: ['showcase'] }).flatMap((g) => g.tools.map((t) => t.id)),
    }),
    dispose() {
      if (life.signal.aborted) return
      life.abort()
      controller.close()
      root.remove()
      back.remove()
      document.body.classList.remove('in-showcase')
    },
  }
}
