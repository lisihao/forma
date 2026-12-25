import { parseHabitat, readHabitat, type HabitatSpec, type HabitatView } from '../composer/habitat'
import { openHabitat } from '../composer/habitat-session'
import { assertPlainData } from '../modeling/plain-data'
import type { TableInferenceOptions } from '../composer/table-inference'
import type { ImportInput } from './types'
import { plugins } from './catalog'

/** Plugin values must be inert plain data before the host reads or clones them. */
function copy<T>(value: T): T {
  assertPlainData(value)
  return structuredClone(value)
}
export function findImporter(input: ImportInput): string {
  const entries = plugins.importers.list()
  // Specific extensions get the first opportunity; the table importer is the fallback.
  let failure: unknown
  for (const entry of [
    ...entries.filter((x) => x.id !== 'table'),
    ...entries.filter((x) => x.id === 'table'),
  ]) {
    try {
      if (
        plugins.importers.invoke(
          entry.id,
          (importer) => {
            const accepted: unknown = importer.accept({ ...input, bytes: input.bytes?.slice() })
            if (typeof accepted !== 'boolean') throw Error('导入方式的匹配结果必须是布尔值')
            return accepted
          },
          'accept',
        )
      )
        return entry.id
    } catch (error) {
      failure = error
    }
  }
  if (failure !== undefined) throw failure
  throw Error('没有可用的导入方式')
}
export function inferImport(id: string, input: ImportInput, options?: TableInferenceOptions): unknown {
  return plugins.importers.invoke(
    id,
    (importer) =>
      copy(importer.infer({ ...input, bytes: input.bytes?.slice() }, options && { ...options })),
    'infer',
  )
}
export function shapeImport(id: string, base: HabitatSpec, inference: unknown): HabitatSpec {
  const safeBase = parseHabitat(base)
  return plugins.importers.invoke(
    id,
    (importer) => parseHabitat(importer.shape(copy(safeBase), copy(inference))),
    'shape',
  )
}
export function prepareImport(current: HabitatView, id: string, inference: unknown): HabitatSpec {
  const spec = shapeImport(id, current.spec, inference)
  // A full import replaces identities even when generated ids happen to match.
  if (current.environment.blockNewTasks && spec.tasks.length)
    throw Error('当前规则禁止新增待办，请先完成任务或撤销规则')
  return spec
}
export function importHabitat(base: HabitatSpec, text: string, name?: string): HabitatSpec {
  const input: ImportInput = { text, name }
  const id = findImporter(input)
  const current = readHabitat(openHabitat(base).session.current)
  return prepareImport(current, id, inferImport(id, input))
}
