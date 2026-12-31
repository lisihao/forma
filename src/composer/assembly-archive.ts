// A scoped HTML already embeds its World IR. Keep that IR independently
// readable and store each identical assembly definition just once. Values,
// placement, part state, progress and any uncommitted fork stay independent.
type Fields = Record<string, unknown>
const record = (v: unknown): v is Fields => !!v && typeof v === 'object' && !Array.isArray(v)
function widgets(app: unknown) {
  if (!record(app) || !record(app.project) || !record(app.project.plan)) return []
  const spec = app.project.plan.habitat
  return record(spec) && Array.isArray(spec.widgets) ? spec.widgets : []
}
function source(ir: unknown, id: string) {
  if (!record(ir) || !Array.isArray(ir.objects)) return
  const items = ir.objects.filter((o: unknown) => record(o) && o.id === id)
  const o = items[0]
  if (items.length === 1 && o.kind === 'widget' && o.type === 'assembly' && record(o.config))
    return o.config.design
}

/** Both functions work on a private archive copy, never the live session. */
export function compactAssemblyConfigs(app: unknown, ir: unknown) {
  if (!ir) return
  for (const w of widgets(app)) {
    if (
      !record(w) ||
      w.type !== 'assembly' ||
      w.shared ||
      typeof w.id !== 'string' ||
      !record(w.config)
    )
      continue
    const d = w.config.design
    if (record(d) && JSON.stringify(d) === JSON.stringify(source(ir, w.id)))
      w.config.design = { fromWorldIR: w.id }
  }
}
export function restoreAssemblyConfigs(app: unknown, ir: unknown) {
  for (const w of widgets(app)) {
    if (!record(w) || w.type !== 'assembly' || !record(w.config)) continue
    const ref = w.config.design
    if (!record(ref) || !Object.hasOwn(ref, 'fromWorldIR')) continue
    const d = typeof w.id === 'string' && source(ir, w.id)
    if (
      w.shared ||
      Object.keys(ref).length !== 1 ||
      ref.fromWorldIR !== w.id ||
      !record(d) ||
      Object.hasOwn(d, 'fromWorldIR')
    )
      throw Error('离线装配引用与原始蓝图不匹配')
    w.config.design = structuredClone(d)
  }
}
