import type { ComponentProgram } from '../../src/plugins/types'
import { compileAssembly, type AssemblyConfig } from '../../src/composer/assembly'
import { rankedChoice } from '../../src/world-capabilities/ranked-choice'
import { visibleSamples } from '../../src/world-spatial/visibility'
import type { Obstacle, Ray } from '../../src/world-spatial/schema'
import { solarTime } from '../world-coastal-valley/sky'
import { Vector3 } from 'three'

// A component with one regular bank of elongated, pivoting vertical blades.
// Derive the observation aperture in local metres from compiled geometry.
// Names, materials, template source and the current camera play no role.
export function activeScreen(config: AssemblyConfig, compiled = compileAssembly(config)) {
  const { steps, progress, values } = compiled
  for (const part of config.design.components ?? []) {
    for (const key of part.parameters) {
      const param = config.design.parameters.find((p) => p.key === key)!
      if (
        !['°', '度', 'deg'].includes(param.unit) ||
        ![param.min, param.max, param.step].every(Number.isInteger) ||
        param.min < -90 ||
        param.max > 90 ||
        (param.max - param.min) / param.step > 62
      )
        continue
      const blade = config.design.steps
        .flatMap((s) => s.pieces)
        .find((p) => p.component === part.id && p.repeat !== undefined && p.rotate?.[1] === key)
      if (!blade) continue
      const bank = steps
        .slice(0, progress)
        .flatMap((s) => s.pieces.filter((p) => p.component === part.id))
      if (bank.length < 3 || bank.length > 96) continue
      const first = bank[0]
      const pitch = bank[1].at[0] - first.at[0]
      const [width, height, depth] = first.size
      if (
        !pitch ||
        height < Math.max(width, depth) * 2 ||
        bank.some(
          (p, i) =>
            p.shape !== 'box' ||
            p.rotate[0] ||
            p.rotate[2] ||
            p.rotate[1] !== values[key] ||
            p.size.some((v, j) => v !== first.size[j]) ||
            Math.abs(p.at[0] - first.at[0] - i * pitch) > 1e-5 ||
            p.at[1] !== first.at[1] ||
            p.at[2] !== first.at[2],
        )
      )
        continue
      return {
        part: part.id,
        param,
        state: {
          bladeWidth: width,
          bladeHeight: height,
          bladeDepth: depth,
          bladeCount: bank.length,
          bladePitch: Math.abs(pitch),
          orientation: config.angle,
        },
      }
    }
  }
}

export function assemblyPrograms(config: AssemblyConfig): ComponentProgram[] {
  const bank = activeScreen(config)
  if (!bank) return []
  const { part, param, state } = bank
  const fallback = Math.abs(param.min) < Math.abs(param.max) ? param.min : param.max
  return [
    {
      id: 'orient-' + param.key.replaceAll('_', '-'),
      part,
      parameter: param.key,
      stateKey: param.key,
      title: '格栅自动遮阳',
      verbs: ['自动遮阳', '遮阳', '调整格栅', '调格栅', '调节格栅', '转动百叶'],
      action: 'orient-blades',
      example: '下午自动遮阳，保留至少 20% 的正面视野。',
      recipe: rankedChoice,
      signal: { target: 'solar-clock', field: 'minutes' },
      reads: [{ part, fields: Object.keys(state), label: '格栅的尺寸、间距、数量与朝向' }],
      objective: '直射遮挡',
      constraint: { label: '正面视野', aliases: ['视野', '海景', '视线'], minimum: 20 },
      measure(facts) {
        const f = facts[part]
        const width = Number(f.bladeWidth),
          height = Number(f.bladeHeight),
          depth = Number(f.bladeDepth),
          count = Number(f.bladeCount),
          pitch = Number(f.bladePitch)
        const minutes = Number(facts.signal.minutes)
        const solar = solarTime(minutes)
        const sun = solar.direction.applyAxisAngle(
          new Vector3(0, 1, 0),
          (-Number(f.orientation) * Math.PI) / 180,
        )
        const reach = Math.hypot(width, depth) / 2 + 0.001
        const n = 96
        const front: Ray[] = [],
          light: Ray[] = []
        const ray = sun.multiplyScalar(reach / Math.max(0.02, Math.abs(sun.z)))
        for (let i = 0; i < n; i++) {
          const x = ((i + 0.5) * count * pitch) / n - pitch / 2
          const y = height * ((i % 5) / 5 - 0.4)
          front.push({ from: [x, y, -reach], to: [x, y, reach] })
          light.push({ from: [x - ray.x, y - ray.y, -ray.z], to: [x + ray.x, y + ray.y, ray.z] })
        }
        const candidates = []
        for (let value = param.min; value <= param.max; value += param.step) {
          const boxes: Obstacle[] = Array.from({ length: count }, (_, i) => ({
            id: 'fin-' + i,
            kind: 'blade',
            center: [i * pitch, 0, 0],
            bounds: [width, height, depth],
            yaw: (value * Math.PI) / 180,
          }))
          const retained = Math.round((100 * visibleSamples(boxes, front)) / n)
          const score = Math.round(100 * (1 - visibleSamples(boxes, light) / n))
          candidates.push({ value, retained, score })
        }
        return { active: minutes >= 720 && solar.elevation > 0, fallback, candidates }
      },
    },
  ]
}
