import Foundation
import FoundationModels

struct Variable: Decodable {
  let name: String
  let unit: String
  let label: String
}
struct Candidate: Decodable, Encodable {
  let id: String
  let label: String
}
struct Input: Decodable {
  let mode: String
  let prompt: String?
  let repair: String?
  let fixedInputCount: Int?
  let left: Double?
  let right: Double?
  let variables: [Variable]?
  let inputs: [Variable]?
  let objectiveUnit: String?
  let options: [Candidate]?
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
      guard data.count <= 24 * 1024 else { throw Invalid(reason: "输入过长") }
      let input: Input
      do {
        input = try JSONDecoder().decode(Input.self, from: data)
      } catch {
        if data.count > 8192 { throw Invalid(reason: "输入过长") }
        throw error
      }
      guard input.mode == "forge" || input.mode == "capability-code" || data.count <= 8192 else { throw Invalid(reason: "输入过长") }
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
        ["targets", "relation", "tool", "scene", "lanes", "experiment", "app", "stack", "optimize", "choose", "environment", "forge", "capability-spec", "capability-code"].contains(input.mode)
      else { throw Invalid(reason: "请求无效") }
      typealias S = DynamicGenerationSchema
      var selectedMode = input.mode
      if input.mode == "app" {
        let classifier = LanguageModelSession(model: model, instructions: AppSchema.classifyInstructions)
        let classification = try await classifier.respond(to: prompt, schema: AppSchema.classify(),
          options: GenerationOptions(samplingMode: .greedy, maximumResponseTokens: 120))
        usage = ["input": classification.usage.input.totalTokenCount,
                 "output": classification.usage.output.totalTokenCount,
                 "cached": classification.usage.input.cachedTokenCount]
        guard let result = try JSONSerialization.jsonObject(with: Data(classification.content.jsonString.utf8)) as? [String: Any],
          let label = result["kind"] as? String, let kind = AppSchema.modes[label],
          let scope = result["scope"] as? String
        else { throw Invalid(reason: "模型分类结果无效") }
        if scope != "本地模拟" {
          output(["available": true, "error": "这里只能模拟本地数据，无法执行外部操作。", "usage": usage!])
          return
        }
        selectedMode = kind
      }
      let schema: GenerationSchema
      let instructions: String
      let request: String
      if selectedMode == "capability-code" {
        var totalIn = 0
        var totalOut = 0
        var totalCached = 0
        var subCalls = 0
        func callStage(_ stageInstructions: String, _ stagePrompt: String, _ stageSchema: GenerationSchema, _ maxTokens: Int) async throws -> [String: Any] {
          let s = LanguageModelSession(model: model, instructions: stageInstructions)
          let r = try await s.respond(
            to: stagePrompt,
            schema: stageSchema,
            options: GenerationOptions(samplingMode: .greedy, maximumResponseTokens: maxTokens),
          )
          subCalls += 1
          totalIn += r.usage.input.totalTokenCount
          totalOut += r.usage.output.totalTokenCount
          totalCached += r.usage.input.cachedTokenCount
          usage = ["input": totalIn, "output": totalOut, "cached": totalCached, "calls": subCalls]
          guard let obj = try JSONSerialization.jsonObject(with: Data(r.content.jsonString.utf8)) as? [String: Any]
          else { throw Invalid(reason: "模型返回了无效阶段结果") }
          return obj
        }

        let englishSpec: String
        let note: String
        let layout: String
        let isPairs: String
        if let count = input.fixedInputCount {
          guard (1...6).contains(count) else { throw Invalid(reason: "固定输入个数必须为 1–6") }
          // Fixed-arity requests already have a specification. Do not duplicate
          // the entire prompt (including examples and repair diagnostics).
          let args = (0..<count).map { "v\($0)" }.joined(separator: ", ")
          englishSpec = "Exactly \(count) signed integer inputs. The only available input variables are \(args). The host checks length."
          note = "User-declared fixed input count: \(count)"
          layout = "fixed_args"
          isPairs = "no"
        } else {
          let cls = try await callStage(CapabilitySchema.classifyInstructions, prompt, CapabilitySchema.classifyCode(), 200)
          guard let parsedSpec = cls["englishSpec"] as? String,
            let parsedNote = cls["note"] as? String,
            let parsedLayout = cls["layout"] as? String,
            ["fixed_args", "all_items", "v0_header_then_items", "v0_v1_headers_then_items"].contains(parsedLayout),
            let parsedPairs = cls["isPairs"] as? String,
            ["no", "yes"].contains(parsedPairs)
          else { throw Invalid(reason: "模型分类结果无效") }
          englishSpec = parsedSpec
          note = parsedNote
          layout = parsedLayout
          isPairs = parsedPairs
        }

        let stride = isPairs == "yes" ? 2 : 1
        let mode: String
        let start: String
        let minLen: Int
        switch layout {
        case "fixed_args":
          mode = "direct"
          start = "0"
          minLen = input.fixedInputCount ?? 0
        case "all_items":
          mode = isPairs == "yes" ? "pair" : "loop"
          start = "0"
          minLen = stride
        case "v0_v1_headers_then_items":
          mode = isPairs == "yes" ? "pair" : "loop"
          start = "2"
          minLen = 2 + stride
        default:
          mode = isPairs == "yes" ? "pair" : "loop"
          start = "1"
          minLen = 1 + stride
        }
        let stageBase = "Specification: \(englishSpec)\nMode: \(mode), start=\(start)\n\(prompt)"
        let wantsInvalid = mode == "direct" || ["invalid_input", "无效", "非负", "正", "<=", "< 0", "> 0"].contains(where: { prompt.contains($0) })
        let wantsInfeasible = prompt.contains("infeasible") || prompt.contains("无解")

        var initAcc = "0"
        var take = "1"
        var nextAcc = "acc"
        var outExpr = "acc"
        var valid = "1"
        var itemValid = "1"
        var feasible = "1"

        if mode == "direct" {
          let expr = try await callStage(CapabilitySchema.directExprInstructions, stageBase, CapabilitySchema.directExpr(), 120)
          guard let directOut = expr["output"] as? String else { throw Invalid(reason: "模型缺少表达式") }
          let guardBase = "\(stageBase)\nComputed expression: acc = \(directOut)"
          if wantsInvalid {
            let vg = try await callStage(CapabilitySchema.validGuardInstructions, guardBase, CapabilitySchema.singleGuard(), 80)
            valid = (vg["condition"] as? String) ?? "1"
          }
          if wantsInfeasible {
            let fg = try await callStage(CapabilitySchema.feasibleGuardInstructions, guardBase, CapabilitySchema.singleGuard(), 80)
            feasible = (fg["condition"] as? String) ?? "1"
          }
          if directOut.contains(",") {
            initAcc = "0"
            outExpr = directOut
          } else {
            initAcc = directOut
            outExpr = "acc"
          }
        } else {
          let expr = try await callStage(CapabilitySchema.loopExprInstructions, stageBase, CapabilitySchema.loopExpr(), 160)
          guard let eInit = expr["initAcc"] as? String,
            let eTake = expr["take"] as? String,
            let eNext = expr["nextAcc"] as? String,
            let eOut = expr["output"] as? String
          else { throw Invalid(reason: "模型缺少循环表达式") }
          initAcc = eInit
          take = eTake
          nextAcc = eNext
          outExpr = eOut
          let guardBase = "\(stageBase)\nLoop: initAcc=\(initAcc), take=\(take), nextAcc=\(nextAcc), output=\(outExpr)"
          if wantsInvalid {
            let vg = try await callStage(CapabilitySchema.validGuardInstructions, guardBase, CapabilitySchema.singleGuard(), 80)
            valid = (vg["condition"] as? String) ?? "1"
            let ig = try await callStage(CapabilitySchema.itemValidGuardInstructions, guardBase, CapabilitySchema.singleGuard(), 80)
            itemValid = (ig["condition"] as? String) ?? "1"
          }
          if wantsInfeasible {
            let fg = try await callStage(CapabilitySchema.feasibleGuardInstructions, guardBase, CapabilitySchema.singleGuard(), 80)
            feasible = (fg["condition"] as? String) ?? "1"
          }
        }

        let merged: [String: Any] = [
          "note": note,
          "mode": mode,
          "minLen": minLen,
          "start": start,
          "valid": valid,
          "itemValid": itemValid,
          "initAcc": initAcc,
          "take": take,
          "nextAcc": nextAcc,
          "feasible": feasible,
          "output": outExpr,
        ]
        output(["available": true, "capability": merged, "usage": usage!])
        return
      }
      if selectedMode == "capability-spec" {
        schema = try CapabilitySchema.spec()
        instructions = CapabilitySchema.specInstructions
        request = prompt
      } else if selectedMode == "forge" {
        schema = try ForgeSchema.make(repair: input.repair)
        switch input.repair {
        case "rule": instructions = ForgeSchema.ruleInstructions
        case "materials": instructions = "只重写材质清单，严格匹配所有导出部件名，每个部件恰好一行。"
        case "geometry": instructions = "只重写造型与材质。保留装配与部件名，每个部件写一行完整的 Sculta-Pipe 赋值语句，材质放在同一行的数据栏中。"
        default: instructions = ForgeSchema.instructions
        }
        request = prompt
      } else if selectedMode == "environment" {
        schema = try HabitatSchema.make()
        instructions = HabitatSchema.instructions
        request = prompt
      } else if selectedMode == "choose" {
        guard let options = input.options, (2...12).contains(options.count),
          Set(options.map(\.id)).count == options.count,
          options.allSatisfy({ option in
            option.id.range(of: "^c[0-9]{1,2}$", options: .regularExpression) != nil &&
            !option.label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
            option.label.utf16.count <= 112 &&
            option.label.rangeOfCharacter(from: .controlCharacters.union(.newlines)) == nil
          })
        else { throw Invalid(reason: "候选选项无效") }
        let encoded = try JSONEncoder().encode(options)
        schema = try OptimizeSchema.choice(options.map(\.id))
        instructions = OptimizeSchema.choiceInstructions
        request = "需求：\(prompt)\n选项：\(String(decoding: encoded, as: UTF8.self))"
      } else if selectedMode == "optimize" {
        guard let variables = input.variables, (1...3).contains(variables.count),
          let inputs = input.inputs, inputs.count <= 12,
          let objectiveUnit = input.objectiveUnit, objectiveUnit.count <= 48, !objectiveUnit.isEmpty
        else { throw Invalid(reason: "模型符号无效") }
        let symbols = variables + inputs
        guard symbols.allSatisfy({ symbol in
          !symbol.name.isEmpty && symbol.name.count <= 32 &&
          !symbol.label.isEmpty && symbol.label.count <= 48 &&
          !symbol.unit.isEmpty && symbol.unit.count <= 48
        }), Set(symbols.map(\.name)).count == symbols.count
        else { throw Invalid(reason: "模型符号无效") }
        let encoded = try JSONEncoder().encode([
          "variables": variables.map { ["name": $0.name, "unit": $0.unit, "label": $0.label] },
          "inputs": inputs.map { ["name": $0.name, "unit": $0.unit, "label": $0.label] },
        ])
        schema = try OptimizeSchema.make()
        instructions = OptimizeSchema.instructions
        request = "符号：\(String(decoding: encoded, as: UTF8.self))\n目标单位：\(objectiveUnit)\n请求：\(prompt)"
      } else if selectedMode == "stack" {
        schema = try StackSchema.make()
        instructions = StackSchema.instructions
        request = prompt
      } else if selectedMode == "world" {
        schema = try AppSchema.world()
        instructions = AppSchema.worldInstructions
        request = prompt
      } else if selectedMode == "scene" {
        schema = try input.mode == "app" ? SceneSchema.app() : SceneSchema.make()
        instructions = input.mode == "app" ? SceneSchema.appInstructions : SceneSchema.instructions
        request = prompt
      } else if selectedMode == "lanes" {
        schema = try input.mode == "app" ? LaneSchema.make() : SceneSchema.lanes()
        instructions = input.mode == "app" ? LaneSchema.instructions : "提取物件流转应用的数据。title 是‘做一个’之后的应用名，lanes 为用户逐项列举的分区，names 为逐项列举的物件。保持顺序、原字、专名，不缩写。不要把约束和上限当物件。"
        request = prompt
      } else if selectedMode == "experiment" {
        schema = try ExperimentSchema.make()
        instructions = ExperimentSchema.instructions
        request = prompt
      } else if input.mode == "targets" {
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
      } else if input.mode == "tool" {
        schema = try GenerationSchema(
          root: S(name: "Result", properties: [
            .init(name: "decision", description: "明确且支持则 apply，否则 clarify", schema: S(name: "ToolDecision", anyOf: ["apply", "clarify"])),
            .init(name: "error", description: "clarify 时的简短原因，apply 时为空", schema: S(type: String.self)),
            .init(name: "title", description: "简短中文工具名称", schema: S(type: String.self)),
            .init(name: "event", description: "触发事件", schema: S(name: "Event", anyOf: ["move", "drop", "basket", "change"])),
            .init(name: "when", description: "无明确条件必须填字符串 1；事件变化不是条件。只有明确说通道通畅才填 clear == 1，说挡路才填 clear == 0。禁止 && 和附加条件；布局保存数量不属于条件", schema: S(type: String.self)),
            .init(name: "action", description: "工具动作", schema: S(name: "Action", anyOf: ["remember", "show", "propose"])),
            .init(name: "value", description: "remember 固定为字符串 0；show 为公式；propose 为额外厘米数", schema: S(type: String.self)),
            .init(name: "unit", description: "remember 必须为空字符串；show 为实际单位；propose 为 cm", schema: S(type: String.self)),
            .init(name: "limit", description: "记住的布局数，其余动作填 1", schema: S(type: Int.self)),
            .init(name: "anchor", description: "工具位置", schema: S(name: "Anchor", anyOf: ["wall", "object", "floor"])),
          ]), dependencies: [])
        instructions = """
        把用户请求转换为响应式空间工具数据，不执行操作。仅支持记住布局、显示实时计算、提出最近安全位置三种动作，不支持下单、链接、访问网页或猜测；含糊、缺少必要数字、超出能力时 decision=clarify 并给出简短 error。明确时 decision=apply、error 为空。
        event：家具移动或旋转 move，移动部件 drop，购物篮变化 basket，任意变化 change。when 是条件表达式，无条件为 1。变量：clear 整体通道通畅为1否则0；margin 选中物体到通道边线净余量厘米；width/depth 选中物体宽深厘米；price 单价元；budget 单件预算元；total 购物篮总价元；count 篮内件数；items 房间物件数；x/z 选中物体坐标厘米。表达式仅允许这些变量、数字、括号、+ - * / > >= < <= == !=，禁止 &&、||、代码及未列出变量。只写用户明确给出的条件，不添加其他条件；没有条件时必须填 1。事件如购物篮变化、家具移动不是条件；未提到通道时绝不能添加 clear 条件。用 clear == 1 表示通畅，clear == 0 表示挡路。折扣为原价乘以折数除以10：九五折乘以0.95，八五折乘以0.85，七折乘以0.7。
        action：remember 记住最近不同布局并可恢复：limit 是用户指定的 1 到 6 的整数，value 固定字符串 "0"，unit 固定空字符串 ""。数量只放 limit，不放进 when 或 value；例如记住最近4个布局，limit=4，而 when 不包含 items 或 4。show 持续计算，value 为计算公式，unit 是用户要求的实际单位，limit 为 1；propose 提议最近安全位置，value 是额外留出厘米数（未指定时 0），unit 为 cm，limit 为 1。anchor 根据请求选 wall 墙、object 物体、floor 地面；未指定位置需澄清。只输出数据。
        """
        request = "请求：\(prompt)"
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
        options: GenerationOptions(samplingMode: .greedy, maximumResponseTokens: selectedMode == "forge" ? 1600 : selectedMode == "choose" ? 80 : selectedMode == "environment" ? 220 : selectedMode == "capability-code" || selectedMode == "capability-spec" || selectedMode == "scene" || (input.mode == "app" && selectedMode == "lanes") ? 600 : selectedMode == "experiment" || selectedMode == "world" ? 900 : selectedMode == "tool" || selectedMode == "optimize" ? 300 : 160))
      usage = [
        "input": (usage?["input"] ?? 0) + response.usage.input.totalTokenCount,
        "output": (usage?["output"] ?? 0) + response.usage.output.totalTokenCount,
        "cached": (usage?["cached"] ?? 0) + response.usage.input.cachedTokenCount,
      ]
      if selectedMode == "capability-spec" || selectedMode == "capability-code" {
        let draft = try JSONSerialization.jsonObject(with: Data(response.content.jsonString.utf8))
        output(["available": true, "capability": draft, "usage": usage!])
        return
      }
      if selectedMode == "forge" {
        let draft = try ForgeSchema.proposal(response.content.jsonString, repair: input.repair)
        output(["available": true, "forge": draft, "usage": usage!])
        return
      }
      if selectedMode == "stack" {
        let policy = try JSONSerialization.jsonObject(with: Data(response.content.jsonString.utf8))
        output(["available": true, "usage": usage!, "stack": policy])
        return
      }
      if selectedMode == "choose" {
        guard let result = try JSONSerialization.jsonObject(with: Data(response.content.jsonString.utf8))
          as? [String: Any], Set(result.keys) == Set(["id"]), let id = result["id"] as? String
        else { throw Invalid(reason: "候选选择回执无效") }
        if id == "unknown" {
          output(["available": true, "error": "无法确定目标，请补充说明。", "usage": usage!])
          return
        }
        guard input.options?.contains(where: { $0.id == id }) == true
        else { throw Invalid(reason: "模型选择了未提供的选项") }
        output(["available": true, "choose": ["id": id], "usage": usage!])
        return
      }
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
      if input.mode == "environment" {
        guard let op = result["op"] as? String, HabitatSchema.comparisonCompatible(prompt, op)
        else { throw Invalid(reason: "比较条件与原文不一致，请明确是否包含边界值。") }
        guard let weather = result["weather"] as? String,
          let mappedWeather = ["天晴": "sunny", "下雨": "rain", "不变": "keep"][weather],
          let fog = result["fog"] as? String, ["起雾", "不变"].contains(fog),
          let block = result["blockNewTasks"] as? String, ["禁止", "不变"].contains(block)
        else { throw Invalid(reason: "环境规则槽位无效") }
        result["weather"] = mappedWeather
        result["fog"] = fog == "起雾"
        result["blockNewTasks"] = block == "禁止"
      }
      if input.mode == "targets" {
        guard let left = result["left"] as? Double, let right = result["right"] as? Double,
          left.isFinite, right.isFinite, (0...800).contains(left), (0...800).contains(right)
        else {
          throw Invalid(reason: "照度须在 0 到 800 lx 之间，请调整数值")
        }
      }
      if input.mode == "app" {
        if selectedMode == "experiment" { result = ["kind": "experiment", "plan": try ExperimentSchema.plan(result)] }
        else if selectedMode == "lanes" { result = try LaneSchema.plan(result) }
        else if selectedMode == "world" {
          guard let cast = result.removeValue(forKey: "guides") as? [[String: String]], cast.count <= 1
          else { throw Invalid(reason: "人物数据无效") }
          result["kind"] = selectedMode
          result["guideName"] = cast.first?["name"] ?? ""
          result["guideRole"] = cast.first?["role"] ?? ""
        }
        else { result["kind"] = selectedMode }
        output(["available": true, "app": result, "usage": usage!])
      } else {
        if input.mode == "experiment" { result = try ExperimentSchema.plan(result) }
        output(["available": true, input.mode: result, "usage": usage!])
      }
    } catch {
      var result: [String: Any] = ["available": available, "error": error.localizedDescription]
      if let usage { result["usage"] = usage }
      output(result)
    }
  }
}
