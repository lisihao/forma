import { Group, PointLight, Vector3 } from 'three'
import type { Projection } from './layout'
import type { AppearanceBinding } from './space-contract'

/** A rendering-only lamp. Its position is relative to the owning object's origin.
 * `part` selects an emissive visual part, not a separate transform. */
export type LightBinding = NonNullable<AppearanceBinding['light']>
export type LightValue = {
  id: string
  position: { x: number; y: number; z: number }
  intensity: number
  color: number
  rangeM: number
  part?: number
}
const MAX_LIGHTS = 3
const MAX_CANDELA = 3000

/** The object basis is the same as worldPiece: yaw rotates x toward +z. */
export function projectBoundLight(row: Projection['rows'][number]): LightValue | undefined {
  const binding = row.item.appearance?.light
  if (!binding) return undefined
  const { field, x, y, z, color, cdPerUnit, rangeM, part } = binding
  const pose = row.object.pose
  if (
    typeof field !== 'string' ||
    !Object.hasOwn(row.object.fields, field) ||
    ![x, y, z, pose.x, pose.z, pose.yaw, row.object.fields[field], cdPerUnit, rangeM].every(
      Number.isFinite,
    ) ||
    !Number.isSafeInteger(color) ||
    color < 0 ||
    color > 0xffffff ||
    cdPerUnit < 0 ||
    rangeM <= 0 ||
    (part !== undefined && (!Number.isSafeInteger(part) || part < 0))
  )
    throw Error('无效的灯光绑定')
  const c = Math.cos(pose.yaw),
    s = Math.sin(pose.yaw)
  return {
    id: row.id,
    position: { x: pose.x + x * c - z * s, y, z: pose.z + x * s + z * c },
    intensity: Math.min(MAX_CANDELA, Math.max(0, row.object.fields[field] * cdPerUnit)),
    color,
    rangeM,
    ...(part === undefined ? {} : { part }),
  }
}

/** Synchronize a stable set of point lights with a validated world snapshot.
 * No animation frame or shadow maps are created by this manager. */
export function createBoundLights(parent: Group, exposure = 1) {
  if (!Number.isFinite(exposure) || exposure <= 0) throw Error('灯光曝光比例必须为正数')
  const active = new Map<string, { light: PointLight; home: Vector3; data: LightValue }>()
  let disposed = false
  function sync(rows: Projection['rows']) {
    if (disposed) throw Error('灯光绑定已释放')
    const next = rows.map(projectBoundLight).filter((x): x is LightValue => !!x)
    if (next.length > MAX_LIGHTS || new Set(next.map((x) => x.id)).size !== next.length)
      throw Error('灯光绑定数量或身份无效')
    const keep = new Set(next.map((x) => x.id))
    for (const [id, current] of active)
      if (!keep.has(id)) {
        parent.remove(current.light)
        current.light.dispose()
        active.delete(id)
      }
    for (const data of next) {
      let current = active.get(data.id)
      if (!current) {
        const light = new PointLight(data.color, data.intensity * exposure, data.rangeM, 2)
        light.castShadow = false
        current = { light, home: new Vector3(), data }
        active.set(data.id, current)
        parent.add(light)
      }
      current.light.color.setHex(data.color)
      current.light.intensity = data.intensity * exposure
      current.light.distance = data.rangeM
      current.home.set(data.position.x, data.position.y, data.position.z)
      current.light.position.copy(current.home)
      current.data = data
    }
  }
  return {
    sync,
    /** Temporary root-drag transform; reapplying an offset never accumulates drift. */
    preview(id: string, x: number, z: number) {
      if (![x, z].every(Number.isFinite)) throw Error('无效的灯光偏移')
      const current = active.get(id)
      if (current) current.light.position.copy(current.home).add(new Vector3(x, 0, z))
    },
    snapshot(): LightValue[] {
      return Array.from(active.values(), ({ data, light }) => ({
        ...data,
        position: { x: light.position.x, y: light.position.y, z: light.position.z },
      }))
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const current of active.values()) {
        parent.remove(current.light)
        current.light.dispose()
      }
      active.clear()
    },
  }
}
