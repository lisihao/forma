import Foundation
import FoundationModels

struct Variable: Decodable {
  let name: String
  let unit: String
  let label: String
}
struct Input: Decodable {
  let mode: String
  let prompt: String?
  let left: Double?
  let right: Double?
  let variables: [Variable]?
}
struct Invalid: LocalizedError {
  let reason: String
  var errorDescription: String? { reason }
}
func output(_ value: [String: Any]) {
  if let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]),
    let text = String(data: data, encoding: .utf8)
  {
    print(text)
  } else {
    print("{\"available\":false,\"error\":\"encoding failed\"}")
  }
}
@main struct Main {
  static func main() async {
    guard #available(macOS 27.0, *) else {
      output(["available": false, "error": "需要 macOS 27 或更高版本"])
      return
    }
    let model = SystemLanguageModel.default
    let available: Bool = {
      if case .available = model.availability { return true }
      return false
    }()
    var usage: [String: Int]?
    do {
      let data = FileHandle.standardInput.readDataToEndOfFile()
      guard data.count <= 8192 else { throw Invalid(reason: "输入过长") }
      let input = try JSONDecoder().decode(Input.self, from: data)
      if input.mode == "status" {
        if available {
          output(["available": true])
        } else {
          output(["available": false, "error": "本机模型不可用：\(model.availability)"])
        }
        return
      }
      guard available else { throw Invalid(reason: "本机模型不可用：\(model.availability)") }
      guard let prompt = input.prompt, !prompt.isEmpty,
        ["targets", "relation"].contains(input.mode)
      else { throw Invalid(reason: "请求无效") }
      typealias S = DynamicGenerationSchema
      let schema: GenerationSchema
      let instructions: String
      let request: String
      if input.mode == "targets" {
        guard let left = input.left, let right = input.right, (0...800).contains(left),
          (0...800).contains(right)
        else { throw Invalid(reason: "照度无效") }
        schema = try GenerationSchema(
          root: S(
            name: "Result",
            properties: [
              .init(
                name: "decision", description: "明确可计算时选 apply，不明确时选 clarify",
                schema: S(name: "Decision", anyOf: ["apply", "clarify"])),
              .init(
                name: "error", description: "clarify 时提出简短问题，apply 时为空",
                schema: S(type: String.self)),
              .init(name: "left", description: "左画绝对照度 lx", schema: S(type: Double.self)),
              .init(name: "right", description: "右画绝对照度 lx", schema: S(type: Double.self)),
            ]), dependencies: [])
        instructions =
          "把用户请求转换为左右画的绝对照度 lx。未提及的一侧保持当前数值。两幅都增加或减少时以各自当前值计算。不能猜测含糊请求或缺少的数值：error 填简短澄清问题，数值保持当前值。结果须在0到800之间，越界时也要求澄清。例如“调亮一些”没有明确数值，必须 decision=clarify、error=请提供要调整的照度；“左画调到380”只改左侧，右侧保持原值。明确可执行时 decision=apply、error 为空。只生成数据，不执行操作。"
        request = "当前左画 \(left) lx，右画 \(right) lx。请求：\(prompt)"
      } else {
        guard let variables = input.variables, (1...12).contains(variables.count) else {
          throw Invalid(reason: "变量无效")
        }
        schema = try GenerationSchema(
          root: S(
            name: "Result",
            properties: [
              .init(
                name: "decision", description: "明确可计算时选 apply，不明确时选 clarify",
                schema: S(name: "Decision", anyOf: ["apply", "clarify"])),
              .init(
                name: "error", description: "clarify 时提出简短问题，apply 时为空",
                schema: S(type: String.self)),
              .init(name: "label", description: "计算结果的简短中文名称", schema: S(type: String.self)),
              .init(name: "unit", description: "计算结果单位", schema: S(type: String.self)),
              .init(
                name: "expression", description: "只用给定变量、数字、括号和四则运算的计算式",
                schema: S(type: String.self)),
            ]), dependencies: [])
        instructions =
          "依据用户的要求创建新的算术公式。只能使用给定变量名、数字、括号、+ - * /；不要使用代码、赋值、比较或未给出的变量。按单位换算，1 千瓦时（度）等于 1000 瓦时，小时与瓦时搭配时不要再转秒。缺少必要条件或含糊时 decision=clarify 并在 error 填简短澄清问题，不得猜测；明确时 decision=apply、error 为空。只生成数据，不执行操作。"
        let encoded = try JSONEncoder().encode(
          variables.map { ["name": $0.name, "unit": $0.unit, "label": $0.label] })
        request = "变量：\(String(decoding:encoded,as:UTF8.self))\n请求：\(prompt)"
      }
      let session = LanguageModelSession(model: model, instructions: instructions)
      let response = try await session.respond(
        to: request, schema: schema,
        options: GenerationOptions(samplingMode: .greedy, maximumResponseTokens: 160))
      usage = [
        "input": response.usage.input.totalTokenCount,
        "output": response.usage.output.totalTokenCount,
        "cached": response.usage.input.cachedTokenCount,
      ]
      guard
        var result = try JSONSerialization.jsonObject(with: Data(response.content.jsonString.utf8))
          as? [String: Any], let error = result.removeValue(forKey: "error") as? String,
        let decision = result.removeValue(forKey: "decision") as? String,
        ["apply", "clarify"].contains(decision)
      else { throw Invalid(reason: "模型输出格式无效") }
      if decision == "clarify" || !error.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        output(["available": true, "error": error.isEmpty ? "请补充明确的数值和要求" : error, "usage": usage!])
        return
      }
      if input.mode == "targets" {
        guard let left = result["left"] as? Double, let right = result["right"] as? Double,
          left.isFinite, right.isFinite, (0...800).contains(left), (0...800).contains(right)
        else {
          throw Invalid(reason: "照度须在 0 到 800 lx 之间，请调整数值")
        }
      }
      output([
        "available": true, input.mode == "targets" ? "targets" : "relation": result,
        "usage": usage!,
      ])
    } catch {
      var result: [String: Any] = ["available": available, "error": error.localizedDescription]
      if let usage { result["usage"] = usage }
      output(result)
    }
  }
}
