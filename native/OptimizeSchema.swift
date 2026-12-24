import Foundation
import FoundationModels

/// Proposes symbolic relationships only. All numeric facts, independent
/// examples, evaluation and authorization remain in the caller's workspace.
@available(macOS 27.0, *)
enum OptimizeSchema {
  static let choiceInstructions = "按需求选择最相符的目标编号。无法判断或要求真实外部操作时选 unknown。只选编号，不执行，不需要数值。"
  static func choice(_ ids: [String]) throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    return try GenerationSchema(root: S(name: "Choice", properties: [
      .init(name: "id", description: "最相符的编号；不确定选 unknown", schema: S(name: "ChoiceId", anyOf: ids + ["unknown"])),
    ]), dependencies: [])
  }
  static let instructions = """
  依据需求和给定符号写模型，不代入数值。variables 是决策变量，inputs 是已知量。objective 是需要最小或最大的算术表达式，direction 用 min 或 max，objective 绝不能含比较符。constraints 是要求满足的条件，每个条件用一个比较表达式。目标和条件分开写。只能用给出的名称、括号、加减乘除以及 abs、min、max、round、ceil、floor。名称区分大小写，单位需匹配。不能写数字或赋值，不能增加没有要求的条件。若无约束，constraints 返回空数组。例如抽象符号 a、b、c：最小化 a 加 b，且 a 至少为 c，返回 objective 为 a+b，constraints 为 [a>=c]。这只是格式例子，实际仅用提供的符号。已明确如何由符号计算时选 apply，即使没有具体数值也可写符号式，不要求提供 inputs 的数值。确定无法写出目标或约束时选 clarify 并说明原因。实际发送消息、下单或控制设备也选 clarify。只提出草案，不执行。
  """
  static func make() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    return try GenerationSchema(root: S(name: "OptimizeRelation", properties: [
      .init(name: "decision", description: "明确的本地建模选 apply，否则 clarify", schema: S(name: "OptimizeDecision", anyOf: ["apply", "clarify"])),
      .init(name: "error", description: "clarify 的原因；apply 为空", schema: S(type: String.self)),
      .init(name: "direction", description: "目标取最小或最大", schema: S(name: "OptimizeDirection", anyOf: ["min", "max"])),
      .init(name: "objective", description: "仅用给定符号表达的目标公式", schema: S(type: String.self)),
      .init(name: "constraints", description: "仅用给定符号表达的约束，最多六条；没有则空数组", schema: S(arrayOf: S(type: String.self), maximumElements: 6)),
    ]), dependencies: [])
  }
}
