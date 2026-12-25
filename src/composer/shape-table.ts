import { assertPlainData } from '../modeling/plain-data'
import { defaultCamera } from '../spatial/camera-profile'
import { fen, parseHabitat, type HabitatView, type HabitatSpec } from './habitat'
import type { TableInference } from './table-inference'

/** Build a fresh declaration in memory. The caller adopts it as a single Studio
 * revision. A former project's narrative, thresholds and units cannot be
 * transplanted into an unrelated measurement. Only the visual choices carry. */
export function shapeTable(current: HabitatSpec, result: TableInference): HabitatSpec {
  assertPlainData(result)
  const { preview, mapping, headers, ledger, tasks, budget } = result
  const amount = mapping.measureColumn === null ? '未完成数' : headers[mapping.measureColumn]
  const title = headers[mapping.titleColumn]
  const spec = parseHabitat({
    meta: {
      id: 'table-project',
      title: Array.from(title + ' / ' + amount)
        .slice(0, 16)
        .join(''),
      skin: current.meta.skin,
      camera: current.meta.camera ?? defaultCamera,
      budget,
      measure: {
        unit: preview.unit,
        amount: amount.length <= 12 ? amount : '计入总量',
        budget: '阈值',
        surplus: '余量',
        over: '超额',
        tasks: '待办',
      },
    },
    ledger,
    tasks,
    character: {
      name: current.character.name,
      role: '空间助手',
      greeting: '已计入 {spent} {unit}，余量 {surplus} {unit}。{weather}',
      lines: [
        { when: 'total > budget', say: '超过阈值 {over} {unit}。{suggestion}' },
        { when: 'total == budget', say: '计入总量刚好达到阈值。' },
      ],
    },
    envBindings: [
      {
        id: 'balance',
        title: '总量与阈值',
        when: 'budget > 0',
        target: 'scaleTilt',
        value: 'max(-0.28,min(0.28,(spent / budget - 1) * 0.6))',
        unit: 'rad',
      },
      { id: 'warning', title: '超额亮灯', when: 'over > 0', target: 'lampGlow', value: '1' },
      { id: 'window', title: '阈值内放晴', when: 'spent <= budget', target: 'weather', value: '1' },
    ],
    portals: [],
  })
  const sum = (onlyIncluded: boolean) =>
    spec.ledger.reduce((n, item) => n + (onlyIncluded && !item.included ? 0 : fen(item.amount)), 0)
  if (
    sum(true) !== fen(preview.includedTotal) ||
    sum(false) !== fen(preview.total) ||
    spec.meta.budget !== preview.threshold ||
    ledger.length + tasks.length !== preview.objectCount
  )
    throw Error('表格预览与空间合计不一致，请重新识别')
  return spec
}

/** A complete replacement creates new task identities even when generated
 * row numbers coincide. Enforce the live rule in preview and at adoption. */
export function prepareShape(current: HabitatView, result: TableInference) {
  const spec = shapeTable(current.spec, result)
  if (current.environment.blockNewTasks && spec.tasks.length)
    throw Error('当前规则禁止新增待办，请先完成任务或撤销规则')
  return spec
}
