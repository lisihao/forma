import Foundation
import FoundationModels

@available(macOS 27.0, *)
enum HabitatSchema {
  static let instructions = """
  提取一条条件环境规则，只输出槽位，不执行操作。只支持一个比较条件：月结余 surplus、支出 spent、未完成任务数 pending；明确的超过用 >，至少用 >=，低于用 <，至多用 <=。threshold 填明确数字。支持天气填写天晴、下雨或不变；fruitDelta 为明确增加的果实数量 0 到 3；fog 填起雾或不变；blockNewTasks 填禁止或不变。未提到的效果填不变、0。只支持这些效果，任何含糊、缺条件、超范围、其他动作或多个条件应选 clarify 并给简短问题，不要猜测。明确时选 apply，error 为空。
  """
  // Reject contradictions with explicit comparison words; this never creates a model result.
  static func comparisonCompatible(_ prompt: String, _ op: String) -> Bool {
    var remaining = prompt
    var explicit = Set<String>()
    for (word, comparison) in [
      ("大于等于", ">="), ("小于等于", "<="), ("不少于", ">="), ("不低于", ">="),
      ("不超过", "<="), ("至少", ">="), ("至多", "<="), ("最多", "<="),
      ("超过", ">"), ("大于", ">"), ("低于", "<"), ("小于", "<"), ("少于", "<")
    ] {
      if remaining.contains(word) { explicit.insert(comparison); remaining = remaining.replacingOccurrences(of: word, with: "") }
    }
    return explicit.isEmpty || (explicit.count == 1 && explicit.contains(op))
  }
  static func make() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    return try GenerationSchema(root: S(name: "Environment", properties: [
      .init(name: "decision", description: "apply 或 clarify", schema: S(name: "EnvDecision", anyOf: ["apply", "clarify"])),
      .init(name: "error", description: "澄清问题，明确时为空", schema: S(type: String.self)),
      .init(name: "metric", description: "条件指标", schema: S(name: "Metric", anyOf: ["surplus", "spent", "pending"])),
      .init(name: "op", description: "比较运算", schema: S(name: "Comparison", anyOf: [">", ">=", "<", "<="])),
      .init(name: "threshold", description: "条件数字", schema: S(type: Double.self)),
      .init(name: "weather", description: "晴、雨或不变", schema: S(name: "Weather", anyOf: ["不变", "天晴", "下雨"])),
      .init(name: "fruitDelta", description: "增加果实数量 0 到 3", schema: S(type: Int.self)),
      .init(name: "fog", description: "桌面起雾或不变", schema: S(name: "Fog", anyOf: ["不变", "起雾"])),
      .init(name: "blockNewTasks", description: "禁止新增任务或不变", schema: S(name: "Block", anyOf: ["不变", "禁止"])),
    ]), dependencies: [])
  }
}
