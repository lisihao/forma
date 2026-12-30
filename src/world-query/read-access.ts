import { readRecords } from '../composer/habitat-table'
import { entityId, readSnapshot, type WorldSnapshot } from './schema'

/** Detached scalar facts from exactly the entity and fields a user authorized. */
export type ReadResult =
  | { status: 'ok'; values: Record<string, number | string | boolean> }
  | { status: 'unauthorized' | 'missing_data' | 'stale_target' }

export type ColumnResult =
  | { status: 'ok'; values: number[] }
  | { status: 'unauthorized' | 'missing_data' | 'invalid_input' | 'stale_target' }

type EntityGrant = { id: string; instanceOf: string; fields: Set<string>; stale: boolean }
type Table = { headers: string[]; rows: string[][] }

const identifier = /^[a-zA-Z][a-zA-Z0-9_.:-]{0,127}$/
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

function consumerId(value: string): string {
  if (typeof value !== 'string' || !identifier.test(value)) throw Error('读取方标识无效')
  return value
}

const coordinates = ['position.x', 'position.y', 'position.z']
function fieldList(fields: string[]): string[] {
  if (
    !Array.isArray(fields) ||
    fields.length < 1 ||
    fields.length > 25 ||
    fields.some(
      (field) =>
        typeof field !== 'string' ||
        (!coordinates.includes(field) && !/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(field)),
    ) ||
    new Set(fields).size !== fields.length
  )
    throw Error('读取字段无效')
  return [...fields]
}

/**
 * Local, ephemeral authorization. The callback supplies the current world, not
 * a frozen projection. The application creates one gateway per workspace.
 */
export function createReadAccess(current: () => WorldSnapshot) {
  const entities = new Map<string, EntityGrant>()
  const columns = new Map<string, Map<string, number>>()
  let table: Table | undefined
  let tableVersion = 0

  function getEntity(id: string) {
    return readSnapshot(current()).entities.find((entity) => entity.id === id)
  }

  function grant(consumer: string, id: string, fields: string[]) {
    const owner = consumerId(consumer)
    const target = entityId.parse(id)
    const requested = fieldList(fields)
    const entity = getEntity(target)
    if (!entity) throw Error('读取目标不存在')
    if (
      requested.some(
        (field) =>
          field !== 'id' && !coordinates.includes(field) && !Object.hasOwn(entity.state, field),
      )
    )
      throw Error('读取字段不存在')
    entities.set(owner, {
      id: target,
      instanceOf: entity.instanceOf,
      fields: new Set(requested),
      stale: false,
    })
  }

  function revoke(consumer: string) {
    const owner = consumerId(consumer)
    entities.delete(owner)
    columns.delete(owner)
  }

  function read(consumer: string, id: string, fields: string[]): ReadResult {
    const owner = consumerId(consumer)
    const requested = fieldList(fields)
    const permission = entities.get(owner)
    if (!permission || permission.id !== id || requested.some((field) => !permission.fields.has(field)))
      return { status: 'unauthorized' }
    if (permission.stale) return { status: 'stale_target' }
    const entity = getEntity(permission.id)
    if (!entity || entity.instanceOf !== permission.instanceOf) {
      permission.stale = true
      return { status: 'stale_target' }
    }
    if (
      requested.some(
        (field) =>
          field !== 'id' && !coordinates.includes(field) && !Object.hasOwn(entity.state, field),
      )
    )
      return { status: 'missing_data' }
    const values: Record<string, number | string | boolean> = {}
    for (const field of requested)
      Object.defineProperty(values, field, {
        value:
          field === 'id'
            ? entity.id
            : coordinates.includes(field)
              ? entity.position[coordinates.indexOf(field)]
              : entity.state[field],
        enumerable: true,
        configurable: true,
        writable: true,
      })
    return { status: 'ok', values }
  }

  function clearTable() {
    // Versioning leaves existing grants recognizable as stale until re-granted.
    tableVersion++
    table = undefined
  }

  function setTable(text: string): string[] {
    clearTable()
    if (typeof text !== 'string' || text.length > 1_048_576) throw Error('表格过大或无效')
    const records = readRecords(text)
    if (!records.length || records.length > 5_001) throw Error('表格行数无效')
    const headers = records[0].cells.map((value) => value.trim())
    if (
      !headers.length ||
      headers.length > 256 ||
      headers.some((value) => !value || value.length > 128 || /[\r\n\t\x00-\x1f\x7f]/.test(value)) ||
      new Set(headers).size !== headers.length
    )
      throw Error('表头无效或重复')
    const rows = records.slice(1).map(({ cells }) => {
      if (cells.length !== headers.length) throw Error('表格列数不一致')
      return cells
    })
    table = { headers, rows }
    return [...headers]
  }

  function grantColumn(consumer: string, column: string) {
    const owner = consumerId(consumer)
    if (typeof column !== 'string' || !table?.headers.includes(column)) throw Error('表格列不存在')
    const grant = columns.get(owner) ?? new Map<string, number>()
    grant.set(column, tableVersion)
    columns.set(owner, grant)
  }

  function readColumn(consumer: string, column: string): ColumnResult {
    const owner = consumerId(consumer)
    if (typeof column !== 'string') throw Error('表格列无效')
    const version = columns.get(owner)?.get(column)
    if (version === undefined) return { status: 'unauthorized' }
    if (version !== tableVersion || !table) return { status: 'stale_target' }
    const index = table.headers.indexOf(column)
    if (index < 0 || !table.rows.length) return { status: 'missing_data' }
    const values: number[] = []
    for (const row of table.rows) {
      const cell = row[index].trim()
      const value = Number(cell)
      if (!decimal.test(cell) || !Number.isFinite(value)) return { status: 'invalid_input' }
      values.push(value)
    }
    return { status: 'ok', values }
  }

  return { grant, revoke, read, setTable, grantColumn, readColumn, clearTable }
}
