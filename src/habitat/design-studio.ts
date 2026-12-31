import './design-studio.css'
import brief from '../../examples/design/studio-commission.json'
import {
  ImagePlus,
  ArrowUpRight,
  Camera,
  Box,
  MessagesSquare,
  Layers,
  DoorOpen,
  Sun,
  Moon,
  Download,
  PanelTop,
  FileInput,
  MailOpen,
} from 'lucide'
import { siteResource } from '../site-url'
import { offlinePlayer } from '../assets-hub/simready'
import { assemblySchema, compileAssembly } from '../composer/assembly'
import { readHabitat } from '../composer/habitat'
import { el, button, sheet, byId, icon, close, message } from '../studio/controls'
import { openTemplates, type TemplateStart } from './template-panel'
import { openBrief, type Host } from './design-dialog'
import { referenceSurface } from './reference-surface'
import { downloadCompact } from './compact-download'
import { componentOffers } from '../world-planner/components'

// The brief is ephemeral, never a world field. One session owns the
// interaction, and only StudioSession can accept a proposed model.
export function openStudio(host: Host, local: boolean, file?: File) {
  const owner = host.current(),
    revision = owner.revision
  const { spec, guide } = readHabitat(owner.current)
  const widget = spec.widgets?.find((w) => w.type === 'assembly' && !w.asset && !w.shared)
  if (!widget) return
  const w = widget,
    config = assemblySchema.parse(w.config)
  const machine = compileAssembly(config)
  const root = el('div', undefined, 'design-flow studio-flow'),
    status = el('output')
  const modal = byId<HTMLDialogElement>('sheet')
  const offline = offlinePlayer(),
    allow = local && !offline
  const task = { id: crypto.randomUUID(), targetId: w.id }
  const controller = new AbortController()
  const live = () =>
    root.isConnected &&
    !controller.signal.aborted &&
    owner === host.current() &&
    owner.revision === revision
  const buttonWithIcon = (
    key: string,
    text: string,
    fn: () => unknown,
    glyph: Parameters<typeof icon>[0],
    primary = false,
  ) => {
    const b = button(text, fn, glyph, primary ? 'design-main' : '')
    b.id = 'studio-' + key
    return b
  }
  function title(text: string) {
    byId('dialogTitle').textContent = text
  }
  function note(text: string) {
    const n = el('p', undefined, 'studio-tip')
    n.append(el('strong', guide.name), document.createTextNode(text))
    return n
  }
  function stop() {
    controller.abort()
    host.workTask?.({ ...task, phase: 'cancelled' })
    if (root.classList.contains('design-reading') && owner === host.current()) host.frame('desk')
  }
  modal.addEventListener('close', stop, { signal: controller.signal, once: true })
  function templates(start: TemplateStart) {
    if (!live()) return
    stop()
    openTemplates(host, allow, start)
  }
  function dispatch(action: Parameters<NonNullable<Host['studioAction']>>[0]) {
    if (!live()) return
    stop()
    close()
    return host.studioAction?.(action)
  }
  function group(...list: HTMLElement[]) {
    const node = el('div', undefined, 'studio-actions')
    node.append(...list)
    return node
  }
  function gallery() {
    return buttonWithIcon(
      'gallery',
      offline ? '本地模板' : '从商城选方案',
      () => templates({ catalog: !offline, build: true }),
      Layers,
      true,
    )
  }
  function handoff() {
    title('交付当前设计')
    root.replaceChildren(note('轻览版能转动、放大模型。完整查看版保留整个工作室，作者版可以继续改稿。'))
    if (!offline) {
      const lite = buttonWithIcon(
        'lite',
        '下载客户轻览版',
        async () => {
          lite.disabled = true
          try {
            await downloadCompact(w)
            status.textContent = '已导出轻览版。直接打开 HTML 即可查看。'
          } catch (error) {
            status.textContent = message(error)
          } finally {
            lite.disabled = false
          }
        },
        Download,
        true,
      )
      root.append(lite)
    }
    root.append(
      buttonWithIcon('viewer', '完整客户查看版', () => dispatch('viewer'), Camera),
      buttonWithIcon('author', '可编辑作者版', () => dispatch('author'), FileInput),
      buttonWithIcon('glb', '三维模型 GLB', () => dispatch('glb'), Box),
      status,
    )
    if (import.meta.env?.DEV && allow) {
      void import('./lumen-delivery')
        .then(({ attachLumen }) =>
          attachLumen(status, { id: w.id, title: w.title ?? w.id }, config, controller.signal, live),
        )
        .catch(() => {
          /* An optional native renderer must never block normal delivery. */
        })
    }
  }
  function plan() {
    title(w.title ?? '设计工作台')
    const offers = componentOffers(spec).filter((o) => o.owner === w.id)
    const first = config.design.parameters[0]
    const current = first ? first.label + '为 ' + machine.values[first.key] + first.unit : ''
    const stats = el(
      'small',
      machine.steps.length +
        ' 道工序 · ' +
        machine.steps.reduce((sum, s) => sum + s.pieces.length, 0) +
        ' 个构件',
    )
    const tip = offers.length
      ? '我可以试算「' + offers[0].entry.title + '」。先看下午的光线，再决定是否启用。'
      : config.design.enterable
        ? '进屋看看视线和开口，再对比两种光线。'
        : current
          ? '现在' + current + '。可以改尺寸、换表面，或让我画一版新的结构。'
          : '接下来可以换表面或调整结构。'
    root.replaceChildren(
      stats,
      note(tip),
      buttonWithIcon(
        'edit',
        '说一句，改设计',
        () => templates({ mode: 'change' }),
        MessagesSquare,
        true,
      ),
    )
    if (offers.length) {
      const state = el('output')
      const beam = buttonWithIcon(
        'sunset',
        '查看 16:00 日照',
        () => {
          host.light?.(960)
          state.textContent = '当前 16:00，已按世界太阳方向更新。'
          host.frame('desk')
        },
        Sun,
      )
      const offer = buttonWithIcon(
        'auto',
        '试算' + offers[0].entry.title,
        () => dispatch('plan'),
        PanelTop,
      )
      root.append(group(beam, offer), state)
    }
    const daylight = buttonWithIcon('day', '日景', () => dispatch('day'), Sun)
    const night = buttonWithIcon('night', '夜景', () => dispatch('night'), Moon)
    const shots = group(daylight, night)
    if (config.design.enterable && machine.progress === machine.steps.length)
      shots.append(buttonWithIcon('enter', '进屋', () => dispatch('enter'), DoorOpen))
    root.append(
      shots,
      buttonWithIcon('hand-off', '交付设计', handoff, ArrowUpRight),
      group(gallery(), buttonWithIcon('new', '新委托', receive, MailOpen)),
    )
  }
  function receive() {
    title('接收设计委托')
    const picker = el('input')
    picker.type = 'file'
    picker.id = 'studio-file'
    picker.accept = 'image/jpeg,image/png,image/webp'
    picker.hidden = true
    const drop = buttonWithIcon('pick', '选择图片，或直接拖到桌面', () => picker.click(), ImagePlus)
    const load = async (chosen: File) => {
      status.textContent = ''
      try {
        if (
          !['image/jpeg', 'image/png', 'image/webp'].includes(chosen.type) ||
          chosen.size > 8 * 1024 * 1024 ||
          !chosen.size
        )
          throw Error('请使用 8 MB 以内的 JPG、PNG 或 WebP 图片。')
        const reader = new FileReader()
        const src = await new Promise<string>((resolve, reject) => {
          reader.onload = () => resolve(String(reader.result))
          reader.onerror = () => reject(Error('无法打开这张参考图。'))
          reader.readAsDataURL(chosen)
        })
        await study(src)
      } catch (error) {
        status.textContent = message(error)
      }
    }
    picker.onchange = () => {
      if (picker.files?.[0]) void load(picker.files[0])
    }
    root.ondragover = (e) => e.preventDefault()
    root.ondrop = (e) => {
      e.preventDefault()
      if (e.dataTransfer?.files[0]) void load(e.dataTransfer.files[0])
    }
    const mail = el('article', undefined, 'studio-mail')
    if (!offline) {
      const photo = el('img')
      photo.src = siteResource(brief.attachment)
      photo.alt = '示例委托的建筑参考图'
      const by = el('small', '合成邮件　/　' + brief.from)
      mail.append(by, el('strong', brief.subject), el('p', brief.body), photo)
      const review = buttonWithIcon(
        'sample',
        '和搭档一起看图',
        async () => {
          review.disabled = true
          try {
            const r = await fetch(photo.src, { signal: controller.signal, credentials: 'omit' })
            if (!r.ok) throw Error('附件暂不可用。')
            await load(new File([await r.blob()], 'reference.jpg', { type: 'image/jpeg' }))
          } catch (error) {
            if (live()) status.textContent = message(error)
          } finally {
            review.disabled = false
          }
        },
        MailOpen,
        true,
      )
      mail.append(review)
    } else mail.append(note('图片只在这台设备上展示。你可以导入一个模板，继续一起改。'))
    root.replaceChildren(mail, drop, picker, gallery(), status)
    if (file) {
      const input = file
      file = undefined
      void load(input)
    }
  }
  async function study(src: string) {
    const image = el('img')
    image.src = src
    image.alt = '本次参考图'
    await image.decode()
    if (!live()) return
    const start = { ...task, phase: 'started' as const }
    host.workTask?.(start, referenceSurface(image))
    root.classList.add('design-reading')
    root.ondragover = root.ondrop = null
    title('一起看图')
    const release = buttonWithIcon(
      'stop',
      '先停一下',
      () => {
        stop()
        close()
      },
      Camera,
    )
    const actions = group(gallery())
    const shot = { mime: src.slice(5, src.indexOf(';')), data: src.split(',')[1] }
    if (allow) {
      actions.append(
        buttonWithIcon(
          'ai',
          'AI 起稿',
          () => templates({ mode: 'create', reference: shot, build: true }),
          Layers,
        ),
      )
    }
    root.replaceChildren(
      image,
      note('我在屏上圈出明暗变化明显的位置。可以从现成方案开始，再根据这张图改结构。'),
      actions,
    )
    if (allow)
      root.append(
        buttonWithIcon(
          'vision',
          '本机分析立面和尺寸',
          () => {
            const source = host.source()
            if (!source || !live()) return
            stop()
            openBrief(host, source, shot)
          },
          ImagePlus,
        ),
      )
    root.append(release)
  }
  sheet('设计工作台', root)
  if (file || (!config.template && !offline)) receive()
  else plan()
}
