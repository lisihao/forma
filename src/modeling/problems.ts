/** Examples of host-supplied tasks. Neither the contract compiler nor the
 * review controller knows about lighting, pendulums, or these adapters. */
import { type Problem, type Program, type Port, makeCard, admit } from './contract'
import { checkMix, type Pair } from './mix'
import { pendulumInputs, pendulumProgram, verifyPendulum } from './pendulum'

function port(label: string, unit: string, min: number, max: number): Port {
  return { label, unit, min, max }
}
export const galleryProblem: Problem = {
  spec: {
    key: 'gallery.fixed@1',
    goal: '满足两处最低净照度 p 和 q。400x + 100y ≥ p，100x + 300y ≥ q。使 12x + 8y 瓦最小。无解时返回 valid=0。',
    assumptions: {
      response: '固定灯位，净照度按所列系数线性叠加',
      cost: '两灯全开分别为 12 和 8 W，功率线性',
      dimming: '两路连续调光，均在 0 到 1 之间',
    },
    inputs: { p: port('第一处净照度', 'lx', 0, 850), q: port('第二处净照度', 'lx', 0, 850) },
    outputs: { x: port('第一路', '1', 0, 1), y: port('第二路', '1', 0, 1) },
  },
  witnesses: [
    [0, 0],
    [280, 240],
    [480, 240],
    [400, 100],
    [100, 300],
    [150, 310],
    [500, 400],
    [500.2, 350],
    [499, 401],
    [281.52, 19.4],
    [100, 395],
    [47.2, 290.9],
  ].map(([p, q]) => ({ p, q })),
  verify: ({ p, q }, out) => {
    const mix = {
      matrix: [
        [400, 100],
        [100, 300],
      ] as [Pair, Pair],
      cost: [12, 8] as Pair,
      demand: [p, q] as Pair,
      steps: 0,
    }
    const c = checkMix(mix, out ? [out.x, out.y] : null)
    if (!c.ok) return { ok: false, reason: '没有满足两项要求或无法证明最低功率。' + c.reason }
    if (!out) return { ok: true, reason: '两路全开仍有缺口' }
    return {
      ok: true,
      reason: '满足两项要求，功率与对偶下界在容差内一致',
      evidence: { lowerBound: c.lowerBound!, power: 12 * out.x + 8 * out.y },
    }
  },
}
// The replayable answer to an already formalized, fixed-coefficient task.
export const galleryProgram: Program = {
  valid: '(p<=500)*(q<=400)',
  outputs: {
    x: 'min(1,max(0,(p-100)/400,(q-300)/100,min(p/400,(3*p-q)/1100)))',
    y: 'min(1,max(0,(p-400)/100,(q-100)/300,min(q/300,(4*q-p)/1100)))',
  },
}
export const galleryCard = makeCard(
  galleryProblem.spec,
  galleryProgram,
  '连续线性响应下，最小功率在可行域的边界交点取得。平方响应会改变可行域。',
  '保持另一路熄灭，测量半档增量是否等于满档的一半。另测混合响应以排查耦合。',
)
export const clockProblem: Problem = {
  spec: {
    key: 'pendulum.length@1',
    goal: '为目标节拍和释放角设计理想单摆的长度。相对目标的绝对节拍误差不得超过 0.001 BPM。',
    assumptions: {
      ideal: '质点、无阻尼、重力加速度 9.81 m/s²',
      beat: '从一端摆到另一端为一拍，完整周期两拍',
      angle: '从静止释放，幅角 a 以弧度输入，范围 1° 至 60°',
    },
    inputs: { bpm: port('节拍', 'BPM', 60, 200), a: port('幅角', 'rad', Math.PI / 180, Math.PI / 3) },
    outputs: { length: port('摆长', 'm', 0.01, 1.1) },
  },
  witnesses: [60, 90, 120, 150, 200].flatMap((bpm) =>
    [1, 6, 14, 37, 55, 60].map((a) => pendulumInputs(bpm, a)),
  ),
  verify: ({ bpm, a }, out) => {
    if (!out) return { ok: false, reason: '域内存在正摆长' }
    const { ok, actualBpm, errorBpm } = verifyPendulum({ bpm, a }, out.length)
    return {
      ok,
      reason: ok ? '独立积分通过' : '独立积分复算偏差超过 0.001 BPM',
      evidence: { actualBpm, errorBpm },
    }
  },
}
export const clockCard = makeCard(
  clockProblem.spec,
  pendulumProgram,
  '振幅会拉长周期。用关于释放角的八阶近似反求摆长。小角度近似忽略此项。',
  '固定节拍，把初始角从 1° 调到 60°，用独立椭圆积分复算实际节拍。',
)
export function exampleModels() {
  return { gallery: admit(galleryProblem, galleryCard), clock: admit(clockProblem, clockCard) }
}
