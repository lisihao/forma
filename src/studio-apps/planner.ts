import { plugins } from '../plugins/runtime'
import { enumFields } from '../plugins/ai-manifest'
import { componentRegistry } from '../world-planner/components'
import { buildContext } from '../world-planner/context'
import type { WorldIR } from '../world-ir/ir'
import type { HabitatSpec } from '../composer/habitat'
import { selectLocal, type Decision } from './bridge'
import { glassSlots } from './windows'
import {
  direction,
  furnishing,
  furnishRoom,
} from '../../plugins/material-depth-interior/catalogue-room'

export async function planTools(
  spec: HabitatSpec,
  ir: WorldIR,
  minutes: number,
  request: string,
  turns: Decision[],
  signal: AbortSignal,
) {
  const { settings } = await import('../compute/client')
  const config = await settings(undefined, signal)
  const { registry } = componentRegistry(spec, minutes)
  const { slice } = await buildContext(registry, request, ir)
  const catalogue = slice.aiManifest
  if (!catalogue?.length) throw Error('没有适用此物件的扩展。')
  // Resolve private catalogue entries only for this machine's local selector.
  const manifest = plugins
    .aiManifest({
      local: config.routes.planning === 'apple',
      widgets: spec.widgets?.map((w) => w.type),
    })
    .filter((g) => catalogue.some((a) => a.id === g.id))
  const tools = manifest.flatMap((g) => g.tools)
  const assets = manifest.flatMap((g) => g.assets)
  const instructions =
    '你是本机三维应用的工具调度员。按用户目标选择最合适的一项工具。不得臆造新工具。窗户内景先看资产，匹配就用，缺少所需的室内类型就烘焙。只有用户请求查看目录才列出。工具表：\n' +
    tools.map((t) => t.id + ' ' + t.description).join('\n') +
    '\n已安装资产：' +
    assets.map((a) => a.title).join('、')
  const { tool } = await selectLocal(
    instructions,
    request,
    [{ key: 'tool', guide: '最符合需求的工具名', choices: tools.map((t) => t.id) }],
    turns,
    signal,
  )
  if (tool.startsWith('motion.'))
    return {
      tool,
      args: await (await import('../motion/planner')).planMotion(tool, request, turns, signal),
    }
  const desc = tools.find((t) => t.id === tool)!
  if (desc.plan === 'enums') {
    const fields = enumFields(desc.inputSchema)
    const args = await selectLocal(
      desc.description + '\n' + fields.map((f) => f.key + ' ' + f.guide).join('\n'),
      request,
      fields,
      turns,
      signal,
    )
    return { tool, args }
  }
  if (tool.startsWith('gpu3d.')) {
    const choices = (desc.inputSchema as { properties: { primitive: { enum: string[] } } }).properties
      .primitive.enum
    const primitive =
      choices.length === 1
        ? choices[0]
        : (
            await selectLocal(
              desc.description,
              request,
              [{ key: 'primitive', guide: '三维算力节点已启用的任务原语', choices }],
              turns,
              signal,
            )
          ).primitive
    return { tool, args: { description: request, primitive } }
  }
  if (tool === 'desktop.radio' || tool === 'desktop.browser') {
    const fields = Object.entries(
      (desc.inputSchema as { properties: Record<string, { enum?: string[] }> }).properties,
    ).map(([key, field]) => ({
      key,
      guide:
        key === 'action'
          ? '操作类型。开始播放选 play，已经在播放并要求换台才选 next。浏览网页选 open。'
          : '风格。器乐、轻音乐选 jazz，自然声浪选 sea。',
      choices: field.enum,
    }))
    const args = await selectLocal(desc.description, request, fields, turns, signal)
    return { tool, args }
  }
  if (tool === 'depth-interior.attach' || tool === 'depth-interior.bake') {
    const all = glassSlots(spec)
    if (!all.length) throw Error('当前设计没有可编辑的玻璃窗。')
    const floors = [...new Set(all.map((s) => String(s.floor)))]
    const ask = [
      { key: 'floor', guide: '用户指定的楼层数字。ground floor 是 1，未指定就选 1。', choices: floors },
    ]
    if (tool === 'depth-interior.attach') {
      if (!assets.length) throw Error('当前没有已安装的窗景。')
      ask.push({
        key: 'title',
        guide: '最符合装饰需求的一套已有室内资产',
        choices: assets.map((a) => a.title),
      })
    }
    const where = await selectLocal(
      '匹配窗户和室内设计。楼层用数字表示。一楼对应 1，二楼对应 2，更高楼层以此类推。',
      request,
      ask,
      turns,
      signal,
    )
    const window = all.filter((s) => String(s.floor) === where.floor).sort((a, b) => b.area - a.area)[0]
    const targetWindowIds = [window.id]
    if (tool === 'depth-interior.attach')
      return {
        tool,
        args: { packUri: assets.find((a) => a.title === where.title)!.uri, targetWindowIds },
      }
    const choices = [...furnishing]
    const r = await selectLocal(
      '布置用户要求的室内空间，选择四件不同家具。必须优先满足用户点名的物件。bookcase 是书架，floor lamp 是落地灯，records 是黑胶唱片，desk 是书桌。给方案起一个简短中文名。',
      request,
      [
        { key: 'first', guide: '用户点名的第一件家具', choices },
        { key: 'second', guide: '用户点名的第二件家具，不重复', choices },
        { key: 'third', guide: '与活动或音乐有关的陈设，不重复', choices },
        { key: 'fourth', guide: '让人能使用这个房间的桌椅或沙发', choices },
        {
          key: 'palette',
          guide: '暖光用 amber，海滨用 sea，复古红陶用 clay，林间用 forest。',
          choices: direction.shape.palette.options.slice(),
        },
        { key: 'wood', guide: '木材', choices: direction.shape.wood.options.slice() },
        { key: 'layout', guide: '家具集中摆在哪一侧', choices: direction.shape.layout.options.slice() },
        { key: 'title', guide: '方案名，不超过十个字' },
      ],
      turns,
      signal,
    )
    const furniture = [...new Set([r.first, r.second, r.third, r.fourth])]
    const proposal = direction.parse({
      ...{ palette: r.palette, layout: r.layout, wood: r.wood },
      furniture,
    })
    const title = r.title.trim().slice(0, 28)
    return {
      tool,
      args: {
        packId: 'room-' + crypto.randomUUID(),
        title,
        tags: [r.palette, r.wood, ...furniture],
        roomSceneIr: furnishRoom(title, proposal),
        windowSize: [6, 3.2],
        depthMeters: 4.9,
        quality: 'fast',
      },
      targetWindowIds,
    }
  }
  return { tool, args: tool === 'humanoit.sync' ? { motion: true } : {} }
}
