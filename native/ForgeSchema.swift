import Foundation
import FoundationModels

@available(macOS 27.0, *)
enum ForgeSchema {
  static let instructions = "你是受约束的 Sculta-Pipe 设计师。遵循用户原意，先写规则，再写完整源码。每个部件写一行完整的 Sculta-Pipe 赋值语句，材质放在同一个条目内。"

  static let ruleInstructions = "只重写用户的完整交互规则。原文优先，数值、动作、比较符须一致。"
  static func make(repair: String?) throws -> GenerationSchema {
    guard repair == nil || repair == "rule" || repair == "assembly" || repair == "geometry" || repair == "materials"
    else { throw Invalid(reason: "未知的造物修复范围") }
    typealias S = DynamicGenerationSchema
    var columns: [S.Property] = []
    if repair == "materials" {
      columns.append(.init(name: "part", description: "从已导出的部件中选择，名称完全相同", schema: S(type: String.self)))
    } else {
      columns.append(.init(name: "line", description: "一行独立的 Sculta-Pipe 代码，必须以唯一英文名和等号开头，只有赋值语句", schema: S(type: String.self)))
    }
    columns += [
      .init(name: "matter", schema: S(name: "Matter", anyOf: ["pine", "oak", "maple", "painted_wood", "fibre_cement", "osb", "drywall", "brick", "mortar", "concrete", "shingle", "tile", "batt", "carpet", "linen", "leather", "granite", "quartz", "porcelain", "brushed_steel", "chrome", "aluminium", "mill_steel", "felt", "housewrap", "stone", "floorboard"])),
      .init(name: "tint", schema: S(name: "Tint", anyOf: ["natural", "brass", "copper", "ebony", "ivory"])),
    ]
    let unit = S.Property(name: "units", description: "设计使用的长度单位", schema: S(name: "Units", anyOf: ["mm", "cm", "m"]))
    if repair == "geometry" {
      // A geometry-only retry has a single statement. Keep the code outside
      // the materials array so the decoder need not repeat the entire assembly.
      return try GenerationSchema(root: S(name: "Solid", properties: [unit] + columns), dependencies: [])
    }
    let material = S(name: "ForgeMaterial", properties: columns)
    if repair == "materials" {
      return try GenerationSchema(root: S(name: "Finishes", properties: [
        .init(name: "materials", schema: S(arrayOf: material, minimumElements: 1, maximumElements: 24))
      ]), dependencies: [])
    }
    let rule = S(name: "ForgeRule", properties: [
      .init(name: "metric", description: "用户指定的指标。spent 支出、surplus 结余、over 超支额、pending 待办、completed 已完成数", schema: S(name: "Metric", anyOf: ["spent", "surplus", "over", "pending", "completed"])),
      .init(name: "op", description: "比较。严格大于 >，达到或至少 >=，严格小于 <，至多 <=，相等 ==", schema: S(name: "Operator", anyOf: [">", ">=", "<", "<=", "=="])),
      .init(name: "threshold", description: "只取用户给定的触发阈值。保留原值，包括零。", schema: S(type: Double.self)),
      .init(name: "when", description: "根据用户条件写出完整表达式：英文指标名 比较符 数字。三项与以上一致。", schema: S(type: String.self)),
      .init(name: "actions", description: "只填满足条件时的动作，不含点击动作。升起 lift、倾斜 tilt、转动 spin、亮光 glow", schema: S(arrayOf: S(name: "Action", anyOf: ["lift", "tilt", "spin", "glow"]), minimumElements: 1, maximumElements: 4)),
      .init(name: "color", schema: S(name: "Color", anyOf: ["amber", "warm", "mint", "blue"])),
      .init(name: "message", description: "管家提示；没有提示时为空字符串", schema: S(type: String.self)),
    ])
    if repair == "rule" {
      return try GenerationSchema(root: S(name: "Repair", properties: [
        .init(name: "rule", schema: rule)
      ]), dependencies: [])
    }
    let solids: [S.Property] = [
      unit,
      .init(name: "materials", description: "每个部件独立写一行源码，按从下到上排列。所有参数写数字", schema: S(arrayOf: material, minimumElements: 1, maximumElements: repair == nil ? 7 : 1)),
    ]

    return try GenerationSchema(root: S(name: "Forge", properties: [
      .init(name: "title", schema: S(type: String.self)),
      .init(name: "click", description: "只看点击动作。点击转动 turn、点击亮灯 glow、点击抬起 lift、点击倾斜 tilt。未指定填 turn", schema: S(name: "Click", anyOf: ["turn", "lift", "tilt", "glow"])),
      .init(name: "rule", schema: rule),
    ] + solids), dependencies: [])
  }

  // A row pairs a complete model-written statement with its own PBR recipe.
  // Copy the assignment's identifier into the wire map. No guessing, code
  // repair or rule synthesis. Sculta and the host still check both sides.
  static func proposal(_ json: String, repair: String?) throws -> [String: Any] {
    guard var draft = try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any]
    else { throw Invalid(reason: "模型未返回完整的造物草案") }
    if repair == "rule" || repair == "materials" { return draft }
    guard let units = draft.removeValue(forKey: "units") as? String
    else { throw Invalid(reason: "模型缺少单位") }
    if repair == "geometry" { draft = ["materials": [draft]] }
    guard var rows = draft["materials"] as? [[String: Any]]
    else { throw Invalid(reason: "模型未返回完整的造物草案") }
    var lines = ["units(\"\(units)\")"]
    for i in rows.indices {
      guard let line = rows[i].removeValue(forKey: "line") as? String
      else { throw Invalid(reason: "模型缺少部件源码") }
      rows[i]["part"] = line.prefix(while: { $0 != "=" }).trimmingCharacters(in: .whitespaces)
      lines.append(line)
    }
    draft["materials"] = rows
    draft["source"] = lines.joined(separator: "\n")
    return draft
  }
}
