import { button, el, message } from '../studio/controls'
import { createDesignBrief } from './design-brief'
import { facadeObservation, type Dimensions } from '../world-ir/design-inference'
import type { WorldIR } from '../world-ir/ir'

export type Study = Awaited<ReturnType<typeof import('../../tools/design/brief').analyzeBrief>>
const axes = [
  ['width', '面宽'],
  ['depth', '进深'],
  ['height', '总高'],
] as const
const roofNames = { flat: '平顶', gable: '双坡顶', hip: '四坡顶', shed: '单坡顶', unknown: '未确认' }
const massingNames = {
  single: '平整立面',
  left: '左侧前伸',
  right: '右侧前伸',
  center: '靠中部前伸',
  unknown: '待确认',
}
const featureNames = { present: '可见', absent: '未见', unknown: '待确认' }
const materialNames = { brick: '砖', plaster: '灰泥', stone: '石材', timber: '木材', unknown: '待确认' }
const roofToneNames = { red: '暖红', dark: '深色', light: '浅色', unknown: '待确认' }
const tones = {
  white: '白',
  beige: '米白',
  grey: '灰',
  brown: '棕',
  red: '红砖',
  dark: '深色',
  other: '其他',
}
function row(name: string, control: HTMLElement) {
  const label = el('label', name)
  label.append(control)
  return label
}
function numberField(key: string, min: number, max: number, step: number, initial?: number) {
  const field = el('input')
  field.type = 'number'
  field.id = 'design-' + key
  field.min = String(min)
  field.max = String(max)
  field.step = String(step)
  field.inputMode = step < 1 ? 'decimal' : 'numeric'
  if (initial !== undefined) {
    field.value = String(initial)
    field.required = true
  }
  return field
}
export function referenceScale() {
  const root = el('div', undefined, 'study-grid')
  const fields = axes.map(([key, name]) => {
    const field = numberField(key, 2, key === 'height' ? 18 : 30, 0.01)
    field.placeholder = '待确认'
    root.append(row(name + ' (m)', field))
    return [key, field] as const
  })
  function read() {
    const sizes: Dimensions = {}
    for (const [key, field] of fields) {
      if (!field.reportValidity()) throw Error('请核对尺寸范围和单位。')
      if (field.value !== '') sizes[key] = field.valueAsNumber
    }
    return sizes
  }
  return { root, fields, read }
}

// Keep the evidence separate from the editable projection. Revisions compile
// from the same observation in this tab, without resending the photograph.
export function reviewStudy(
  study: Study,
  scale: ReturnType<typeof referenceScale>,
  photo: HTMLImageElement,
  apply: (ir: WorldIR) => Promise<void>,
  dirty: (value: boolean) => void,
) {
  const { observation, usage, model, elapsedMs } = study.evidence
  const original = facadeObservation.parse(observation)
  const root = el('div', undefined, 'study-review')
  const modelInfo = el('div', undefined, 'study-original')
  const credit = el('div')
  credit.append(
    el('strong', 'AI 对正面的判断'),
    el('p', original.storeys + ' 层，' + original.windows + ' 扇窗，' + original.doors + ' 个门'),
    el('p', tones[original.wallColour] + '墙面，' + roofNames[original.roof]),
    el(
      'p',
      '体量：' +
        massingNames[original.massing ?? 'unknown'] +
        '；门廊：' +
        featureNames[original.porch ?? 'unknown'] +
        '；露台：' +
        featureNames[original.terrace ?? 'unknown'],
    ),
  )
  modelInfo.append(photo, credit)
  const notes = el('details')
  notes.append(
    el('summary', '查看原始判断和推理用量'),
    el('p', original.description),
    el('p', original.uncertainty),
    el(
      'p',
      model +
        ' 用时 ' +
        (elapsedMs / 1000).toFixed(1) +
        ' 秒，输入 ' +
        usage.input +
        '、输出 ' +
        usage.output +
        ' Token',
    ),
  )
  const adjust = el('fieldset')
  const shape = el('div', undefined, 'study-grid')
  const storeys = numberField('storeys', 1, 4, 1, original.storeys),
    windows = numberField('windows', 0, 12, 1, original.windows),
    doors = numberField('doors', 0, 4, 1, original.doors)
  shape.append(row('楼层', storeys), row('正面窗数', windows), row('门数', doors))
  function select(id: string, labels: Record<string, string>, value: string) {
    const menu = el('select')
    menu.id = 'design-' + id
    for (const [key, name] of Object.entries(labels)) menu.add(new Option(name, key))
    menu.value = value
    return menu
  }
  const roof = select('roof', roofNames, original.roof),
    wall = select('wall', tones, original.wallColour)
  const finishes = el('div', undefined, 'design-pair')
  finishes.append(row('屋顶', roof), row('外墙', wall))
  const massing = select('massing', massingNames, original.massing ?? 'unknown')
  const porch = select('porch', featureNames, original.porch ?? 'unknown')
  const terrace = select('terrace', featureNames, original.terrace ?? 'unknown')
  const wallMaterial = select('wall-material', materialNames, original.wallMaterial ?? 'unknown')
  const roofTone = select('roof-tone', roofToneNames, original.roofTone ?? 'unknown')
  const architecture = el('div', undefined, 'study-grid')
  architecture.append(
    row('立面体量', massing),
    row('入口门廊', porch),
    row('露台', terrace),
    row('墙面材质', wallMaterial),
    row('屋顶色调', roofTone),
  )
  const origin = el('p'),
    pending = el('p', '照片没有比例尺。请向客户确认尺寸、侧背面和室内布局。')
  const state = el('output')
  state.setAttribute('aria-live', 'polite')
  function display(data: Study['brief']) {
    const { user, inferred, measured } = data.dimensions
    origin.textContent = scale.fields
      .map(([key, field], i) => {
        const given = user[key] !== undefined
        const actual = measured[key] !== undefined
        field.placeholder = String(inferred[key] ?? '待确认')
        return axes[i][1] + (given ? '已指定' : actual ? '实测' : '推断')
      })
      .join('，')
    pending.textContent = data.dimensions.unconfirmed.join(' ') + data.uncertainties.slice(2).join(' ')
  }
  display(study.brief)
  const revise = button('更新桌面模型', async () => {
    if (!adjust.reportValidity()) return
    adjust.disabled = true
    try {
      const next = createDesignBrief(
        {
          ...original,
          storeys: storeys.valueAsNumber,
          windows: windows.valueAsNumber,
          doors: doors.valueAsNumber,
          roof: roof.value,
          wallColour: wall.value,
          massing: massing.value,
          porch: porch.value,
          terrace: terrace.value,
          wallMaterial: wallMaterial.value,
          roofTone: roofTone.value,
        },
        scale.read(),
      )
      await apply(next.blueprint)
      display(next.brief)
      dirty(false)
      state.textContent = '已按你的修正更新。没有再次调用模型。'
      revise.disabled = true
    } catch (e) {
      state.textContent = message(e)
    } finally {
      adjust.disabled = false
    }
  })
  revise.id = 'design-revise'
  revise.disabled = true
  adjust.oninput = () => {
    dirty(true)
    revise.disabled = false
    state.textContent = '修改尚未应用。'
  }
  adjust.append(shape, finishes, architecture, scale.root, origin, revise, state)
  root.append(modelInfo, notes, el('strong', '核对外观和尺寸'), adjust, pending)
  return root
}
