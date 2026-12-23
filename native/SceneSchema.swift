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
      .init(name: "formula", description: "按出现次序用 a,b,c,d,e,f,g,h 代表数值，只写算式", schema: S(type: String.self)),
    ]), dependencies: [])
  }
  static let instructions = """
  为用户创建独立的三维应用。每个物件可移动，可调一个数，外形随数字更新。只给出结构化数据。可以是比较、积分、库存、陈列、计数、教学或其他定量应用。标题简短具体。逐一复制物件名、数值与单位，不能获取外部数据。未给数据时，若用户明确要从零开始或计数，可给出初始0。标红、上限、记录、撤销交给宿主处理，不写入公式。公式只用物件变量 a 至 h、十进制数字、括号、+ - * /、双参数 min / max、abs。三个物件总数为 a+b+c，均值为 (a+b+c)/3，第一项的两倍与第二项之和为 2*a+b。按实际物件数写，未指定时默认总数。不写等号。外观没指定则自行选择。
  """
}
