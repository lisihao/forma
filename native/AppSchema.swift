import Foundation
import FoundationModels

@available(macOS 27.0, *)
enum AppSchema {
  static func classify() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    return try GenerationSchema(root: S(name: "AppKind", properties: [
      .init(name: "scope", description: "用户要执行的动作，默认本地模拟", schema: S(name: "Scope", anyOf: ["本地模拟", "对外通信", "访问网络", "支付交易", "操作真实设备", "更改外部文件"])),
      .init(name: "kind", description: "主要应用类型", schema: S(name: "AppType", anyOf: ["房间布置", "任务分区", "整数优化", "数值应用"])),
    ]), dependencies: [])
  }
  static let classifyInstructions = "先区分本机交互模拟和外部操作。按需求选择最贴近的应用：房间布置用于真实尺寸的家具、展品与人物。任务分区用于事项状态流转。整数优化用于在约束下求最优组合。数值应用用于给数据配造型、比较指标、点选合计或计数。"
  static let modes = ["房间布置":"world", "任务分区":"lanes", "整数优化":"experiment", "数值应用":"scene"]
  static func world() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    let guide = S(name: "Person", properties: [
      .init(name: "name", description: "照抄姓名，未给姓名用空字符串", schema: S(type: String.self)),
      .init(name: "role", description: "原文中的人物身份", schema: S(type: String.self)),
    ])
    let item = S(name: "WorldItem", properties: [
      .init(name: "name", description: "原样复制完整名称，保留颜色、材料和形状修饰语", schema: S(type: String.self)),
      .init(name: "asset", description: "几何资源。sofa 沙发，table 桌几，shelf 多层架，bench 长凳，console 音响设备，plinth 展台或陈列基座，lamp 摄影灯", schema: S(name: "Asset", anyOf: ["sofa", "table", "shelf", "bench", "console", "plinth", "lamp"])),
      .init(name: "priceYuan", description: "用户明确的单价，未指定为0", schema: S(type: Double.self)),
      .init(name: "zone", description: "没指定方向或交给系统安排用 auto，明确指定方位才选其它值", schema: S(name: "Zone", anyOf: ["auto", "left", "center", "right", "front", "back"])),
    ])
    return try GenerationSchema(root: S(name: "WorldApp", properties: [
      .init(name: "decision", description: "物品和行为属于可用类型就选 apply，否则 clarify", schema: S(name: "WorldDecision", anyOf: ["apply", "clarify"])),
      .init(name: "error", description: "不支持时说明原因，否则为空", schema: S(type: String.self)),
      .init(name: "title", description: "应用标题", schema: S(type: String.self)),
      .init(name: "widthM", description: "房间宽度米，未指定为0", schema: S(type: Double.self)),
      .init(name: "depthM", description: "房间深度米，未指定为0", schema: S(type: Double.self)),
      .init(name: "budgetYuan", description: "预算元，未指定为0", schema: S(type: Double.self)),
      .init(name: "policy", description: "预算明确禁止超出为 deny，提醒为 warn，否则 none", schema: S(name: "Policy", anyOf: ["deny", "warn", "none"])),
      .init(name: "click", description: "明确点击切换选择为 toggle，否则 none", schema: S(name: "Click", anyOf: ["toggle", "none"])),
      .init(name: "intervalSec", description: "明确的检查周期秒，未指定为0", schema: S(type: Double.self)),
      .init(name: "guides", description: "明确要求出现的服务人物，未要求则为 []", schema: S(arrayOf: guide, maximumElements: 1)),
      .init(name: "items", description: "只列用户明确要求的物件", schema: S(arrayOf: item, maximumElements: 8)),
    ]), dependencies: [])
  }
  static let worldInstructions = "只提取原文中的室内布局和交互。给出支持的物品就 apply，error 为空字符串。缺数字填 0，绝不估价。无人物填 []，缺位置填 auto。保留物品原名和顺序。能力范围外才 clarify。"
}
