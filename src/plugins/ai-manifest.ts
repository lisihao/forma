import { z } from 'zod'
import type { PluginHost, AffordanceExtension } from './types'
import { assertPlainData } from '../modeling/plain-data'

export type ToolScope = 'read' | 'preview' | 'make' | 'device' | 'editor'
export type ToolAsset = { uri: string; title: string; tags: string[]; private?: boolean }
export type ToolHost = {
  /** This is a live, host-owned lease. Never accept permissions from a model. */
  allows(scope: ToolScope, id: string): boolean
  effect(id: string, input: unknown, signal: AbortSignal): unknown | Promise<unknown>
}
export type StudioTool = {
  id: string
  description: string
  slots: string[]
  scope: ToolScope
  params: z.ZodType
  /** Use only finite string choices, validated again at invocation. */
  plan?: 'enums'
  run?: (input: unknown, host: ToolHost, signal: AbortSignal) => unknown | Promise<unknown>
  /** The full schema is available locally. The planner receives a bounded index. */
  inputSchema?: Record<string, unknown>
}
export type Toolset = {
  id: string
  title: string
  forWidgets: string[]
  guidance: string
  resources?: readonly string[]
  /** Public, JSON-only provider metadata. Never include local settings or credentials. */
  metadata?: () => Record<string, unknown> | undefined
  assets?: () => ToolAsset[]
  tools: () => StudioTool[]
}
export const toolNamespace = 'ai-tools'
export function registerAI(host: PluginHost, group: Toolset) {
  if (!/^[a-z][a-z0-9-]{0,48}$/.test(group.id) || !group.forWidgets.length)
    throw Error('Invalid tool provider')
  return host.affordances.register({
    id: group.id,
    title: group.title,
    world: toolNamespace,
    ...(group.resources && { resources: group.resources }),
    install: () => group,
  })
}
export function toolset(entry: AffordanceExtension | undefined) {
  if (entry?.world !== toolNamespace) return
  return (entry.install as () => Toolset)()
}
export type ToolQuery = {
  widgets?: readonly string[]
  local?: boolean
  detail?: boolean
  ids?: readonly string[]
}
export function describeTools(entries: AffordanceExtension[], query: ToolQuery = {}) {
  return entries.flatMap((entry) => {
    const g = toolset(entry)
    if (!g || (query.widgets && !g.forWidgets.some((x) => x === '*' || query.widgets!.includes(x))))
      return []
    const seen = new Set<string>()
    const available = g.tools()
    const tools = available.flatMap((t) => {
      if (!t.id.startsWith(g.id + '.') || seen.has(t.id) || !t.slots.length)
        throw Error('Invalid AI tool ' + t.id)
      seen.add(t.id)
      if (query.ids && !query.ids.includes(t.id)) return []
      if (!query.detail && t.inputSchema) return []
      const schema = t.inputSchema ?? z.toJSONSchema(t.params, { io: 'input', unrepresentable: 'any' })
      const { $schema: _dialect, ...inputSchema } = schema
      return [
        {
          id: t.id,
          description: t.description,
          slots: t.slots,
          scope: t.scope,
          ...(t.plan && { plan: t.plan }),
          inputSchema,
        },
      ]
    })
    if (!tools.length) return []
    const assets = (g.assets?.() ?? []).filter((a) => !a.private || query.local).slice(0, 48)
    const native = available.filter((t) => !!t.inputSchema).map((t) => t.id)
    const metadata = g.metadata?.()
    const data = {
      id: g.id,
      title: g.title,
      guidance: g.guidance,
      ...(metadata && { metadata }),
      assets,
      tools,
      ...(native.length && !query.detail && !query.ids ? { native } : {}),
    }
    assertPlainData(data)
    return [structuredClone(data)]
  })
}
export type AIManifest = ReturnType<typeof describeTools>
export function enumFields(schema: Record<string, unknown>) {
  const props = schema.properties as
    Record<string, { enum?: unknown[]; description?: string }> | undefined
  if (!props || !Object.keys(props).length || Object.keys(props).length > 8)
    throw Error('工具缺少有限选项')
  return Object.entries(props).map(([key, f]) => {
    if (
      !Array.isArray(f.enum) ||
      !f.enum.length ||
      f.enum.length > 32 ||
      f.enum.some((x) => typeof x !== 'string' || !x.trim())
    )
      throw Error('参数不属于枚举 ' + key)
    return { key, guide: f.description || key, choices: f.enum as string[] }
  })
}
