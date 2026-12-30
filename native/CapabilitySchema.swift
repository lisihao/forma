import Foundation
import FoundationModels

@available(macOS 27.0, *)
enum CapabilitySchema {
  static let specInstructions = """
  你是本地能力需求整理助手。根据用户的中文或英文自然语言需求和目标物件信息，起草一份普通人可直接核对和修改的公开、合成能力简报。
  只支持有界整数向量（i32 数组）计算，不能访问网络、文件、凭据或私人数据。
  给出的 okInput 应是贴合 inputFormat 的 3 到 6 位公开合成整数数组，failInput 是简短公开反例数组（整数在 -10000 到 10000 之间），不能包含真实私人数据。
  okExpected 必须严格等于按你定义的 inputFormat 手工计算 okInput 得到的结果。
  failStatus 只能选 infeasible、invalid_input 或 missing_data。
  verbs 给出 2 到 5 个简短中文或英文触发动词（例如 1 到 4 个汉字或简短英文动词），不要写整句。
  只输出符合 schema 的 JSON 数据，不要解释或猜测未提及的外部能力。
  """

  static let classifyInstructions = """
  Classify a bounded signed-i32 vector calculation request and restate it concisely in plain English.
  Rules:
  - Name fixed leading inputs v0, v1, v2... in order. For variable-length lists, name each item x = in[i] (or pair x = in[i], y = in[i+1]).
  - layout:
    * "fixed_args" when the input has a fixed small count of arguments (no variable-length list).
    * "all_items" when every element starting at index 0 is an item in a variable-length list.
    * "v0_header_then_items" when v0 is a parameter (such as a cap, limit, budget, or threshold) and the variable-length list starts at index 1.
    * "v0_v1_headers_then_items" when v0 and v1 are parameters and the variable-length list starts at index 2.
  - isPairs: "yes" only when the variable-length items come in (x, y) pairs; otherwise "no".
  """

  static let directExprInstructions = """
  Write ONE signed-i32 arithmetic expression for the requested calculation.
  Available variables ONLY: n (input length), v0 = in[0], v1 = in[1], v2 = in[2], v3 = in[3], v4 = in[4], v5 = in[5].
  Allowed syntax ONLY: integer literals, v0..v5, n, (), + - * / % < <= > >= == != && || !, cond ? a : b.
  Check your expression mentally on the positive public case values (substitute v0, v1, v2...) to confirm it yields the exact expected output.
  Always wrap differences or sums in parentheses before dividing or multiplying, e.g. (v0 - v1) / v2.
  Return ONLY the core arithmetic expression (do NOT wrap infeasible checks into ternary ? : -1; feasibility is checked separately).
  No semicolons, braces, assignments, floats, strings, function calls, or hardcoded answers.
  Unrelated syntax example (add first two numbers): "v0 + v1".
  """

  static let loopExprInstructions = """
  Specify the single-pass loop computation over signed-i32 items.
  Host initializes acc = initAcc and count = 0. For each item i = start..n-1: x = in[i] (and y = in[i+1] in pair mode). When take is TRUE, host sets acc = nextAcc and increments count by 1.
  Available variables: n, v0..v5, acc, count, x, y, i.
  Allowed syntax ONLY: integer literals, variable names, (), + - * / % < <= > >= == != && || !, cond ? a : b.
  No semicolons, braces, assignments, floats, strings, function calls, or hardcoded answers.
  Check your expressions mentally on the positive public case values to confirm output matches the exact expected result.
  Unrelated syntax example (sum all items): initAcc="0", take="1", nextAcc="acc + x", output="acc".
  """

  static let validGuardInstructions = """
  Write ONE positive signed-i32 boolean condition over n, v0..v5 that is TRUE for valid inputs and FALSE for invalid_input cases (checked BEFORE evaluating the formula).
  Example: if v0 and v1 must be non-negative and v2 positive, write: v0 >= 0 && v1 >= 0 && v2 > 0.
  Only output 1 if any integer values are valid.
  Allowed syntax ONLY: integer literals, n, v0..v5, (), + - * / % < <= > >= == != && || !. No semicolons or braces.
  """

  static let itemValidGuardInstructions = """
  Write ONE positive signed-i32 boolean condition over loop item x (and y in pair mode) that is TRUE for valid items and FALSE for invalid_input cases.
  Example: if every item must be positive, write: x > 0.
  Only output 1 if negative and zero items are valid.
  Allowed syntax ONLY: integer literals, x, y, (), + - * / % < <= > >= == != && || !. No semicolons or braces.
  """

  static let feasibleGuardInstructions = """
  Write ONE positive signed-i32 boolean condition that is TRUE for ok results and FALSE for infeasible cases.
  Available variables: for direct mode use n, v0..v5, acc (where acc is the computed output); for loop mode use acc, count, n, v0..v5.
  Examples: count > 0, acc <= v0, v0 >= v1 && acc >= 1.
  Only output 1 if every valid input is feasible.
  Allowed syntax ONLY: integer literals, n, v0..v5, acc, count, (), + - * / % < <= > >= == != && || !. No semicolons or braces.
  """

  static func spec() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    return try GenerationSchema(
      root: S(
        name: "CapabilitySpec",
        properties: [
          .init(name: "titleZh", description: "简短中文能力标题，2到12字", schema: S(type: String.self)),
          .init(name: "titleEn", description: "Short English title", schema: S(type: String.self)),
          .init(name: "summary", description: "一句话说明做什么，不含私人数据", schema: S(type: String.self)),
          .init(name: "verbs", description: "2到5个触发动词短语", schema: S(arrayOf: S(type: String.self), minimumElements: 1, maximumElements: 6)),
          .init(name: "metricZh", description: "主输出指标中文名，例如 总时长 或 可行项数", schema: S(type: String.self)),
          .init(name: "metricEn", description: "Short English metric label", schema: S(type: String.self)),
          .init(name: "inputFormat", description: "说明输入整数数组每一位的含义", schema: S(type: String.self)),
          .init(name: "okName", description: "正向样例名称", schema: S(type: String.self)),
          .init(name: "okInput", description: "公开合成正向整数数组", schema: S(arrayOf: S(type: Int.self), minimumElements: 1, maximumElements: 16)),
          .init(name: "okExpected", description: "正向样例预期主输出整数", schema: S(type: Int.self)),
          .init(name: "failName", description: "反例或拒绝样例名称", schema: S(type: String.self)),
          .init(name: "failInput", description: "公开合成反例整数数组", schema: S(arrayOf: S(type: Int.self), minimumElements: 1, maximumElements: 16)),
          .init(name: "failStatus", description: "反例预期状态", schema: S(name: "FailStatus", anyOf: ["infeasible", "invalid_input", "missing_data"])),
        ]),
      dependencies: [],
    )
  }

  static func classifyCode() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    return try GenerationSchema(
      root: S(
        name: "CodeClassify",
        properties: [
          .init(name: "englishSpec", description: "1-2 sentence English restatement naming v0,v1... (and x=in[i] if looped) plus invalid and infeasible rules", schema: S(type: String.self)),
          .init(name: "note", description: "One short Chinese sentence summarizing the algorithm", schema: S(type: String.self)),
          .init(name: "layout", description: "fixed_args, all_items, v0_header_then_items, or v0_v1_headers_then_items", schema: S(name: "InputLayout", anyOf: ["fixed_args", "all_items", "v0_header_then_items", "v0_v1_headers_then_items"])),
          .init(name: "isPairs", description: "yes only when variable-length items come in (x,y) pairs; otherwise no", schema: S(name: "IsPairs", anyOf: ["no", "yes"])),
        ]),
      dependencies: [],
    )
  }

  static func directExpr() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    return try GenerationSchema(
      root: S(
        name: "DirectExpr",
        properties: [
          .init(name: "output", description: "Single i32 arithmetic expression using only v0..v5, n, integers, (), + - * / % ?:", schema: S(type: String.self)),
        ]),
      dependencies: [],
    )
  }

  static func loopExpr() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    return try GenerationSchema(
      root: S(
        name: "LoopExpr",
        properties: [
          .init(name: "initAcc", description: "Initial i32 value of acc before loop (e.g. 0 or v0)", schema: S(type: String.self)),
          .init(name: "take", description: "Condition when item x is taken (sets acc=nextAcc and count++). Use 1 to take all.", schema: S(type: String.self)),
          .init(name: "nextAcc", description: "New acc expression when take is true (e.g. acc + x or x)", schema: S(type: String.self)),
          .init(name: "output", description: "Final i32 output expression using acc, count, v0..v5, n", schema: S(type: String.self)),
        ]),
      dependencies: [],
    )
  }

  static func singleGuard() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    return try GenerationSchema(
      root: S(
        name: "SingleGuard",
        properties: [
          .init(name: "condition", description: "One positive boolean expression (TRUE passes, FALSE rejects)", schema: S(type: String.self)),
        ]),
      dependencies: [],
    )
  }
}
