import { hasLocalBackend } from '../site-url'
import { calibrate, pixelsOf, type Calibration } from '../spatial/interior'
import { sourceCoverage } from '../spatial/source-coverage'
import { wallHint } from '../spatial/wall-hint'
import { loadFurniture } from '../spatial/furniture-source'
import { prepare, snapshot, webpage, samplePhoto, photoId, type Source } from './session'
import { sunroom, type Home } from './sunroom'
import { sampleLink, queryPage, priceOf, label, type Entry } from './selection'
import { clamp, cm, type UI } from './context'
import {
  button,
  group,
  para,
  help,
  open,
  close,
  panel,
  sub,
  content,
  number,
  row,
  field,
  el,
  report,
  notice,
  details,
} from './ui'

const replacement = '切换房间或来源会开始新方案。需要保留当前购物篮时，请先导出清单。'
function replace(ui: UI, home: Home, source: Source, img: ImageData, blob?: Blob) {
  const session = prepare(home, source, img, blob, undefined, ui.session.world.state.budgetFen)
  ui.change(session)
  close()
  if (!session.world.state.layout.objects.length)
    notice('未找到预算内可试的款式。请检查价格、尺寸或单件预算。', true)
}
export function limits(ui: UI) {
  const w = ui.session.world.state
  const budget = number('单件预算（元）', w.budgetFen / 100, 0, 1000000000, '0.01')
  const clearance = number('通道全宽（厘米）', cm(w.clearance), 20, 300)
  const apply = button(
    '应用到所有候选',
    () => {
      ui.commit({
        op: 'rules',
        budgetFen: Math.round(budget.value * 100),
        clearance: clearance.value / 100,
      })
      close()
    },
    'primary',
  )
  open(
    '预算与通道',
    budget.field,
    clearance.field,
    apply,
    help('价格等于预算时保留。高于预算的物件放在右边，未标价或缺失尺寸的会单列。'),
    row('单侧余量预留', cm(ui.session.home.error) + ' cm'),
    para(
      '红色表示侵入预留通道、碰到其他家具或超出房间。避让建议优先移动短距离，采纳前会用另一套几何算法复核。',
    ),
    button('调整照片和通道位置', () => roomPanel(ui), 'choice'),
  )
}
let run: AbortController | undefined
export function sourcePanel(ui: UI) {
  run?.abort()
  const { source, home, pixels, blob } = ui.session
  const address = el('input')
  address.type = 'url'
  address.placeholder = 'https://www.ikea.cn/cn/zh/…'
  address.value = source.href ?? queryPage
  const html = el('textarea')
  html.rows = 5
  html.placeholder = '粘贴含 Product 或 ItemList 结构化数据的 HTML'
  const status = el('p')
  const load = button(
    '读取网页',
    async () => {
      const controller = new AbortController()
      run?.abort()
      run = controller
      const finish = () => controller.abort()
      panel.addEventListener('close', finish, { once: true })
      status.textContent = '正在读取所选页面…'
      load.disabled = true
      try {
        const imported = html.value.trim()
        const data = await loadFurniture(
          { url: address.value.trim(), ...(imported ? { html: imported } : {}) },
          controller.signal,
          (done, total) => {
            if (!controller.signal.aborted)
              status.textContent = '核对商品尺寸 · ' + done + ' / ' + total
          },
        )
        if (controller.signal.aborted || run !== controller) return
        const source = webpage(data, !imported)
        const audit = sourceCoverage(data)
        const saved = ui.session
        const confirm = button(
          '用这批商品试摆',
          () => {
            if (ui.session !== saved) throw Error('房间已变化，请重新采集')
            replace(ui, home, source, pixels, blob)
          },
          'primary',
        )
        open(
          '核对读取结果',
          el('p', source.title || source.name, 'lead'),
          row('本次识别', String(source.entries.length) + ' 款'),
          row('尺寸可用于试摆', audit.dimensions + ' 款'),
          row('其中高度需估算', audit.inferredHeights + ' 款'),
          row('价格或币种待核', audit.unpriced + ' 款'),
          row('尺寸和人民币价格均可用', audit.measuredAndPriced + ' 款'),
          row('页面报告总数', String(source.total ?? '未知')),
          row('未读链接 / 请求失败', data.skipped + ' / ' + data.failed),
          help(
            (audit.coverage === 'unknown'
              ? '页面未给总数。'
              : audit.coverage === 'partial'
                ? '只识别了其中一部分。'
                : audit.coverage === 'inconsistent'
                  ? '识别数量与网页总数矛盾，请核对。'
                  : '本页数量与页面报告一致。') +
              '仅处理本页，未核对其他分页。试摆还要检查尺寸、通道和预算。',
          ),
          details('本次识别的商品', ...source.entries.map((item) => row(label(item), priceOf(item)))),
          ...(data.errors?.length
            ? [
                details(
                  '读取失败的页面',
                  ...data.errors.map((error) => para(error.message + ' · ' + error.url)),
                ),
              ]
            : []),
          help(replacement),
          confirm,
          button('换一个页面', () => sourcePanel(ui)),
        )
      } catch (e) {
        if (!controller.signal.aborted) report(e)
      } finally {
        if (run === controller) run = undefined
        load.disabled = false
        status.textContent = ''
        panel.removeEventListener('close', finish)
      }
    },
    'primary',
    'Globe2',
  )
  const cards = source.entries.map((item, i) =>
    button(
      label(item) + '  ·  ' + priceOf(item) + (item.width && item.depth ? '' : '  ·  待补测'),
      () => measure(ui, i),
      'choice',
    ),
  )
  const site = !hasLocalBackend()
  if (site) address.placeholder = 'https://example.org/products'
  open(
    '商品来源',
    row('当前商品', source.name + ' · ' + source.entries.length + ' 款'),
    details('查看或补充尺寸', ...cards),
    sub('读取一个新的页面'),
    help(
      site
        ? '单文件版支持粘贴 HTML。启动本机服务可直接读取宜家中国。'
        : '可直接读取宜家中国的公开沙发分类页或商品页，最多跟进 30 个详情链接。',
    ),
    field('页面地址', address),
    group(
      button('三人沙发分类', () => {
        address.value = queryPage
        html.value = ''
      }),
      button('单件示例', () => {
        address.value = sampleLink
        html.value = ''
      }),
    ),
    details(
      '从其他网站离线导入',
      field('网页源代码', html),
      help('填写上面的原页面地址。粘贴的内容只在本地解析，不加载脚本或外部图片。'),
    ),
    load,
    status,
    sub('离线样本'),
    help('10 款宜家中国商品，采集于 2026 年 12 月 22 日。可在无网络环境下试摆。'),
    button('使用宜家快照', () => {
      if (source.kind === 'snapshot') close()
      else replace(ui, home, snapshot(), pixels, blob)
    }),
    help(replacement),
  )
}
function measure(ui: UI, index: number) {
  const { source, home, pixels, blob } = ui.session,
    item = source.entries[index]
  const width = number('宽度（厘米）', cm(item.width ?? 0), 62, 800)
  const depth = number('进深（厘米）', cm(item.depth ?? 0), 42, 500)
  const height = number('高度（厘米）', cm(item.height ?? 0), 36, 220)
  open(
    '补充实测尺寸',
    el('p', item.name, 'lead'),
    width.field,
    depth.field,
    height.field,
    help('填写你确认的实际外尺寸。新方案会标注手动测量。'),
    button(
      '用实测尺寸重新生成',
      () => {
        const entries = source.entries.slice()
        const updated: Entry = {
          ...item,
          width: width.value / 100,
          depth: depth.value / 100,
          height: height.value / 100,
          manual: true,
          evidence: '尺寸由使用者补测。网页中的其他字段维持原值。',
        }
        entries[index] = updated
        replace(ui, home, { ...source, kind: 'html', name: '本机修订', entries }, pixels, blob)
      },
      'primary',
    ),
    help(replacement),
  )
}

export function roomPanel(ui: UI) {
  const { home } = ui.session
  const file = el('input')
  file.type = 'file'
  file.accept = 'image/jpeg,image/png,image/webp,image/avif'
  file.onchange = async () => {
    const image = file.files?.[0]
    if (!image) return
    const original = ui.session
    try {
      const [pixels, key] = await Promise.all([pixelsOf(image), photoId(image)])
      if (!file.isConnected || !panel.open || ui.session !== original) return
      const hint = wallHint(pixels, home.room.w, home.room.d)
      calibration(
        ui,
        {
          ...home,
          label: '我的客厅',
          photo: key,
          lens: hint.lens,
          error: 0.04,
          room: { ...home.room, obstacles: [] },
        },
        pixels,
        image,
        hint.note,
      )
    } catch (e) {
      report(e)
    }
  }
  open(
    '选择客厅',
    el('p', home.label, 'lead'),
    row('房间宽度与进深', home.room.w + ' × ' + home.room.d + ' m'),
    row('通道', cm(ui.session.world.state.clearance) + ' cm'),
    button(
      '调整标定和通道',
      () => calibration(ui, home, ui.session.pixels, ui.session.blob),
      'action',
      'Ruler',
    ),
    sub('导入自己的照片'),
    field('选择正对后墙的室内照片', file),
    help('请提供房间宽度和进深。照片、测量和布局只保存在当前浏览器，随时可清除。'),
    help(
      '照片投影适合小幅侧移。墙后、遮挡面和照片中的家具不会自动变成可移动物件。请使用空房，或换到俯视图检查。',
    ),
    ...(home.photo !== 'sunroom-v1'
      ? [
          button('回到日光客厅', async () =>
            replace(ui, sunroom, ui.session.source, await samplePhoto()),
          ),
        ]
      : []),
    help(replacement),
  )
}
function calibration(ui: UI, home: Home, pixels: ImageData, blob?: Blob, note?: string) {
  const w = number('后墙宽度（米）', blob ? 0 : home.room.w, 1, 20),
    d = number('房间进深（米）', blob ? 0 : home.room.d, 1, 20)
  if (!blob || home.photo === ui.session.home.photo) {
    w.input.value = String(home.room.w)
    d.input.value = String(home.room.d)
  } else {
    w.input.value = ''
    d.input.value = ''
  }
  const tolerance = number('预留测量误差（厘米）', cm(home.error), 0, 50)
  const cam = number('焦距与图宽之比', Number(home.lens.focal.toFixed(3)), 0.18, 3)
  const start = number('入口中心（距左墙，米）', home.room.route[0].x, 0, 20)
  const end = number('出口中心（距左墙，米）', home.room.route.at(-1)!.x, 0, 20)
  const canvas = el('canvas'),
    ctx = canvas.getContext('2d')!
  const photo = el('canvas')
  photo.width = pixels.width
  photo.height = pixels.height
  photo.getContext('2d')!.putImageData(pixels, 0, 0)
  canvas.width = 800
  canvas.height = Math.round(canvas.width / home.lens.aspect)
  const lens: Calibration = { ...home.lens }
  const dots = () => [
    { x: lens.left, y: lens.floor },
    { x: lens.right, y: lens.floor + (lens.rise ?? 0) },
    { x: lens.center, y: lens.horizon },
  ]
  function draw() {
    const W = canvas.width,
      H = canvas.height,
      points = dots()
    ctx.drawImage(photo, 0, 0, W, H)
    for (let i = 0; i < 3; i++) {
      ctx.strokeStyle = i === 2 ? '#8beaff' : 'white'
      ctx.lineWidth = 4
      if (i !== 1) {
        ctx.beginPath()
        ctx.moveTo(i === 2 ? 0 : points[0].x * W, points[i].y * H)
        ctx.lineTo(i === 2 ? W : points[1].x * W, i === 2 ? points[i].y * H : points[1].y * H)
        ctx.stroke()
      }
      ctx.beginPath()
      ctx.arc(points[i].x * W, points[i].y * H, 17, 0, 2 * Math.PI)
      ctx.fillStyle = '#1b3a30'
      ctx.fill()
      ctx.stroke()
    }
  }
  draw()
  const pos = (e: PointerEvent) => {
    const b = canvas.getBoundingClientRect()
    return {
      x: clamp((e.clientX - b.x) / b.width, 0, 1),
      y: clamp((e.clientY - b.y) / b.height, 0.02, 0.97),
    }
  }
  let dragging = -1
  canvas.onpointerdown = (e) => {
    const p = pos(e),
      list = dots().map((d) => Math.hypot(p.x - d.x, (p.y - d.y) / lens.aspect))
    dragging = list.indexOf(Math.min(...list))
    canvas.setPointerCapture(e.pointerId)
  }
  canvas.onpointermove = (e) => {
    if (dragging === -1) return
    const p = pos(e)
    if (dragging === 0) {
      lens.rise = lens.floor + (lens.rise ?? 0) - p.y
      lens.floor = p.y
      lens.left = p.x
    }
    if (dragging === 1) {
      lens.right = p.x
      lens.rise = p.y - lens.floor
    }
    if (dragging === 2) {
      lens.center = p.x
      lens.horizon = p.y
    }
    draw()
  }
  canvas.onlostpointercapture = () => (dragging = -1)
  w.input.addEventListener('change', () => {
    if (!w.input.checkValidity()) return
    start.input.value = String(Math.round(w.input.valueAsNumber * 75) / 100)
    end.input.value = String(Math.round(w.input.valueAsNumber * 89) / 100)
  })
  const light = el('select')
  for (const [key, text] of [
    ['left', '左侧采光'],
    ['right', '右侧采光'],
  ]) {
    const option = el('option', text)
    option.value = key
    light.append(option)
  }
  light.value = home.light
  const message = help('白线两端对准后墙与地板交线。拖动蓝点调整视平线与画面中心。')
  open(
    '标定房间',
    canvas,
    message,
    ...(note ? [help(note)] : []),
    group(w.field, d.field),
    group(start.field, end.field),
    group(cam.field, tolerance.field),
    field('主光源', light),
    help(replacement),
    button(
      '按实测尺寸生成',
      () => {
        if (start.value > w.value || end.value > w.value) throw Error('通道中心不能在房间外')
        const room = {
          ...home.room,
          w: w.value,
          d: d.value,
          clearance: ui.session.world.state.clearance,
          route: [
            { x: start.value, z: 0 },
            { x: end.value, z: d.value },
          ],
        }
        lens.focal = cam.value
        calibrate(room, lens)
        const next: Home = {
          ...home,
          room,
          lens,
          error: tolerance.value / 100,
          light: light.value === 'left' ? 'left' : 'right',
        }
        replace(ui, next, ui.session.source, pixels, blob)
      },
      'primary',
    ),
  )
  content.classList.add('calibration')
  panel.addEventListener('close', () => content.classList.remove('calibration'), { once: true })
}
