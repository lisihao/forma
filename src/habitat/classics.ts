import { optionalExamples } from '../../examples/habitat/optional'
import personal from '../../examples/habitat/personal-study.json'
import sprint from '../../examples/habitat/sprint-board.json'
import cafe from '../../examples/habitat/cafe-day.json'
import studio from '../../examples/habitat/studio-ops.json'
import { habitatSchema } from '../composer/habitat'

export const classics = () => [
  personal,
  studio,
  sprint,
  cafe,
  ...optionalExamples.filter((spec) => habitatSchema.safeParse(spec).success),
]
