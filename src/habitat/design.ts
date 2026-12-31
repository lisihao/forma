import workspace from '../../examples/design/coastal.json'
import { plugins } from '../plugins/catalog'
import { ImagePlus, Download, MailOpen, PanelsTopLeft } from 'lucide'
import { btn, byId, el, icon, report } from '../studio/controls'
import type { HabitatView } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import type { TemplateStart } from './template-panel'
import type { Host } from './design-dialog'
const local = () =>
  location.protocol === 'http:' &&
  import.meta.env?.DEV &&
  ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
function option(id: string, items: Record<string, string>, selected: string) {
  const field = el('select')
  field.id = id
  for (const [key, title] of Object.entries(items)) field.add(new Option(String(title), key))
  field.value = selected
  return field
}
export function studioAsset(view: HabitatView) {
  const items = view.spec.widgets
  return view.spec.meta.id === workspace.world.id &&
    items?.length === 1 &&
    items[0].asset &&
    items[0].type === 'forge'
    ? items[0]
    : undefined
}
async function exportCurrent(view: HabitatView) {
  const item = studioAsset(view) ?? view.spec.widgets?.find((w) => w.type === 'photo-solid')
  if (!item) return
  let data: ArrayBuffer
  if (item.type === 'forge')
    data = await (
      await import('../../plugins/forge-sculta/export')
    ).exportForgeGLB((await import('../../plugins/forge-sculta/artifact')).schema.parse(item.config))
  else {
    const input = (await import('../../plugins/widget-photo-solid')).photoSolidSchema.parse(item.config)
    if (input.progress !== 3) throw Error('请先完成上色，再导出模型。')
    data = await (await import('../../plugins/widget-photo-solid/export')).exportPhotoGLB(input)
  }
  const a = el('a'),
    href = URL.createObjectURL(new Blob([data], { type: 'model/gltf-binary' }))
  a.href = href
  a.download = 'Forma-Design.glb'
  a.click()
  setTimeout(() => URL.revokeObjectURL(href), 15000)
}

export function designTools(host: Host) {
  const tools = byId('design-tools'),
    open = btn('design-open'),
    templates = btn('design-templates'),
    studio = btn('studio-brief'),
    glb = btn('design-glb')
  open.prepend(icon(ImagePlus, 17))
  glb.prepend(icon(Download, 16))
  const views = option(
    'design-view',
    { desk: '围桌', front: '正面', right: '侧面', back: '背面', top: '俯看' },
    'desk',
  )
  views.setAttribute('aria-label', '检视角度')
  views.onchange = () => host.frame(views.value)
  tools.append(views)
  let activeWorld: StudioSession | undefined
  templates.prepend(icon(PanelsTopLeft, 16))
  const deskIcon = icon(MailOpen, 17)
  studio.prepend(deskIcon)
  async function enterStudio(file?: File) {
    if (studio.hidden || tools.hidden || byId('sheet').hasAttribute('open')) return
    host.prepare()
    const owner = host.current(),
      revision = owner.revision
    try {
      const { openStudio } = await import('./design-studio')
      if (owner === host.current() && owner.status === 'idle' && owner.revision === revision)
        openStudio(host, !!local(), file)
    } catch (error) {
      report(error)
    }
  }
  studio.onclick = () => void enterStudio()
  for (const event of ['dragover', 'drop'])
    byId('room').addEventListener(event, (e) => {
      const drag = e as DragEvent
      if (studio.hidden || tools.hidden || !drag.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      if (event === 'drop' && drag.dataTransfer.files[0]) void enterStudio(drag.dataTransfer.files[0])
    })
  templates.onclick = () => void browse()
  async function browse(start: TemplateStart = {}) {
    const owner = host.current()
    const revision = owner.revision
    try {
      host.prepare()
      const { openTemplates } = await import('./template-panel')
      if (owner === host.current() && owner.status === 'idle' && revision === owner.revision)
        openTemplates(host, !!local(), start)
    } catch (e) {
      report(e)
    }
  }
  open.onclick = () => {
    const source = host.source()
    if (source && local()) {
      host.prepare()
      const owner = host.current(),
        revision = owner.revision
      void import('./design-dialog')
        .then(({ openBrief }) => {
          if (owner === host.current() && revision === owner.revision) openBrief(host, source)
        })
        .catch(report)
    }
  }
  let shown: HabitatView
  glb.onclick = async () => {
    if (glb.disabled) return
    glb.disabled = true
    try {
      await exportCurrent(shown)
    } catch (e) {
      report(e)
    } finally {
      glb.disabled = false
    }
  }
  function render(view: HabitatView, ready: boolean) {
    shown = view
    const matched = studioAsset(view)
    views.hidden = !matched
    byId('room').toggleAttribute('data-design-object', !!matched)
    if (!matched) activeWorld = undefined
    else if (ready && activeWorld !== host.current()) {
      activeWorld = host.current()
      views.value = 'desk'
      host.frame('desk')
    }
    const specimen = matched ?? view.spec.widgets?.find((w) => w.type === 'photo-solid')
    glb.hidden = !specimen
    open.hidden =
      !local() ||
      (!matched &&
        !view.spec.widgets?.some(
          (w) => plugins.widgets.get(w.type)?.assembly || plugins.widgets.get(w.type)?.programs?.length,
        )) ||
      !host.source()
    templates.hidden = !view.spec.widgets?.some((w) => w.type === 'assembly' && !w.shared && !w.asset)
    studio.hidden = templates.hidden
    const designed = view.spec.widgets?.some(
      (w) => w.type === 'assembly' && !!(w.config as { template?: object })?.template,
    )
    const caption = designed ? '设计搭档' : '设计委托'
    if (studio.lastChild?.textContent !== caption)
      studio.replaceChildren(deskIcon, document.createTextNode(caption))
    tools.hidden = !ready || (glb.hidden && open.hidden && templates.hidden)
  }
  return {
    render,
    change: (request: string, target: string) => browse({ mode: 'change', request, target }),
  }
}
