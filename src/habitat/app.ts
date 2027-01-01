import type { ActorSource, SplatOptions } from './splat-package'
import { CompanionStore } from './companion-store'
import { CompanionLibrary, libraryDatabase } from './companion-library'
import type { vrmExportSizes } from './portable-vrm'
import { hasMechanism } from '../composer/mechanics'
import {
  ArrowLeftRight,
  Play,
  Shirt,
  Library,
  SlidersHorizontal,
  Orbit,
  Plus,
  Box,
  Braces,
  Columns2,
  Download,
  Focus,
  Redo2,
  Table2,
  Undo2,
  Volume2,
  VolumeX,
  X,
  ScrollText,
  CloudRain,
  Sun,
  ChevronsUpDown,
} from 'lucide'
import { presetFor, studios, workshop, homeId } from './presets'
import { ensureCatalog, needsCatalog } from '../plugins/activation'
const preloadSimreadyIndex = async () => (await import('../assets-hub/simready')).preloadSimreadyIndex()
import { homeConfig } from '../../plugins/world-co-built-home/config'
import { MessageSquareText } from 'lucide'
// The portable builder inlines the CSS bundle of the first entry point.
import './habitat.css'
import { reconcileTargets } from '../world-capabilities/targets'
import { worldKey, memoryKey, publicHomeCharacter, retainHomeLook } from './home-profile'
import { atelierPanel } from './atelier'
import { designTools, studioAsset } from './design'
import { projectPanel } from './project-panel'
import {
  btn,
  button,
  byId,
  close,
  sheet,
  el,
  feedback,
  icon,
  message,
  report,
} from '../studio/controls'
import {
  editHabitat,
  dispatchWidget,
  triggerTransfer,
  changeTask,
  includeEntry,
  openHabitat,
  saveHabitat,
} from '../composer/habitat-session'
import {
  desk,
  measureOf,
  readHabitat,
  widgetOnly,
  widgetConfig,
  type HabitatView,
} from '../composer/habitat'
import { plugins, ensureAuthoringPlugins } from '../plugins/catalog'
import { widgetSurface } from './widget-surface'
import {
  habitatRecordings,
  readWorldResource,
  supportsFurnishing,
  actorResourcePaths,
  supportsWorldResource,
} from '../composer/world-resources'
import { createHabitatAudio } from '../spatial/habitat-audio'
import { defaultCamera } from '../spatial/camera-profile'
import { amountText } from './layout'
import { mountHabitat, type HabitatStage } from './stage'
import type { NavigationMode } from './navigation'
import { parseViewpoint } from './viewpoint'
import { outdoorControls, overlook } from './outdoor'
import type { Snapshot } from '../ecs/transfer'
import { installShapeDialog } from './shape-dialog'
import { SIMREADY_WIDGET } from '../assets-hub/uri'
import { parseWorldIR, type WorldIR, compileWidgetWorld } from '../world-ir/ir'
import { createInspector } from './inspector'
import type { PortalPair } from './portals'
import type { StudioSession } from '../composer/studio'
import { isCustomerViewer } from '../composer/customer-delivery'

const embedded = document.getElementById('portable')
// The original offline file identity is read before any resource replacement.
const portableFitting = embedded ? await import('./companion-panel') : undefined
const customerView = isCustomerViewer()
if (customerView) {
  document.body.classList.add('customer-view')
  const notice = el('span', '客户查看版', 'customer-view-label')
  notice.title = '可漫游和查看模型；此版本不支持编辑或导出。'
  document.querySelector('header .tools')?.prepend(notice)
}
function embeddedTemplate() {
  // Capture the trusted player before it acquires any user text or transient controls.
  const root = document.documentElement.cloneNode(true) as HTMLElement
  for (const id of [
    'portable',
    'forma-world-resources',
    'forma-splat-companion',
    'forma-remote-companion',
  ]) {
    const node = root.querySelector('#' + id)
    if (node) node.textContent = 'null'
  }
  // An old reference must not leave its network permission in a later export.
  root.querySelector('meta[name="forma-public-imports"]')?.remove()
  const policy = root.querySelector<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy"]')
  if (policy)
    policy.content = policy.content.replace(/connect-src blob: data:[^;]*/, 'connect-src blob: data:')
  root.querySelector('#close')!.replaceChildren()
  return '<!doctype html>\n' + root.outerHTML
}
// Restore the stock VRM before reading resources or caching a recipient's
// next export template. Never capture the fitting panel or the local library.
let portableVrm: File | undefined
if (embedded) {
  try {
    portableVrm = await (
      await import('./portable-vrm')
    ).recoverPortableVrm(document, '/plugins/actor-vrm/atelier.vrm')
  } catch (error) {
    byId('loading').textContent = '无法恢复离线伴侣。' + message(error)
    throw error
  }
}
const offline = embedded ? embeddedTemplate() : undefined
const shared = parseViewpoint(location.hash)
const meadow = shared || location.hash === '#golden-meadow'
const route = !embedded ? presetFor(location.hash) : undefined
const presets = async () => (await import('./classics')).classics()
const examples = route ? [] : await presets()
const tabs = ['domain', 'example', 'sprint', 'cafe']
const entry =
  !embedded && plugins.widgets.get(location.hash.slice(1))?.editor ? location.hash.slice(1) : undefined
const example =
  entry && examples.find((s) => 'widgets' in s && s.widgets?.some((w) => w.type === entry))
type Opened = ReturnType<typeof openHabitat>
type WorldTab = Opened & { firstSkin: string; defaultSkin: string }
function tab(opened: Opened): WorldTab {
  return {
    ...opened,
    firstSkin: opened.skin,
    defaultSkin: readHabitat(opened.session.current).spec.meta.skin,
  }
}
async function initialWorld(): Promise<Opened> {
  if (embedded) {
    await ensureAuthoringPlugins()
    const source = embedded.textContent ?? 'null'
    if (source.includes('asset://nvidia-simready/')) await preloadSimreadyIndex()
    return openHabitat(JSON.parse(source))
  }
  if (!route) {
    await ensureAuthoringPlugins()
    return openHabitat(example || examples[0])
  }
  const preset = (await route.load()).default
  if (JSON.stringify(preset).includes('asset://nvidia-simready/')) await preloadSimreadyIndex()
  // An authored project with imported assets or a physics scene may need
  // additional registered ports before the first validation.
  if ('physics' in preset || preset.objects.some((o) => o.kind !== 'widget'))
    await ensureAuthoringPlugins()
  const input = parseWorldIR(preset)
  if (meadow) {
    input.world.id = 'golden-meadow'
    input.world.title = '黄金草坡'
    input.world.camera = 'cinema'
    for (const task of input.domain.tasks) delete task.risk
  }
  let restored: Opened | undefined
  if (input.world.id === homeId) {
    try {
      const saved = localStorage.getItem(worldKey)
      if (saved) {
        await ensureCatalog()
        if (saved.includes('asset://nvidia-simready/')) await preloadSimreadyIndex()
        restored = (await import('./home-save')).reopenHome()
      }
    } catch (e) {
      feedback('未能读取上次的房间。' + message(e), true)
    }
  }
  let opened = restored
  if (!opened) {
    const published = compileWidgetWorld(input)
    if (published) opened = openHabitat(published)
    else {
      const { assembleAssets } = await import('../world-ir/compiler')
      opened = openHabitat((await assembleAssets(input)).spec)
    }
  }
  return { ...opened, worldIR: opened.worldIR ?? input }
}
const initial = await initialWorld().catch((error) => {
  byId('loading').textContent = '无法打开世界。' + message(error)
  throw error
})
const initialMeta = readHabitat(initial.session.current).spec.meta
const slot = examples.findIndex((e) => e.meta.id === initialMeta.id)
let worlds: WorldTab[] = examples.map((v, i) => tab(i === slot ? initial : openHabitat(v)))
if (slot < 0) worlds.push(tab(initial))
if (customerView) for (const candidate of worlds) candidate.session.lockForViewing()
let domain = slot < 0 ? worlds.length - 1 : slot
async function includeExamples() {
  if (examples.length) return
  const extra = await presets()
  if (examples.length) return
  const added = extra.map((v) => tab(openHabitat(v)))
  examples.push(...extra)
  worlds.unshift(...added)
  domain += added.length
}
let future: PortalPair | undefined
const world = () => worlds[domain]
const current = () => future?.session ?? world().session
function skinInView() {
  const id = view.spec.meta.skin !== world().defaultSkin ? view.spec.meta.skin : world().skin
  return plugins.worlds.get(id)?.id ?? plugins.worlds.list()[0].id
}
function nextWorld() {
  const first = world().firstSkin
  const choices = plugins.worlds
    .list()
    .filter((w) => !embedded || supportsFurnishing(w.id))
    .sort((a, b) => Number(b.id === first) - Number(a.id === first))
  return (
    choices[(choices.findIndex((w) => w.id === skinInView()) + 1) % choices.length] ??
    plugins.worlds.get(skinInView())!
  )
}
const audio = createHabitatAudio({
  async recordings() {
    const [rain, birds, wind] = await Promise.all([
      readWorldResource(habitatRecordings.rain),
      readWorldResource(habitatRecordings.birds),
      readWorldResource(habitatRecordings.wind),
    ])
    return { rain, birds, wind }
  },
})
let stage: HabitatStage | undefined,
  mode: 'space' | 'table' = 'space',
  sound = false
let view: HabitatView, integrity: number | undefined
const canvas = byId<HTMLCanvasElement>('scene')
const outdoors = outdoorControls(
  () => stage,
  (id) => {
    if (current().status !== 'idle' || future || !plugins.lenses.get(id)) return
    editHabitat(current(), (d) => {
      d.meta.camera = id
    })
    refresh()
  },
)
// Optional tools own no startup state. Keep one instance per player and
// install them before the originating action is replayed.
type Workbench = typeof import('./editing-tools')
let editors: Workbench | undefined
let table: ReturnType<Workbench['createTable']> | undefined
let inventory: ReturnType<Workbench['pluginPanel']> | undefined
let mechanics: ReturnType<Workbench['physicsPanel']> | undefined
let partTools: ReturnType<Workbench['partPanel']> | undefined
const parts = {
  active: () => partTools?.active() ?? false,
  exit: () => partTools?.exit(),
  remember: (id: string) => partTools?.remember(id),
  pick: (id: string, part: string) => partTools?.pick(id, part),
}
async function prepareEditing() {
  if (editors) return
  const [loaded] = await Promise.all([
    import('./editing-tools'),
    ensureAuthoringPlugins(),
    mountFitting(),
  ])
  if (editors || ended) return
  table = loaded.createTable(current, refresh)
  inventory = makeInventory(loaded.pluginPanel)
  partTools = makeParts(loaded.partPanel)
  mechanics = loaded.physicsPanel(current, () => stage, refresh)
  law = loaded.createLawDialog(refresh)
  tour = makeTour(loaded.installTour)
  editors = loaded
}
function editing() {
  if (!editors) throw Error('编辑工具还未就绪')
  return editors
}

let serving: { label: HTMLElement; settled: string; pane?: number } | undefined
function presentTransfer(animation: Snapshot, pane?: number) {
  if (mode !== 'space') return
  stage?.play(animation, pane)
  const actor = animation.find((row) => row.motion)
  if (!actor?.motion || !stage?.interactionBusy(pane)) return
  const label = document.querySelector<HTMLElement>('#numbers [data-transfer="' + actor.id + '"]')
  if (!label) return
  const target = view.spec.widgets?.find((w) => w.id === actor.motion!.target.split('/')[0])
  serving = { label, settled: label.textContent ?? '', pane }
  label.textContent =
    (actor.transfer?.mode === 'pour' ? '正在倾倒' : '正在传递') +
    (target?.title ? '　' + target.title : '')
}
const board = projectPanel(current, () => stage, refresh, presentTransfer)
const atelier = atelierPanel(current, () => stage, refresh)
const makeParts = (partPanel: Workbench['partPanel']) =>
  partPanel(
    current,
    () => stage,
    refresh,
    (angle) => {
      if (view.projects && board.selected()) stage?.focusProject(board.selected())
      else stage?.orbit(...angle)
    },
  )
function widgetAction(id: string, action: string, pane?: number) {
  const session = pane === undefined ? current() : future?.fork.branches[pane]?.session
  if (!session || session.status !== 'idle') return false
  if (customerView && action !== 'inspect' && !action.startsWith('part/')) return false
  try {
    const shown = pane === undefined ? view : future?.views[pane]
    if (pane === undefined && action === 'inspect') {
      const item = shown?.spec.widgets?.find((w) => w.id === id && w.type === SIMREADY_WIDGET)
      if (item) {
        const extent = item.size ? Math.max(...item.size) : 0.4
        stage?.frameWidget(id, Math.min(8, 0.98 / extent))
        return true
      }
    }
    if (pane === undefined && id === 'home_console' && action === 'play')
      return roomTools?.home.launch() ?? false
    if (pane === undefined && id === 'window_hook' && action === 'find')
      return roomTools?.home.pickKeepsake() ?? false
    if (pane === undefined) parts.remember(id)
    if (action.startsWith('part/')) {
      if (pane !== undefined) return false
      if (atelier.pick(id, decodeURIComponent(action.slice(5)))) return true
      const handled = mechanics?.pick(id, decodeURIComponent(action.slice(5)))
      if (handled !== undefined) return handled
      action = 'turn'
    }
    if (shown?.projects) {
      if (shown.spec.board?.signal === id || shown.projects.some((p) => p.id === id)) {
        const project = shown.projects.find((p) => p.id === id)
        if (future) {
          const task = project?.next ?? project?.items[0] ?? shown.projects.flatMap((p) => p.atRisk)[0]
          if (task) selectPortal(pane ?? future.index, 'task/' + task.id)
        } else if (project) board.focus(id)
        else board.signal(shown)
        return true
      }
    }
    if (shown?.spec.ecs?.some((row) => row.id === id && row.transfer)) {
      if (stage?.interactionBusy(pane)) return false
      const selected = shown.projects && !future ? board.selected() : undefined
      const animation = triggerTransfer(session, id, selected)
      if (!animation) {
        feedback(
          selected
            ? '这个项目没有待办任务。'
            : shown.projects
              ? '所有任务都已完成。'
              : '所有容器都已装满。',
          false,
          2400,
        )
        return false
      }
      refresh()
      presentTransfer(animation, pane)
      if (pane === undefined && shown.projects) board.follow(view, String(session.revision))
    } else {
      dispatchWidget(session, id, action)
      refresh()
    }
    return true
  } catch (error) {
    report(error)
    return false
  }
}
const widgetPanel = widgetSurface({ panel: byId('widget-panel') }, widgetAction)
// One validated live source per actor type and world. The browser library
// keeps a separate metadata list and never enters a Studio snapshot.
const library = new CompanionLibrary()
const actorFiles = new WeakMap<StudioSession, Map<string, ActorSource>>()
function rememberFile(session: StudioSession, asset: ActorSource) {
  if (library.key(asset) && !library.get(asset)) return
  const files = actorFiles.get(session) ?? new Map<string, ActorSource>()
  files.set(asset.id, asset)
  actorFiles.set(session, files)
}
// Only a compilation changes the source. Bookmark both ends with the
// Studio timeline identities restored by undo/redo, even if world ids match.
type Creation = { worldIR?: WorldIR; skin: string; actor?: ActorSource }
const creations = new WeakMap<object, Creation>()
function sourceForView() {
  const { worldIR } = world()
  return worldIR && (worldIR.world.id ?? 'forma-world') === view.spec.meta.id ? worldIR : undefined
}
function currentSource() {
  const source = sourceForView()
  if (!source) return
  const ir = editing().liveWorldIR(source, view.spec, skinInView())
  if (isHome()) ir.world.character = publicHomeCharacter(ir.world.character)
  return ir
}
// Saved automations and book listeners mount before the first edit. A scene
// with only assembly controls can wait for the user to open the conversation.
type RoomTools = ReturnType<typeof import('./room-tools').roomTools>
let roomTools: RoomTools | undefined, mounting: Promise<void> | undefined
let starter: HTMLButtonElement | undefined
let ended = false
function loadRoomTools() {
  if (roomTools) return Promise.resolve()
  return (mounting ??= Promise.all([
    import('./room-tools'),
    ensureCatalog(['affordances:wasm-local', 'models:openai-compat']),
  ])
    .then(([{ roomTools: mount }]) => {
      if (ended) return
      starter?.remove()
      starter = undefined
      roomTools = mount({
        current,
        stage: () => stage,
        refresh,
        source: sourceForView,
        reviseDesign: design.change,
        useRoomTools: (request) => void useRoomApps(request),
        portable: !!embedded,
      })
    })
    .finally(() => {
      mounting = undefined
    }))
}
function renderRoomTools(visible: boolean, worldVisible: boolean) {
  if (roomTools) {
    roomTools.home.render(view, visible, worldVisible)
    roomTools.capabilities.render(view)
    return
  }
  const widgets = view.spec.widgets ?? []
  if (
    visible ||
    view.spec.automation ||
    widgets.some((w) => plugins.widgets.get(w.type)?.programs?.length)
  ) {
    void loadRoomTools()
      .then(() => {
        if (!ended) refresh()
      })
      .catch(report)
  }
  if (worldVisible && widgets.some((w) => plugins.widgets.get(w.type)?.assembly)) {
    if (!starter) {
      const b = button(
        '对话',
        () => {
          const owner = current(),
            revision = owner.revision
          b.disabled = true
          void loadRoomTools()
            .then(() => {
              if (ended) return
              refresh()
              if (owner === current() && revision === owner.revision) btn('intent-open').click()
            })
            .catch((e) => {
              b.disabled = false
              report(e)
            })
        },
        MessageSquareText,
      )
      b.id = 'intent-open'
      b.setAttribute('aria-expanded', 'false')
      byId('atelier').querySelector('.atelier-bar')!.append(b)
      starter = b
    }
    starter.hidden = false
    starter.disabled = !stage || current().status !== 'idle'
  } else if (starter) starter.hidden = true
}
const designHost: import('./design-dialog').Host = {
  light: (minutes) => stage?.outdoor(minutes === undefined ? undefined : { minutes })?.minutes,
  async studioAction(action) {
    if (customerView || current().status !== 'idle' || future) return
    if (action === 'glb') return atelier.downloadModel()
    if (action === 'viewer' || action === 'author')
      return exportApp(true, action === 'viewer', false, false, false, action === 'viewer')
    if (action === 'enter') return atelier.enterOrLeave()
    if (action === 'day' || action === 'night')
      return atelier.shot(action === 'night' ? 'night' : 'desk')
    const owner = current(),
      revision = owner.revision
    await loadRoomTools()
    if (current() === owner && owner.revision === revision) {
      refresh()
      btn('intent-open').click()
    }
  },
  workTask: (task, surface) => stage?.workTask(task, surface),
  current,
  source: currentSource,
  refresh,
  frame(preset) {
    const narrow = canvas.clientWidth < 750
    const overview = preset === 'desk'
    const assembly = view.spec.widgets?.find((w) => plugins.widgets.get(w.type)?.assembly)
    if (assembly) {
      // Fit the assembled object's published world-space bounds. Reserve the
      // side of the canvas covered by the review sheet, including on phones.
      const model = plugins.widgets
        .get(assembly.type)
        ?.describe?.(widgetConfig(assembly, view.spec.widgets))
      if (model?.bounds) {
        const [width, height, depth] = model.bounds
        // Frame the working side of the table. The camera's right axis must
        // separate a guide behind the model from the centre of the facade.
        const side = view.spec.character.pose?.x ?? desk.x
        const yaw =
          preset === 'right'
            ? Math.PI / 2
            : preset === 'back'
              ? Math.PI
              : overview
                ? side < desk.x + model.position[0]
                  ? -0.42
                  : 0.42
                : 0
        const pitch = preset === 'top' ? 1.43 : overview ? 0.2 : 0.055
        const radius = Math.max(1, Math.hypot(width, depth) * 0.64, height * 1.1)
        const reviewing = !!document.querySelector('#sheet[open] .design-study')
        const shift = reviewing && !narrow ? radius * 0.38 : 0
        stage?.frameAt(
          [
            desk.x + model.position[0] + Math.cos(yaw) * shift,
            desk.top + height * 0.49,
            desk.z + model.position[1] - Math.sin(yaw) * shift,
          ],
          yaw,
          pitch,
          Math.max(0.67, Math.min(1.6, (reviewing ? (narrow ? 1 : 1.14) : 1.09) / radius)),
        )
        return
      }
    }
    const yaw = preset === 'right' ? Math.PI / 2 : preset === 'back' ? Math.PI : overview ? 0.22 : 0
    stage?.frameAt(
      [desk.x - (overview && !narrow ? 0.09 : 0), desk.top + (overview ? 0.33 : 0.25), desk.z],
      yaw,
      preset === 'top' ? 1.47 : overview ? 0.23 : 0.09,
      overview ? (narrow ? 1.93 : 1.72) : narrow ? 2.48 : 2.75,
    )
  },
  prepare() {
    atelier.close()
    atelier.pause()
    companion.close()
  },
  adopt(owner, approval, result, previous) {
    if (owner !== current() || future || owner.approval !== approval) throw Error('该提案已失效。')
    const actor = activeFile()
    const before = owner.clockIdentity
    const skin = world().skin
    owner.adopt(approval)
    creations.set(before, { worldIR: previous, skin, actor })
    creations.set(owner.clockIdentity, { worldIR: result.ir, skin: result.spec.meta.skin, actor })
    world().worldIR = result.ir
    world().skin = result.spec.meta.skin
    integrity = undefined
    byId('integrity').textContent = ''
    refresh()
  },
}
const design = designTools(designHost)
type StudioApps = ReturnType<typeof import('../studio-apps/panel').studioApps>
let studioApps: StudioApps | undefined
let studioOpening = false
const appsOpen = document.createElement('button')
appsOpen.id = 'room-apps-open'
appsOpen.type = 'button'
appsOpen.textContent = '房间应用'
appsOpen.hidden = true
appsOpen.setAttribute('aria-expanded', 'false')
byId('design-tools').insertBefore(appsOpen, byId('design-view'))
// Private resources live only on this origin's developer service. The portable player has no bridge.
if (
  import.meta.env?.DEV === true &&
  !embedded &&
  !customerView &&
  ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
) {
  const open = document.createElement('button')
  open.id = 'compute-open'
  open.type = 'button'
  open.title = 'AI 与算力'
  open.setAttribute('aria-label', open.title)
  open.setAttribute('aria-haspopup', 'dialog')
  const label = document.createElement('span')
  label.textContent = open.title
  open.append(icon(SlidersHorizontal), label)
  byId('assets-open').before(open)
  const show = async (draft?: import('../compute/panel').Draft) => {
    const { openCompute } = await import('../compute/panel')
    await openCompute(
      {
        capture: () => {
          const session = current(),
            revision = session.revision
          return async (loaded, signal) => {
            const { placeAsset } = await import('../assets-hub/objects')
            signal.throwIfAborted()
            if (
              current() !== session ||
              future ||
              !stage ||
              session.status !== 'idle' ||
              session.revision !== revision
            )
              return false
            editHabitat(session, (d) => {
              placeAsset(d, loaded)
            })
            refresh()
            return true
          }
        },
      },
      draft,
    )
  }
  open.onclick = () => void show().catch(report)
  window.addEventListener(
    'forma-compute-open',
    (event) => void show((event as CustomEvent).detail).catch(report),
  )
  // This is local discovery only. No cloud probe runs until invoked by the user.
  void import('../compute/client').then((m) => m.settings()).catch(() => {})
}
async function useRoomApps(request?: string, mirror?: boolean) {
  if (!stage || future || customerView || studioOpening) return
  if (studioApps) return studioApps.show(request, mirror)
  const session = current()
  if (session.status !== 'idle') return
  studioOpening = true
  try {
    const [{ studioApps: mount }] = await Promise.all([
      import('../studio-apps/panel'),
      prepareEditing(),
    ])
    if (session !== current() || session.status !== 'idle' || ended || !stage) return
    designHost.prepare()
    studioApps = mount(designHost, stage, appsOpen, useActor, () => {
      studioApps = undefined
    })
    await studioApps.show(request, mirror)
  } catch (e) {
    report(e)
  } finally {
    studioOpening = false
  }
}
appsOpen.onclick = () => (studioApps?.visible() ? studioApps.hide() : void useRoomApps())
appsOpen.addEventListener('mirror', () => void useRoomApps('', true))
async function buildWorld() {
  const { openWorldPanel } = await import('../world-ir/panel')
  const owner = current()
  const ir = currentSource()
  openWorldPanel(current, ir, (result, revise) => {
    const replace = revise && !!ir
    const session = replace ? owner : owner.fork()
    const before = session.clockIdentity
    const previous = { worldIR: ir, skin: skinInView(), actor: activeFile() }
    const next = replace && isHome() ? retainHomeLook(view.spec, result.spec) : result.spec
    if (replace) reconcileTargets(view.spec, next)
    editing().applyWorld(session, next)
    const { skin } = next.meta
    const actor = previous.actor?.id === next.character.actor ? previous.actor : undefined
    creations.set(before, previous)
    creations.set(session.clockIdentity, { worldIR: result.ir, skin, actor })
    if (actor) rememberFile(session, actor)
    else actorFiles.delete(session)
    if (inspector.open()) btn('hide').click()
    if (!replace) domain = worlds.length
    worlds[domain] = { session, worldIR: result.ir, skin, firstSkin: skin, defaultSkin: skin }
    mode = 'space'
    integrity = undefined
    byId('integrity').textContent = ''
    stage?.home()
    refresh()
    if (homeConfig(result.spec)) roomTools?.home.reframe()
    else if (result.spec.widgets?.some(hasMechanism)) focusMechanics()
    else if (result.spec.board) board.focus()
    else if (result.spec.ecs?.length) stage?.orbit(0, 0.46, 2.1)
  })
}
function stepHistory(step: 'undo' | 'redo') {
  const session = current()
  if (!session[step]()) return
  const interrupted = stage?.manipulating()
  stage?.interrupt()
  const tasks = view.spec.tasks
  const priorActor = activeFile()
  const checkpoint = creations.get(session.clockIdentity)
  if (checkpoint) {
    if (checkpoint.actor) rememberFile(session, checkpoint.actor)
    else actorFiles.delete(session)
    world().worldIR = checkpoint.worldIR
    world().skin = checkpoint.skin
    world().defaultSkin = readHabitat(session.current).spec.meta.skin
  }
  refresh()
  if (!future && priorActor !== activeFile()) library.select(activeFile())
  if (!interrupted && view.projects && JSON.stringify(tasks) !== JSON.stringify(view.spec.tasks))
    stage?.syncPresence(view)
}
let choosing: AbortController | undefined
function activeFile() {
  return actorFiles.get(world().session)?.get(view.spec.character.actor ?? 'lin')
}
// Public and customer exports share only the actor's stock resource.
function shareableActor() {
  const selected = activeFile()
  return isHome() || selected?.private ? undefined : selected
}
function setActor(session: StudioSession, id: string) {
  if (id === (readHabitat(session.current).spec.character.actor ?? 'lin')) return false
  editHabitat(session, (s) => {
    if (id === 'lin') delete s.character.actor
    else s.character.actor = id
  })
  return true
}

type Choice =
  | { kind: 'plugin'; id: string; file?: File | null; options?: SplatOptions }
  | { kind: 'saved'; key: string; progress: (text: string) => void }
  | { kind: 'batch'; files: File[]; high?: boolean }

async function chooseActor(choice: Choice, parent?: AbortSignal) {
  choosing?.abort()
  const request = (choosing = new AbortController())
  const session = current(),
    rev = session.revision
  const active = parent ? AbortSignal.any([request.signal, parent]) : request.signal
  let entries: { source: ActorSource; grip?: boolean }[] = []
  try {
    active.throwIfAborted()
    if (choice.kind === 'saved') {
      const record = await library.read(choice.key)
      const source = await (
        await import('./companion-source')
      ).prepareSaved(record, active, choice.progress)
      if (!library.items.has(choice.key)) return
      entries = [{ source }]
    } else if (choice.kind === 'batch') {
      entries = await (
        await import('./companion-source')
      ).prepareBatch(choice.files, active, choice.high)
    } else if (choice.file) {
      entries = [
        {
          source: await (
            await import('./companion-source')
          ).prepareActor(choice.id, choice.file, active, choice.options),
        },
      ]
    }
  } catch (error) {
    if (active.aborted) return
    throw error
  }
  const next = entries.at(-1)?.source
  const id = choice.kind === 'plugin' ? choice.id : next?.id
  if (
    !id ||
    active.aborted ||
    current() !== session ||
    rev !== session.revision ||
    session.status !== 'idle' ||
    future ||
    !plugins.actors.get(id)
  )
    return
  setActor(session, id)
  if (next) {
    if (choice.kind === 'saved' && !next.remote) library.bind(next, choice.key)
    else for (const entry of entries) library.add(entry.source, entry.grip)
    rememberFile(session, next)
  } else if (choice.kind === 'plugin' && choice.file === null) actorFiles.get(session)?.delete(id)
  library.select(actorFiles.get(session)?.get(id))
  mode = 'space'
  refresh()
}

function useActor(id: string, file?: File | null, options?: SplatOptions) {
  if (embedded && !file && !actorResourcePaths(id).every(supportsWorldResource))
    return Promise.reject(Error('此离线文件未包含所选角色。'))
  return chooseActor({ kind: 'plugin', id, file, options }, options?.signal)
}
function chooseSaved(key: string, signal: AbortSignal, progress: (s: string) => void) {
  return chooseActor({ kind: 'saved', key, progress }, signal)
}
function importCompanions(files: File[], signal: AbortSignal, high?: boolean) {
  return chooseActor({ kind: 'batch', files, high }, signal)
}

async function removeSaved(key: string) {
  choosing?.abort()
  await library.remove(key)
  const selected = library.key(activeFile()) === key
  for (const tab of worlds) {
    const files = actorFiles.get(tab.session)
    if (files) for (const [id, source] of files) if (library.key(source) === key) files.delete(id)
  }
  if (selected) {
    refresh()
    feedback('已从本机伴侣库移除，已恢复内置形象。')
  }
}

type Fitting = typeof import('./companion-panel')
const createFitting = (companionPanel: Fitting['companionPanel']) =>
  companionPanel(
    current,
    () => stage,
    refresh,
    useActor,
    () => choosing?.abort(),
    { library, choose: chooseSaved, remove: removeSaved, importFiles: importCompanions },
  )
let fitting = portableFitting && createFitting(portableFitting.companionPanel)
async function mountFitting() {
  if (fitting || customerView) return
  const { companionPanel } = await import('./companion-panel')
  if (!ended) fitting ??= createFitting(companionPanel)
}
const companion = {
  close: () => fitting?.close(),
  showPedestal: () => fitting?.showPedestal(),
  render(v: HabitatView, enabled: boolean, file?: ActorSource) {
    if (fitting) return fitting.render(v, enabled, file)
    const launch = btn('companion')
    if (!launch.querySelector('svg')) launch.prepend(icon(Shirt))
    launch.title = '伴侣外观'
    launch.disabled = !enabled || !stage
  },
}
const makeInventory = (pluginPanel: Workbench['pluginPanel']) =>
  pluginPanel(
    refresh,
    changeSkin,
    (id) => {
      editHabitat(current(), (d) => {
        d.meta.camera = id
      })
      refresh()
    },
    (type) => {
      editHabitat(current(), (d) => {
        const widgets = (d.widgets ??= [])
        let i = 1
        while (widgets.some((w) => w.id === 'widget' + i)) i++
        widgets.push({ type, id: 'widget' + i })
      })
      refresh()
    },
    useActor,
    (yaw, elevation, zoom) => {
      if (mode !== 'space') showMode('space')
      stage?.orbit(yaw, elevation, zoom)
    },
    current,
    (id) => {
      if (mode !== 'space') showMode('space')
      stage?.frameWidget(id)
    },
  )
const inspector = createInspector(current, refresh, () => stage?.metrics())
let law: ReturnType<Workbench['createLawDialog']> | undefined
let tour: ReturnType<Workbench['installTour']> | undefined
type ReturnPoint = {
  worlds: typeof worlds
  domain: number
  mode: 'space' | 'table'
  sound: boolean
  angle: ReturnType<HabitatStage['angle']>
  integrity?: number
  note: string
}
let returnPoint: ReturnPoint | undefined
function dismissSheet() {
  if (!byId<HTMLDialogElement>('sheet').open) return
  if (current().status !== 'idle') current().cancel()
  close()
  refresh()
}
function clearDemo() {
  dismissSheet()
  if (inspector.open()) btn('hide').click()
  stage!.stopDirection()
  future?.fork.close()
  future = undefined
  stage!.finishSplit()
  hover()
  feedback('', false, 0)
}
const makeTour = (installTour: Workbench['installTour']) =>
  installTour({
    stage: () => stage!,
    drop,
    select: selectPortal,
    law: () => law?.open(current(), true),
    dismiss: dismissSheet,
    begin() {
      // Keep the user's StudioSessions (including redo history) alive. Even a
      // custom file or an already edited Sprint must replay the same example.
      returnPoint ??= {
        worlds,
        domain,
        mode,
        sound,
        angle: stage!.angle(),
        integrity,
        note: byId('integrity').textContent ?? '',
      }
      clearDemo()
      worlds = examples.map((v) => {
        const opened = openHabitat(v)
        return { ...opened, firstSkin: opened.skin, defaultSkin: opened.skin }
      })
      domain = 0
      integrity = undefined
      byId('integrity').textContent = ''
      mode = 'table'
      refresh()
      byId('ledger').scrollTop = 0
      if (!sound) void toggleAudio().catch(report)
    },
    restore() {
      if (!returnPoint) return
      clearDemo()
      const point = returnPoint
      returnPoint = undefined
      worlds = point.worlds
      domain = point.domain
      mode = point.mode
      integrity = point.integrity
      byId('integrity').textContent = point.note
      if (sound !== point.sound) void toggleAudio().catch(report)
      refresh()
      stage!.orbit(...point.angle)
    },
  })

function on(id: string, run: () => unknown) {
  btn(id).onclick = () => {
    hover()
    try {
      const result = run()
      if (result instanceof Promise) result.catch(report)
    } catch (e) {
      report(e)
    }
  }
}
function audioScene() {
  const { rain, birds, wind } = view.environment,
    mix = plugins.worlds.get(skinInView())?.audio
  audio.set(
    {
      enabled: sound,
      skin: skinInView(),
      rain,
      birds,
      wind: wind || mix?.air || 0,
    },
    mix ?? { rain: 0, birds: 0, wind: 0 },
  )
  btn('audio').setAttribute('aria-pressed', String(sound))
  btn('audio').replaceChildren(icon(sound ? Volume2 : VolumeX))
  btn('audio').title = sound ? '关闭空间音频' : '开启空间音频'
}
let audioIntent = 0
async function toggleAudio() {
  const intent = ++audioIntent
  sound = !sound
  audioScene()
  if (sound) {
    try {
      await audio.unlock()
    } catch (e) {
      if (intent !== audioIntent) return
      sound = false
      audioScene()
      throw e
    }
  }
}
function renderFutures() {
  byId('normal').hidden = !!future
  byId('portal-help').querySelector('span')!.textContent = view.projects
    ? '调配资源可完成风险任务。选一项跨门迁入，组合两份排期。'
    : '拖动空白处联动环视，拖动物件跨门'
  byId('portal-help').hidden = btn('portal-home').hidden = !future
  byId('portal-ui').hidden = byId('futures').hidden = !future
  future?.render()
}
function selectPortal(index: number, key?: string) {
  if (!future || (future.index === index && key === undefined)) return
  if (key) future.key = key
  future.index = index
  refresh()
}
function transfer(from: number, key: string) {
  if (!future || !future.transfer(from, key)) {
    feedback('两侧已经一致，先在一扇门内改变物件。', false, 1800)
    return false
  }
  audio.impact(from ? -0.6 : 0.6)
  refresh()
  return true
}
function leavePortals(index?: number) {
  if (!future) return
  if (index === undefined) future.fork.close()
  else future.fork.commit(index)
  future = undefined
  refresh(index)
}
function renderView(adopted?: number) {
  hover()
  const space = mode === 'space'
  btn('table').setAttribute('aria-pressed', String(!space))
  btn('space').setAttribute('aria-pressed', String(space))
  byId('ledger').hidden = space
  byId('room').hidden = !space
  btn('toggle-view').hidden = !space
  editors?.showSimreadyCredits(byId('simready-credit'), view.spec, (id) => widgetAction(id, 'inspect'))
  partTools?.render(view, space && !future)
  board.render(view, space && !future)
  if (space) {
    widgetPanel.clear()
    stage?.show(
      view,
      skinInView(),
      future && { views: future.views, active: future.index },
      adopted,
      activeFile(),
    )
  } else {
    stage?.suspendWidgets()
    if (view.projects) widgetPanel.clear()
    else widgetPanel.sync(view, current())
    table?.(view)
  }
  mechanics?.render(view, space && !future && !parts.active())
  if (!customerView)
    design.render(view, !!stage && space && !future && !parts.active() && current().status === 'idle')
  appsOpen.hidden =
    customerView || !view.spec.widgets?.some((w) => w.type === 'assembly' && !w.shared && !w.asset)
  if (studioApps) {
    if (!space || future || appsOpen.hidden || current() !== studioApps.session) studioApps.dispose()
    else studioApps.refresh()
  }
  atelier.render(
    view,
    space &&
      !future &&
      !parts.active() &&
      (current().status === 'idle' || byId('room').hasAttribute('data-planning')),
    skinInView(),
  )
  outdoors.sync(
    view.spec.meta.camera ?? defaultCamera,
    inspector.open() && space,
    current().status === 'idle' && !future,
  )
}
let shownSession: StudioSession | undefined
function partnerLine(fallback: string) {
  const cue = stage?.cueLine()
  if (cue || customerView || !view?.spec.widgets) return cue ?? fallback
  const subject = view.spec.widgets.find((w) => w.type === 'assembly' && !w.shared && !w.asset)
  if (!subject || byId('room').hasAttribute('data-planning')) return fallback
  if (stage?.visitingInterior()) return '沿入口走进去，拖动查看采光和陈设。看好后，退出室内就能交付。'
  const data = subject.config as {
    template?: object
    design?: { steps?: { title: string }[]; enterable?: boolean }
    progress?: number
  }
  if (!data?.design?.steps) return fallback
  if (data.progress && data.progress < data.design.steps.length)
    return '正在搭建' + data.design.steps[data.progress - 1].title + '，随时可以叫停。'
  if (data.template)
    return data.design.enterable
      ? '我们可以进屋检查采光，或打开「设计搭档」改稿、交付。'
      : '想改哪里？打开「设计搭档」，可以换材质、调整结构或交付。'
  return '打开「设计委托」一起看图。也可以直接把参考图拖到桌上。'
}
function refresh(adopted?: number) {
  // Replacing the panel also ends any file choice owned by its previous
  // inputs. Returning to the same session and revision cannot revive it.
  choosing?.abort()
  choosing = undefined
  const session = current(),
    ready = session.status === 'idle' && !roomTools?.home.composing
  const previous = shownSession === session ? view : undefined
  if (!previous || future) {
    companion.close()
    stage?.interrupt()
  }
  shownSession = session
  view = readHabitat(session.shown)
  const { spec, guide, line, facts, environment } = view
  // Only an explicit change of the declaration's default replaces a live skin choice.
  if (ready && spec.meta.skin !== world().defaultSkin) {
    world().defaultSkin = spec.meta.skin
    world().skin = spec.meta.skin
  }
  const skin = skinInView()
  const name = plugins.worlds.get(skin)!.title
  const lens =
    plugins.lenses.get(spec.meta.camera ?? defaultCamera) ?? plugins.lenses.get(defaultCamera)!
  const camera = lens.id
  const available = !stage || stage.opticsAvailable
  btn('camera').disabled = !ready || !available || !!future
  for (const id of viewpoints) btn(id).disabled = !stage || !ready || !!future
  btn('camera').textContent = available ? lens.title : '标准 3D'
  btn('camera').title = available
    ? camera === 'clean'
      ? '切换到实拍镜头'
      : '切换到标准 3D'
    : '当前设备不支持浮点镜头，使用标准 3D'
  btn('camera').setAttribute('aria-pressed', String(available && camera !== 'clean'))
  document.title = spec.meta.title + ' · Forma'
  btn('choose-domain').querySelector('span')!.textContent = spec.meta.title
  btn('world-open').lastChild!.textContent = sourceForView() || embedded ? '改造世界' : '一句话建世界'
  btn('choose-domain').title = spec.meta.title + '，选择领域'
  for (const [index, id] of tabs.entries()) {
    const tab = btn(id)
    tab.disabled = !ready || !!future
    tab.setAttribute('aria-pressed', String(!!examples.length && index === domain))
    if (examples[index]) tab.title = examples[index].meta.title
    if (embedded && !tabAvailable(worlds[index])) tab.disabled = true
  }
  if (domain === 1 && examples.length) btn('example').title = '返回' + examples[0].meta.title
  btn('world-open').disabled = btn('shape-open').disabled = btn('shape').disabled = !ready || !!future
  for (const jump of document.querySelectorAll<HTMLButtonElement>('[data-topic]')) {
    const target = btn(jump.dataset.topic!)
    jump.hidden = target.getAttribute('aria-pressed') === 'true'
    jump.disabled = target.disabled
  }
  btn('mechanics-open').hidden = !!embedded || spec.meta.id === workshop.id
  btn('mechanics-open').disabled = !ready || !!future || !!loadingWorkshop
  btn('undo').disabled = !ready || !session.canUndo
  btn('redo').disabled = !ready || !session.canRedo
  for (const id of ['choose-domain', 'law', 'compare', 'export', 'assets-open'])
    btn(id).disabled = !ready || !!future
  btn('inspect').disabled = !!future || !!roomTools?.home.composing
  btn('tour').disabled =
    !stage ||
    !ready ||
    !!future ||
    (!!embedded && !worlds.slice(0, examples.length).every(tabAvailable))
  for (const id of ['skin', 'table', 'space', 'enter', 'toggle-view'])
    btn(id).disabled = !ready || !!future
  byId('ledger').inert = !ready
  const fixedSkin = !!embedded && nextWorld().id === skinInView()
  if (fixedSkin) btn('skin').disabled = true
  btn('skin').title = fixedSkin ? '此文件只打包了当前世界' : '换世到' + nextWorld().title
  btn('skin').replaceChildren(
    icon(environment.weather ? Sun : CloudRain, 17),
    el('span', name),
    icon(ArrowLeftRight, 15),
  )
  btn('speak').textContent = guide.name
  btn('speak').title = guide.role ?? guide.name
  byId('line').textContent = partnerLine(line)
  const labels = measureOf(spec)
  const summary = [
    el('span', labels.amount + ' ' + amountText(view, facts.spent)),
    el(
      'span',
      facts.over
        ? labels.over + ' ' + amountText(view, facts.over)
        : labels.budget +
            '可用 ' +
            amountText(view, (Math.round(facts.budget * 100) - Math.round(facts.spent * 100)) / 100),
      facts.over ? 'negative' : '',
    ),
  ]
  if (labels.income) summary.push(el('span', labels.surplus + ' ' + amountText(view, facts.surplus)))
  else summary.unshift(el('span', labels.budget + ' ' + amountText(view, facts.budget)))
  if (view.projects) {
    summary.length = 0
    summary.push(
      el('span', '已完成项目 ' + facts.project_finished + ' / ' + facts.project_count),
      el('span', '已完成任务 ' + facts.completed + ' / ' + facts.totalTasks),
      el('span', '风险项目 ' + facts.project_risks, facts.project_risks ? 'negative' : ''),
    )
  } else if (spec.meta.id === workshop.id && spec.widgets?.some(hasMechanism)) {
    summary.length = 0
    summary.push(
      el('span', facts.oven_slot_closed ? '暖杯中' : facts.oven_slot ? '等待关门' : '烤箱待机'),
      el('span', '已收纳 ' + (facts.drawer_slot ?? 0) + ' / 1'),
    )
  } else if (widgetOnly(spec)) {
    summary.length = 0
    for (const w of spec.widgets ?? []) {
      const widget = plugins.widgets.get(w.type)
      if (!widget) continue
      const entity = spec.ecs?.find((row) => row.id === w.id)
      if (entity?.transfer) {
        const { mode, targetTag } = entity.transfer
        const targets = spec.ecs!.filter((row) => row.tags?.includes(targetTag) && row.container)
        const full = targets.filter(({ container: c }) => c!.level === c!.capacity).length
        const label = el(
          'span',
          (w.title ?? widget.title) +
            (mode === 'pour' ? '　已斟满 ' : '　已送达 ') +
            full +
            ' / ' +
            targets.length,
        )
        label.dataset.transfer = w.id
        summary.push(label)
        continue
      }
      if (entity?.container || spec.ecs?.some((row) => row.id.startsWith(w.id + '/'))) continue
      try {
        const status = plugins.widgets.invoke(
          w.type,
          (ext) => ext.summary?.(widgetConfig(w, view.spec.widgets), { ...view.facts }),
          'summary',
        )
        if (typeof status === 'string') {
          const title = w.title ?? widget.title
          summary.push(el('span', status.startsWith(title) ? status : title + ' ' + status))
        }
      } catch {
        /* The registry displays the isolated error. */
      }
    }
    if (facts.totalTasks)
      summary.push(el('span', '已完成 ' + facts.completed + ' / ' + facts.totalTasks))
  }
  if (!view.projects && (!widgetOnly(spec) || facts.totalTasks))
    summary.push(el('span', labels.tasks + ' ' + facts.pending))
  byId('numbers').replaceChildren(...summary)
  audioScene()
  renderFutures()
  renderView(adopted)
  if (!customerView) {
    companion.render(view, ready && !future && mode === 'space' && !inspector.open(), activeFile())
    renderRoomTools(
      mode === 'space' && !future && skin === 'co-built-home',
      mode === 'space' && !future && !parts.active(),
    )
    inspector.render(view)
  }
  if (inspector.open()) {
    inventory?.render(view, skin, ready && !future, activeFile())
    estimateExport()
  } else inventory?.clear()
  if (
    previous &&
    !view.projects &&
    !stage?.physics() &&
    !future &&
    line !== previous.line &&
    mode === 'space'
  )
    stage?.speak()
}
function showMode(next: typeof mode) {
  companion.close()
  if (parts.active()) parts.exit()
  mode = next
  if (!customerView)
    companion.render(view, !future && mode === 'space' && !inspector.open(), activeFile())
  renderView()
  if (!customerView)
    renderRoomTools(
      mode === 'space' && !future && skinInView() === 'co-built-home',
      mode === 'space' && !future && !parts.active(),
    )
  inspector.update()
  if (mode === 'space') canvas.focus({ preventScroll: true })
}
function focusMechanics() {
  stage?.orbit(0.54, 0.24, canvas.clientWidth < 950 ? 1.17 : 1.34)
}
let loadingWorkshop: Promise<number> | undefined
async function enterWorkshop() {
  const found = worlds.findIndex((w) => w.worldIR?.world.id === workshop.id)
  if (found >= 0) return switchDomain(found)
  if (embedded || loadingWorkshop) return
  const owner = current(),
    revision = owner.revision
  btn('mechanics-open').disabled = true
  try {
    loadingWorkshop = editing()
      .assembleAssets(parseWorldIR((await workshop.load()).default))
      .then(({ ir, spec }) => {
        const opened = openHabitat(spec)
        return (
          worlds.push({ ...opened, worldIR: ir, firstSkin: opened.skin, defaultSkin: opened.skin }) - 1
        )
      })
    const index = await loadingWorkshop
    if (owner === current() && owner.revision === revision) switchDomain(index)
  } finally {
    loadingWorkshop = undefined
    btn('mechanics-open').disabled = !!future || current().status !== 'idle'
  }
}
async function chooseDomain() {
  const list = el('div', undefined, 'domain-list')
  for (const [index, candidate] of worlds.entries()) {
    const v = readHabitat(candidate.session.current)
    const labels = measureOf(v.spec)
    const item = button('', () => {
      close()
      switchDomain(index)
    })
    item.dataset.world = v.spec.meta.id
    if (!tabAvailable(candidate)) item.disabled = true
    item.setAttribute('aria-pressed', String(index === domain))
    item.append(
      el('strong', v.spec.meta.title),
      el(
        'span',
        studios.some((s) => s.id === v.spec.meta.id)
          ? v.spec.character.greeting
          : v.spec.meta.id === workshop.id
            ? '开门暖杯，拉开抽屉收纳茶器'
            : v.projects
              ? v.facts.project_count + ' 个项目，' + v.facts.pending + ' 项待办'
              : labels.amount +
                ' ' +
                amountText(v, v.facts.spent) +
                '，' +
                labels.tasks +
                ' ' +
                v.facts.pending +
                ' 项',
      ),
    )
    list.append(item)
  }
  if (!embedded && !worlds.some((w) => w.worldIR?.world.id === workshop.id)) {
    const item = button('', () => {
      close()
      return enterWorkshop()
    })
    item.dataset.world = workshop.id
    item.disabled = !!loadingWorkshop
    item.append(
      el('strong', (await workshop.load()).default.world.title),
      el('span', '开门暖杯，拉开抽屉收纳茶器'),
    )
    list.prepend(item)
  }
  for (const proposal of studios) {
    if (embedded || worlds.some((w) => w.worldIR?.world.id === proposal.id)) continue
    const studio = (await proposal.load()).default
    const item = button('', async () => {
      close()
      const owner = current(),
        revision = owner.revision
      const { ir, spec } = await editing().assembleAssets(parseWorldIR(studio))
      if (owner !== current() || owner.revision !== revision || future || owner.status !== 'idle')
        return
      const opened = openHabitat(spec)
      switchDomain(
        worlds.push({ ...opened, worldIR: ir, firstSkin: opened.skin, defaultSkin: opened.skin }) - 1,
      )
    })
    item.dataset.world = studio.world.id
    item.append(el('strong', studio.world.title), el('span', studio.world.character.greeting))
    list.append(item)
  }
  const enter = button('拖入或粘贴新表格', () => {
    close()
    btn('shape').click()
  })
  sheet('选择应用', list, enter)
}
function tabAvailable(tab: WorldTab) {
  if (!embedded) return true
  const spec = readHabitat(tab.session.current).spec
  return (
    supportsFurnishing(tab.skin) &&
    actorResourcePaths(spec.character.actor ?? 'lin').every(supportsWorldResource)
  )
}
function switchDomain(index: number) {
  if (!worlds[index] || !tabAvailable(worlds[index]))
    return feedback('离线文件未包含该示例的完整素材。', true)
  if (future || current().status !== 'idle' || index === domain) return
  domain = index
  stage?.home()
  integrity = undefined
  byId('integrity').textContent = ''
  refresh()
  if (view.spec.widgets?.some(hasMechanism)) focusMechanics()
}
function changeSkin(target = nextWorld().id) {
  if (embedded && !supportsFurnishing(target)) return feedback('此离线文件未包含所选世界。', true)
  const session = current()
  const before = JSON.stringify(session.workspaceSnapshot())
  const app = JSON.stringify(session.save())
  const old = world().skin
  world().skin = target
  refresh()
  if (
    before !== JSON.stringify(session.workspaceSnapshot()) ||
    app !== JSON.stringify(session.save())
  ) {
    world().skin = old
    refresh()
    throw Error('换世时数据发生变化')
  }
  integrity = new TextEncoder().encode(before).length
  byId('integrity').textContent =
    '上次换世核对 ' + integrity.toLocaleString() + ' 字节的工作区快照，差异 0 字节。'
}
const players = new Map<string, Promise<string>>()
async function templateHtml(includeSplat = false) {
  if (offline !== undefined) return offline
  const name =
    includeSplat || (!isHome() && view.spec.character.actor === 'splat-gnm')
      ? './forma-habitat-splat-runtime.html'
      : './forma-habitat-runtime.html'
  const cached = players.get(name)
  if (cached) return cached
  const player = fetch(name, { redirect: 'error' })
    .then((r) => {
      if (!r.ok) throw Error('无法读取离线播放器')
      return r.text()
    })
    .catch((error) => {
      players.delete(name)
      throw error
    })
  players.set(name, player)
  return player
}
function isHome() {
  // Removing or renaming the console in the editor must not turn sharing a
  // home into permission to package the current personal companion.
  return view.spec.meta.id === homeId || !!homeConfig(view.spec)
}
function archive(embed = true, stripBusiness = false) {
  const source = embed ? currentSource() : undefined
  if (isHome()) return editing().shareHome(current(), skinInView(), source)
  let author = current()
  const local = activeFile()
  // In a scoped offline player a private rig can be tried without the
  // adapter's stock model. Re-export a packaged stock appearance only.
  if (local?.private && !actorResourcePaths(local.id).every(supportsWorldResource)) {
    const stock = plugins.actors
      .list()
      .find(
        (a) =>
          a.id !== local.id &&
          actorResourcePaths(a.id).length > 0 &&
          actorResourcePaths(a.id).every(supportsWorldResource),
      )
    if (!stock) throw Error('此离线文件缺少可分享的内置形象。')
    author = author.fork()
    setActor(author, stock.id)
  }
  return saveHabitat(author, skinInView(), { worldIR: source, stripBusiness })
}
// A selected file is an immutable snapshot. Do not recompress it on every
// edit in the inspector or keep it alive after the companion is removed.
const vrmSizes = new WeakMap<File, ReturnType<typeof vrmExportSizes>>()
let playerBytes: { delta: number; bytes: number; splat: boolean; separate: boolean } | undefined,
  estimateRevision = 0
async function estimateExport() {
  const ticket = ++estimateRevision
  const output = byId('estimate')
  const s = current()
  btn('pack').disabled = btn('export').disabled
  delete output.dataset.bytes
  if (s.status !== 'idle') {
    output.textContent = '采纳后可导出'
    return
  }
  try {
    const asset = shareableActor()
    const pilot = isHome() || view.spec.character.actor === 'anime-code'
    const splat = !isHome() && view.spec.character.actor === 'splat-gnm'
    const [
      { estimateScopedHabitatBytes, estimateHabitatBytes, habitatRuntimeBytes, pilotResourceBytes },
      { vrmExportSizes },
      template,
    ] = await Promise.all([import('../composer/portable'), import('./portable-vrm'), templateHtml()])
    // Optional sheets and geometry add bytes without replacing a stock file.
    let vrm
    if (asset?.id === 'vrm' && !asset.remote) {
      vrm = vrmSizes.get(asset.file)
      if (!vrm) {
        const original = await readWorldResource(asset.resource)
        vrm = vrmExportSizes(template, original, new Uint8Array(await asset.file.arrayBuffer()))
        vrmSizes.set(asset.file, vrm)
      }
    }
    if (
      ticket !== estimateRevision ||
      s !== current() ||
      s.status !== 'idle' ||
      asset !== shareableActor() ||
      !inspector.open()
    )
      return
    const delta = pilot ? pilotResourceBytes(template) : (vrm?.delta ?? asset?.sizeDelta ?? 0)
    const separate = pilot || splat || !!asset?.remote
    const bytes =
      playerBytes?.splat === splat && playerBytes.delta === delta && playerBytes.separate === separate
        ? playerBytes.bytes
        : separate
          ? habitatRuntimeBytes(template) + delta
          : habitatRuntimeBytes(template, delta)
    playerBytes = { delta, bytes, splat, separate }
    const stock = vrm?.stock ?? 0
    const snapshot = archive()
    const size =
      (!splat && !asset?.remote
        ? estimateScopedHabitatBytes(
            template,
            snapshot,
            vrm && asset ? { path: asset.resource, delta: vrm.delta, stock: vrm.stock } : undefined,
          )
        : undefined) ?? estimateHabitatBytes(bytes + stock, snapshot)
    output.dataset.bytes = String(size)
    output.textContent = (size / 1_000_000).toFixed(2) + ' MB'
    output.title = size.toLocaleString('en-US') + ' B'
  } catch (error) {
    if (ticket === estimateRevision) output.textContent = message(error)
  }
}
function shareSettings() {
  if (customerView) throw Error('客户查看版不能导出。')
  const customer = button(
    '下载客户查看版',
    async () => {
      close()
      await exportApp(true, true, false, false, false, true)
    },
    Download,
  )
  customer.id = 'share-customer'
  const customerNote = el(
    'p',
    '客户版可离线查看与进入室内，不含账目、待办与私人能力输入；请另行检查名称、文字和模型。浏览器查看版不提供防复制保护。',
    'customer-share-note',
  )
  const localModels = view.spec.widgets?.some((w) => w.type === SIMREADY_WIDGET)
  const source = !!sourceForView()
  if (isHome()) {
    const save = button(
      '下载离线 HTML',
      async () => {
        close()
        await exportApp()
      },
      Download,
      'primary',
    )
    save.id = 'share-download'
    sheet(
      '分享「' + view.spec.meta.title + '」',
      ...(localModels
        ? [el('p', '包含已装入的 NVIDIA SimReady 物件、转换后的 GLB 和 CC BY 4.0 署名。')]
        : []),
      el('p', '保留房间、卡带、已挂上的物件和规则' + (source ? '，附可编辑的 World IR 蓝图。' : '。')),
      el('p', '使用内置赛璐璐形象。收藏记录、伴侣记忆、衣橱、个人绑定、外部伴侣和提案设置都留在本机。'),
      save,
      customerNote,
      customer,
    )
    return
  }
  const option = (id: string, label: string, hint: string) => {
    const row = el('label', undefined, 'share-option')
    const box = el('input')
    box.type = 'checkbox'
    box.id = id
    const text = el('span')
    text.append(el('strong', label), el('span', hint))
    row.append(box, text)
    return { row, box }
  }
  const embed = option(
    'share-ir',
    '嵌入 World IR 源蓝图',
    source
      ? '接收者能查看蓝图、修改规则，再分享自己的版本。'
      : '这个空间没有 World IR，可导出能离线运行的作品。',
  )
  embed.box.disabled = !source
  embed.box.checked = source
  const strip = option(
    'share-strip',
    '分享前剥离个人业务数据',
    '清空账目与待办明细，保留造型、物件和规则。不会更改你的原作。',
  )
  const alternate =
    !embedded && (view.spec.character.actor ?? 'lin') !== 'lin'
      ? option('share-guide', '附带内置向导', '接收者可以在断网时切换到内置向导，会增大文件。')
      : undefined
  // Optional for other actors. An exported player can switch and import
  // models offline only if the matching decoder is already in the file.
  const include =
    !embedded && view.spec.character.actor !== 'splat-gnm' && plugins.actors.get('splat-gnm')
      ? option(
          'share-splat',
          '包含离线 3DGS 播放器',
          '收件人可断网导入 .spz。含渲染自检体，文件约增加 1.38 MB。',
        )
      : undefined
  const publicImports =
    !activeFile()?.remote && plugins.actors.get('splat-gnm')
      ? option(
          'share-public-imports',
          '允许手动加载公开伴侣链接',
          '允许播放文件连接 HTTP(S) 网址。只有点击加载时才会请求外部模型，默认不联网。',
        )
      : undefined
  const summary = el('p')
  summary.setAttribute('role', 'status')
  const update = () => {
    if (publicImports) publicImports.row.hidden = !!include && !include.box.checked
    const { ledger, tasks } = view.spec
    summary.textContent = strip.box.checked
      ? '文件中不含账目或待办明细。标题、角色台词和规则文字仍会保留。'
      : '文件将包含 ' + ledger.length + ' 条账目、' + tasks.length + ' 项待办。'
    if (localModels) summary.textContent += ' 包含已装入的 NVIDIA SimReady GLB 和 CC BY 4.0 署名。'
    const asset = activeFile()
    if (asset?.private) summary.textContent += ' 绑骨 GLB 仅保存在本机，导出会替换为内置形象。'
    else if (asset?.remote)
      summary.textContent +=
        ' 伴侣为远程引用。只保存公开链接，接收者需联网加载，不包含下载的模型或骨骼。'
    else if (asset?.splat)
      summary.textContent +=
        ' 将嵌入当前伴侣，约增加 ' +
        (asset.sizeDelta / 1e6).toFixed(2) +
        ' MB。照片和服务令牌不会打包。'
  }
  strip.box.onchange = update
  if (include) include.box.onchange = update
  update()
  const save = button(
    '下载离线 HTML',
    async () => {
      close()
      await exportApp(
        embed.box.checked,
        strip.box.checked,
        include?.box.checked,
        !!publicImports && !publicImports.row.hidden && publicImports.box.checked,
        alternate?.box.checked,
      )
    },
    Download,
    'primary',
  )
  save.id = 'share-download'
  const model = view.spec.widgets?.find((w) => w.type === 'assembly' && !w.shared)
  const lite = button(
    '下载模型轻览版',
    async () => {
      if (!model || customerView) return
      lite.disabled = true
      try {
        await (await import('./compact-download')).downloadCompact(model)
        close()
      } finally {
        lite.disabled = false
      }
    },
    Download,
  )
  lite.id = 'share-lite'
  sheet(
    '分享「' + view.spec.meta.title + '」',
    ...(model && !embedded ? [lite] : []),
    embed.row,
    strip.row,
    ...(include ? [include.row] : []),
    ...(alternate ? [alternate.row] : []),
    ...(publicImports ? [publicImports.row] : []),
    summary,
    save,
    customerNote,
    customer,
  )
}
async function exportApp(
  embed = true,
  stripBusiness = false,
  includeSplat = false,
  publicImports = false,
  withGuide = false,
  customer = false,
) {
  if (customerView) throw Error('客户查看版不能导出。')
  const s = current(),
    rev = s.revision,
    skin = skinInView(),
    snapshot = archive(embed, stripBusiness)
  const name = view.spec.meta.title.replace(/[\\/:*?"<>|]/g, '_')
  const target = btn('export')
  if (target.hasAttribute('aria-busy')) return
  target.setAttribute('aria-busy', 'true')
  try {
    const asset = shareableActor()
    if (customer && asset?.remote) throw Error('客户查看版需要内嵌伴侣，请先更换本地角色。')
    const [{ packageHabitatWithResources, packageCustomerViewerWithResources }, base] =
      await Promise.all([import('../composer/portable'), templateHtml(includeSplat)])
    const template = withGuide
      ? base.replace('</head>', '<meta name="forma-include-guide" content="1"></head>')
      : base
    const runtime =
      publicImports && !asset?.remote
        ? (await import('./remote-companion')).enablePublicImports(template)
        : template
    const player =
      asset?.id === 'vrm' && !asset.remote
        ? (await import('./portable-vrm')).withStockVrm(
            runtime,
            await readWorldResource(asset.resource),
          )
        : runtime
    const html = customer
      ? asset?.splat && !asset.remote
        ? await packageCustomerViewerWithResources(
            snapshot,
            await (await import('./splat-package')).embedSplat(player, asset),
          )
        : await packageCustomerViewerWithResources(
            snapshot,
            player,
            asset && !asset.remote ? asset : undefined,
          )
      : asset?.remote
        ? await packageHabitatWithResources(
            snapshot,
            (await import('./remote-companion')).embedRemote(runtime, asset.remote),
          )
        : asset?.splat
          ? await packageHabitatWithResources(
              snapshot,
              await (await import('./splat-package')).embedSplat(runtime, asset),
            )
          : await packageHabitatWithResources(snapshot, player, asset)
    if (
      current() !== s ||
      s.revision !== rev ||
      asset !== shareableActor() ||
      skin !== skinInView() ||
      s.status !== 'idle'
    )
      throw Error('数据已更改，请重新导出')
    const a = el('a'),
      blob = new Blob([html], { type: 'text/html;charset=utf-8' })
    a.href = URL.createObjectURL(blob)
    a.download = name + (customer ? '-客户查看版' : '') + '.html'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1500)
    feedback(
      '已打包离线 HTML，共 ' +
        blob.size.toLocaleString() +
        ' 字节' +
        (asset?.remote ? '。远程伴侣仅保留链接。' : ''),
    )
  } finally {
    target.removeAttribute('aria-busy')
  }
}
let hintTimer: ReturnType<typeof setTimeout> | undefined
function hover(key?: string, mode?: 'focus' | 'peek', pane?: number) {
  if (hintTimer !== undefined) clearTimeout(hintTimer)
  hintTimer = undefined
  const tip = byId('hint')
  const shown = pane === undefined ? view : (future?.views[pane] ?? view)
  const id = key?.split('/')[1]
  const entry = shown.ledger.find((t) => 'entry/' + t.id === key)
  const task = key?.startsWith('task/') ? shown.tasks.find((t) => t.id === id) : undefined
  tip.classList.toggle('touch-focus', !!mode)
  if (mode) {
    const title = entry?.name ?? task?.name ?? (key === 'budget' ? measureOf(shown.spec).budget : '')
    const detail = entry
      ? amountText(shown, entry.amount) +
        ' · ' +
        (entry.included ? '已计入' : '未计入') +
        measureOf(shown.spec).amount
      : task
        ? (task.tags.length ? task.tags.join('、') : '无标签') +
          ' · 紧急度 ' +
          task.urgency +
          ' · ' +
          (task.done ? '已归架' : '在桌上')
        : key === 'budget'
          ? amountText(shown, shown.facts.budget)
          : ''
    tip.hidden = !title
    tip.replaceChildren(el('strong', title), el('span', detail))
    if (mode === 'peek') tip.append(el('span', '滑动查看，松手不修改'))
    else if (title) hintTimer = setTimeout(() => hover(), 3200)
    return
  }
  const widget = key?.startsWith('widget:')
    ? shown.spec.widgets?.find((w) => w.id === key.split(':')[1])
    : undefined
  const transfer = widget && shown.spec.ecs?.find((row) => row.id === widget.id)?.transfer
  const project = shown.projects?.find((p) => p.id === widget?.id)
  const text =
    widget && stage?.physics(pane) && key?.includes(':part/')
      ? (widget.title ?? widget.id) +
        (hasMechanism(widget) ? '，点击活动部件开合或转动' : '，点击放入或取出')
      : widget && widget.id === shown.spec.board?.source
        ? '推进下一项任务'
        : project
          ? project.title + '　' + project.completed + ' / ' + project.items.length + ' 项任务'
          : widget && widget.id === shown.spec.board?.signal
            ? '风险航标灯，点击定位风险项目'
            : transfer
              ? (widget?.title ?? '') + (transfer.mode === 'pour' ? '，点击倾倒' : '，点击传递')
              : widget
                ? (plugins.widgets.get(widget.type)?.hint ??
                  widget.title ??
                  plugins.widgets.get(widget.type)?.title ??
                  '控件')
                : entry
                  ? entry.name +
                    ' ' +
                    amountText(shown, entry.amount) +
                    (entry.included ? '，点击移出' : '，点击计入')
                  : task
                    ? task.name + (task.done ? '，点击放回桌上' : '，点击归架')
                    : key === 'player'
                      ? document.body.hasAttribute('data-home')
                        ? '查看唱片机'
                        : btn('audio').title
                      : key === 'host'
                        ? view.guide.name
                        : key === 'budget'
                          ? measureOf(shown.spec).budget + ' ' + amountText(shown, shown.facts.budget)
                          : ''
  tip.hidden = !text
  tip.textContent = text
}

function drop(key: string, point?: boolean | [number, number]) {
  hover()
  if (key === 'player') {
    if (roomTools?.home.player()) return
    void toggleAudio().catch(report)
    return
  }
  if (key === 'host') return
  const [type, id] = key.split('/')
  let animation: Snapshot | undefined
  if (type === 'entry' && typeof point === 'boolean') animation = includeEntry(current(), id, point)
  else if (type === 'task' && point !== undefined) animation = changeTask(current(), id, point)
  else return
  if (future) future.key = key
  audio.impact(type === 'entry' ? -0.48 : 0.48)
  refresh()
  if (animation) presentTransfer(animation, future?.index)
}
const viewpoints = ['orbit', 'walk', 'bird'] as const
function indicateViewpoint(value: NavigationMode) {
  outdoors.mode(value)
  if (value !== 'orbit') {
    atelier.close()
    if (stage?.outdoor()?.deskShadows) stage.outdoor({ deskShadows: false })
  }
  for (const id of viewpoints) btn(id).setAttribute('aria-pressed', String(id === value))
}
function bind() {
  // The initial project does not need the editor's complete extension catalog.
  // Bind replay to the originating session and discard stale late actions.
  const extras = new Set([
    'companion',
    'inspect',
    'shape',
    'shape-open',
    'table',
    'toggle-view',
    'law',
    'compare',
    'assets-open',
    'world-open',
    'skin',
    'design-open',
    'design-templates',
    'studio-brief',
    'mechanics-open',
    'export',
    'pack',
  ])
  const browse = new Set(['choose-domain', 'tour', ...tabs])
  let intent = 0
  document.addEventListener(
    'click',
    (e) => {
      const target = e.target instanceof Element ? e.target.closest('button') : null
      const id = target?.id
      if (!target || !id || !(extras.has(id) || browse.has(id))) return
      const ticket = ++intent
      const needExamples = browse.has(id) && !examples.length
      if (!needsCatalog() && !needExamples && editors) return
      e.preventDefault()
      e.stopImmediatePropagation()
      const owner = current(),
        revision = owner.revision
      void Promise.all([ensureCatalog(), prepareEditing()])
        .then(async () => {
          if (needExamples) await includeExamples()
          if (browse.has(id) || id === 'world-open' || id === 'inspect') await loadRoomTools()
          if (
            ticket !== intent ||
            owner !== current() ||
            revision !== owner.revision ||
            !target.isConnected
          )
            return
          refresh()
          target.click()
        })
        .catch(report)
    },
    true,
  )

  const symbols = {
    undo: Undo2,
    redo: Redo2,
    space: Box,
    table: Table2,
    inspect: Braces,
    hide: X,
    export: Download,
    pack: Download,
    'shape-open': Plus,
    'world-open': Orbit,
    'assets-open': Library,
    law: ScrollText,
    compare: Columns2,
    home: Focus,
    'portal-home': Focus,
    'toggle-view': Table2,
    enter: Box,
  }
  if (!btn('tour').querySelector('svg')) btn('tour').prepend(icon(Play, 16))
  for (const [id, symbol] of Object.entries(symbols)) btn(id).prepend(icon(symbol))
  btn('choose-domain').append(icon(ChevronsUpDown, 15))
  on('choose-domain', chooseDomain)
  on('mechanics-open', enterWorkshop)
  on('world-open', buildWorld)
  on('assets-open', async () =>
    (await import('../assets-hub/panel')).openAssetHub(
      current,
      (entry) => {
        if (entry.type === 'world') world().skin = entry.extension!
        mode = 'space'
        refresh()
        canvas.focus({ preventScroll: true })
      },
      false,
      !btn('design-templates').hidden ? () => btn('design-templates').click() : undefined,
    ),
  )
  on('shape-open', () => btn('shape').click())
  for (const jump of document.querySelectorAll<HTMLButtonElement>('[data-topic]'))
    jump.onclick = () => btn(jump.dataset.topic!).click()
  for (const [index, id] of tabs.entries())
    on(id, () => switchDomain(index === 1 && domain === 1 ? 0 : index))
  installShapeDialog(
    current,
    (next, reviewedSkin) => {
      if (domain < examples.length) {
        // Keep all built-in sessions and their undo stacks independent. The
        // imported session starts as a fork, with one undo back to its source.
        const source = activeFile()
        if (source) rememberFile(next, source)
        worlds.push({ ...world(), session: next })
        domain = worlds.length - 1
      }
      // An explicit recommendation can equal the declaration's default while
      // a transient world switch is still visible. Honor the reviewed choice.
      if (reviewedSkin) world().skin = reviewedSkin
      if (inspector.open()) btn('hide').click()
      mode = 'space'
      integrity = undefined
      byId('integrity').textContent = ''
      stage?.home()
      refresh()
      canvas.focus({ preventScroll: true })
    },
    () => domain < examples.length,
  )
  on('undo', () => stepHistory('undo'))
  on('redo', () => stepHistory('redo'))
  for (const id of ['space', 'enter']) on(id, () => showMode('space'))
  for (const id of ['table', 'toggle-view']) on(id, () => showMode('table'))
  for (const id of viewpoints)
    on(id, () => {
      if (parts.active()) parts.exit()
      stage?.setMode(id)
      canvas.focus({ preventScroll: true })
      if (id === 'walk') feedback('点地行走，拖动转向。也可用 WASD 或方向键。', false, 2400)
      if (id === 'bird')
        feedback(
          stage?.outdoor()
            ? 'WASD 移动，Q 降低，E 升高。拖动画面转向。'
            : '点击桌子所在的区域，回到桌前。',
          false,
          2450,
        )
    })
  on('home', () =>
    parts.active()
      ? parts.exit()
      : view.projects
        ? board.focus()
        : stage?.physics()
          ? focusMechanics()
          : stage?.home(),
  )
  on('portal-home', () => stage?.home())
  on('skin', changeSkin)
  on('isp', () => btn('camera').click())
  on('camera', () => {
    editHabitat(current(), (d) => {
      d.meta.camera = d.meta.camera === 'clean' ? 'handheld-real' : 'clean'
    })
    refresh()
  })
  on('audio', toggleAudio)
  on('speak', () => stage?.speak())
  on('law', () => {
    if (inspector.open()) btn('hide').click()
    law?.open(current())
  })
  on('compare', () => {
    if (inspector.open()) btn('hide').click()
    if (parts.active()) parts.exit()
    if (view.projects) board.focus()
    future = new (editing().PortalPair)(current())
    mode = 'space'
    refresh()
  })
  on('back', () => leavePortals())
  for (const i of [0, 1]) {
    on('choice-' + i, () => selectPortal(i))
    on('transfer-' + i, () => future && transfer(i, future.key))
    const choose = document.querySelector<HTMLButtonElement>('[data-adopt="' + i + '"]')!
    choose.onclick = () => {
      try {
        leavePortals(i)
      } catch (e) {
        report(e)
      }
    }
  }
  const item = byId<HTMLSelectElement>('transfer-key')
  item.onchange = () => {
    if (!future) return
    future.key = item.value
    future.render()
  }
  on('export', shareSettings)
  on('pack', exportApp)
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return
    if (e.key === 'Escape' && !e.isComposing && roomTools?.home.composing)
      return btn('home-cancel').click()
    if (e.key === 'Escape' && parts.active()) return parts.exit()
    if (e.key === 'Escape' && future) leavePortals()
    if (e.key === 'Escape' && inspector.open()) btn('hide').click()
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      btn(e.shiftKey ? 'redo' : 'undo').click()
    }
  })
}
// Opening a document must not create a synthetic undo step. Remote files
// restore their reference immediately, using the same validator on reconnect.
async function openLibrary() {
  await library.open(async () => {
    const initialAsset = embedded
      ? actorFiles.get(current())?.get(readHabitat(current().current).spec.character.actor ?? 'lin')
      : undefined
    const { spec } = readHabitat(current().current)
    const config = homeConfig(spec)
    let name = await libraryDatabase(embedded?.textContent ?? undefined, initialAsset)
    if (embedded) roomTools?.home.scope(name)
    if (config) name += '/' + memoryKey(spec.meta.id, config)
    return new CompanionStore(name)
  })
  const key = library.selected
  if (!key) return
  try {
    const entry = await library.read(key)
    const { actor, remote } = entry.info
    if (!plugins.actors.get(actor)) await ensureCatalog()
    if (!plugins.actors.get(actor)) throw Error('此播放器未包含对应的伴侣插件。')
    const source = remote
      ? (await import('./remote-companion')).openRemote(
          JSON.stringify({ format: 'forma.remote-companion.v1', ...remote }),
          actor,
        )
      : await (
          await import('./companion-source')
        ).prepareSaved(entry, new AbortController().signal, () => {})
    if (setActor(current(), actor)) world().session = current().fork()
    library.bind(source, key)
    rememberFile(current(), source)
    if (remote && !embedded && navigator.onLine && !homeConfig(readHabitat(current().current).spec))
      return key
  } catch (error) {
    library.warning = '未能恢复上次的伴侣。' + message(error)
  }
}
async function start() {
  const payload = document.getElementById('forma-splat-companion')?.textContent
  const remote = document.getElementById('forma-remote-companion')?.textContent
  if (portableVrm) {
    if (
      (remote && remote !== 'null') ||
      (payload && payload !== 'null') ||
      readHabitat(current().current).spec.character.actor !== 'vrm'
    )
      throw Error('离线伴侣与 VRM 资源不符。')
    rememberFile(
      current(),
      await (
        await import('./companion-source')
      ).prepareActor('vrm', portableVrm, new AbortController().signal),
    )
    portableVrm = undefined
  } else if (embedded && remote && remote !== 'null') {
    const { openRemote } = await import('./remote-companion')
    const id = readHabitat(current().current).spec.character.actor ?? 'lin'
    if (payload && payload !== 'null') throw Error('伴侣包不能同时声明内嵌数据和远程引用。')
    const policy = document.querySelector<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy"]')
    rememberFile(current(), openRemote(remote, id, policy?.content))
  } else if (
    embedded &&
    payload &&
    payload !== 'null' &&
    readHabitat(current().current).spec.character.actor === 'splat-gnm'
  ) {
    const { openSplat } = await import('./splat-package')
    const source = plugins.actors.get('splat-gnm')!.file!.resource
    try {
      rememberFile(current(), await openSplat(payload, source))
    } catch (error) {
      const { desktopBudget } = await import('./splat-panel')
      if (
        error instanceof RangeError &&
        desktopBudget() &&
        window.confirm('这个离线伴侣超过 25 万点。是否允许最多 100 万点？会增加显存占用和加载时间。')
      )
        rememberFile(current(), await openSplat(payload, source, true))
      else report('3DGS 伴侣未载入，当前为自检体。' + message(error))
    }
  }
  const currentSpec = readHabitat(current().current).spec
  if (
    !customerView &&
    (embedded ||
      !route ||
      homeConfig(currentSpec) ||
      currentSpec.automation ||
      currentSpec.widgets?.some((w) => plugins.widgets.get(w.type)?.programs?.length))
  ) {
    await prepareEditing()
    await loadRoomTools()
  }
  if (
    embedded ||
    !route ||
    entry ||
    import.meta.env?.DEV ||
    currentSpec.automation ||
    currentSpec.widgets?.some(
      (w) => w.type === 'forge' || w.type === SIMREADY_WIDGET || hasMechanism(w),
    ) ||
    currentSpec.physics ||
    homeConfig(currentSpec) ||
    currentSpec.board
  )
    await prepareEditing()
  const reconnect = customerView ? undefined : await openLibrary()
  if (!customerView && !fitting) {
    const actor = currentSpec.character.actor ?? 'lin'
    const key = JSON.stringify([currentSpec.meta.id, currentSpec.character.name])
    try {
      if (
        library.selected ||
        localStorage.getItem(['forma.looks.v1/web', key, actor, 'aiCompanion'].join('/'))
      )
        await mountFitting()
    } catch {
      await mountFitting()
    }
  }
  bind()
  refresh()
  stage = await mountHabitat(
    canvas,
    {
      clockChanged: (from, to) => roomTools?.home.clockChanged(from, to),
      actorReady(source, grip) {
        delete document.documentElement.dataset.preparing
        if (source !== activeFile()) return
        library.update(source, { grip })
        const visible = library.get(source)?.pedestal
        if (visible !== undefined) stage?.setPedestal(visible)
        companion.showPedestal()
      },
      frame: () => {
        byId('room').toggleAttribute('data-operating', !!stage?.manipulating())
        if (serving && !stage?.interactionBusy(serving.pane)) {
          serving.label.textContent = serving.settled
          serving = undefined
        }
        const caption = byId('line')
        const line = partnerLine(view.line)
        if (caption.textContent !== line) caption.textContent = line
        byId('loading').hidden = true
        mechanics?.update()
        inspector.update()
        tour?.updateMeter()
      },
      error: report,
      mode: indicateViewpoint,
      editingParts: parts.active,
      part: parts.pick,
      signal: () => board.signal(view),
      attend: (id) => {
        if (!future && view.projects && id !== board.selected()) board.attend(view, id)
      },
      widget: widgetAction,
      savePosture: (p) => {
        if (future || current().status !== 'idle') return
        if (JSON.stringify(view.spec.character.posture) === JSON.stringify(p)) return
        editHabitat(current(), (draft) => {
          if (p) draft.character.posture = p
          else delete draft.character.posture
        })
        refresh()
      },
      owner: (pane) =>
        pane === undefined ? current() : (future?.fork.branches[pane].session ?? current()),
      orient: audio.orient,
      hover,
      drop,
      canEdit: () => !customerView && current().status === 'idle',
      gestureOwner() {
        const owner = current(),
          revision = owner.revision
        return () => mode === 'space' && current() === owner && owner.revision === revision
      },
      select: selectPortal,
      transfer,
      dragging(to) {
        const layer = byId('portal-ui')
        if (to === undefined) delete layer.dataset.target
        else layer.dataset.target = String(to)
      },
    },
    skinInView(),
    view.spec.character.actor ?? 'lin',
  )
  refresh()
  if (reconnect) {
    void chooseSaved(reconnect, new AbortController().signal, () => {}).catch((error) => {
      if (library.key(activeFile()) !== reconnect) return
      library.warning = '上次的远程伴侣未载入。' + message(error)
      library.changed()
      feedback(library.warning, true)
    })
  } else if (library.warning) feedback(library.warning, true)
  else if (activeFile()?.remote) feedback('当前伴侣仅保存了公开链接，打开「伴侣」可联网加载。')
  const solo =
    view.spec.widgets?.length === 1 && !view.spec.ledger.length && !view.spec.tasks.length
      ? view.spec.widgets[0]
      : undefined
  // The font uses the same background phase as the full surface maps.
  if (!stage.outdoor()) delete document.documentElement.dataset.preparing
  if (stage.outdoor() && (view.spec.meta.id === 'golden-meadow' || shared)) {
    if (shared) stage.outdoor({ minutes: shared.sun })
    if (!shared || !stage.restore(shared)) stage.restore(overlook)
  } else if (stage.physics()) focusMechanics()
  else if (solo && !studioAsset(view) && plugins.widgets.get(solo.type)?.editor)
    stage.frameWidget(solo.id)
  else if (view.projects) stage.focusProject()
  else if (view.spec.ecs?.length) stage.orbit(0, 0.46, 2.1)
  if (new URLSearchParams(location.search).has('diagnostics')) {
    Object.defineProperty(window, '__habitat', {
      get: () => {
        const s = current(),
          live = readHabitat(s.current)
        return {
          mode,
          plugins: plugins.list(),
          pluginErrors: plugins.errors,
          roomApps: studioApps?.diagnostic(),
          showcase: showcase?.diagnostics(),
          domain,
          integrity,
          status: s.status,
          home: roomTools?.home.diagnostics(),
          revision: s.revision,
          shown: view.spec,
          spec: live.spec,
          facts: live.facts,
          line: live.line,
          links: live.links,
          environment: live.environment,
          tour: tour?.read(),
          audio: audio.diagnostics(),
          ...law?.diagnostics(),
          stage: stage?.diagnostics(),
          futures: future?.fork.inspect(),
          workspace: s.workspaceSnapshot(),
          archive: s.save(),
          reality: world().session.save(),
        }
      },
    })
  }
  const experience = !customerView && view.spec.widgets?.find((w) => w.type === 'showcase')
  const showcase = experience
    ? await (
        await import('../showcase/shell')
      ).enterShowcase(stage, designHost, experience.config, prepareEditing)
    : undefined
  // The static front door links to the same actions used inside Habitat.
  // Portable players always open the saved application without a tour or sheet.
  if (!embedded) {
    if (entry) {
      btn('inspect').click()
      inventory?.openEditor(entry)
    }
    if (location.hash === '#tour') btn('tour').click()
    if (location.hash === '#assets') btn('assets-open').click()
    if (location.hash === '#world') btn('world-open').click()
    if (location.hash === '#design' && !btn('design-open').hidden) btn('design-open').click()
    if (location.hash === '#shape') btn('shape').click()
    if (location.hash === '#plugins') {
      btn('inspect').click()
      btn('plugins').click()
    }
  }
  window.addEventListener('pagehide', (e) => {
    studioApps?.dispose()
    if (!e.persisted) {
      choosing?.abort()
      ended = true
      showcase?.dispose()
      starter?.remove()
      roomTools?.capabilities.dispose()
      roomTools?.home.dispose()
      tour?.interrupt()
      widgetPanel.clear()
      stage?.dispose()
      plugins.dispose()
      audio.dispose()
    }
  })
}
start().catch((e) => {
  byId('loading').textContent = '无法打开三维房间。请检查 WebGL 2 或切换到表格。' + message(e)
  report(e)
})
