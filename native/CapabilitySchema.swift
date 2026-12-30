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
  You specify general bounded signed-i32 vector computations in forma-fold/1. The host compiles your expressions directly to isolated WebAssembly.
  Execution order:
  1. If n == 0 -> return emptyStatus ("missing", "invalid", or "ok").
  2. If n < minLen -> return invalid.
  3. If invalidWhen is true -> return invalid. (May use n and in[k].)
  4. Initialize a = initA, b = initB. (May use n and in[k].)
  5. If stride is "1" or "2": loop for (i = start; i < n; i += stride). Inside loop: x = in[i] (and y = in[i+1] when stride is "2").
     - If itemInvalidWhen is true -> return invalid.
     - If stepWhen is true -> simultaneously set a = nextA and b = nextB.
     If stride is "0", skip the loop entirely (direct formula mode).
  6. If infeasibleWhen is true -> return infeasible. (May use n, in[k], a, b.)
  7. Return ok with output (one i32 expression, or comma-separated expressions).
  Expression syntax ONLY: integer literals, n, in[k], a, b, i, x, y, parentheses (), + - * / % < <= > >= == != && || !, cond ? e1 : e2.
  Forbidden: semicolons, braces, assignments, floats, strings, function calls, or hardcoded sample inputs/answers.
  Use "0" for unused conditions/values, and "1" for unconditional stepWhen.
  Tiny unrelated example (sum all items in[0..n-1]):
  emptyStatus="missing", minLen=1, invalidWhen="0", start=0, stride="1", initA="0", initB="0", itemInvalidWhen="0", stepWhen="1", nextA="a + x", nextB="b", infeasibleWhen="0", output="a".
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
          .init(name: "note", description: "One short Chinese sentence summarizing the formula", schema: S(type: String.self)),
          .init(name: "emptyStatus", description: "Status when n == 0", schema: S(name: "EmptyStatus", anyOf: ["missing", "invalid", "ok"])),
          .init(name: "minLen", description: "Minimum valid array length (0..16)", schema: S(type: Int.self)),
          .init(name: "invalidWhen", description: "Header invalid condition using n/in[k], or \"0\"", schema: S(type: String.self)),
          .init(name: "start", description: "Loop start index (0..16)", schema: S(type: Int.self)),
          .init(name: "stride", description: "\"0\" no loop, \"1\" step by x=in[i], \"2\" step by pair x=in[i],y=in[i+1]", schema: S(name: "FoldStride", anyOf: ["0", "1", "2"])),
          .init(name: "initA", description: "Initial i32 expr for state a (may use n/in[k])", schema: S(type: String.self)),
          .init(name: "initB", description: "Initial i32 expr for state b (or \"0\")", schema: S(type: String.self)),
          .init(name: "itemInvalidWhen", description: "Per-item invalid condition using x/y/a/b/in[k], or \"0\"", schema: S(type: String.self)),
          .init(name: "stepWhen", description: "Condition to update a,b on this item, or \"1\"", schema: S(type: String.self)),
          .init(name: "nextA", description: "Next value for a when stepWhen is true (or \"a\")", schema: S(type: String.self)),
          .init(name: "nextB", description: "Next value for b when stepWhen is true (or \"b\")", schema: S(type: String.self)),
          .init(name: "infeasibleWhen", description: "Final infeasible condition using a/b/n/in[k], or \"0\"", schema: S(type: String.self)),
          .init(name: "output", description: "Output i32 expression (may use a,b,n,in[k],?:)", schema: S(type: String.self)),
        ]),
      dependencies: [],
    )
  }
}
