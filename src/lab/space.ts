import {
  Renderer,
  pixels,
  type RenderBackend,
  type FrameInfo,
  type Shot,
  type Pic,
} from '../places/render'
import { project, type Screen, type Eye } from '../places/camera'
import type { Vec } from '../places/solid'

export type Backend = 'cpu' | 'gpu' | 'auto'
export type Stats = {
  kind: 'cpu' | 'gpu'
  ms: number
  w: number
  h: number
  count: number
  workers: number
  phase: string
  frames: number
}
let timber: Promise<Pic> | undefined
export function wood() {
  return (timber ??= pixels('/places/wood.jpg', 768).catch((error) => {
    timber = undefined
    throw error
  }))
}
export async function art() {
  const [wheat, irises, texture] = await Promise.all([
    pixels('/lab/wheat.jpg', 1550),
    pixels('/lab/irises.jpg', 1550),
    wood(),
  ])
  return { prints: { wheat, irises } as Record<string, Pic>, wood: texture }
}
export function place(el: HTMLElement, eye: Eye, point: Vec, aspect: number) {
  const { x, y, z } = project(eye, point, aspect)
  const host = el.parentElement!
  const insetX = (el.offsetWidth / 2 + 8) / Math.max(1, host.clientWidth)
  const insetY = (el.offsetHeight / 2 + 8) / Math.max(1, host.clientHeight)
  el.style.left = Math.min(1 - insetX, Math.max(insetX, x)) * 100 + '%'
  el.style.top = Math.min(1 - insetY, Math.max(insetY, y)) * 100 + '%'
  el.style.visibility = z <= 0 || x < 0 || x > 1 || y < 0 || y > 1 ? 'hidden' : ''
}
/** Canvas contexts cannot switch APIs. Install a fresh canvas and drop old
 * frames whenever the backend or owning surface changes. */
export function createSpace(
  root: HTMLElement,
  onframe: (stats: Stats, eye: Eye, aspect: number) => void,
  error: (why: string) => void,
) {
  let renderer: RenderBackend | undefined,
    generation = 0,
    kind: 'cpu' | 'gpu' = 'cpu'
  let frames = 0,
    last: Shot | undefined,
    ready = false
  function clear() {
    generation++
    ready = false
    renderer?.stop()
    renderer = undefined
    last = undefined
    root.replaceChildren()
  }
  function canvas() {
    const element = document.createElement('canvas')
    element.setAttribute('aria-label', '三维场景。拖动环看，滚轮缩放。')
    root.replaceChildren(element)
    return element
  }
  async function mount(preferred: Backend) {
    clear()
    const at = generation
    async function run(backend: 'gpu' | 'cpu') {
      const Engine = backend === 'gpu' ? (await import('../places/gpu')).GpuRenderer : Renderer
      if (generation !== at) return
      const surface = canvas()
      const frame = (f: FrameInfo) => {
        const projection = renderer?.projection
        if (generation !== at || !projection || projection.worldRevision !== (last?.worldRevision ?? 0))
          return
        onframe(
          {
            kind,
            ms: f.ms,
            w: f.w,
            h: f.h,
            count: f.solids,
            workers: f.workers,
            phase: f.phase,
            frames: ++frames,
          },
          projection.eye,
          projection.aspect,
        )
      }
      const instance: RenderBackend = new Engine(surface, frame, (why) => {
        if (generation !== at || instance !== renderer) return
        if (backend === 'gpu') {
          const saved = last
          error('图形加速不可用，已切换 CPU。' + why)
          void mount('cpu')
            .then(() => {
              if (!last && saved && ready) show(saved)
            })
            .catch((e) => error(e.message))
        } else error(why)
      })
      renderer = instance
      await instance.start()
      if (at !== generation || instance !== renderer) {
        instance.stop()
        return
      }
      kind = backend
      ready = true
      surface.dataset.backend = kind
      if (last) instance.show(last)
    }
    if (preferred === 'cpu') return run('cpu')
    try {
      await run('gpu')
    } catch (e) {
      if (at !== generation) return
      renderer?.stop()
      if (preferred === 'gpu')
        error('图形加速不可用，改用 CPU。' + (e instanceof Error ? e.message : ''))
      await run('cpu')
    }
  }
  function show(shot: Shot, motion = false) {
    last = shot
    if (ready) renderer?.show(shot, motion)
  }
  return {
    mount,
    clear,
    show,
    canvas,
    hit: (p: Screen) => renderer?.hit(p),
    get idle() {
      return !!renderer?.idle
    },
    get renderer() {
      return renderer
    },
  }
}
