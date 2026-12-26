import { materials } from '../material-matsynth/kernel'
import type { GenerateRequest } from './proposal'

export const instruction =
  'Design a novel desktop object. Return a single ForgeProposal JSON object. No prose, fences, tools, or executable code. Use only Sculta-Pipe in source.'
const syntax = `你是造物师。按需求独立设计轮廓、比例、材质与条件。只返回 JSON。
用 Sculta-Pipe 原文创作，不含代码围栏、注释、材质或规则。Z 向上。每行一个独立实体，英文名 = 函数(数字)。以下仅为参数语法示例：
slab = box(36,25,4,z0=0)
rod = cyl(3,20,z0=4)
orb = sphere(8,at=(0,0,38))
rim = revolve([(0,24),(9,24),(6,30),(0,30)],segs=32)
box 宽深高、cyl 半径高度，z0 是底部高度；sphere 给球心。revolve 是一条绕 Z 轴旋转的 (半径,高度) 剖面，首末半径 0，中间半径为正。构成 1–7 个不同命名的水密实体，相邻实体上下接触，不要重叠或悬空。自行计算数值，不复制示例。
materials 中每个实体恰好一次，part 与等号左侧完全同名。matter 只能选 ${materials.join(',')}。tint 选 natural/brass/copper/ebony/ivory。可选 emitter:true 标明发光部件，省略则整体发光。
rule 只绑定 1 个指标。spent 支出，surplus 结余，over 超出预算的金额（未超支为 0），pending 待办数，completed 完成数。op 选 > >= < <= ==；threshold 为数值，任务用整数。when 必须独立写同一比较，如 pending == 0。不要臆造数值。actions 数组可含 lift 升起、tilt 倾斜、spin 转向、glow 发光。color 选 amber/warm/mint/blue。message 为简短管家台词，无则空字符串。click 选 turn/lift/tilt/glow。`
const shape =
  '在 source 里用换行分隔代码行，首行 units("mm")。完整字段 {title,source,materials:[{part,matter,tint}],rule:{metric,op,threshold,when,actions,color,message},click}。'
export function forgePrompt(
  input: GenerateRequest,
  repair?: {
    round: number
    draft: unknown
    error: string
    scope?: 'rule' | 'geometry' | 'materials' | 'assembly'
    parts?: readonly string[]
  },
) {
  // Foundation Models already sees all 27 materials and action enums in
  // ForgeSchema. Keep its short-context grammar card free of a complete item.
  const card =
    input.provider === 'device'
      ? `Design this new tabletop object in Sculta-Pipe: ${JSON.stringify(input.prompt)}
Prefer ONE material row for a single turned solid. Draw a unique silhouette for this item. Field line is a SINGLE assignment in this syntax, invent the name and radii: shape = revolve([(0,0),(R,0),(r,h),(R,H),(0,H)],segs=32)
Use concrete (radius,height) numbers. Start and end on the axis. All middle radii positive. For flat designs: name = box(width,depth,height,z0=bottom) or name = cyl(radius,height,z0=bottom). Z up, mm. Adjacent solids must touch without overlap. Write the name and = at the start of line. End line with ) and nothing after it. No trailing comma.
Rule: write one comparison in when, e.g. "completed >= 3". Repeat the SAME variable, operator and number in metric, op, threshold. pending 待办数, completed 已完成数, over 超支额 (zero within budget), spent 总额, surplus 结余. Use only requested actions: glow 亮光, tilt 倾斜, lift 升起, spin 旋转. Click defaults to turn.`
      : syntax + '\n' + shape
  const context = '空间字段（只读标签）' + JSON.stringify(input.workspace)
  const request = '用户需求 ' + JSON.stringify(input.prompt)
  if (repair?.scope === 'materials') {
    return [
      request,
      'Matsynth 核对失败：' + repair.error,
      '请为下列每个实际部件指定一种材质和色调，part 复制原名：' + JSON.stringify(repair.parts),
    ].join('\n')
  }
  if (repair?.scope === 'rule') {
    return [
      context,
      '上个模型输出被拒绝。下面是诊断，数字是测试输入，不能当成用户要求。',
      JSON.stringify(repair.error),
      '从原文重新提取用户要的那条规则。用英文变量名和原文给出的数值独立写出 when 比较。仔细区分触发动作和点击动作。tilt 倾斜，glow 发光，lift 升起，spin 旋转。',
      request,
    ].join('\n')
  }
  if (repair?.scope === 'assembly' || repair?.scope === 'geometry') {
    // On the first repair the model can refer to its own rejected statement
    // and choose a different primitive. Only the last repair narrows the
    // grammar to a single profile with independently chosen radii.
    const draft = repair.draft
    const source =
      draft && typeof draft === 'object' && 'source' in draft && typeof draft.source === 'string'
        ? draft.source
        : ''
    const redraw =
      repair.round === 1
        ? [
            'Rejected code: ' + JSON.stringify(source).slice(0, 550),
            'Redraw it as ONE solid that matches the request. In line write exactly one complete assignment with an English name and literal numbers. No material, semicolon, trailing comma or comments. Choose the closest shape and invent dimensions. Valid syntax:',
            'block = box(30,22,6)',
            'ball = sphere(12)',
            'rod = cyl(8,25)',
            'turned = revolve([(0,0),(18,0),(14,26),(6,32),(0,32)],segs=32)',
          ]
        : [
            '只写一个完整旋转体，包含整个物件轮廓。line 只填写一行以英文名开头的 Sculta-Pipe 赋值语句。括号后立刻结束，绝无 .paint、材质、逗号或后缀。语法为 name = revolve([(0,0),(a,0),(b,h),(c,H),(0,H)],segs=32) ，用实际数字替换变量，轮廓自行设计。',
          ]
    return [
      context,
      'Previous output rejected. Exact host diagnostics (not design inputs):',
      JSON.stringify(repair.error),
      ...redraw,
      request,
    ].join('\n')
  }
  const previous = repair
    ? '\n上一轮草案 ' +
      JSON.stringify(repair.draft ?? null).slice(0, 3500) +
      '\n宿主拒绝原因 ' +
      JSON.stringify(repair.error) +
      '\n请修正上述错误，保留用户要求，重新输出完整草案。'
    : ''
  return [card, context, previous, request].filter(Boolean).join('\n')
}
