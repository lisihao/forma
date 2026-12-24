import Foundation
import FoundationModels

@available(macOS 27.0, *)
enum ExperimentSchema {
  static let instructions = """
  从题目抽取有限离散的线性优化数据，不做求解。每一种可选物品或方案只建一个变量，不按指标拆分变量；变量英文 name 只能用英文字母、数字、下划线，label 是题目中的物品原词。整数个数步长为1。同一组范围适用每一类。指标 metrics 是题目要计算的各个总量，每个指标列出每一类的单个贡献 rates，例如每个的价格或每个的承载数；rate.variable 必须和变量 name 相同，rate.value 原样抄每个的数值，不要把不同数字相乘，也不要算总数。例如某箱每个装5件、每箱成本2元，成本 rate.value 是2，不是10；容量 rate.value 是5。指标 name 只能用英文字母、数字、下划线，label 用题目原词。指标 unit 用英文基本单位：金额元用 CNY，件用 item，份用 portion，分数的分用 point，小时用 hour，公斤用 kg，吨用 tonne；选择的各类物品个数统一使用 count，不能混同产出件数或份数。不要生成公式，不要自行计算。
  direction 是最低 min 或最高 max，target 是要优化的指标英文 name。limits 是所有明确给出的最低、最高、等于等总量约束，metric 填对应指标 name，op 至少为 >=、至多为 <=、等于为 ==，value 原样抄写阈值。只有明确缺失范围、系数、目标或约束，或者不能用1至3个整数变量与线性指标表达时选 clarify 并说明；已经写出的每个成本与容量就是系数，不是缺失信息。可表达时 apply 且 error 为空。只输出数据。
  """
  static func make() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    let variable = S(name: "Variable", properties: [
      .init(name: "name", description: "简短英文变量名", schema: S(type: String.self)),
      .init(name: "label", description: "题目中的物品或方案名称", schema: S(type: String.self)),
      .init(name: "min", description: "最小数量", schema: S(type: Double.self)),
      .init(name: "max", description: "最大数量", schema: S(type: Double.self)),
    ])
    let rate = S(name: "Rate", properties: [
      .init(name: "variable", description: "对应的变量英文名", schema: S(type: String.self)),
      .init(name: "value", description: "这一类每个带来的数值", schema: S(type: Double.self)),
    ])
    let metric = S(name: "Metric", properties: [
      .init(name: "name", description: "指标英文名", schema: S(type: String.self)),
      .init(name: "label", description: "题目中的指标名称", schema: S(type: String.self)),
      .init(name: "unit", description: "总量单位的英文标识符", schema: S(type: String.self)),
      .init(name: "rates", description: "每个变量各有一条单项数值", schema: S(arrayOf: rate)),
    ])
    let limit = S(name: "Limit", properties: [
      .init(name: "metric", description: "被限制的指标英文名", schema: S(type: String.self)),
      .init(name: "op", schema: S(name: "Comparison", anyOf: [">=", "<=", "==", ">", "<"])),
      .init(name: "value", description: "限制阈值", schema: S(type: Double.self)),
    ])
    return try GenerationSchema(root: S(name: "Experiment", properties: [
      .init(name: "decision", description: "题目信息齐全选 apply，否则 clarify", schema: S(name: "Decision", anyOf: ["apply", "clarify"])),
      .init(name: "error", description: "clarify 时简短问题，否则空字符串", schema: S(type: String.self)),
      .init(name: "title", description: "简短中文标题", schema: S(type: String.self)),
      .init(name: "variables", description: "不同类别各一变量", schema: S(arrayOf: variable)),
      .init(name: "metrics", description: "各项总量和每类贡献", schema: S(arrayOf: metric)),
      .init(name: "direction", schema: S(name: "Direction", anyOf: ["min", "max"])),
      .init(name: "target", description: "要优化的指标英文名", schema: S(type: String.self)),
      .init(name: "limits", description: "所有总量约束", schema: S(arrayOf: limit)),
    ]), dependencies: [])
  }
  private struct Invalid: LocalizedError {
    let errorDescription: String? = "模型输出的数学计划格式无效"
  }
  static func plan(_ generated: [String: Any]) throws -> [String: Any] {
    func name(_ s: String) -> Bool { s.range(of: "^[A-Za-z][A-Za-z0-9_]{0,20}$", options: .regularExpression) != nil }
    func finite(_ v: Any?) -> Double? {
      guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite else { return nil }
      return n.doubleValue
    }
    guard Set(generated.keys) == Set(["title", "variables", "metrics", "direction", "target", "limits"]),
      let title = generated["title"] as? String, !title.isEmpty,
      let variables = generated["variables"] as? [[String: Any]], (1...3).contains(variables.count),
      let metrics = generated["metrics"] as? [[String: Any]], (1...8).contains(metrics.count),
      let direction = generated["direction"] as? String, ["min", "max"].contains(direction),
      let target = generated["target"] as? String,
      let limits = generated["limits"] as? [[String: Any]], limits.count <= 16 else { throw Invalid() }
    var vs: [String: Any] = [:], ins: [String: Any] = [:], labels: [String: String] = [:]
    var order: [String] = [], symbols: [String: String] = [:]
    for (index, item) in variables.enumerated() {
      guard Set(item.keys) == Set(["name", "label", "min", "max"]), let id = item["name"] as? String, !id.isEmpty, id.count <= 80, symbols[id] == nil,
        let label = item["label"] as? String, !label.isEmpty, let min = finite(item["min"]), let max = finite(item["max"]),
        min.rounded() == min, max.rounded() == max, min >= 0, max >= min else { throw Invalid() }
      let symbol = "choice_\(index)"
      vs[symbol] = ["unit":"count", "min": min, "max": max, "step": 1]
      labels[symbol] = label; order.append(id); symbols[id] = symbol
    }
    var formulas: [String: String] = [:], units: [String: String] = [:], metricLabels: [String: String] = [:]
    for (m, metric) in metrics.enumerated() {
      guard Set(metric.keys) == Set(["name", "label", "unit", "rates"]), let id = metric["name"] as? String, !id.isEmpty, id.count <= 80, formulas[id] == nil,
        let label = metric["label"] as? String, !label.isEmpty, let rawUnit = metric["unit"] as? String,
        let rates = metric["rates"] as? [[String: Any]], rates.count == order.count else { throw Invalid() }
      // Counting items is a different dimension from counting selected containers.
      let aliases = ["件":"item","份":"portion","分":"point","元":"CNY","块":"CNY","吨":"tonne","小时":"hour","分钟":"minute","米":"m","公斤":"kg","千克":"kg","升":"L"]
      let unit = aliases[rawUnit] ?? (rawUnit == "count" && label.contains("件") ? "item" : (rawUnit == "count" && label.contains("份") ? "portion" : rawUnit))
      guard name(unit), unit != "count" else { throw Invalid() }
      var coefficients: [String: Double] = [:]
      for rate in rates {
        guard Set(rate.keys) == Set(["variable", "value"]), let variable = rate["variable"] as? String, symbols[variable] != nil,
          coefficients[variable] == nil, let value = finite(rate["value"]) else { throw Invalid() }
        coefficients[variable] = value
      }
      var terms: [String] = []
      for (v, variable) in order.enumerated() {
        guard let value = coefficients[variable], let symbol = symbols[variable] else { throw Invalid() }
        let coefficient = "rate_\(m)_\(v)"
        guard vs[coefficient] == nil else { throw Invalid() }
        ins[coefficient] = ["unit":"\(unit)/count", "value":value]
        labels[coefficient] = "\(labels[symbol]!)每个的\(label)"
        terms.append("\(symbol) * \(coefficient)")
      }
      formulas[id] = terms.joined(separator: " + "); units[id] = unit; metricLabels[id] = label
    }
    guard let objective = formulas[target], let targetUnit = units[target] else { throw Invalid() }
    var constraints: [String] = []
    for (i, limit) in limits.enumerated() {
      guard Set(limit.keys) == Set(["metric", "op", "value"]), let metric = limit["metric"] as? String,
        let formula = formulas[metric], let unit = units[metric], let op = limit["op"] as? String,
        [">=", "<=", "==", ">", "<"].contains(op), let value = finite(limit["value"]) else { throw Invalid() }
      let threshold = "limit_\(i)"
      guard vs[threshold] == nil, ins[threshold] == nil else { throw Invalid() }
      ins[threshold] = ["unit":unit, "value":value]; labels[threshold] = "\(metricLabels[metric]!)限制"
      constraints.append("\(formula) \(op) \(threshold)")
    }
    return ["title": title, "labels": labels, "plan": ["variables": vs, "inputs": ins, "objective": ["direction":direction, "formula":objective, "unit":targetUnit], "constraints": constraints]]
  }
}
