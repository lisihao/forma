import Foundation
import FoundationModels

private struct Field: Decodable {
    var key: String
    var guide: String
    var choices: [String]?
}
private struct Request: Decodable {
    var request: String
    var instructions: String
    var fields: [Field]
}
private func printJson(_ value: [String:Any]) {
    if let data = try? JSONSerialization.data(withJSONObject:value,options:[.sortedKeys]) {
        print(String(decoding:data,as:UTF8.self))
    }
}
@main struct StudioToolPlanner {
    static func main() async {
        guard #available(macOS 27.0, *) else { printJson(["error":"需要本机 Apple 智能"]); return }
        do {
            typealias S = DynamicGenerationSchema
            let data = FileHandle.standardInput.readDataToEndOfFile()
            guard data.count<=24576 else { printJson(["error":"本机规划上下文过大"]); return }
            let args=try JSONDecoder().decode(Request.self,from:data)
            let model=SystemLanguageModel.default
            guard case .available=model.availability else {printJson(["error":"本地语言模型未就绪"]);return}
            let shape=try GenerationSchema(root: S(name:"StagePlan",properties:args.fields.enumerated().map{ i, f in
                .init(name:f.key,description:f.guide,schema:f.choices.map {S(name:"Option"+String(i),anyOf:$0)} ?? S(type:String.self))
            }),dependencies:[])
            let session=LanguageModelSession(model:model,instructions:args.instructions)
            let r=try await session.respond(to:args.request,schema:shape,options:GenerationOptions(samplingMode:.greedy,maximumResponseTokens:280))
            let answer=try JSONSerialization.jsonObject(with:Data(r.content.jsonString.utf8))
            printJson(["source":"real_model","provider":"apple","result":answer,"usage":[
                "input":r.usage.input.totalTokenCount,"cached":r.usage.input.cachedTokenCount,
                "output":r.usage.output.totalTokenCount]])
        } catch {printJson(["error":error.localizedDescription])}
    }
}
