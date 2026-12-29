# 一只茶杯，两种用途

打开 [共建家](../../habitat.html#co-built-home)，点底部的「房间指令」。默认使用 **本地离线解析器 · 0 token**。输入「把茶杯搬到窗边矮柜」，点「预览计划」。先看卡片上的来源、实例 ID 和预期变化，点「采纳」后再看现场回读。点「取消」不改动房间。

| 采纳前，茶杯在书桌上 | 采纳后，原杯移到了窗边 |
| --- | --- |
| [![茶杯的移动计划绑定 desk_cup](world-planner/preview.webp)](world-planner/preview.webp) | [![窗边矮柜上的茶杯和位置回读](world-planner/moved.webp)](world-planner/moved.webp) |

试着问「查一下矮柜上的杯子」。这次查询仍找到 `desk_cup`，不会占用撤销记录。接着分两次预览并采纳「让杯子当桌灯遥控器」和「用茶杯关灯」。杯子留在手边，书桌上的灯熄灭。第一次撤销恢复灯光，第二次解除绑定。连续重做两次会恢复遥控能力和关灯结果。

| 把新能力加到原杯上 | 从窗边遥控书桌上的灯 |
| --- | --- |
| [![只增加 lamp_remote 绑定的预览](world-planner/attachment.webp)](world-planner/attachment.webp) | [![桌灯熄灭，回读列出杯子和桌灯两个实例](world-planner/remote.webp)](world-planner/remote.webp) |

## 一条指令如何生效

[规划入口](../../src/world-planner/planner.ts) 从当前 Workspace 读取书房注册表。[局部上下文](../../src/world-planner/context.ts) 按指令中的名称、别名、标签、能力和空间关系定位候选，再用 [queryWorld](../../src/world-query/query.ts) 提取事实。只把匹配实例、相关状态和关系、站位与可达距离、能力参数的 JSON Schema 和命中的资产索引放进切片。模型收到的是固定的计划语法和 `{request, slice}`。用于对照的完整公开 World IR 留在本机。角色外观、账单、任务、历史、未匹配的私人收藏和几何数据不进入切片。

[离线解析器](../../src/world-planner/language.ts) 用现场词汇和动词分段，处理表面、邻近、指代和目标状态。「走近书后翻开书」按顺序执行两个动作。也可以用英文输入 `Walk to the record player and start it`。离线语法有边界，复杂或含否定的指令可能需要拆开或改写。原有「共建窗灯」保留赢取纪念物的资格检查。「改造世界」仍负责完整蓝图编辑。

[严格计划格式](../../src/world-planner/schema.ts) 只接受 1–12 个步骤。实例 ID 和带版本的资产 URI 分开使用。拒绝额外字段、未经授权的效果、越界目标、错误类型、未知参数和用 `limit` 掩盖的歧义。

| 步骤 | 执行条件与结果 |
| --- | --- |
| `query` | 按当前现场的 ID 或选择器读取唯一实例，不发布编辑。 |
| `act` | 依据登记的参数、触达距离和前置条件验证动作。执行后检查改变的物件和站位。 |
| `attach_capability` | 仅可绑定已启用的 S0 能力，目标必须出现在该能力的 `attachTo` 中。首次直接使用可组合能力时，先把挂载步骤列入预览。 |
| `assemble_asset` | 仅接受本次查库已核验的候选。生成独立实例 ID，再复用桌面摆放和资产编解码。已有同一资产实例时不重复装配。 |
| `propose_creation` | 查库无结果时给出缺失说明，停在建议阶段，不生成几何或安装代码。 |
| `clarify` | 提示用户选定候选或补足信息。确认后重新规划，仍须采纳。 |

[执行器](../../src/world-planner/executor.ts) 让每一步读取前一步的独立草稿。全部通过后，才允许用户一次采纳。中途失败、取消或请求失效均不发布草稿。采纳时核对同一 Workspace 请求、修订与现场，比较重新解码的结果，再从已提交的世界回读。完整逆向数据复用 Workspace 的历史存档，涵盖关联关系、姿态、能力、控件、资源回执和 ECS。程序接口返回的 `inverse.apply()` 仅能消费对应历史边一次，并返回反方向补丁。UI 的撤销和重做与其他书房编辑共用历史。

```ts
import { planIntent } from '../../src/world-planner/planner'

// session 和 source 是已打开的共建家 StudioSession 与其 WorldIR。
const draft = await planIntent(session, source, '用笔记本把阅读灯关掉，然后翻开书本')
if (draft.status === 'ok') {
  // 界面先展示 draft.steps 和 draft.telemetry，用户确认后调用 accept。
  const result = draft.accept()
  const undo = result.inverse?.apply()
  const redo = undo?.inverse.apply()
  console.log(result.readback, redo?.readback)
} else {
  console.log(draft.status, draft.reason, draft.candidates, draft.telemetry)
}
```

扩展作者可以在 [S0 能力入口](world-query.md) 注册 `verbs`、`attachTo` 和可选的被控实例 `controls`。实现仍由可信插件提供。[插件用例](../../tests/world-planner.test.ts) 在测试里注册 `leaf_through`，直接用 `leaf through the notebook` 完成绑定和翻书，禁用插件后该能力不再可用。新增持久状态仍要有书房编解码支持。无法回读的效果会被拒绝。

## 缺物件和缺能力

[资产适配器](../../src/world-planner/inventory.ts) 依次检查个人 AssetHub、Forma 公共库和本机 SimReady。站点可读取同源公共库和本机缓存。便携文件只用可用的本地库和内嵌资源，离线资源表中的 SimReady 模型必须有匹配的来源、长度和摘要。只在目录中出现的模型不能装入。宽泛检索最多探查 8 个 SimReady 条目，无法判断唯一性时要求缩小范围。查库出错时保留错误，不声称物件不存在。

| 本机缓存命中后预览 | 采纳后实际挂载的测试几何 |
| --- | --- |
| [![装配计划展示本机 SimReady 来源和逻辑 URI](world-planner/library-preview.webp)](world-planner/library-preview.webp) | [![蓝色合成网格被真实加载到桌面](world-planner/library.webp)](world-planner/library.webp) |

浏览器验收把 [合成 GLB](../../tests/simready-fixture.ts) 写入临时 IndexedDB，使用电水壶目录项 `asset://nvidia-simready/appliance_kettle_electric_a01@1` 验证来源与装配路径。画面中的蓝色方块是测试夹具。没有下载或提交 NVIDIA 几何。装入后检查实际挂载、三角形数与摘要，撤销后核对控件消失、房间和资源计数恢复，缓存保留。

| Chrome 中的输入 | 回执与可见行为 |
| --- | --- |
| 「看看窗边的物件」 | `ambiguous` 列出矮柜、挂钩、绿植和移来的茶杯。选择原杯后重新预览，保留原指令。 |
| 在矮柜旁说「打开书本」 | `unreachable` 显示相距 3.06 米、可达 1.60 米。选择走近后可预览 `approach` 和 `open_book`。 |
| 「找一下月球车」 | `not_found` 查库无命中，返回 `propose_creation` 并说明没有生成。 |
| 「给杯子浇水」 | `missing_capability` 现场已找到杯子，未注册适配的浇水能力，保留原物件。 |

## 调用与字节

「设置」可切换到 [OpenAI 兼容插件](../../plugins/model-openai-compat/index.ts)。仅在明确选择并预览时向配置的服务发送请求。设置仅保存在本次会话中。模型返回非法 JSON、计划不合格、网络失败或取消时，直接显示问题，不自动改用离线解析。便携文件禁用网络模型。

[每次规划的回执](../../src/world-planner/telemetry.ts) 标明 `real_model`、`offline_rule` 或 `replay`，记录 `calls`、`inputTokens`、`outputTokens`、`elapsedMs`、`sliceBytes`、`fullWorldIRBytes` 与 `failures`。真实请求通过 `modelBill` 保存已知用量，缺失时用 `null`。本机回环 HTTP 请求数和模拟用量分别放在 `requests`、`simulatedUsage` 中。历史回放和离线解析均不调用模型。用 `habitat.html?diagnostics#co-built-home` 可查看 `window.__habitat.home.intent` 以及会话累计的 `home.intentBill`。

2026-12-29 使用源码 `bd782b1`、macOS arm64、Apple M4、Chrome 159.0.8154.113 和 Node v24.13.0 实测。表中按同一修订的紧凑 JSON 计算 UTF-8 字节。耗时为本次规划到预览就绪的单次读数，包含需要的查库和草稿验证，不含人工确认与后续绘制。

| 指令 | 局部切片 | 完整公开 World IR | 规划耗时 |
| --- | ---: | ---: | ---: |
| 把茶杯搬到窗边矮柜 | 572 B | 1,438 B | 10.3 ms |
| 查一下矮柜上的杯子 | 523 B | 1,578 B | 3.8 ms |
| 让杯子当桌灯遥控器 | 570 B | 1,578 B | 7.9 ms |
| 用茶杯关灯 | 583 B | 1,588 B | 3.6 ms |
| 请在桌上摆一只电水壶 | 342 B | 1,589 B | 33.2 ms |
| Where is the mug now?（回环） | 361 B | 1,588 B | 17.0 ms |
| 断网把杯子搬回书桌 | 566 B | 1,589 B | 4.9 ms |

**没有调用真实 LLM。** Chrome 向本机脚本服务发了 2 次 POST。第一份回包多出未声明字段，界面拒绝，现场保持原状。再次点击预览后收到有效查询。两次回执均按 `replay` 记录，每次模拟输入 24、输出 11，真实推理次数和 Token 均为 0。第二次的系统指令为 759 B，含原句和切片的用户消息为 405 B，其中切片 361 B。字节差不能换算成真实 Token 节省或模型时延。

- **实例与渲染**。在 Three.js 场景中，茶杯移动前后各只有一个 `desk_cup`，两次读到的 UUID 都是 `0e231959-0f1b-4033-bb2f-fa63ab559fb8`。缓存夹具为 828 B，挂载后得到 12 个三角形，落点为 `[3.99, 0.82, 2.47]` 米。
- **静止与释放**。站点、断网接收端和二次导出重开后的静止窗口分别为 1,107.7、1,106.7 和 1,107.7 ms，每个窗口均为 0 次 rAF 请求、0 次 GL 绘制、0 个新增渲染帧。撤销装配和卸载书房后，WebGL 的 10 类句柄分别回到各自基线。句柄数不代表显存字节数。
- **断网接力**。站点下载 18,624,959 B 的 HTML。390 × 844 触控模拟下断网关灯、移杯、撤销和重做，再导出 18,624,555 B 的 HTML。1440 × 900 的独立断网窗口重开，查到桌上的原杯，遥控能力仍在，桌灯保持熄灭。两个 `file://` 窗口分别为 0 HTTP、0 Token、0 报错。导出物不含回环测试的密钥和模型别名。
- **表现独立**。[矩阵测试](../../tests/world-planner.test.ts) 逐一组合 `anime-code`、`vrm`、`turntable`、`splat-gnm` 和 `anime`、`cinema`、`glamour`。12 组的步骤、拒绝、回读和恢复状态一致。

| 本机 HTTP 回放，模拟用量单列 | 断网接收端把原杯搬回书桌 |
| --- | --- |
| [![查询只发送茶杯信息，回环请求和用量单列](world-planner/loopback.webp)](world-planner/loopback.webp) | [![Chrome 触控模拟，断网移动后保留遥控能力](world-planner/offline.webp)](world-planner/offline.webp) |

## 复现与边界

使用项目锁定的依赖和已安装的 Google Chrome。安装依赖后，验收只用本机测试服务和本地资源，无需配置模型密钥。

```sh
npm ci
npm run build
node --import tsx --test tests/world-planner*.test.ts
node tools/world-planner-check.mjs
```

[浏览器脚本](../../tools/world-planner-check.mjs) 默认写入 `test-results/world-planner/`。加 `--ci` 使用 SwiftShader，加 `--deliver` 需要 `cwebp`，将 PNG、HTML 和 `verified.json` 存在 Git 忽略的 `deliverables/Habitat-Q4E2-IntentPlanner/`，仅把本文引用的 WebP 写入文档目录。

本阶段只覆盖共建家。走近和搬运使用书房声明的站位，装配落点在书桌上。外观与风格矩阵比较业务结果，未对 12 种组合逐一做像素比较。Chrome 窄屏使用触控模拟，未测手机真机。持久化新技能、连续寻路和自动造物不在本次实现内。
