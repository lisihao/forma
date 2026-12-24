# 分层练习命令行接口

`tools/field.mjs` 是本地、无网络的开发者接口。它从匹配源码版本构建的 `dist/spatial.mjs` 和 `dist/composer.mjs` 加载 SDK；运行时只需 Node.js（项目要求 22.14.0 或以上），不需要 `node_modules`。它不调用模型、不连接设备，也不写入输入文件。体验包须包含该工具、两份入口和构建生成的所有相对引用资源；不能只复制两个入口文件。

命令成功时只向标准输出写一行 JSON，失败时退出码非零，标准错误输出 `{ "ok": false, "error": "原因" }`，标准输出为空。各 JSON 输入限制为 2,000,000 字节，必须为 UTF-8。路径 `-` 表示读取标准输入；`draft` 的两份 JSON 必须分别使用文件路径。目标货位使用 `A1`、`B3` 等，字母为排、数字从 1 开始；`-` 表示待装区。

```sh
node tools/field.mjs describe
node tools/field.mjs compile <清单.json|->
node tools/field.mjs inspect <场景.json|->
node tools/field.mjs move <场景.json|-> <货物编号> <A1/B3/->
node tools/field.mjs solve <场景.json|->
node tools/field.mjs draft <清单.json> <回执.json> <需求原文>
```

- `compile` 校验 `StackSpec` 并输出规范 `SceneScript`。公开示例 `examples/field/brief.json` 也可直接输入；只移除其 `prompt` 字段，其他未知字段仍会被校验拒绝。
- `inspect` 读取本 SDK 生成的规范场景脚本，返回 `{spec, assessment}`。`assessment` 包含两排吨数、差额、待装编号、逐垛问题和是否可以交付。
- `move` 校验并移动货物，输出新的规范场景脚本。仅能取顶层；目标垛必须符合层数、载重、取用和轻重规则。两排重量差允许暂时超限；交付时必须合规。
- `solve` 对当前场景执行有界最短路径搜索，输出 `status`、`steps`、`examined` 和 `reason`。`solved` 的步骤经过重放复核，`dest` 为零起始货位索引，`-1` 为待装区；第一排在前、第二排在后。`infeasible` 表示已穷尽可达状态；`limit` 仅表示触及搜索预算，不能视为无解。求解不会改写场景；调用方可逐步检查并应用步骤。
- `draft` 接收外部已有的模型回执和需求原文，通过 `stackReceiptSchema`、`readStackPolicy` 与 `bindStackPolicy` 处理。结果可能为 `reject`、`clarify` 或 `apply`。`apply` 包含规则、警告、退回待装的编号、`script` 和 `assessment`；`requiresConfirmation: true` 表示它只是草案，由调用方确认后使用。输入回执须含 `available: true`、`stack` 和 `usage`，并符合 SDK 的回执模式；该命令不产生回执或执行模型请求。

例如，下面是一个铁路站场清单，第一排已有一件，另一件待装：

```json
{
  "name": "铁路站场",
  "plan": { "kind": "stack", "site": "rail", "columns": 2, "tiers": 2, "cellLimitT": 18, "balanceT": 2, "order": true, "heavyBelow": true },
  "items": [
    { "id": "Steel", "name": "钢材", "massT": 8, "rank": 2, "color": "#aabbcc" },
    { "id": "Parts", "name": "零件", "massT": 8, "rank": 1, "color": "#ddccbb" }
  ],
  "slots": [["Steel"], [], [], []]
}
```

将其保存为 `yard.json` 后，可直接使用管道检查移动结果：

```sh
node tools/field.mjs compile yard.json | node tools/field.mjs move - Parts B1 | node tools/field.mjs inspect -
node tools/field.mjs compile yard.json | node tools/field.mjs solve -
```

`slots` 按第一排到第二排列出，每垛自下而上；未列入货位的货物为待装。该接口提供本地配载练习，不计算船舶稳性或操作现场设备。

## 用已有货单和新需求复用工作台

货单的 `plan` 是先前配置。新计划只改变明确支持的规则。列数或层数缩小时，放不下的物品回到待装区，原始编号、重量与批次不会丢失。应用层在采用之前必须预览核对。若模型给出完整但超出范围的数值，`clarify.fields` 可用于本地修正。这些字段尚未通过范围检查，不能直接采用。外部操作和缺少必要字段的回执没有该选项。

下面用[音乐节案例](field-study.md)的已保存回执生成一个可导入的草案。整个过程不调用模型。

```sh
node tools/field.mjs draft examples/field/festival/inventory.json \
  examples/field/festival/receipt.json "$(cat examples/field/festival/request.txt)" \
  > festival-draft.json
node -e "const d=require('./festival-draft.json'); if(d.decision!=='apply') throw Error(d.reason); console.log(JSON.stringify(d.script))" > festival.json
node tools/field.mjs inspect festival.json
node tools/field.mjs solve festival.json
```

在工作台打开「更多操作」中的「导入应用或清单」，选择 `festival.json`，检查场景后采用。需要现场重做时，先导入 `inventory.json`，在支持本机推理的浏览器服务中输入 `request.txt` 的内容。本机模型可返回不同的答案。

使用 SDK 时，`readStackPolicy` 负责解释字段，`bindStackPolicy` 绑定已有货单，`StackSession` 通过 `Workspace` 完成移动和历史操作。导出的 `SceneScript` 保存位置与规则。用 `openStackScript` 重新载入以保留分层约束。通用运行时只提供对象和字段，配载约束由这一能力负责。
