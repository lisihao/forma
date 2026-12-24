import Foundation
import FoundationModels

@available(macOS 27.0, *)
enum LaneSchema {
  static func make() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    let item = S(name: "LaneItem", properties: [
      .init(name: "name", description: "用户的物件原名", schema: S(type: String.self)),
      .init(name: "lane", description: "起始分区从0计数，未指定为0", schema: S(type: Int.self)),
    ])
    return try GenerationSchema(root: S(name: "LaneApp", properties: [
      .init(name: "decision", description: "能表达选 apply，否则 clarify", schema: S(name: "LaneAppDecision", anyOf: ["apply", "clarify"])),
      .init(name: "error", description: "需澄清时说明，否则空", schema: S(type: String.self)),
      .init(name: "title", description: "应用标题", schema: S(type: String.self)),
      .init(name: "lanes", description: "按顺序列出2至4个分区", schema: S(arrayOf: S(type: String.self))),
      .init(name: "items", description: "用户给出的物件与初始分区", schema: S(arrayOf: item)),
      .init(name: "hasLimit", description: "用户明确写了某区数量上限才为 true，没有提上限为 false", schema: S(type: Bool.self)),
      .init(name: "limitLane", description: "被限制的分区序号从0计数，未指定上限为 0", schema: S(type: Int.self)),
      .init(name: "limitMax", description: "分区上限，未指定为0", schema: S(type: Int.self)),
    ]), dependencies: [])
  }
  static let instructions = "提取物件流转应用，保留原文名称和顺序。lane 和 limitLane 是分区从零开始的序号。未指定起始分区为0；没有明确数量上限时 hasLimit 为 false、limitLane 和 limitMax 均为0；不要把分区序号或初始位置当上限。所有物件都在第一区时每件 lane 都是0。只要列出两个或更多分区和至少一个物件就选 apply、error 为空；未写上限不是缺失信息。分区或物件完全缺失时才 clarify。"
  static func plan(_ raw: [String: Any]) throws -> [String: Any] {
    var r = raw
    guard let hasLimit = r.removeValue(forKey: "hasLimit") as? Bool,
      let lane = r.removeValue(forKey: "limitLane") as? Int,
      let max = r.removeValue(forKey: "limitMax") as? Int else { throw Invalid(reason: "分区上限格式无效") }
    if hasLimit { r["limit"] = ["lane": lane, "max": max] }
    r["kind"] = "lanes"
    return r
  }
}
