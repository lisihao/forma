import Foundation
import FoundationModels

struct Input: Decodable { let mode: String; let prompt: String?; let items: [String]? }
struct World: Codable { let title: String; let setting: String; let layout: String; let material: String; let items: [String] }
struct Draft: Codable { let side: String; let label: String; let percent: Double; let limit: Int; let extra: Double }
struct Invalid: LocalizedError { let reason: String; var errorDescription: String? { reason } }
func clean(_ text: String, _ max: Int) -> Bool {
    !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && text.utf16.count <= max && text.unicodeScalars.allSatisfy { !CharacterSet.controlCharacters.contains($0) }
}
func output(_ object: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]), let line = String(data: data, encoding: .utf8) { print(line) }
    else { print("{\"available\":false,\"error\":\"encoding failed\"}") }
}
@main struct Main {
    static func main() async {
        let start = DispatchTime.now().uptimeNanoseconds
        func ms() -> UInt64 { (DispatchTime.now().uptimeNanoseconds - start) / 1_000_000 }
        if #available(macOS 27.0, *) {
            let model = SystemLanguageModel.default
            let available: Bool = { if case .available = model.availability { return true }; return false }()
            var usage: [String: Int]?
            var raw: Any?
            do {
                let data = FileHandle.standardInput.readDataToEndOfFile()
                guard data.count <= 8192 else { throw Invalid(reason:"输入过长") }
                let input = try JSONDecoder().decode(Input.self, from:data)
                if input.mode == "status" { output(["available":available]); return }
                guard input.mode == "world" || input.mode == "rule" else { throw Invalid(reason:"模式无效") }
                guard available else { throw Invalid(reason:"本机模型不可用") }
                guard let prompt = input.prompt, clean(prompt, 500), let items = input.items, (1...16).contains(items.count), items.allSatisfy({ clean($0, 24) }), Set(items).count == items.count else { throw Invalid(reason:"请求或物件列表无效") }
                typealias S = DynamicGenerationSchema
                let schema: GenerationSchema
                let instructions: String
                if input.mode == "world" {
                    instructions = "提取场景槽位。setting: 海岸coast、画室studio、黄昏sunset，明确黄昏选sunset。layout: 半圆arc、直线line、台阶steps、群岛islands。material: 木wood、亚麻布linen、石stone。items只输出用户原文明确提到的物件，不能输出原文没有提到的物件，不要把候选列表复制进结果。title简短中文。"
                    schema = try GenerationSchema(root:S(name:"World",properties:[
                        .init(name:"title",schema:S(type:String.self)),
                        .init(name:"setting",schema:S(name:"Setting",anyOf:["coast","studio","sunset"])),
                        .init(name:"layout",schema:S(name:"Layout",anyOf:["arc","line","steps","islands"])),
                        .init(name:"material",schema:S(name:"Material",anyOf:["wood","linen","stone"])),
                        .init(name:"items",schema:S(arrayOf:S(name:"Item",anyOf:items)))
                    ]),dependencies:[])
                } else {
                    instructions = "只提取一个盘的规则，不要编造数字。side左盘为left，右盘为right。label为寄存、租借等简短名称。percent是标价百分比（15%填15），未指定则填0。limit是该盘最多物件数，未指定填0。extra只有明确出现每件另加多少元时才有值，未提每件另加固定金额必须填0。押金百分比是percent，不是extra。不要把百分比和件数互换。"
                    schema = try GenerationSchema(root:S(name:"Draft",properties:[
                        .init(name:"side",schema:S(name:"Side",anyOf:["left","right"])),
                        .init(name:"label",description:"规则名称",schema:S(type:String.self)),
                        .init(name:"percent",description:"标价的百分比，未指定为0",schema:S(type:Double.self)),
                        .init(name:"limit",description:"最多物件数，未指定为0",schema:S(type:Int.self)),
                        .init(name:"extra",description:"每件另加金额，未指定为0",schema:S(type:Double.self))
                    ]),dependencies:[])
                }
                let session = LanguageModelSession(model:model,instructions:instructions)
                let response = try await session.respond(to:prompt,schema:schema,options:GenerationOptions(samplingMode:.greedy,maximumResponseTokens:240))
                usage = ["input":response.usage.input.totalTokenCount,"output":response.usage.output.totalTokenCount,"cached":response.usage.input.cachedTokenCount]
                let result = Data(response.content.jsonString.utf8)
                raw = try JSONSerialization.jsonObject(with:result)
                if input.mode == "world" {
                    let w = try JSONDecoder().decode(World.self,from:result)
                    guard clean(w.title,48), ["coast","studio","sunset"].contains(w.setting), ["arc","line","steps","islands"].contains(w.layout), ["wood","linen","stone"].contains(w.material), (1...items.count).contains(w.items.count), Set(w.items).count == w.items.count, w.items.allSatisfy(items.contains) else { throw Invalid(reason:"模型返回了无效场景") }
                    output(["available":true,"world":raw!,"usage":usage!,"ms":ms()])
                } else {
                    let d = try JSONDecoder().decode(Draft.self,from:result)
                    guard ["left","right"].contains(d.side), clean(d.label,32), d.percent.isFinite, (0...100).contains(d.percent), (0...16).contains(d.limit), d.extra.isFinite, (0...1_000_000).contains(d.extra) else { throw Invalid(reason:"模型返回了无效规则草稿") }
                    output(["available":true,"draft":raw!,"usage":usage!,"ms":ms()])
                }
            } catch {
                var result: [String: Any] = ["available":available,"error":error.localizedDescription,"ms":ms()]
                if let usage { result["usage"] = usage }; if let raw { result["draft"] = raw }
                output(result)
            }
        } else { output(["available":false,"error":"需要 macOS 27 或更高版本"]) }
    }
}
