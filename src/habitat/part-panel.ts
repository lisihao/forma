import { Box, Boxes, X } from 'lucide'
import { schema } from '../../plugins/forge-sculta/artifact'
import { finishFor } from '../../plugins/forge-sculta/finish'
import type { PartEdit } from '../../plugins/forge-sculta/parts'
import { materials } from '../../plugins/material-matsynth/kernel'
import { editPart } from '../composer/part-edit'
import { widgetConfig, type HabitatView } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import { plugins } from '../plugins/catalog'
import { button, byId, el, feedback, icon, report } from '../studio/controls'
import type { HabitatStage } from './stage'

type Inspection = {
  owner: StudioSession
  id: string
  part?: string
  expanded: boolean
  angle: ReturnType<HabitatStage['angle']>
}
const presets = [
  ['白瓷', 'porcelain', 'ivory'],
  ['黄铜', 'brushed_steel', 'brass'],
  ['橡木', 'oak', 'natural'],
  ['黑钢', 'mill_steel', 'ebony'],
] as const
const lights = [
  ['联动', undefined],
  ['关', 'off'],
  ['琥珀', 'amber'],
  ['薄荷', 'mint'],
  ['冰蓝', 'blue'],
  ['红', 'red'],
] as const

// Selecting and exploding are camera tools, not Workspace revisions. Only
// the one named part is committed. Returning to the desk restores normal taps.
export function partPanel(
  current: () => StudioSession,
  stage: () => HabitatStage | undefined,
  refresh: () => void,
  restore: (angle: Inspection['angle']) => void,
) {
  const root = byId('part-panel')
  const object = el('select')
  object.id = 'part-object'
  object.setAttribute('aria-label', '选择拆件物件')
  const toggle = button('拆件', () => inspect(object.value, !state?.expanded, state?.part), Boxes)
  toggle.id = 'explode'
  const close = button('', () => exit(), X)
  close.id = 'part-close'
  close.setAttribute('aria-label', '结束部件编辑')
  const bar = el('div', undefined, 'part-bar')
  const body = el('div', undefined, 'part-body')
  bar.append(object, toggle, close)
  root.append(bar, body)
  let state: Inspection | undefined
  let owner: StudioSession | undefined
  function exit() {
    if (!state) return
    const { id, angle } = state
    state = undefined
    stage()?.inspectParts(id, false)
    restore(angle)
    refresh()
  }
  function inspect(id: string, expanded: boolean, part?: string) {
    const scene = stage()
    if (!scene || scene.interactionBusy()) return feedback('请等物件归位后再拆件。', false, 1800)
    if (scene.parts(id).length < 2) return feedback('等待多部件模型载入。', false, 1800)
    if (state?.id !== id || part !== state?.part) delete root.dataset.fine
    if (state?.id !== id) {
      if (state) scene.inspectParts(state.id, false)
      state = { owner: current(), id, expanded, angle: state?.angle ?? scene.angle() }
      scene.frameParts(id)
    }
    state.expanded = expanded
    state.part = part
    scene.inspectParts(id, expanded, part)
    refresh()
  }
  object.onchange = () => inspect(object.value, !!state?.expanded)
  function draw(view: HabitatView, active: Inspection) {
    const { id, part, expanded } = active
    const names = stage()!.parts(id)
    const target = el('select')
    target.id = 'part-name'
    target.setAttribute('aria-label', '选择部件')
    target.add(new Option('点选部件，或从 ' + names.length + ' 件中选择', ''))
    for (const name of names) target.add(new Option(name, name))
    target.value = part ?? ''
    target.onchange = () => inspect(id, expanded, target.value || undefined)
    body.append(target)
    if (!part || !names.includes(part)) return
    const w = view.spec.widgets!.find((w) => w.id === id)!
    const config = schema.parse(widgetConfig(w, view.spec.widgets))
    const base = config.app?.materials.find((m) => m.part === part)
    const edit = config.partEdits?.find((e) => e.part === part)
    const matter = edit?.matter ?? base?.matter ?? finishFor(part).matter
    const tint = edit?.tint ?? base?.tint ?? 'natural'
    function change(patch: Partial<PartEdit> | null) {
      if (state !== active || current() !== active.owner || !target.isConnected) return
      editPart(current(), id, names, part!, patch)
      refresh()
    }
    const finishes = el('div', undefined, 'part-options')
    finishes.append(el('span', '材质'))
    for (const [title, recipe, tone] of presets) {
      const b = button(title, () => change({ matter: recipe, tint: tone }))
      b.dataset.matter = recipe
      b.setAttribute('aria-pressed', String(recipe === matter && tone === tint))
      finishes.append(b)
    }
    const glow = el('div', undefined, 'part-options')
    glow.append(el('span', '发光'))
    for (const [label, color] of lights) {
      const b = button(label, () => change({ glow: color }))
      b.dataset.glow = color ?? 'auto'
      b.setAttribute('aria-label', label + '发光')
      b.title = label
      b.setAttribute('aria-pressed', String(color === edit?.glow))
      glow.append(b)
    }
    const fine = el('details')
    fine.open = root.dataset.fine === 'true'
    fine.ontoggle = () => {
      if (fine.isConnected) root.dataset.fine = String(fine.open)
    }
    const reset = button('复原本件', () => change(null))
    reset.disabled = !edit
    const recipe = el('select')
    recipe.setAttribute('aria-label', 'Matsynth 材质')
    for (const m of materials) recipe.add(new Option(m, m))
    recipe.value = matter
    recipe.onchange = () => {
      try {
        change({ matter: recipe.value as PartEdit['matter'], tint: 'natural' })
      } catch (e) {
        report(e)
      }
    }
    const rough = el('input')
    rough.type = 'range'
    rough.min = '0.05'
    rough.max = '1'
    rough.step = '0.05'
    const metal = ['brushed_steel', 'chrome', 'aluminium', 'mill_steel'].includes(matter)
    rough.value = String(
      edit?.roughness ?? (base || edit?.matter ? (metal ? 0.48 : 0.9) : finishFor(part).roughness),
    )
    rough.setAttribute('aria-label', '表面粗糙度')
    rough.onchange = () => {
      try {
        change({ roughness: rough.valueAsNumber })
      } catch (e) {
        report(e)
      }
    }
    const tuning = el('div', undefined, 'part-options')
    tuning.append(el('span', '粗糙度'), rough, reset)
    fine.append(el('summary', '局部精修'), recipe, tuning)
    body.append(finishes, glow, fine)
    if (base?.emitter && config.app?.rule.color === 'red' && view.facts.project_risks)
      body.append(el('p', '告警期间灯罩优先显示红光。'))
  }
  function render(view: HabitatView, visible: boolean) {
    const widgets = (view.spec.widgets ?? []).filter((w) => w.type === 'forge')
    root.hidden = !stage() || !visible || !widgets.length || !plugins.widgets.get('forge')
    if (
      state &&
      (root.hidden || current() !== state.owner || !widgets.some((w) => w.id === state!.id))
    ) {
      stage()?.inspectParts(state.id, false)
      state = undefined
    }
    if (root.hidden) {
      delete root.dataset.editing
      return
    }
    const id =
      state?.id ?? ((owner === current() && object.value) || view.spec.board?.signal || widgets[0].id)
    owner = current()
    object.replaceChildren(...widgets.map((w) => new Option(w.title ?? w.id, w.id)))
    if (widgets.some((w) => w.id === id)) object.value = id
    root.inert = current().status !== 'idle'
    root.dataset.editing = String(!!state)
    toggle.setAttribute('aria-pressed', String(!!state?.expanded))
    toggle.replaceChildren(icon(state?.expanded ? Box : Boxes), state?.expanded ? '合拢' : '拆件')
    close.hidden = body.hidden = !state
    body.replaceChildren()
    if (state) draw(view, state)
  }
  return {
    render,
    exit,
    active: () => !!state,
    remember(id: string) {
      if (!state && [...object.options].some((o) => o.value === id)) object.value = id
    },
    pick(id: string, name: string) {
      if (state) inspect(id, state.id === id && state.expanded, name)
    },
  }
}
