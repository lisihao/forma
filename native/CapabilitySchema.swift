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

  static let codeInstructions = """
  You write small, correct programs in forma-calc/1 that compile to fixed-memory WebAssembly (signed i32, zero imports).
  Return only raw forma-calc/1 code inside "code" (no prose, no markdown fences, no leading colons) and one short Chinese sentence in "note".
  Syntax-only skeleton (unrelated example):
  if (n == 0) { missing; }
  if (in[0] < 0) { invalid; }
  emit(in[0]);
  forma-calc/1 grammar:
  - Built-ins: n (input length i32), in[i] (read-only i32 input, out-of-bounds returns invalid), buf[i] (read/write scratchpad i32 array 0..4095).
  - Declarations & assignments: let x = expr; | x = expr; | x += expr; | x -= expr; | x++; | x--; | buf[i] = expr;
  - Control flow: if (cond) { ... } else if (cond) { ... } else { ... } | while (cond) { ... } | for (let i = 0; i < n; i++) { ... }
  - Exit statements: emit(e0, ...); | infeasible; | invalid; | missing;
  - Expressions: integer literals, identifiers, n, in[e], buf[e], (e), unary - !, binary * / % + - << >> < <= > >= == != & | && || (&& and || short-circuit; / and % by 0 return invalid).
  - Forbidden: break, continue, function definitions, floats, strings, objects, arrays other than in[] and buf[].
  - Every execution path must end with emit(...);, infeasible;, invalid;, or missing;.
  - Write invalid;, infeasible;, or missing; directly (never emit(invalid);).
  - Check n == 0 with missing; and validate input length/ranges with invalid; before indexing in[].
  - Do not hardcode expected test answers; implement the general algorithm matching the specification and all public cases.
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

  static func code() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    return try GenerationSchema(
      root: S(
        name: "CapabilityCode",
        properties: [
          .init(name: "code", description: "Complete forma-calc/1 program ending every path with emit/infeasible/invalid/missing", schema: S(type: String.self)),
          .init(name: "note", description: "One short Chinese sentence describing the algorithm", schema: S(type: String.self)),
        ]),
      dependencies: [],
    )
  }
}
