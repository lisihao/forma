import {
  facadeBlueprint,
  facadeObservation,
  dimensionsSchema,
  type Dimensions,
} from '../world-ir/design-inference'

export function createDesignBrief(
  raw: unknown,
  requested: Dimensions = {},
  measuredInput: Dimensions = {},
) {
  const observation = facadeObservation.parse(raw)
  const user = dimensionsSchema.parse(requested)
  const measured = dimensionsSchema.parse(measuredInput)
  if (Object.keys(measured).some((key) => Object.hasOwn(user, key)))
    throw Error('同一尺寸不能同时标为用户指定与实测。')
  const blueprint = facadeBlueprint(observation, { ...measured, ...user })
  const roof = {
    flat: '平屋顶',
    gable: '双坡屋顶',
    hip: '四坡屋顶',
    shed: '单坡屋顶',
    unknown: '不确定',
  }[observation.roof]
  const colour = {
    white: '白色',
    beige: '米色',
    grey: '灰色',
    brown: '棕色',
    red: '红色',
    dark: '深色',
    other: '其他',
  }[observation.wallColour]
  const config = blueprint.objects[0]
  if (config.kind !== 'widget') throw Error('设计蓝图无效')
  const values = (config.config as { design: { parameters: { key: string; initial: number }[] } })
    .design.parameters
  const inferred = Object.fromEntries(
    values
      .filter((p) => !Object.hasOwn(user, p.key) && !Object.hasOwn(measured, p.key))
      .map((p) => [p.key, p.initial]),
  )
  return {
    brief: {
      observations: [
        observation.description,
        `视觉判断：${observation.storeys} 层、${observation.windows} 扇窗、${observation.doors} 个门；屋顶 ${roof}，墙面 ${colour}。`,
      ],
      dimensions: {
        user,
        measured,
        inferred,
        unconfirmed: ['实际尺度待定；推断数值仅供预览，深度、侧面、背面和遮挡部分须确认。'],
      },
      uncertainties: [
        observation.uncertainty,
        '模型判断可能有误。门窗的位置与尺寸由规则假设，窗门开口、屋顶、侧背面及室内家具是概念设计，不是实测复原。',
        ...(observation.doors === 0 ? ['图片未确认入口；为可进入的概念方案增加了一个推断入口。'] : []),
      ],
    },
    blueprint,
  }
}
