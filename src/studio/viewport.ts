import { mountAssetView, type GroundRegion, type ViewAsset } from '../spatial/asset-view'
import { createWorldAssetLoader, modelAsset } from './world-assets'
import { placeAnnotation, type Box2 } from '../spatial/annotation'
import type { ApplicationView } from '../composer/studio'
import { readModelFrame } from '../composer/spatial-model'
import { laneAt, laneGeometry } from '../composer/lanes'
import { isAlert, palette, slot, type Appearance } from '../composer/scene'
import { miniature, quantityModel } from '../composer/miniatures'
import { levelGauge } from '../composer/level-gauge'
import { meterStatus } from '../composer/instruments'
import type { Change } from '../spatial/space-contract'
export const number = (n: number) =>
  new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 6 }).format(n)
export function displayUnit(u: string, name = ''): string {
  if (u.includes('*'))
    return u
      .split('*')
      .map((part) => displayUnit(part))
      .join('·')
  const suffix = u === 'count' && name.match(/[（(]([份张本袋支盆只套盒件台个枚颗])[）)]$/u)
  if (suffix) return suffix[1]
  if (u.includes('/'))
    return u
      .split('/')
      .map((part, i) => {
        const classifier =
          i > 0 && part === 'count' && name.match(/每([份张本袋支盆只套盒件台个枚颗])/u)
        return classifier ? classifier[1] : displayUnit(part)
      })
      .join('/')
  const units: Record<string, string> = {
    CNY: '元',
    item: '件',
    batch: '批',
    piece: '件',
    count: '个',
    sheet: '张',
    min: '分钟',
    sec: '秒',
    liter: '升',
    tonne: '吨',
    hour: '小时',
    kg: 'kg',
    C: '°C',
    point: '分',
    portion: '份',
    '1': '',
  }
  return Object.hasOwn(units, u) ? units[u] : u
}
type Pin = {
  node: HTMLButtonElement
  wire?: HTMLElement
  point: () => { x: number; y: number; visible: boolean } | undefined
  kind?: 'character' | 'object'
  bounds?: () => Box2 | undefined
}
/** Clip projected subject bounds to the viewport; fully off-screen subjects reserve nothing. */
export function screenBounds(
  points: readonly { x: number; y: number; visible: boolean }[],
  width: number,
  height: number,
): Box2 | undefined {
  const visible = points.filter((p) => p.visible && Number.isFinite(p.x) && Number.isFinite(p.y))
  if (!visible.length) return undefined
  const left = Math.max(0, Math.min(...visible.map((p) => p.x)))
  const right = Math.min(width, Math.max(...visible.map((p) => p.x)))
  const top = Math.max(0, Math.min(...visible.map((p) => p.y)))
  const bottom = Math.min(height, Math.max(...visible.map((p) => p.y)))
  return right > left && bottom > top
    ? { x: left, y: top, w: right - left, h: bottom - top }
    : undefined
}
function valueOf(app: ApplicationView, i: number) {
  const p = app.project,
    object = app.state.layout.objects[i]
  if (p.kind === 'scene') {
    const { amount, chosen } = object.fields,
      q = p.plan,
      binding = app.definition.catalogue[i]?.appearance
    const unit = binding?.labelUnit ?? q.items[i].unit ?? q.unit
    const ratio =
      Math.abs(amount) / Math.max(1, ...app.state.layout.objects.map((o) => Math.abs(o.fields.amount)))
    const hot = isAlert(amount, q.alert),
      selected = q.mode === 'pick' && !!chosen
    const shape =
      binding?.shape && binding.shape !== 'gauge' && binding.shape !== 'mesh'
        ? binding.shape
        : (q.items[i].style ?? q.style)
    return {
      h: 0.63 + 2.41 * ratio,
      style: shape as Appearance,
      hot,
      color: hot
        ? (binding?.alertColor ?? 0xbe4b33)
        : selected
          ? (binding?.activeColor ?? 0x187749)
          : (binding?.color ?? q.items[i].color ?? palette[i]),
      label: (selected ? '✓ ' : '') + number(amount) + (unit ? ' ' + unit : ''),
    }
  }
  if (p.kind === 'lanes') {
    const k = laneAt(p.plan, object.pose.x)
    const binding = app.definition.catalogue[i]?.appearance
    const shape =
      binding?.shape && binding.shape !== 'gauge' && binding.shape !== 'mesh'
        ? binding.shape
        : (p.plan.style ?? 'exhibit')
    return {
      h: 1.15,
      style: shape as Appearance,
      hot: false,
      color: binding?.color ?? palette[i],
      label: p.plan.lanes[k],
    }
  }
  if (p.kind === 'script') {
    const item = app.definition.catalogue[i]
    const binding = item?.appearance
    const hField = binding?.heightField
    const rawVal = hField ? object.fields[hField] : undefined
    const minH = binding?.heightMin ?? 0.63
    const maxH = binding?.heightMax ?? 2.4
    const maxVal = hField
      ? Math.max(1, ...app.state.layout.objects.map((o) => Math.abs(o.fields[hField] ?? 0)))
      : 1
    const h =
      rawVal !== undefined
        ? minH + (maxH - minH) * (Math.abs(rawVal) / maxVal)
        : (item?.model?.height ?? 1.0)
    const active = binding?.activeField ? !!object.fields[binding.activeField] : false
    const labelVal = binding?.labelField ? object.fields[binding.labelField] : rawVal
    const unit = binding?.labelUnit ?? ''
    const shape =
      binding?.shape && binding.shape !== 'gauge' && binding.shape !== 'mesh'
        ? binding.shape
        : 'exhibit'
    return {
      h,
      style: shape as Appearance,
      hot: false,
      color: active
        ? (binding?.activeColor ?? 0x187749)
        : (binding?.color ?? palette[i % palette.length]),
      label:
        labelVal !== undefined
          ? (active ? '✓ ' : '') + number(labelVal) + (unit ? ' ' + unit : '')
          : item?.priceFen !== undefined
            ? '¥' + number(item.priceFen / 100)
            : (item?.name ?? ''),
    }
  }
  const fields = Object.values(p.plan.plan.variables),
    v = fields[i]
  if (!v) {
    const meter = app.outputs[i - fields.length]
    const status = meterStatus(meter.formula, p.plan.plan.constraints, app.assessment!.checks)
    return {
      style: meter.style,
      hot: meter.offScale || status === false,
      status,
      color: status === false ? 0xbe4b33 : (meter.color ?? palette[i]),
      h: 0.63 + meter.level * 2.41,
      level: meter.level,
      label: number(meter.value) + ' ' + displayUnit(meter.unit) + (meter.offScale ? ' · 超量程' : ''),
    }
  }
  const appearance = p.instruments?.controls?.[Object.keys(p.plan.plan.variables)[i]]
  const amount = object.fields[slot(i)],
    f = (amount - v.min) / Math.max(v.max - v.min, 1e-9)
  const count =
    !appearance && Number.isInteger(amount) && amount >= 0 && amount <= 24 && v.unit === 'count'
      ? amount
      : undefined
  return {
    h: 0.68 + 2.28 * f,
    style: appearance?.style ?? ('stack' as const),
    hot: false,
    color: appearance?.color ?? palette[i],
    label: number(amount) + ' ' + displayUnit(v.unit, app.definition.catalogue[i].name),
    count,
    level: f,
  }
}
export type LevelStart = {
  event: PointerEvent
  id: string
  key: string
  min: number
  max: number
  step: number
  top: number
  bottom: number
  start: number
}
type Options = {
  select: (id: string, fromLabel?: boolean) => void
  change: (action: Change) => void
  error: (reason: string) => void
  zone: (i: number) => void
  level: (v: LevelStart) => void
  canEdit: () => boolean
  onCharacter?: (id: string) => void
  onPart?: (id: string, partKey: string) => void
  onError?: (error: Error) => void
  onReady?: () => void
}
export function studioView(root: HTMLElement, labels: HTMLElement, o: Options) {
  const pins: Pin[] = []
  let regions: GroundRegion[] = [],
    version = 0
  let drawLink: (() => void) | undefined
  const handles: (() => void)[] = []
  let cache = new Map<string, ViewAsset>()
  const worldAssets = createWorldAssetLoader()
  const modelCache = new WeakMap<object, ViewAsset>()
  let worldGeneration = 0
  let disposed = false
  let pending: Promise<void> = Promise.resolve()
  const compact = () => innerWidth <= 799
  function layout() {
    if (!pins.length) return
    drawLink?.()
    handles.forEach((fn) => fn())
    const { width: w, height: h, top, left } = root.getBoundingClientRect()
    const used: Box2[] = []
    for (const id of ['summary', 'camera', 'related', 'bottom', 'selection', 'feedback', 'pending']) {
      const n = document.getElementById(id)
      if (!n || !n.offsetWidth || !n.offsetHeight) continue
      const b = n.getBoundingClientRect()
      used.push({ x: b.left - left, y: b.top - top, w: b.width, h: b.height })
    }
    const bounds = { x: 9, y: 7, w: Math.max(1, w - 18), h: Math.max(1, h - 14) }
    // Reserve the live figure before placing any label, including during movement.
    // Head position comes from the animated skeleton; the conservative body envelope
    // extends to the floor and to either side for moving arms.
    if (last?.project.kind === 'script') {
      for (const person of stage.characters()) {
        const points = []
        for (const dx of [-0.38, 0.38])
          for (const dz of [-0.38, 0.38])
            for (const y of [Math.max(0, person.head.y - 1.6), person.head.y + 0.18])
              points.push(stage.project(person.head.x + dx, y, person.head.z + dz))
        const box = screenBounds(points, w, h)
        if (box) used.push(box)
      }
      for (const pin of pins) {
        const box = pin.bounds?.()
        if (box) used.push(box)
      }
    }
    // Characters take precedence over product labels when the available area is tight.
    const ordered =
      last?.project.kind === 'script'
        ? [...pins].sort((a, b) => Number(b.kind === 'character') - Number(a.kind === 'character'))
        : pins
    for (const p of ordered) {
      const aim = p.point()
      if (!aim || !aim.visible || aim.x < 0 || aim.x > w || aim.y < 0 || aim.y > h) {
        p.node.hidden = true
        if (p.wire) p.wire.hidden = true
        continue
      }
      p.node.hidden = false
      const width = p.node.offsetWidth,
        height = p.node.offsetHeight
      const where = placeAnnotation(
        bounds,
        {
          x: p.kind ? aim.x + (p.kind === 'character' ? 28 : 22) : aim.x - width / 2,
          y: p.kind
            ? aim.y - height / 2
            : aim.y - height - (p.wire ? (compact() ? 10 : 18) : -height - 8),
          w: width,
          h: height,
        },
        used,
        6,
      )
      if (!where) {
        p.node.hidden = true
        if (p.wire) p.wire.hidden = true
        continue
      }
      used.push(where)
      const { x, y } = where
      p.node.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px)'
      if (p.wire) {
        // Attach object leaders to the nearest edge of the projected furniture,
        // rather than its centre, where a seated figure may be in front.
        const subject = p.kind === 'object' ? p.bounds?.() : undefined
        let target = aim
        if (subject) {
          const cx = x + width / 2,
            cy = y + height / 2
          const candidates = [
            { x: subject.x, y: Math.max(subject.y, Math.min(subject.y + subject.h, cy)) },
            { x: subject.x + subject.w, y: Math.max(subject.y, Math.min(subject.y + subject.h, cy)) },
            { x: Math.max(subject.x, Math.min(subject.x + subject.w, cx)), y: subject.y },
            { x: Math.max(subject.x, Math.min(subject.x + subject.w, cx)), y: subject.y + subject.h },
          ]
          target = {
            ...aim,
            ...candidates.reduce((a, b) =>
              Math.hypot(a.x - cx, a.y - cy) <= Math.hypot(b.x - cx, b.y - cy) ? a : b,
            ),
          }
        }
        const x0 = Math.min(x + width - 8, Math.max(x + 8, target.x)),
          y0 = target.y >= y + height / 2 ? y + height : y
        const dx = target.x - x0,
          dy = target.y - y0,
          d = Math.hypot(dx, dy)
        p.wire.hidden = d < 5
        p.wire.style.transform =
          'translate(' + x0 + 'px,' + y0 + 'px) rotate(' + Math.atan2(-dx, dy) + 'rad)'
        p.wire.style.height = d + 'px'
      }
    }
  }
  const home = { azimuth: -0.31, elevation: 0.43 }
  const stage = mountAssetView(root, {
    backend: new URLSearchParams(location.search).has('cpu') ? 'cpu' : 'auto',
    onChange: o.change,
    onSelect: (id, partKey) => {
      o.onPart?.(id, partKey)
      o.select(id, false)
    },
    onCharacter: (id) => o.onCharacter?.(id),
    error: o.error,
    onRender: layout,
    regions: () => regions,
    initialView: home,
    insets: () => ({
      left: compact() ? 4 : 36,
      right: compact() ? 4 : 36,
      top: compact() ? 104 : 70,
      bottom: compact() ? 143 : 105,
    }),
  })
  const foot = new ResizeObserver(layout)
  for (const name of ['summary', 'bottom', 'related']) foot.observe(document.getElementById(name)!)
  function reset() {
    const app = last
    if (!app) return
    const p = app.project
    const map = p.kind === 'lanes'
    home.azimuth = map ? -0.08 : p.kind === 'script' ? 0.21 : -0.31
    home.elevation = map
      ? compact()
        ? 1.12
        : 0.76
      : p.kind === 'experiment'
        ? 0.61
        : p.kind === 'script'
          ? 0.26
          : 0.43
    stage.resetCamera()
    const wide = innerWidth > innerHeight * 1.05
    if (p.kind === 'script') {
      stage.zoom(compact() ? 0.48 : 0.7)
      return
    }
    const flat =
      p.kind === 'lanes' || (p.kind === 'scene' && p.plan.layout !== 'grid' && p.plan.items.length >= 4)
    const factor = flat
      ? p.kind === 'lanes'
        ? compact()
          ? 0.63
          : 0.53
        : wide
          ? 0.575
          : 0.64
      : p.kind === 'scene' && p.plan.layout === 'grid'
        ? 0.83
        : p.kind === 'experiment'
          ? 0.73
          : compact()
            ? 0.7
            : 0.72
    stage.zoom(factor)
  }
  let last: ApplicationView | undefined
  function render(app: ApplicationView, selected: string, fit: boolean) {
    last = app
    pins.splice(0)
    handles.splice(0)
    labels.replaceChildren()
    drawLink = undefined
    const assets: Record<string, ViewAsset> = {},
      next = new Map<string, ViewAsset>()
    const view = app.view(),
      p = app.project
    const generation = ++worldGeneration
    if (p.kind === 'script') {
      regions = []
      const canvas = root.querySelector('canvas')
      if (canvas) canvas.style.visibility = 'hidden'
      const specs = (app.definition.characters ?? []).filter((c) => !!c.modelKey)
      const states = app.state.characters ?? []
      const objects = view.rows.map(async (row) => {
        const url = row.item.appearance?.assetUrl
        const reference = row.item.appearance?.fitAsset
        const model = row.item.model
        if (!model) throw Error('物件缺少模型：' + row.item.name)
        let asset: ViewAsset
        if (url) asset = await worldAssets.object(url)
        else {
          asset =
            modelCache.get(model) ??
            (reference ? await worldAssets.fit(reference, model) : modelAsset(model))
          modelCache.set(model, asset)
        }
        if (asset.parts.length !== row.item.model?.pieces.length)
          throw Error('资产部件与场景不一致：' + row.item.name)
        return [row.item.key, asset] as const
      })
      const cast = specs.length
        ? Promise.all(specs.map((spec) => worldAssets.character(spec.modelKey ?? ''))).then(
            (assets) => assets[0],
          )
        : Promise.resolve(undefined)
      const finish =
        app.definition.room.enclosure?.finish === 'daylight'
          ? worldAssets.finish()
          : Promise.resolve(undefined)
      pending = Promise.all([Promise.all(objects), cast, finish])
        .then(async ([pairs, characterAssets, interiorFinish]) => {
          if (disposed || generation !== worldGeneration) return
          const assets = Object.fromEntries(pairs)
          const frame = p.model && readModelFrame(p.model, app)
          for (const row of view.rows) {
            const node = document.createElement('button')
            const wire = document.createElement('div')
            node.type = 'button'
            node.className =
              'pin worldPin' +
              (row.id === selected ? ' active' : '') +
              (row.blocked || row.overlap || !row.inside || row.loose ? ' hot' : '')
            const activeField = row.item.appearance?.activeField
            if (activeField) node.setAttribute('aria-pressed', String(!!row.object.fields[activeField]))
            node.dataset.instance = row.id
            const name = document.createElement('span')
            name.textContent = row.item.name
            node.append(name)
            if (frame && p.model) {
              const readout = (value: number, unit: string, label: string) => {
                const line = document.createElement('b')
                line.textContent =
                  number(Math.round(value * 10) / 10) + (unit === '1' ? '' : ' ' + displayUnit(unit))
                line.title = label
                node.append(line)
              }
              for (const field of Object.values(frame.controls))
                if (field.id === row.id) readout(field.value, field.unit, field.label)
              if (frame.current)
                for (const [i, limit] of p.model.limits.entries()) {
                  if (limit.key !== row.item.key) continue
                  readout(frame.current.terms[i].left, limit.unit, limit.label)
                  if (!frame.current.checks[i]) node.classList.add('hot')
                }
            }
            if (row.item.priceFen !== undefined) {
              const price = document.createElement('b')
              price.textContent = '¥' + number(row.item.priceFen / 100)
              node.append(price)
            }
            node.onclick = () => o.select(row.id)
            wire.className = 'pointer'
            labels.append(wire, node)
            const partKey = assets[row.item.key].parts[0].key
            pins.push({
              node,
              wire,
              kind: 'object',
              point: () => stage.projectPart(row.id, partKey, 0, row.item.model?.height ?? 1, 0),
              bounds: () => {
                const model = row.item.model!
                const points = []
                for (const x of [-model.shape.w / 2, model.shape.w / 2])
                  for (const z of [-model.shape.d / 2, model.shape.d / 2])
                    for (const y of [0, model.height]) {
                      const point = stage.projectPart(row.id, partKey, x, y, z)
                      if (point) points.push(point)
                    }
                const rect = root.getBoundingClientRect()
                return screenBounds(points, rect.width, rect.height)
              },
            })
          }
          for (const spec of specs) {
            const node = document.createElement('button')
            node.type = 'button'
            node.className = 'pin characterPin'
            node.textContent = spec.name
            node.setAttribute('aria-label', '与' + spec.name + '交谈')
            node.onclick = () => o.onCharacter?.(spec.id)
            labels.append(node)
            pins.push({
              node,
              kind: 'character',
              point: () => {
                const character = stage.characters().find((c) => c.id === spec.id)
                if (!character) return undefined
                return stage.project(character.head.x, character.head.y + 0.12, character.head.z)
              },
            })
          }
          stage.show(
            view,
            assets,
            ++version,
            characterAssets
              ? { specs, states, assets: characterAssets, worldId: app.script }
              : undefined,
            interiorFinish,
          )
          await stage.materialsReady()
          if (disposed || generation !== worldGeneration) return
          if (fit) reset()
          if (canvas) canvas.style.visibility = ''
          layout()
          o.onReady?.()
        })
        .catch((reason: unknown) => {
          if (disposed || generation !== worldGeneration) return
          const error = reason instanceof Error ? reason : new Error(String(reason))
          o.error(error.message)
          o.onError?.(error)
          throw error
        })
      // Mark rejection handled even when no consumer is waiting; ready() still exposes it.
      void pending.catch(() => {})
      return
    }
    pending = Promise.resolve()
    const canvas = root.querySelector('canvas')
    if (canvas) canvas.style.visibility = ''
    if (p.kind === 'scene' && p.plan.link) {
      const spec = p.plan.link
      const ends = [spec.from, spec.to].map((name) => view.rows.find((r) => r.item.name === name)!)
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      path.setAttribute('class', 'ruler')
      const ray = document.createElementNS(path.namespaceURI, 'polyline')
      path.append(ray)
      const caption = document.createElement('button')
      caption.className = 'measure'
      caption.type = 'button'
      caption.title =
        spec.from + ' ↔ ' + spec.to + ' · ' + (spec.metric === 'grid' ? '直角距离' : '直线距离')
      caption.onclick = () => document.getElementById('indicator')?.click()
      labels.append(path, caption)
      drawLink = () => {
        const [a, b] = ends.map((r) => stage.worldPoint(r.id, r.item.key, 0, 0.045, 0))
        if (!a || !b) {
          path.style.display = 'none'
          caption.hidden = true
          return
        }
        const elbow = spec.metric === 'grid'
        const points = [
          stage.project(a.x, a.y, a.z),
          ...(elbow ? [stage.project(b.x, a.y, a.z)] : []),
          stage.project(b.x, b.y, b.z),
        ]
        const n =
          (elbow ? Math.abs(a.x - b.x) + Math.abs(a.z - b.z) : Math.hypot(a.x - b.x, a.z - b.z)) * 100
        const first = points[0],
          last = points.at(-1)!
        const bad = isAlert(n, spec.alert) || isAlert(n, spec.block)
        const hide = points.some((q) => !q.visible)
        path.style.display = hide ? 'none' : 'block'
        caption.hidden = hide
        ray.setAttribute('points', points.map((v) => v.x + ',' + v.y).join(' '))
        ray.setAttribute('stroke', bad ? '#b92e1e' : '#155348')
        caption.classList.toggle('warning', bad)
        caption.textContent = (n / 100).toFixed(2) + ' m'
        caption.setAttribute('aria-label', caption.title + ' ' + caption.textContent)
        const center = elbow ? points[1] : { x: (first.x + last.x) / 2, y: (first.y + last.y) / 2 }
        caption.style.left = center.x + 'px'
        caption.style.top = center.y + 'px'
      }
    }
    const tones = [0xd1dedb, 0xdecaaa, 0xb3ccc0, 0xd4ccdf]
    regions = p.kind === 'lanes' ? laneGeometry(p.plan).map((r, i) => ({ ...r, color: tones[i] })) : []
    if (p.kind === 'lanes') {
      for (const [i, r] of regions.entries()) {
        const node = document.createElement('button')
        node.type = 'button'
        node.className = 'zone'
        node.dataset.lane = String(i)
        const count = view.rows.filter((a) => laneAt(p.plan, a.object.pose.x) === i).length
        node.textContent =
          p.plan.lanes[i] + ' · ' + count + (i === p.plan.limit?.lane ? ' / ' + p.plan.limit.max : '')
        node.onclick = () => o.zone(i)
        labels.append(node)
        pins.push({ node, point: () => stage.project(r.x, 0, r.z + r.d / 2) })
      }
    }
    for (const [i, row] of view.rows.entries()) {
      const v = valueOf(app, i),
        { style, color, hot, label } = v,
        key = row.item.key
      const count = 'count' in v ? v.count : undefined
      const variant = row.item.appearance?.variant ?? 'unit'
      const signature = [key, i, v.h, style, color, count, variant].join('/')
      const seed = 3109 + i * 7949,
        detail = stage.backend === 'cpu' ? 'low' : 'high'
      const asset = cache.get(signature) ?? {
        parts: [
          {
            key,
            primitives:
              style === 'gauge'
                ? levelGauge(('level' in v ? v.level : 0) ?? 0, color, seed, detail)
                : count === undefined
                  ? miniature(style, v.h, color, seed, detail)
                  : quantityModel(count, color, seed, variant, detail),
          },
        ],
      }
      let h = style === 'gauge' ? 2.1 : v.h
      if (count !== undefined) {
        h = 0
        for (const { positions } of asset.parts[0].primitives)
          for (let j = 1; j < positions.length; j += 3) h = Math.max(h, positions[j])
      }
      assets[key] = asset
      next.set(signature, asset)
      if (p.kind === 'experiment' && style === 'gauge' && o.canEdit()) {
        const field = Object.values(p.plan.plan.variables)[i]
        if (field && field.max > field.min) {
          const handle = document.createElement('button'),
            start = row.object.fields[key]
          handle.type = 'button'
          handle.className = 'level'
          handle.setAttribute('role', 'slider')
          handle.setAttribute('aria-label', '拖动调整' + row.item.name)
          handle.setAttribute('aria-valuenow', String(start))
          handle.setAttribute('aria-valuemin', String(field.min))
          handle.setAttribute('aria-valuemax', String(field.max))
          handle.setAttribute('aria-orientation', 'vertical')
          handle.title = '上下拖动调整' + row.item.name
          handle.dataset.meter = row.id
          const axis = () => {
            const a = stage.projectPart(row.id, key, 0, 0.235, 0),
              b = stage.projectPart(row.id, key, 0, 1.835, 0)
            if (!a?.visible || !b?.visible || a.y - b.y < 26) return
            return { a, b }
          }
          handles.push(() => {
            const projected = axis()
            handle.hidden = !projected
            if (!projected) return
            const t = (start - field.min) / (field.max - field.min),
              pos = stage.projectPart(row.id, key, 0, 0.235 + t * 1.6, 0)!
            handle.style.transform = 'translate(' + pos.x + 'px,' + pos.y + 'px) translate(-50%,-50%)'
          })
          handle.onpointerdown = (event) => {
            const range = axis()
            if (!range || !event.isPrimary || event.button !== 0) return
            event.preventDefault()
            o.level({
              event,
              id: row.id,
              key,
              start,
              min: field.min,
              max: field.max,
              step: field.step,
              top: range.b.y,
              bottom: range.a.y,
            })
          }
          handle.onkeydown = (e) => {
            if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return
            e.preventDefault()
            const target =
              start + (['ArrowUp', 'ArrowRight'].includes(e.key) ? field.step : -field.step)
            if (target < field.min - 1e-7 || target > field.max + 1e-7) return
            o.change({ op: 'set', id: row.id, fields: { [key]: Number(target.toFixed(6)) } })
            labels.querySelector<HTMLElement>('[data-meter="' + row.id + '"]')?.focus()
          }
          labels.append(handle)
        }
      }
      const node = document.createElement('button'),
        wire = document.createElement('div')
      node.className =
        'pin' +
        (p.kind === 'lanes' ? ' lanePin' : '') +
        (hot ? ' hot' : '') +
        (row.id === selected ? ' active' : '')
      node.dataset.instance = row.id
      node.type = 'button'
      const name = document.createElement('span'),
        value = document.createElement('b')
      const status = 'status' in v ? v.status : undefined
      name.textContent =
        status === undefined
          ? row.item.name
          : row.item.name.replace(/[（(](?:上限|下限)[^）)]+[）)]$/u, '') +
            (status ? ' · 满足' : ' · 未满足')
      value.textContent = label
      node.title =
        row.item.name +
        ' · ' +
        label +
        (status === undefined ? '' : status ? ' · 满足' : ' · 未满足') +
        (hot ? ' · 已触发提醒' : '')
      node.append(name, value)
      node.onclick = () => o.select(row.id)
      wire.className = 'pointer'
      labels.append(wire, node)
      pins.push({ node, wire, point: () => stage.projectPart(row.id, key, 0, h, 0) })
    }
    cache = next
    stage.show(view, assets, ++version)
    if (fit) reset()
  }
  return {
    stage,
    render,
    layout,
    reset,
    async ready() {
      // If a render supersedes an in-flight load, wait for its replacement too.
      while (!disposed) {
        const current = pending
        await current
        if (current === pending) return
      }
    },
    dispose() {
      disposed = true
      worldGeneration++
      foot.disconnect()
      stage.dispose()
      worldAssets.dispose()
      labels.replaceChildren()
    },
  }
}
