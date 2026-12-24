import Foundation
import FoundationModels

/// Extract a policy only. Locations, stock records and candidate moves never
/// enter the prompt, and the model cannot execute a command.
@available(macOS 27.0, *)
enum StackSchema {
  static let instructions = """
    读一份本地堆放需求，提取数字和限制条件，按原文逐项回答。缺数填0。只在用户要求模型实际发送、上传、控制真实设备时选外部操作。装载应用本身都是本地。取用顺序和堆叠重量互不影响，用户允许不检查哪一项就把该项标为不限。
    """
  static func make() throws -> GenerationSchema {
    typealias S = DynamicGenerationSchema
    return try GenerationSchema(root: S(name: "StackPolicy", properties: [
      .init(name: "scope", description: "要在应用里试摆，还是实际发出外部操作", schema: S(name: "Scope", anyOf: ["本地模拟", "外部操作"])),
      .init(name: "site", description: "船上、地面堆放或火车运输", schema: S(name: "Site", anyOf: ["船舶", "露天场地", "列车", "未知"])),
      .init(name: "columns", description: "每排包含的格子数量", schema: S(type: Int.self)),
      .init(name: "tiers", description: "最高可以放几层", schema: S(type: Int.self)),
      .init(name: "cellLimitT", description: "一垛合计不能超过几吨", schema: S(type: Int.self)),
      .init(name: "balanceT", description: "左右载荷最多相差几吨；等重填0，不清楚填-1", schema: S(type: Int.self)),
      .init(name: "order", description: "早取、早卸的放上面，不能被晚卸的挡住", schema: S(name: "Order", anyOf: ["先取在上", "不限", "未知"])),
      .init(name: "heavyBelow", description: "上层不得更重或下层至少同样重", schema: S(name: "Weight", anyOf: ["重在下", "不限", "未知"])),
    ]), dependencies: [])
  }
}
