import * as T from 'three'
import receiver from './receiver.json'
import { plugins } from '../../src/plugins/runtime'
import { assemblySchema, type AssemblyConfig } from '../../src/composer/assembly'
import type { WidgetState } from '../../src/plugins/types'
import type { SurfaceFactory } from '../../src/habitat/task-motion'
import type { HabitatStage } from '../../src/habitat/stage'
import type { Station } from './sound'
export type Device = 'radio' | 'browser'
type Surface = NonNullable<ReturnType<HabitatStage['workSurface']>>

function laptop() {
  return assemblySchema.parse({
    scale: 1,
    design: {
      parameters: [],
      steps: [
        {
          id: 'case',
          title: '屏幕与铝合金机身',
          pieces: [
            {
              at: [0, 0.012, 0],
              size: [0.59, 0.023, 0.352],
              finish: 'metal',
              tint: '#999b99',
              radius: 0.009,
            },
            {
              at: [0, 0.025, -0.038],
              size: [0.517, 0.005, 0.156],
              finish: 'matte',
              tint: '#1c2125',
              radius: 0.002,
            },
            {
              at: [0, 0.025, 0.107],
              size: [0.174, 0.003, 0.104],
              finish: 'metal',
              tint: '#535c62',
              radius: 0.001,
            },
            {
              at: [0, 0.209, -0.18],
              size: [0.594, 0.374, 0.021],
              rotate: [-9, 0, 0],
              finish: 'metal',
              tint: '#353d45',
              radius: 0.01,
            },
            ...Array.from({ length: 5 }, (_, row) => ({
              at: [-0.229, 0.028, -0.095 + row * 0.03],
              size: [0.029, 0.006, 0.024],
              repeat: 15,
              offset: [0.033, 0, 0],
              radius: 0.002,
              finish: 'matte',
              tint: '#333635',
            })),
          ],
        },
      ],
    },
  })
}
function shell(
  frame: T.Group,
  id: string,
  title: string,
  config: AssemblyConfig,
  invalidate: () => void,
) {
  const root = new T.Group()
  frame.add(root)
  const lease = plugins.widgets.mount(
    'assembly',
    (port, signal) =>
      port.mount({
        root,
        id,
        title,
        desk: { x: 0, z: 0, top: 0 },
        signal,
        request: invalidate,
        dispatch() {},
      }),
    () => root.removeFromParent(),
  )
  if (!lease?.active) throw Error('装配插件未启用。')
  function apply() {
    lease!.call('update', (w) => w.update({ config, view: {} } as WidgetState<AssemblyConfig>))
  }
  apply()
  return {
    dispose: () => lease.dispose(),
    update(values: Record<string, number>) {
      config.values = values
      apply()
    },
  }
}

/** Use the same editable receiver as the public template. Its dial and
 * volume parameters are the source of the actual geometry, not a video. */
export function onDesk(surface: Surface, activate: (id: Device) => void) {
  const { camera, canvas, scene, table, from, request, shadow } = surface
  const c = table.getCenter(new T.Vector3()),
    size = table.getSize(new T.Vector3())
  const sign = from.z < c.z ? 1 : -1
  const radio = new T.Group(),
    browser = new T.Group()
  radio.position.set(c.x - sign * (size.x / 2 - 0.34), table.max.y, c.z - sign * 0.118)
  browser.position.set(c.x + size.x * 0.31, table.max.y, c.z - sign * (size.z / 2 - 0.305))
  radio.rotation.y = (sign === 1 ? 0 : Math.PI) - 0.64
  browser.rotation.y = (sign === 1 ? 0 : Math.PI) - 0.29
  radio.name = 'receiver'
  browser.name = 'computer'
  const rConfig = assemblySchema.parse({
    ...receiver,
    scale: 0.89,
    values: { volume: -120, dial: -0.08 },
  })
  const radioBody = shell(radio, 'receiver', '潮声 FM', rConfig, request)
  const computer = shell(browser, 'workstation', '工作站', laptop(), request)
  const led = new T.Mesh(
    new T.SphereGeometry(0.009, 12, 10),
    new T.MeshBasicMaterial({ color: 0x4b3323 }),
  )
  led.position.set(0.242, 0.262, 0.109)
  const lamp = new T.PointLight(0xffbe68, 0, 0.43)
  lamp.position.set(0.14, 0.233, 0.157)
  radio.add(led, lamp)
  const screenCanvas = document.createElement('canvas')
  screenCanvas.width = 1056
  screenCanvas.height = 648
  const pen = screenCanvas.getContext('2d')!
  const tex = new T.CanvasTexture(screenCanvas)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  const screen = new T.Mesh(
    new T.PlaneGeometry(0.566, 0.347),
    new T.MeshBasicMaterial({ map: tex, toneMapped: false }),
  )
  screen.position.set(0, 0.211, -0.168)
  screen.rotation.x = (-9 * Math.PI) / 180
  browser.add(screen)
  scene.add(radio, browser)
  radio.updateWorldMatrix(true, true)
  browser.updateWorldMatrix(true, true)
  const mode = {
    on: false,
    station: 'jazz' as Station,
    display: '本地工作台',
    origin: '',
    volume: -120,
    dial: -0.08,
  }
  function redraw() {
    const { on, station, volume, dial, origin, display } = mode
    led.material.color.setHex(on ? 0xffde83 : 0x4b3323)
    lamp.intensity = on ? 0.091 : 0
    radioBody.update({ volume, dial })
    const grad = pen.createLinearGradient(0, 0, 900, 620)
    grad.addColorStop(0, '#112229')
    grad.addColorStop(1, origin ? '#136456' : '#304047')
    pen.fillStyle = grad
    pen.fillRect(0, 0, 1056, 648)
    pen.textBaseline = 'middle'
    pen.fillStyle = '#e6ba74'
    pen.font = '600 35px system-ui'
    pen.fillText('F O R M A     /     S T U D I O', 50, 60)
    pen.strokeStyle = '#78979b'
    pen.lineWidth = 1.5
    for (let i = 0; i < 14; i++) {
      pen.beginPath()
      pen.moveTo(60, 355)
      pen.bezierCurveTo(330, -10 + 32 * i, 730, 590 - 24 * i, 999, 168)
      pen.stroke()
    }
    pen.fillStyle = '#fff0d5'
    pen.font = '600 59px system-ui'
    pen.fillText(display.slice(0, 27), 54, 454, 950)
    pen.fillStyle = '#b3d4cf'
    pen.font = '500 33px system-ui'
    pen.fillText(
      origin ||
        '仅本机   /   ' +
          (on ? (station === 'jazz' ? '潮声 FM · 晚风爵士' : '潮声 FM · 海浪') : '工作台就绪'),
      55,
      563,
      949,
    )
    tex.needsUpdate = true
    request()
  }
  redraw()
  shadow()
  const abort = new AbortController(),
    ray = new T.Raycaster(),
    pointer = new T.Vector2()
  function pick(ev: PointerEvent) {
    const b = canvas.getBoundingClientRect()
    pointer.set((2 * (ev.clientX - b.left)) / b.width - 1, 1 - (2 * (ev.clientY - b.top)) / b.height)
    ray.setFromCamera(pointer, camera)
    const hit = ray.intersectObjects([radio, browser], true)[0]
    let obj: T.Object3D | null = hit?.object
    while (obj) {
      if (obj === radio) return 'radio'
      if (obj === browser) return 'browser'
      obj = obj.parent
    }
  }
  let start: { x: number; y: number; id: Device } | undefined
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      const id = pick(e)
      start = id ? { x: e.clientX, y: e.clientY, id } : undefined
    },
    { capture: true, signal: abort.signal },
  )
  canvas.addEventListener(
    'pointerup',
    (e) => {
      const before = start
      start = undefined
      if (before && Math.hypot(e.clientX - before.x, e.clientY - before.y) < 5 && pick(e) === before.id)
        activate(before.id)
    },
    { capture: true, signal: abort.signal },
  )
  const point = (device: Device) =>
    device === 'radio'
      ? radio.localToWorld(new T.Vector3(0.071, 0.142, 0.134))
      : browser.localToWorld(new T.Vector3(0.205, 0.288, -0.177))
  function contact(device: Device, touch: () => void): SurfaceFactory {
    return (_scene, _bounds, origin) => {
      const target = point(device)
      const standing = target.clone()
      const facing = device === 'radio' ? (Math.PI / 2) * sign : sign === 1 ? 0 : Math.PI
      if (device === 'radio') {
        standing.x = table.min.x - 0.072
        standing.z -= 0.176 * sign
      } else {
        standing.x += 0.164 * sign
        standing.z = table.min.z - 0.19
      }
      if (sign === -1) {
        standing.z = device === 'browser' ? table.max.z + 0.19 : standing.z
        standing.x = device === 'radio' ? table.max.x + 0.072 : standing.x
      }
      standing.y = origin.y
      return {
        target,
        standing,
        facing,
        scan(t) {
          const dest = target.clone()
          if (device === 'radio') {
            dest.x += 0.009 * Math.sin(2.2 * t)
            dest.y += 0.009 * Math.cos(2.2 * t)
          }
          return dest
        },
        sample(tip) {
          if (tip.distanceTo(target) < 0.02) touch()
        },
        dispose() {},
      }
    }
  }
  function projected(target: T.Vector3) {
    const b = canvas.getBoundingClientRect()
    const p = target.clone().project(camera)
    return [b.left + ((p.x + 1) * b.width) / 2, b.top + ((1 - p.y) * b.height) / 2]
  }
  return {
    contact,
    point,
    redraw,
    display(text: string, origin = '') {
      mode.display = text
      mode.origin = origin
      redraw()
    },
    tune(on: boolean, station: Station) {
      mode.on = on
      mode.station = station
      mode.volume = on ? 45 : -120
      mode.dial = on ? (station === 'sea' ? 0.09 : -0.02) : -0.08
      redraw()
    },
    status: () => ({ ...mode, radio: projected(point('radio')), browser: projected(point('browser')) }),
    dispose() {
      abort.abort()
      radio.removeFromParent()
      browser.removeFromParent()
      led.geometry.dispose()
      led.material.dispose()
      lamp.dispose()
      screen.geometry.dispose()
      screen.material.dispose()
      tex.dispose()
      radioBody.dispose()
      computer.dispose()
      shadow()
      request()
    },
  }
}
