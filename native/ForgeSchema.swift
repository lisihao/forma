import Foundation
import FoundationModels

@available(macOS 27.0, *)
enum ForgeSchema {
  static let instructions = "你是受约束的 Sculta-Pipe 设计师。遵循用户原意，先写规则，再写完整源码。每个部件用一行 ASCII 源码，必须与材质的 part 一致。"

  static func make() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    let material = S(name: "ForgeMaterial", properties: [
      .init(name: "part", description: "唯一英文标识符", schema: S(type: String.self)),
      .init(name: "line", description: "仅一行完整 Sculta-Pipe，格式为 part名称 = 函数(数值参数)，不要引号、注释或解释", schema: S(type: String.self)),
      .init(name: "matter", schema: S(name: "Matter", anyOf: ["pine", "oak", "maple", "painted_wood", "fibre_cement", "osb", "drywall", "brick", "mortar", "concrete", "shingle", "tile", "batt", "carpet", "linen", "leather", "granite", "quartz", "porcelain", "brushed_steel", "chrome", "aluminium", "mill_steel", "felt", "housewrap", "stone", "floorboard"])),
      .init(name: "tint", schema: S(name: "Tint", anyOf: ["natural", "brass", "copper", "ebony", "ivory"])),
    ])
    let rule = S(name: "ForgeRule", properties: [
      .init(name: "when", description: "完整比较表达式，英文变量名 空格 运算符 空格 数值，例如 spent > 200", schema: S(type: String.self)),
      .init(name: "metric", description: "与 when 左侧变量相同", schema: S(name: "Metric", anyOf: ["spent", "surplus", "over", "pending", "completed"])),
      .init(name: "op", description: "与 when 比较符相同", schema: S(name: "Operator", anyOf: [">", ">=", "<", "<=", "=="])),
      .init(name: "threshold", description: "与 when 右侧数字相同", schema: S(type: Double.self)),
      .init(name: "actions", schema: S(arrayOf: S(name: "Action", anyOf: ["lift", "tilt", "spin", "glow"]), minimumElements: 1, maximumElements: 4)),
      .init(name: "color", schema: S(name: "Color", anyOf: ["amber", "warm", "mint", "blue"])),
      .init(name: "message", description: "管家提示；没有提示时为空字符串", schema: S(type: String.self)),
    ])
    return try GenerationSchema(root: S(name: "Forge", properties: [
      .init(name: "title", schema: S(type: String.self)),
      .init(name: "rule", schema: rule),
      .init(name: "click", schema: S(name: "Click", anyOf: ["turn", "lift", "tilt", "glow"])),
      .init(name: "units", description: "设计使用的长度单位", schema: S(name: "Units", anyOf: ["mm", "cm", "m"])),
      .init(name: "materials", description: "每个部件独立写一行源码，按从下到上排列", schema: S(arrayOf: material, minimumElements: 1, maximumElements: 7)),
    ]), dependencies: [])
  }

  // Transport complete statements verbatim. Do not infer names, dimensions,
  // relationships or corrections from the prompt or from the other slots.
  static func proposal(_ json: String) throws -> [String: Any] {
    guard var draft = try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any],
          let units = draft.removeValue(forKey: "units") as? String,
          var rows = draft["materials"] as? [[String: Any]]
    else { throw Invalid(reason: "模型未返回完整的造物草案") }
    var lines = ["units(\"\(units)\")"]
    for i in rows.indices {
      guard let line = rows[i].removeValue(forKey: "line") as? String
      else { throw Invalid(reason: "模型缺少部件源码") }
      lines.append(line)
    }
    draft["materials"] = rows
    draft["source"] = lines.joined(separator: "\n")
    return draft
  }
}
