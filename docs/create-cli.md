# 离线创建命令行

`node tools/create.mjs` 是给开发台或编程代理使用的统一 JSON 入口。需要预先构建与源码匹配的 `dist/composer.mjs`、`dist/models.mjs` 和 `dist/spatial.mjs`；运行时不依赖项目的 `node_modules`。按命令只加载需要的运行库。所有操作是本地只读计算，不请求模型、联网、安装或写入输入文件。输出由调用方决定是否保存或采纳。

```sh
node tools/create.mjs describe
node tools/create.mjs describe-world
node tools/create.mjs app "$(node -p "require('./examples/studio/room-replay.json').prompt")" examples/studio/room-replay.json
node tools/create.mjs draft '青松 18、栖霞 26、滨海 35，显示合计'
node tools/create.mjs draft '青松 18、栖霞 26，显示合计' model.json
node tools/create.mjs compile blueprint.json
cat blueprint.json | node tools/create.mjs compile -
node tools/create.mjs scenario '做一个图书流转台。分区为待整理、上架、借出。物件有山海经、史记、红楼梦。借出最多2件。'
node tools/create.mjs scenario '做一个图书流转台。分区为待整理、上架、借出。物件有山海经、史记、红楼梦。借出最多2件。' lanes-draft.json
node tools/create.mjs solve examples/exploration/fall-energy.json
node tools/create.mjs solve plan.json independent-examples.json
node tools/create.mjs check-intent '纸箱和木箱各可选0到10个，纸箱每个装4件，成本3元，木箱每个装7件，成本6元。至少装23件，求最低成本。' experiment.json
node tools/create.mjs inspect public/objects/forma-console-v1.glb
node tools/create.mjs compile-glb public/objects/forma-console-v1.glb
```

- `describe` 输出 blueprint 格式描述；`compile` 输出纯 `SceneScript`，可交给开发台或 `openScript`。
- `describe-world` 输出当前 world 草案的字段、单位和限制；`app <原始需求> <草案.json|->` 接受模型草案对象，或包含 `app` 字段的记录，返回项目、校核、假设、待确认项和本地预览。它读取已有草案，不调用模型。上面的 [room-replay.json](../examples/studio/room-replay.json) 保存了一次本机模型回复及原提示，可重放这一次回复，不能代表每次生成都会得到相同结果。该文件的居中摆位是待确认的模型推断；应先检查 `pendingConfirm` 和预览，再决定是否采纳。
- `draft` 输出 `{plan, corrections, assumptions, checks}`；可选 JSON 是生成的裸 blueprint 草案，受原文证据和蓝图校验约束，读取文件本身不会调用模型。
- `scenario` 输出 `{plan, script}`。可选草案是 `{title, lanes, names}`，每一项需与原文一致；`script` 是经过编译的 `SceneScript`。
- `check-intent` 接受 `{title, labels, plan}`，只覆盖当前数理意图解析器明确支持的有限问题。输出经过原文核查和有限网格计划验证的对象，不足以证明物理假设或独立验例。
- `solve` 输出 `{ok, result, verification, examples, eligibleForReview, scope}`。`examples` 不提供时为 `null`；提供时格式为 `[{values, score, feasible}, ...]`，须 2–16 项，见[实验计划](experiment-plan.md)。只有最优结果、穷举复核通过、且全部提供的独立验例通过时 `eligibleForReview` 才为 `true`；这只是进入人工复核的条件，不是现实可行性或物理模型被证明。无解结果没有可采纳的最优方案。验例不通过或复核失败以非零状态退出，并在错误的 `details` 中保留结果和差异。
- `inspect` 输出 digest、来源、代理绑定、部件 ID、节点、包围盒代理及每个几何图元的顶点数、三角形数和颜色；不输出完整网格数组。导入只接受支持的静态 GLB 子集，约束见[资源导入](asset-import.md)。
- `compile-glb` 生成带有一个已放置物件的纯 `SceneScript`，经过 `openScript` 验证。它使用导入器生成的空间代理形状，**不包含原始三角网格**；可用 `inspect` 的 digest 和部件绑定保留身份信息，真实网格显示需另行绑定资源。

所有文件输入只读。路径 `-` 表示标准输入，每次最多一个。JSON 输入限 2 MiB、GLB 限 16 MiB，拒绝无效 UTF-8、非有限数字和超深 JSON。成功只向标准输出写一行 JSON；失败只向标准错误写 `{ok:false,error,next,details?}`，退出码非零。标准输入内容是数据，绝不作为 JavaScript 运行。未经支持的意图或缺失能力会返回错误，请勿将其视为可执行计划。

确认后的项目声明或 `forma.app/1` 存档可以用 `node tools/pack-app.mjs reviewed-app.json > app.html` 打包为单文件。命令读取与构建匹配的 `dist/forma-runtime.html`、SDK 和白名单本机资源，按声明嵌入所需内容；资源缺失时报错。它不访问任意 URL 或提交订单。单文件在 `file:` 模式只读内嵌资源，应用数据不是可执行脚本。`app` 的输出含检查结果，不能把它整体直接当作待打包的项目；先审阅并保存其 `project`，或使用已保存的应用存档。
