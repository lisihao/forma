import { z } from 'zod'
import type { FormaPlugin } from '../../src/plugins/types'
import { registerAI, type StudioTool } from '../../src/plugins/ai-manifest'
import { localToolReady } from '../../src/compute/availability'
import manifest from './plugin.json'

const slots = ['character', 'mirror']
const primary: StudioTool[] = [
  {
    id: 'humanoit.open',
    slots,
    scope: 'read',
    description: '打开写实捏人台，设计脸型、头发和服装。Open the portrait and wardrobe editor.',
    params: z.strictObject({}),
  },
  {
    id: 'humanoit.sync',
    slots,
    scope: 'editor',
    description: '把已穿衣的当前角色同步到房间，保留骨骼和选定动作。',
    params: z.strictObject({ motion: z.boolean().default(true) }),
  },
]
// Live native MCP descriptions supplement the bundled offline entry points.
// Discovery has no effect on authority. The editor enforces its own grants.
const live = new Map<object, StudioTool[]>()
export function attachNativeTools(owner: object, list: unknown) {
  const rows = z
    .array(
      z.object({
        name: z.string().regex(/^humanoit_[a-z0-9_]+$/),
        description: z.string().max(16000),
        inputSchema: z.record(z.string(), z.unknown()),
      }),
    )
    .max(512)
    .parse(list)
  if (new Set(rows.map((x) => x.name)).size !== rows.length) throw Error('重复的工具名称')
  live.clear()
  live.set(
    owner,
    rows.map((row) => ({
      id: 'humanoit.' + row.name,
      scope: 'editor',
      slots,
      description: row.description,
      params: z.record(z.string(), z.unknown()),
      inputSchema: row.inputSchema,
    })),
  )
  return () => {
    live.delete(owner)
  }
}
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    registerAI(host, {
      id: 'humanoit',
      title: manifest.title,
      forWidgets: ['assembly'],
      guidance: '通过更衣镜打开本机编辑器，先配对和授权再调用原生 MCP 工具。同步只留在本机。',
      tools: () => (localToolReady('humanoit') ? [...primary, ...[...live.values()].flat()] : []),
    })
    return () => live.clear()
  },
}
export default plugin
