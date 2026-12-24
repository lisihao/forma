# 从一个房间声明做出可重新求解的空间应用

在 SDK 目录运行 `node start.mjs`，打开 [布光工作室](http://127.0.0.1:5350/studio.html?optics)。也可以用 `node start.mjs --offline` 禁用模型服务。SDK 的本地运行和下面的 CLI 只需 Node，不需要在解压目录再次编译。

初始模型从 [房间声明](../examples/optics/studio.json) 的标定数据推导。先点“求最低总功率”，核对变化，再取消或采用。拖动灯架，或点灯架标签调功率。展品上的标记显示估计补光，超出条件时会变红。再求一次，看新的位置是否更省电。试着提高目标，直到可用功率不足。无解时不会改动原来的设置。点左上读数可查每个距离、假设、公式和独立数据。

[从空白模型开始](http://127.0.0.1:5350/studio.html?optics&blank)。点击“建立模型”，可以使用标定数据、粘贴编程代理给出的 JSON、在兼容的 Mac 上让小模型写目标，或实验性地让它写整套公式。使用小模型时，生成记录会列出模型返回内容、已知 token、框架处理时间和失败。当前空间是应用作者提供的声明。小模型只参与选定的公式生成步骤。

## 第一次换领域

复制示例，改物件、业务字段、目标及算例。不需要复制舞台或创建新页面。打开 Studio 的“文件与开发工具”，选择“打开本地文件”导入声明，检查试排位置。先采用房间，再安装公式，再求解。三次决定分别可撤销。保存“当前应用”会保留操作，保存“应用声明”只保留初始状态。导出的独立 HTML 带有当时的几何、模型和操作，在离线环境也能调参、重新求解和撤销。

| 声明 | 含义 |
| --- | --- |
| `format: "forma.room-kit/1"` | 用 `objects`、`measurements`、`states` 和可选的 `model` 声明一个应用。编译到普通 `kind: "script"` 的 `SceneScript`。 |
| `objects[].key` | 物件标识。绑定要求场景中恰好一件匹配。名称可自由起，不决定功能。 |
| `objects[].asset` | 现成外观有 sofa、table、shelf、bench、console、plinth、lamp。代理形状需按用途核对，不能从文字恢复实物外观。 |
| `objects[].pose` | 米制地面坐标 x、z 和以弧度为单位的 yaw。位置从地面左后侧量起。若给出的位置不可用，先读返回的 assumptions 和实际姿态。 |
| `objects[].fixed` 与 `objects[].lockYaw` | fixed 锁住复核后的物件位置、朝向和部件。只用 lockYaw 时仍可平移。 |
| `movement` | 在房间声明顶层写 `{"keepClear":true,"allowParts":false}`，禁止遮挡通道、越界、重叠与拆件。这些约束在内核验证，无法通过卸载普通工具来移除。 |
| `measurements` 和 `objects[].fields` | 字段的单位、上下限、是否整数，以及每个物件的初始值。字段单位用简短英文标识。无量纲字段写 scalar，模型里的对应单位写 1。 |
| `states` | 有上下限的全局数值。将输入绑定到该状态，并指定正数 step，即可在应用里直接编辑。 |
| `guideName`、`guideRole`、`budgetYuan` | 可选的导购和预算。通用层也支持人物、动作、定时器与购物篮。 |
| `objects[].light` | 将实际字段绑定到发光位置、颜色、每单位坎德拉与范围。lamp 可省略内置发光点，其它物件需给本地 x、y、z 坐标。显示光强最高 3,000 cd，再按场景曝光映射。 |

`model.format` 为 `forma.model/1`。模型只在原有物件上增加绑定和公式，不引入另一个应用生命周期。

1. `variables` 用名称映射到 `{key,field,label,step}`。允许 1–3 个调节量。每个字段只能写一次。上下限来自 measurements。当前值和所有样例都须落在从最小值起算的步长网格内。最多 100,000 个候选点，表达式的总长与候选数之积也有上限。
2. `inputs` 最多 12 个。用 constant 绑定命名常量，field 绑定只读字段，state 绑定状态，basket 读取 count 或以元为单位的 total，item 读取 x、z、width、depth、height、price。distance 用 from 和 to 两端的 `{key,heightM?}` 或 `{key,emitter:true}` 求三维欧氏距离，默认为地面中心，emitter 使用经过物体朝向变换的发光点。标定搜索最多 7 个符号，包含调节量和输入。
3. `goal` 包含 label、unit 和 min 或 max 的 direction。目标公式默认只能读取调节量，若还需要输入，明确写入 `goal.inputs`。可选的 `goal.request` 是只请求目标的短句。完整建模需求写在 `model.prompt`。在 `assumption` 说明使用范围与忽略项。
4. 每个 `limits` 条目包含 label、unit、op、bound，可选 key 将读数放在具体物件上。bound 填同单位的输入名，比较侧由开发者决定。约束最多六条。单位使用相乘、相除和整数幂，如 lx*m^2/W。数字常量放进命名输入。禁止把运行代码放入表达式。
5. `examples` 是独立核对集，每组填写完整的 `values`、`inputs`、目标值 `score`、依次排列的约束左侧 `readings` 和真假 `checks`。2–16 组，每个调节量需变化，每条约束需覆盖满足和违反。可选的 `calibration` 格式相同，单独用于发现候选，不可与核对集重合。请用独立依据制作核对集。标定数据不足以唯一确定最简关系时，宁可补测也不要把核对集拿去拟合。
6. 可由作者提供 `program`，也可留空现场安装。形式为 `{"direction":"min","objective":"a+b","constraints":["a*k/u/u+b*k/v/v >= t"]}`。求解只遍历声明范围内的离散点，正向搜索后反向复核。额外的宿主 oracle 可以独立核对每个点。有限样例和反向复核都不能证明物理假设成立。

## CLI 与 SDK

```sh
node tools/create.mjs describe-kit
node tools/create.mjs room examples/optics/studio.json
node tools/create.mjs discover examples/optics/studio.json > proposal.json
node -e 'console.log(JSON.stringify(require("./proposal.json").program))' > program.json
node tools/create.mjs model examples/optics/studio.json program.json > review.json
```

检查 program、verification、current 和试排结果。下列指令把你已核对的预览另存为应用，并用它试算与导出。命令行本身不改写原始数据。

```sh
node -e 'console.log(JSON.stringify(require("./review.json").archive))' > reviewed.json
node tools/create.mjs optimum reviewed.json
node tools/pack-app.mjs reviewed.json > studio.html
```

完整编程入口见 `dist/composer.mjs`，可在 SDK 根目录以 `.mjs` 文件运行。

```js
import {readFileSync} from 'node:fs'
import {compileRoomKit, StudioSession, discoverModel, readModelFrame} from './dist/composer.mjs'
const kit=JSON.parse(readFileSync('examples/optics/studio.json','utf8'))
const {project,assumptions}=compileRoomKit(kit)
const session=new StudioSession(project)
const candidate=discoverModel(project.model,session.current)
const approval=session.installModel(session.begin(),candidate.program)
console.log(assumptions, candidate.program, readModelFrame(session.shown.project.model,session.shown))
// 由宿主在用户确认时调用 session.adopt(approval)，取消则调用 session.cancel()。
// 安装后调用 session.solveModel(session.begin())，只有返回 approval 才有方案可采用。
// 用 session.save() 导出，StudioSession.reopen(archive) 重开。
```

`discoverModel` 只返回候选。它支持最多四个因子的乘除项及两项加减、两个同量纲变量的最小值或最大值，以及最多四个低次项的加减。低次项最多两个因子。先按量纲筛选，默认搜索预算 100,000，包括分支和索引检查。若样本不足以消除歧义，或者搜索耗尽预算，保留错误。外部开发者也可直接提供受限表达式。用 `installModel` 建立可采用的校验预览。若网络响应过期、当前状态已变或核对失败，不能采用旧提案。

## 使用中换目标

若两个或三个调节量与目标的单位相同，开发者可以在 `goal` 中指定 `compare: {"request":"降低最高的那一项。"}`。用户可在“换目标”中手选合计、最高项、最低项或差距，也可交给本机模型选择。当前方向保持不变。框架生成表达式并通过独立数值实现复核，原始目标、独立核对数据和约束保留在同一存档里。模型可能误解用户意图，选择后务必核对再采用。

`comparisonRequest(model, app, text)` 仅返回短句与可选指标列表。收到响应后调用 `session.compareGoal(turn, id, 'model')`，原请求仍有效才会出现预览。用户明确核对后调用 `session.adopt(approval,true)`。调用 `session.compareGoal(turn, 'original')` 可预览恢复原目标。更换目标与重新求解是两个可分别撤销的决定。

## 视觉和业务数据的界线

Studio 的日光房间由实体几何、PBR 资产和真实来源的贴图组成。有能力的 WebGL2 设备会从房间固定表面制作环境反射。移动灯架会更新相应光源。CPU 降级路径没有等价的实时照明。屏幕图像受曝光、颜色、有限光程和材质影响，不能当作照度仪。摄影棚的公式是教学近似，标定与核对数据均为合成算例。

“从网页布置房间”沿用同一 Studio。可选内置离线样本、粘贴商品 HTML，或由本机服务读取支持的宜家中国公开商品页。只有可核对的人民币价格才能计入预算。缺失尺寸、估计值和外观代理在预览时注明。离线 HTML 可以操作已带入的对象，不会据此获得任意外网访问或真实下单能力。
