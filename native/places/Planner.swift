import Foundation
import FoundationModels

struct Input: Decodable {
    let prompt: String
    let context: String?
    let mode: String
    let actions: [String]?
}
struct Item: Decodable { let kind: String; let name: String; let tone: String }
struct World: Decodable { let title: String; let layout: String; let sky: String; let resident: String; let style: String; let items: [Item] }
struct Reply: Decodable { let text: String; let action: String }
struct Tool: Decodable { let label: String; let unit: String; let start: Int; let step: Int; let goal: Int }
struct Invalid: LocalizedError {
    let reason: String
    var errorDescription: String? { reason }
}
func output(_ value: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]), let line = String(data: data, encoding: .utf8) { print(line) }
    else { print("{\"error\":\"encoding failed\"}") }
}
func validText(_ value: String, max: Int, allowEmpty: Bool = false) -> Bool {
    let stripped = value.trimmingCharacters(in: .whitespacesAndNewlines)
    return (allowEmpty || !stripped.isEmpty) && value.count <= max && value.unicodeScalars.allSatisfy { !CharacterSet.controlCharacters.contains($0) }
}
func validInputText(_ value: String, max: Int, allowEmpty: Bool = false) -> Bool {
    let stripped = value.trimmingCharacters(in: .whitespacesAndNewlines)
    return (allowEmpty || !stripped.isEmpty) && value.count <= max && value.unicodeScalars.allSatisfy { !CharacterSet.controlCharacters.contains($0) || $0 == "\n" || $0 == "\r" || $0 == "\t" }
}
// When the requested goal is written with an explicit unit, reject a conflicting generated unit.
func goalUnitMatches(_ prompt: String, goal: Int, unit: String) -> Bool {
    let pattern = "(?<![0-9])" + String(goal) + "\\s*(人民币|毫升|厘米|公斤|分钟|小时|元|块|升|米|次|件|天|杯|步|个)"
    guard let regex = try? NSRegularExpression(pattern: pattern),
          let match = regex.firstMatch(in: prompt, range: NSRange(prompt.startIndex..., in: prompt)),
          let range = Range(match.range(at: 1), in: prompt) else { return true }
    func canonical(_ s: String) -> String { ["人民币", "块"].contains(s) ? "元" : s }
    return canonical(String(prompt[range])) == canonical(unit)
}
let layouts = ["pavilion", "loft", "court"]
let skies = ["coast", "grove", "dusk"]
let styles = ["potter", "reader"]
let kinds = ["vase", "bowl", "cup", "bottle", "book", "lamp", "sculpture", "planter", "clock"]
let tones = ["jade", "ink", "milk", "ember", "ocean", "honey"]

@main struct Main {
    static func main() async {
        if CommandLine.arguments.contains("--available") {
            if #available(macOS 27.0, *), case .available = SystemLanguageModel.default.availability { output(["local": true]) }
            else { output(["local": false]) }
            return
        }
        guard #available(macOS 27.0, *) else { output(["error": "需要 macOS 27 或更高版本的本机模型用量接口"]); return }
        var usage: [String: Int]?
        do {
            let data = FileHandle.standardInput.readDataToEndOfFile()
            guard data.count <= 16_384 else { throw Invalid(reason: "输入过长") }
            let input = try JSONDecoder().decode(Input.self, from: data)
            guard validInputText(input.prompt, max: 300), validInputText(input.context ?? "", max: 600, allowEmpty: true), ["build", "talk", "tool"].contains(input.mode) else { throw Invalid(reason: "输入内容或模式无效") }
            if input.mode == "tool", let object = try JSONSerialization.jsonObject(with: data) as? [String: Any], object.keys.contains("actions") {
                throw Invalid(reason: "工具请求不能提供动作列表")
            }
            let actions = input.actions ?? []
            guard actions.count <= 8, actions.allSatisfy({ validText($0, max: 24) && ($0 == "none" || $0.range(of: "[\\u4E00-\\u9FFF]", options: .regularExpression) != nil) && $0 == $0.trimmingCharacters(in: .whitespacesAndNewlines) }) else { throw Invalid(reason: "动作列表无效") }
            let model = SystemLanguageModel.default
            guard case .available = model.availability else { throw Invalid(reason: "本机模型不可用：\(model.availability)") }
            typealias S = DynamicGenerationSchema
            let root: S
            let instructions: String
            if input.mode == "build" {
                let item = S(name: "Item", properties: [
                    .init(name: "kind", schema: S(name: "Kind", anyOf: kinds)),
                    .init(name: "name", description: "有创意且简短的中文物件名", schema: S(type: String.self)),
                    .init(name: "tone", schema: S(name: "Tone", anyOf: tones))
                ])
                root = S(name: "World", properties: [
                    .init(name: "title", description: "场所中文名", schema: S(type: String.self)),
                    .init(name: "layout", schema: S(name: "Layout", anyOf: layouts)),
                    .init(name: "sky", schema: S(name: "Sky", anyOf: skies)),
                    .init(name: "resident", description: "居民的中文人名，不能填职业或身份", schema: S(type: String.self)),
                    .init(name: "style", schema: S(name: "Style", anyOf: styles)),
                    .init(name: "items", description: "约三个和主题相符的物件", schema: S(arrayOf: item))
                ])
                instructions = "按用户要求创作可探索场所，场所、居民、物件都要起独特简短的中文名称；resident 必须是人的名字，不是陶艺家、读者等身份。物件和居民风格符合主题。务必遵循用户明确要求选枚举：庭院小院选 court，阁楼选 loft，亭子选 pavilion；海岸选 coast，林间选 grove，黄昏选 dusk；陶艺选 potter，阅读选 reader。物件 kind 与 tone 只能用给定枚举，items 选1到5个。"
            } else if input.mode == "tool" {
                root = S(name: "Tool", properties: [
                    .init(name: "label", description: "中文计数名称", schema: S(type: String.self)),
                    .init(name: "unit", description: "计数单位", schema: S(type: String.self)),
                    .init(name: "start", description: "初始整数", schema: S(type: Int.self)),
                    .init(name: "step", description: "每次操作的有符号整数变化量", schema: S(type: Int.self)),
                    .init(name: "goal", description: "目标整数", schema: S(type: Int.self))
                ])
                instructions = "创建一个单变量计数工具，只输出名称、单位、起点、每次变化和目标，不输出代码。数量累计用起点0和正步长；明确还剩的数量用剩余数作起点、负步长、目标0。每次变化必须走向目标，数值都为整数。记录和目标必须衡量相同的量，按请求明确的目标量、数值、单位和每次变化填写，不能换成其他量。"
            } else {
                let names = Array(Set(actions.filter { $0 != "none" })).sorted() + ["none"]
                root = S(name: "Reply", properties: [
                    .init(name: "text", description: "简短中文回答", schema: S(type: String.self)),
                    .init(name: "action", description: "建议的可用动作，或 none", schema: S(name: "Action", anyOf: names))
                ])
                instructions = "你是场所里的伙伴。用第一人称回应对方，说一到两句自然中文，解释建议的理由或可能的效果。不要只重复动作名称。事实限于资料，不知道就承认。action 仅选一个给定建议或 none；用户确认前不能声称做过、已完成或改变了场景。"
            }
            let schema = try GenerationSchema(root: root, dependencies: [])
            let session = LanguageModelSession(model: model, instructions: instructions)
            let response = try await session.respond(to: "资料：\(input.context ?? "")\n请求：\(input.prompt)", schema: schema, options: GenerationOptions(samplingMode: .greedy, maximumResponseTokens: input.mode == "build" ? 320 : 160))
            usage = ["input": response.usage.input.totalTokenCount, "output": response.usage.output.totalTokenCount, "cached": response.usage.input.cachedTokenCount]
            let json = Data(response.content.jsonString.utf8)
            if input.mode == "build" {
                let world = try JSONDecoder().decode(World.self, from: json)
                guard validText(world.title, max: 32), world.title.utf16.count <= 32, validText(world.resident, max: 24), !["陶艺家", "陶艺师", "读者", "阅读者", "居民", "主人"].contains(world.resident), layouts.contains(world.layout), skies.contains(world.sky), styles.contains(world.style), (1...5).contains(world.items.count), world.items.allSatisfy({ kinds.contains($0.kind) && tones.contains($0.tone) && validText($0.name, max: 32) && $0.name.utf16.count <= 32 }) else { throw Invalid(reason: "模型返回的场景格式无效") }
                guard let object = try JSONSerialization.jsonObject(with: json) as? [String: Any] else { throw Invalid(reason: "场景结果无法解析") }
                output(["world": object, "usage": usage!])
            } else if input.mode == "tool" {
                let tool = try JSONDecoder().decode(Tool.self, from: json)
                let validNumber = { (v: Int) in (-1_000_000...1_000_000).contains(v) }
                guard validText(tool.label, max: 12), tool.label.utf16.count <= 12, validText(tool.unit, max: 8), tool.unit.utf16.count <= 8,
                      validNumber(tool.start), validNumber(tool.step), validNumber(tool.goal), tool.step != 0,
                      ((tool.step > 0 && tool.goal > tool.start) || (tool.step < 0 && tool.goal < tool.start)), goalUnitMatches(input.prompt, goal: tool.goal, unit: tool.unit) else { throw Invalid(reason: "模型返回的工具格式或目标无效") }
                let verb = tool.step > 0 ? "增加" : "减少"
                let caption = "\(verb) \(abs(tool.step)) \(tool.unit)"
                let action = caption.utf16.count <= 12 ? caption : "\(verb) \(abs(tool.step))"
                output(["tool": ["label": tool.label, "unit": tool.unit, "start": tool.start, "step": tool.step, "goal": tool.goal, "action": action], "usage": usage!])
            } else {
                let reply = try JSONDecoder().decode(Reply.self, from: json)
                guard validText(reply.text, max: 200), reply.action == "none" || actions.contains(reply.action) else { throw Invalid(reason: "模型返回的对话格式无效") }
                output(["reply": ["text": reply.text, "action": reply.action], "usage": usage!])
            }
        } catch {
            var result: [String: Any] = ["error": error.localizedDescription]
            if let usage { result["usage"] = usage }
            output(result)
        }
    }
}
