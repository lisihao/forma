# 给开发者的空间应用入口

应用可以只有一个 JSON 文件和一个画布容器。从源码运行时先执行 `npm ci && npm run build`。已解压的 SDK 体验包可直接使用 Node 22.14 及以上版本。

```sh
node tools/space.mjs new > app.json
node tools/space.mjs describe
node tools/space.mjs check app.json
node tools/space.mjs inspect app.json
node tools/space.mjs replay app.json
node tools/space.mjs shot app.json > plan.svg
node start.mjs --offline
```

打开 [空间应用开发台](http://127.0.0.1:5350/workshop.html)，选择“打开 JSON”，拖动小模块。拖底座或按住 Shift 拖整件。把自定义字段的值改到范围之外，检查错误和场景是否一起保留。保存存档会生成带依赖、实例和工具状态的数据，使用相同应用的 `createSpace(app.definition, save)` 重开。编辑器的“打开 JSON”接受的是应用声明。

## 让编程代理提交一份可检查的变更

1. 调用 `describe` 获取当前版本、单位、稳定键和机器可读 Schema。查看 [工位示例](../examples/workcell.json) 或运行 `new`。输入是 UTF-8 JSON，文件或标准输入上限 2 MiB。
2. 把用户要求翻译成物件、测量、禁止变更的字段和独立预期结果。缺少实际测量时列出缺口。先在纸上算出临界例，再写声明。
3. 新应用写 `{version:1,definition,changes}`。已有应用可提交增量数组。CLI 无写入，`patch` 返回修改后的完整 script、每一步的摘要和重放结果。检查失败会给出路径、错误和下一步。错误中的数组下标从零起。
4. 运行 check、inspect、replay 和至少一个反例。shot 输出俯视示意图，仅用于检查占地。要验证真实拾取，需在浏览器拖动并检查实例和业务结果。

```sh
printf '%s\n' '[{"op":"set","id":"i1","fields":{"load":5}}]' \
  | node tools/space.mjs patch app.json -
```

### 输入和行为

- `definition` 给出 space 名称、room、uncertainty、budgetFen、catalogue 和可选 measurements。房间区间从 (0,0) 到 (w,d)，x 向右，z 向远处，y 向上。长度用米，yaw 用弧度，正向把 +x 转向 +z。room.obstacles 是以中心定位的带方向矩形，route 是中心线点列，clearance 是全宽。uncertainty 是从单边余量扣除的预留值。可选 `room.enclosure` 声明高度、墙面和开口等；`finish: "daylight"` 选择本机日光室内外观，详见[资产舞台](asset-view.md)。
- 每个目录项包括 key、name、parts，可含 priceFen 和 fields。每个 part 输入 role、中心 x/y/z、尺寸 w/h/d 和 0 到 16777215 的 RGB 整数。`platform` 可承托，`module` 可被拿起，`frame` 固定。默认按组合外接矩形保守验算。可选 r、yaw、tilt、roll、puff、finish 见 describe。程序化沙发可在 JS 层调用 assemble 获得带分段占地的装配。
- `add` 增加一个独立实例，trial 替换试摆布局。没有 pose 时尝试找一个可行位置，显式给出时允许产生可检查的冲突。实例 i1、i2 和工具 t3 共用唯一、单调的分配序列。move 需要绝对 pose。drop 需要零基 index、世界 x/z、yaw 和 flat。指定 host 为 null 时落地，为另一实例 ID 时要求命中有效承托面。return 回原槽，remove 移出物件。所有权和支持关系分开。购物篮按原实例计数，同款第二件可以加入第二次。
- `place` 为 1 至 4 个实例找位，extra 单位米。默认搜索网格 5 厘米，候选包括边界、原方向和四分之一圈后的方向，最多检查一万次。没有结果只说明这次搜索未找到。对每个候选单独复核房间、相交和通道。联合失败不会移动子集。
- `install` 添加工具。event 可选 move、drop、basket、change、click 或 tick；action 可选 show、remember、propose、deny、set 或 state。when 必须得到 0 或 1，value 与 when 使用有界数值表达式。show 支持 previous 累积，在安装时评价一次；remember 从匹配的后续编辑开始，limit 为 1 到 6，按完整几何和实例字段去重。restore 不改购物篮，不把旧记录嵌套到新记录。propose 的 value 为额外厘米，必须由用户再采纳；deny 可在匹配时拒绝操作。set 和 state 写入声明的目标字段或命名状态，click 和 tick 的处理见下文。anchor 可为 wall、object、floor，具体呈现由宿主完成。每个房间最多 8 个工具。
- width、depth、x、z、margin 在表达式里是厘米，price、budget、total 为元，count 是购物篮件数，items 是场景实例数，clear 表示房间中所有物件和散件均通过几何检查。价格存储及预算比较用整数分。公式用双精度浮点数，不用于结算。可声明自定义 measurements，给出 unit、min 和 max，实例从目录项 fields 获得初值，set 写入声明过的测量。自定义基础量纲用 ASCII 名称如 Wh。转换因子需在公式中写明，量纲检查无法自动验证比例尺。
- 一份脚本最多 256 步，最多 16 个实例、220 个渲染部件。表达式最多 256 字符，只能读取声明字段，支持四则运算、括号、比较、abs、round、ceil、floor、min、max。没有脚本求值、网页指令、模型输出或图像内容直接执行的路径。

### 点击、定时与多步动作

`definition.states` 可声明有界命名状态；`characters` 描述人物和对话；`actions` 声明命名的多步动作。`click` 指定实例 ID，选择该实例，并依次运行匹配点击事件的 `set` 或 `state` 工具：前者写目标实例的声明字段，后者写命名状态。工具可按目录项 key 限定作用范围。越界或无效字段会使操作失败。

`tick` 由宿主显式传入 `elapsedSec`，单次大于 0 且不超过 3600 秒，并按工具的 `intervalSec` 计算到期触发；它不是独立运行的后台计时器。一次调用最多处理 64 次到期触发，超限则失败。定时 `state` 写入会限制在声明范围内；定时 `set` 作用于当前选中实例并验证字段。宿主要负责调度、错误处理和页面暂停后的策略。

`action` 通过名称选择 `definition.actions` 中的声明，每个动作包含 1 至 16 个基本操作。工作区先在临时副本逐步预演和校验，全部成功才提交；任一步失败保留原工作区，不提交前面的步骤。基本操作不能再嵌套 `action`。用户仍需在采纳前检查动作和其影响；这些声明不提供任意代码或外部交易能力。

### 本机资源与离线单文件

静态家具 GLB 的可导入子集及身份规则见[资产导入](asset-import.md)。带骨骼的人物使用独立人物管线，并不通过静态 GLB 导入器作为动画导入。Studio 导出和 `tools/pack-app.mjs` 根据场景声明按需嵌入白名单资源：家具 GLB、人物 `lin.fgm` 与两张贴图，以及 `daylight` 所需的木纹、窗景和画作。普通不使用这些资源的小应用不会默认携带它们。开发服务使用同源绝对路径；`file:` 下只读单文件内嵌内容，资源缺失、不受支持或加载解析失败时报告错误，不从任意地址下载。打包时检查资源存在且非空，不能以此替代资产解析或渲染验证。

SDK 的 `requiredWorldResources(archive)` 给出已验证存档所需的路径；`packageApplicationWithResources(archive, runtimeHtml)` 在浏览器读取这些资源并生成 HTML。同步 `packageApplication(archive, runtimeHtml, resources)` 要求调用方提供所需字节，缺失时拒绝打包。CLI 的用法和一次已保存模型回复的重放见[离线创建命令行](create-cli.md)。

## 跨物件关系

一条公式可以读不同实例的现场值。给 definition 增加以下声明，目录中 north 和 south 分别有一个实例、各自带 measured 字段。references 绑定精确的目录键。读取时同一 key 缺失、存在多件或字段未测，操作整体失败，不按位置或名称猜测。锁定方向可在目录项加入 fixedYaw，单位为弧度。

```json
{
  "measurements": {"measured": {"unit": "Wh", "min": 0, "max": 1000}},
  "references": {
    "leftWh": {"key": "north", "field": "measured"},
    "rightWh": {"key": "south", "field": "measured"},
    "leftZ": {"key": "north", "field": "z"},
    "rightZ": {"key": "south", "field": "z"}
  },
  "constants": {"loss": {"unit": "Wh/cm", "value": 0.01}}
}
```

公式 `leftWh + rightWh - loss * abs(leftZ - rightZ)` 返回 Wh。可引用自定义测量及 x、z、width、depth、margin、price。常数的 unit 可用 cm、CNY、scalar 或 ASCII 基础量纲，也可用除以 cm、cm2 或 cm3 的单位。所有几何变量按厘米传给公式，系数需显式换算。单条 show 读数同时保留 reading 和 previous，首次 previous 为空。remember 可设 includeInitial 为 true，把符合条件的初始布局一起记录。恢复布局会刷新无状态读数，既不产生新记忆也不推进累积器。

在开发台切换到“双测点”并水平拖动任一测点，即可观察这类联动。[配套声明](../examples/pair/stations.json)与[动作序列](../examples/pair/moves.json)使用假设数据和人为定义的算式，仅验证声明执行，不能用于环境判断。

## 浏览器与无界面共用入口

```js
import { mountScript, openScript, createSpace } from './spatial.mjs'

const app = openScript(script)
const ticket = app.preview({ op: 'move', id: 'i1', pose: { x: 2, z: 2, yaw: 0 } })
console.log(app.project(ticket.after).clear)
app.adopt(ticket)
const restored = createSpace(app.definition, app.save())

const surface = await mountScript(container, script, {
  mode: 'plan',
  onChange(view, frame) { console.log(frame.id, view.clear) }
})
surface.switchView('room')
console.log(surface.inspect())
```

容器需要实际宽高。宿主可传入 `photo: { pixels: ImageData, lens: Calibration }`，按实景标定。纯应用测试用 `surface.pick({x:0.5,y:0.5})` 读取归一化屏幕坐标，得到实例 ID、部件下标、深度和帧号。新画面尚未发布时返回空值。修改使用 patch，撤销或重做使用 undo、redo，卸载调用 dispose。资料与自定义叠层可从 inspect 读取。通用开发台简化显示读数，用于验证脚本。客厅宿主演示随物件移动的价格牌、墙上缩影、地面标记和导购。

高级宿主直接组合 Workspace、SpatialStage 和 GuideMotion。每个 Workspace 单独管理版本、容量和票据；拿到预览并不产生写入，采纳后、撤销后或跨应用时旧票据失效。改变照片、标定、物件数据或部件次序须重新核对。存档包含完整依赖内容，不把同名当作身份相同。

这套接口适合有限的局部状态、几何和可核验计算。需要新传感器、未知物性、任意代码或外部写操作时，请保留现有场景，列明所缺输入与能力。需要用公式提出并独立验证物理模型时可组合[数值 SDK](modeling.md)。
## 给工具留一组独立算例

在客厅的“新工具”中选择以下要求。文本最后的算例由提出要求的人事先写好。服务版会把前半句交给本机模型，算例留在页面内。没有本机模型时，选择“重放一次算错的模型草案”，可以离线复核同一份[原始输出](../examples/readout.json)。

> 购物篮变化时，在墙上显示三人均摊金额。总价加上120元运费后除以3，单位元。验算：总价→元，0→40，180→100，900→340

```js
import { splitExamples, checkReadout, reviewToolIntent, parseTool } from './dist/spatial.mjs'
import example from './examples/readout.json' with { type: 'json' }

const { prompt, check } = splitExamples(example.prompt + example.checks)
const draft = parseTool(example.candidate) // 也可把 prompt 单独发送给模型
const review = reviewToolIntent(prompt, draft)
if (review.kind === 'conflict') throw Error(review.reason)
const result = checkReadout(draft, check)
console.log(draft.value, result.tool.value, result.before, result.after)
```

校验范围是一个变量、一个无条件的 show 工具和 3 至 12 个不同的输入。事件、显示位置、单位和权限固定。只在原式失败时尝试重排原有操作数、运算符和括号，最多四个操作数、720 种写法。没有通过的写法、不同候选在额外探针上产生分歧或条件不受支持时会停止。已有明确规则和算例相矛盾时，客厅宿主也拒绝安装。有限算例不能证明所有输入都正确。检查不改动应用，查看预演后仍需用户确认。

示例中原式 `total / 3 + 120` 对三个输入分别给出 120、180、420。框架检查 24 种写法，给出 `(total + 120) / 3`。把 ¥14,999 的实例加入购物篮，显示应为 ¥5,039.67。这里约定即使篮子为空也分摊固定费用，因此空篮读数为 40，购物篮本身的金额仍为 0。可更换需求与算例，或从编程代理提交含多变量的声明，后者需另写相应测试。

## 记忆和跨物件开发

- 在 remember 工具中指定 `includeInitial: true` 可把首次合格状态计入记录。默认按布局和字段去重。设置 `distinctBy: "positions"` 后，同一批实例的位置和部件绑定不变时，仅调整测量或物件朝向不会刷掉最新达标记录。
- 记录只含布局时使用 `value: "0"`、`unit: ""`。也可用带单位的公式，将现场读数与布局一同绑定到 `memory[i].metric`。重新打开会从原布局复算。度量不能依赖购物篮、可变预算、净余量及其别名、上次读数。条件仍可使用当前合规性。
- 在开发台载入 [寻迹声明](../examples/route/first.json)，它是第二次独立试用留下的首版文件。业务坐标都向右、向后平移了 1 米，使小物件位于场地内。按 [动作序列](../examples/route/moves.json) 改变线索位置和难度，当前积分为 16、18、20、16。保留值为 16、18、18、16。只计算给定的网格积分，不推断真实道路。

```sh
node tools/space.mjs patch examples/route/first.json examples/route/moves.json
node tools/space.mjs patch examples/pair/stations.json examples/pair/moves.json
```

## 让人物与业务场景共用坐标

`SpatialStage` 可以直接加载已烘焙的 GNM 资产。室内物件使用 SDF，人物使用同一发布帧的摄像机与遮挡深度。路径规划与 IK 可以在 Node 里单独测试。下面的 host 是已有尺寸的空容器，pixels、spec 和 revision 由宿主提供。

```js
import { SpatialStage } from './dist/spatial.mjs'
const stage = new SpatialStage(host, {
  backend: 'auto',
  guide: {
    geometry: '/guide/lin.fgm',
    texture: ['/guide/lin.png', '/guide/wardrobe.png'],
    home: { x: 3.8, z: 2 },
  },
})
await stage.start(pixels)
stage.show(spec, revision)
await stage.loadGuide()
```

收到 onGuide 并确认当前画面已发布后，将目标交给 `stage.go({kind:'seat', owner}, stage.frame.id)` 或 `stage.go({kind:'floor', at:{x,z}}, stage.frame.id)`。先判断路径，再起身或走到坐面前。立即停止调用 `stage.act('stop', owner)`。改变布局时递增 revision，旧目标失效。相机移动无须更改布局版本。将姿态和语音的权限与购物篮分开，卸载时调用 stage.stop()。人物数据和复现方式见[素材说明](home-assets.md)。

## 将同一份 SDK 用在 12 厘米的展板上

在开发台点“展板”。把左卡片拖到留白带边缘，再拖进带内。在右卡片的 weight 栏输入 4，点“写入读数”，最后点“恢复上次摆位”。位置应恢复，右侧权重仍为 4。动作和公式修改分别保存在 [moves.json](../examples/board/moves.json) 和 [revise.json](../examples/board/revise.json)。在本机重放同一过程可用下列命令。

```sh
node tools/space.mjs patch examples/board/cards.json examples/board/moves.json > board-result.json
node -p "JSON.stringify(require('./board-result.json').script)" \
  | node tools/space.mjs patch - examples/board/revise.json
```

[首次交付的 JSON](../examples/board/first.json) 能创建两个卡片、显示偏离分数，并记录合格状态。它会连同旧测量一起恢复。[修正版](../examples/board/cards.json) 使用下面四项可组合设置。

| 声明或操作 | 约束 |
| --- | --- |
| `measurements.weight.integer: true` | 拒绝范围内的小数，包括导入和存档中的小数。 |
| `definition.dragStep: 0.001` | 指针拖动按 1 毫米吸附。API 显式输入不舍入。 |
| `definition.boundsPolicy: "report"` | 保留越界的物件姿态，报告不可用。默认值 clamp 会尽可能将家具限制在房间内。 |
| `capture: "placement"` 加 `distinctBy: "positions"` | 记录物件摆位和部件绑定，测量字段映射留空。恢复仅允许同一组实例，保留当前测量并重新检查条件。 |

`restore` 的 at 除了零基下标，还能用 `"different"` 选择最近一条与当前布局不同的记录。没有这样的记录时不改动场景。快照仍是有上限的去重记录，每个工具最多六个。需要完整审计历史的业务应另行保存事件流。

## 交互约定

- 在直接拖动时可用 `drop.flat: "auto"`。无承托的高靠垫落地后平放，重新放回坐面时沿用原始姿态。显式 true 或 false 保留指定摆法。这是几何承托近似，没有模拟布料动力学。
- `stage.go` 使用当前帧 id。用户拖动人物后，先查可达位置，再确定起身和步行的顺序。中途停止不会继续走向旧目标。
- 查看人物侧面时给 framing 设置 orbitDistance，水平拖动会移动真实摄像机。近景交流可设 attentive 以保持眨眼和呼吸。调用方应尊重减少动画偏好。退出近景后，房间进入空闲状态。
