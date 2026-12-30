import type { ComponentProgram } from '../../src/plugins/types'
import { localPoint } from '../../src/world-spatial/geometry'
import { MODEL_SCALE, facadeSchema } from './model'
import { shadeSamples } from './shade'
import { rankedChoice } from '../../src/world-capabilities/ranked-choice'

const xyz = ['position.x', 'position.y', 'position.z']
/** The visible bench and aperture have their own live, world-space anchors.
 * Undo the tabletop scale and yaw only once before sampling the model. */
export const screenControl: ComponentProgram = {
  recipe: rankedChoice,
  id: 'adaptive-screen',
  title: '调节格栅',
  verbs: ['调格栅', '调整格栅', '调节格栅', '格栅角度', '遮阳', '调整叶片', '调节叶片', '转动格栅'],
  example: '西晒时自动调节格栅，从长凳看海，保留至少 80% 的视野。',
  part: 'screen',
  parameter: 'tilt',
  action: 'tilt',
  stateKey: 'tiltDeg',
  reads: [
    {
      part: 'screen',
      fields: ['widthMm', 'pitchMm', 'radiusMm', 'angleDeg'],
      label: '窗宽、格栅间距、圆角和朝向',
    },
    { fields: xyz, label: '模型原点' },
    { part: 'bench', fields: [...xyz, 'eyeHeightMm'], label: '长凳位置与眼高' },
  ],
  signal: { target: 'solar-clock', field: 'minutes' },
  objective: '格栅挡光',
  constraint: { label: '坐席视野', aliases: ['视野', '视线', '海景', '看海', '窗景'], minimum: 80 },
  measure({ screen, bench, root, signal }) {
    const c = facadeSchema.parse({
      width: screen.widthMm,
      pitch: screen.pitchMm,
      radius: screen.radiusMm,
      angle: screen.angleDeg,
    })
    const [dx, dy, dz] = xyz.map((k) => (Number(bench[k]) - Number(root[k])) / MODEL_SCALE)
    const eye = localPoint(
      [0, 0, 0],
      (-c.angle * Math.PI) / 180,
      dx,
      dy + Number(bench.eyeHeightMm) / 1000,
      dz,
    )
    const result = shadeSamples(c, Number(signal.minutes), eye)
    return {
      active: result.active,
      fallback: 0,
      candidates: result.samples.map(({ angle, shade, view }) => ({
        value: angle,
        score: shade,
        retained: view,
      })),
    }
  },
}
