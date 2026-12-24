import Foundation
import FoundationModels

/// Scene authoring returns data only. Neither the local model nor an imported
/// plan can issue commands to the host, access a URL, or modify a live world.
@available(macOS 27.0, *)
enum SceneSchema {
  static func lanes() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    return try GenerationSchema(root: S(name: "Lanes", properties: [
      .init(name: "decision", description: "写明分区和物件则 apply，否则 clarify", schema:S(name:"LaneDecision", anyOf:["apply","clarify"])),
      .init(name: "error",description:"apply 时为空字符串",schema:S(type:String.self)),
      .init(name: "title",description:"完整照抄应用名称，不含动词和标点",schema:S(type:String.self)),
      .init(name: "lanes",description:"逐一照抄分区名称",schema:S(arrayOf:S(type:String.self))),
      .init(name: "names",description:"逐一照抄物件名称",schema:S(arrayOf:S(type:String.self))),
    ]),dependencies:[])
  }
  static func make() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    let item = S(name: "SceneItem", properties: [
      .init(name: "name", description: "完整物件名称，不包含数值或单位", schema: S(type: String.self)),
      .init(name: "amount", description: "原文中的初值。计数器未写初值为0", schema: S(type: Double.self)),
    ])
    return try GenerationSchema(root: S(name: "Scene", properties: [
      .init(name: "decision", description: "能构建则 apply，无关或需外部服务则 clarify", schema: S(name: "SceneDecision", anyOf: ["apply","clarify"])),
      .init(name: "error", description: "apply 必须留空", schema: S(type: String.self)),
      .init(name: "title", description: "此应用的简短中文标题，不要加引号或动词", schema: S(type: String.self)),
      .init(name: "style", description: "建筑 tower、容器 vessel、堆叠 stack、树丛 grove、雕塑 exhibit", schema: S(name: "Form", anyOf: ["tower","vessel","stack","grove","exhibit"])),
      .init(name: "layout", description: "直排 row、弧形 arc、网格 grid", schema: S(name: "Arrangement", anyOf: ["row","arc","grid"])),
      .init(name: "metric", description: "每个物件可调的数量名称", schema: S(type: String.self)),
      .init(name: "unit", description: "统一的原始单位，未知留空", schema: S(type: String.self)),
      .init(name: "items", description: "按原文顺序，1至8个物件，不添加汇总或阈值", schema: S(arrayOf:item)),
      .init(name: "readout", description: "联动计算的中文名称", schema: S(type: String.self)),
      .init(name: "aggregation", description: "聚合方式：合计 sum、均值 avg、最小 min、最大 max、极差 spread、加权线性 linear", schema: S(name: "Aggregation", anyOf: ["sum","avg","min","max","spread","linear"])),
      .init(name: "weights", description: "仅 aggregation=linear 时填写与 items 等长的系数数组，其余留空数组", schema: S(arrayOf: S(type: Double.self))),
      .init(name: "constant", description: "公式附加常数项，无常数时填 0", schema: S(type: Double.self)),
    ]), dependencies: [])
  }
  static func app() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    let item = S(name: "SceneItem", properties: [
      .init(name: "name", description: "完整物件名称，不包含数值或单位", schema: S(type: String.self)),
      .init(name: "amount", description: "原文中的初值。计数器未写初值为0", schema: S(type: Double.self)),
    ])
    return try GenerationSchema(root: S(name: "AppScene", properties: [
      .init(name: "decision", description: "能构建则 apply，无关或需外部服务则 clarify", schema: S(name: "SceneDecision", anyOf: ["apply","clarify"])),
      .init(name: "error", description: "apply 必须留空", schema: S(type: String.self)),
      .init(name: "layout", description: "照原文选择摆放；未指定为直排", schema: S(name: "Arrangement", anyOf: ["直排","弧形","网格"])),
      .init(name: "mode", description: "调整物件数值选数值；点选项目参与合计选点选；点击增加计数选计数。默认数值", schema: S(name: "InteractionMode", anyOf: ["数值", "点选", "计数"])),
      .init(name: "condition", description: "逐字对照要求选行为。标记、提醒不拦截；不能越界是硬限制。", schema: S(name: "Rule", anyOf: ["无限制","单项超过标红","单项达到标红","单项低于标红","单项小于等于标红","合计超出提醒","合计不能超过","合计必须低于","合计不能少于","合计必须高于","单项不能超过","单项必须低于","单项不能少于","单项必须高于"])),
      .init(name: "value", description: "触发上述规则的阈值，没有填 0", schema: S(type: Double.self)),
      .init(name: "memory", description: "仅明确要求保留历史时填次数，没有填 0", schema: S(type: Int.self)),
      .init(name: "title", description: "此应用的简短中文标题，不要加引号或动词", schema: S(type: String.self)),
      .init(name: "style", description: "建筑 tower、容器 vessel、堆叠 stack、树丛 grove、雕塑 exhibit", schema: S(name: "Form", anyOf: ["tower","vessel","stack","grove","exhibit"])),
      .init(name: "metric", description: "每个物件可调的数量名称", schema: S(type: String.self)),
      .init(name: "unit", description: "统一的原始单位，未知留空", schema: S(type: String.self)),
      .init(name: "items", description: "按原文顺序，1至8个物件，不添加汇总或阈值", schema: S(arrayOf:item)),
      .init(name: "readout", description: "联动计算的中文名称", schema: S(type: String.self)),
      .init(name: "aggregation", description: "聚合方式：合计 sum、均值 avg、最小 min、最大 max、极差 spread、加权线性 linear", schema: S(name: "Aggregation", anyOf: ["sum","avg","min","max","spread","linear"])),
      .init(name: "weights", description: "仅 aggregation=linear 时填写与 items 等长的系数数组，其余留空数组", schema: S(arrayOf: S(type: Double.self))),
      .init(name: "constant", description: "公式附加常数项，无常数时填 0", schema: S(type: Double.self)),
    ]), dependencies: [])
  }
  static let appInstructions = """
  只提取原文的数值应用。照抄完整物件名称、数值、单位，包含共同单位。未指定交互用数值，未指定历史记录时 memory=0。不要把物件数当记录数。与合计相关的限制只影响合计，标记只改变颜色。非 linear 聚合 weights 必须是 []。只输出有依据的条件。
  """
  static let instructions = """
  为用户创建独立的三维应用。每个物件可移动，可调一个数，外形随数字更新。只给出结构化数据。可以是比较、积分、库存、陈列、计数、教学或其他定量应用。标题简短具体。逐一复制物件名、数值与单位，名称不要加指标名或改写，不能获取外部数据。未给数据时，若用户明确要从零开始或计数，可给出初始0。标红、上限、记录、撤销交给宿主处理。不要手写公式字符串或把数值代进算式：只需填写 aggregation（sum/avg/min/max/spread/linear）、linear 时的每项系数 weights（与物件数等长）和附加常数 constant（无则 0），公式由框架自动拼接并验算。例如“第一项的两倍加第二项再加10”填 aggregation=linear, weights=[2,1,0], constant=10；“平均值”填 aggregation=avg, weights=[], constant=0。外观没指定则自行选择。
  """
}
