# Forma 架构

> 让意图成形，让世界可用。<br>Give intent form. Make the world interactive.
>
> Web 1.0 was pages. Web 2.0 was apps. Forma is worlds you actually live in.<br>Built by AI once. Verifiable forever. Zero tokens to live in.

Forma 是可创作、可操作和可分享的世界原型。用户与伴侣在同一间家中各有身份，物件保留自己的状态和用途。人可以查询和改变世界，也可以预览一条新规则，在确认后保存。已编译的本地规则和离线播放器运行时不需要模型调用。模型参与创作时，其调用、用量和结果需要单独记录。

[![Forma 统一运行与现场开发架构图](visuals/unified-architecture.svg)](visuals/unified-architecture.svg)

图中实线表示主线可用的运行流程，虚线表示实验中的现场开发流程。两条路径共用物件身份、世界事实和用户的采纳入口。参见[四周计划与验收](development-plan.md)。

[返回项目首页](../README.md) · [共建家与星灯渡口](habitat/co-built-home.md) · [源码与里程碑](BACKLOG.md)

## FORMA 五个要素

**Fields · Objects · Rules · Motion · Agents**

| 字母 | 要素 | 在世界中的职责 |
| --- | --- | --- |
| F | **Fields · 场** | 描述空间、距离、边界、遮挡和环境。 |
| O | **Objects · 物件** | 为在场实例保留身份、位置、关系、状态和可注册的用途。 |
| R | **Rules · 规则** | 表达动作的触发条件、约束与效果，并保留可检查的声明。 |
| M | **Motion · 动作** | 通过交互和运动改变状态，渲染表现读取这些变化。 |
| A | **Agents · 智能体** | 让伴侣参与世界，也让创作者用工具提出和验证新能力。 |

## 一句话怎样改变同一个世界

以「以后晚上我翻开书，就用这只杯子把灯点亮」为例。书的状态从合上变为打开才产生事件，夜晚是生效条件，茶杯是控制桌灯的工具。

| 教规则时预览要增加的能力 | 夜里亲自翻书后回读动作 |
| --- | --- |
| [![茶杯的遥控能力和夜读事件草案](habitat/launch-film/teach.webp)](habitat/companion-living.md#教她夜间开书才点灯) | [![执行记录显示林岚找到了窗边的原杯并更新桌灯](habitat/launch-film/trace.webp)](habitat/launch-film.md) |

1. **定位与查询。** [World Query](habitat/world-query.md) 读取实例 ID、状态、关系、可达性和已注册动作。原杯移到窗边后仍是同一实例，资产定义与现场实例分开。
2. **计划与预览。** [World Planner](habitat/world-planner.md) 从当前工作区提取局部事实，生成有界步骤，在草稿中依次验证。存在歧义、不可达、物件未找到或缺能力时保留原因。缺物件可查现有资产，`propose_creation` 目前只是建议，不会自动造物。
3. **采纳与回读。** 用户查看计划并确认。采纳时重查工作区与现场，提交后回读结果，撤销和重做使用同一历史。取消或失败不发布草稿。
4. **保存与执行。** [World Skills](habitat/world-skills.md) 保存已授权的动作、条件和触发方式。运行时重新查找原物件并检查距离、授权与参数。时段、翻书事件和触发者可以共同限制规则。
5. **两个人各自行动。** [Companion](habitat/companion-living.md) 区分 `userAvatar` 和 `aiCompanion` 的位置、可达性、触发者与执行者。整理可以暂停，渡口指路可以交还控制，回家后重新检查现场。当前使用离散站位，并无连续寻路或物理抓书。
6. **离线带走。** [单文件 HTML](habitat/world-skills.md#离线接力与验收) 包含公开世界、需要的资源及可编辑规则。接收者可以断网操作、修改并再次导出。本机衣橱、私人记忆、模型设置等不随公开分享转移，具体字段以各功能文档的实测为准。

| 已有运行层 | 责任和扩展位置 |
| --- | --- |
| 蓝图与历史 | [World IR](habitat/world-ir.md) 描述世界，[StudioSession](../src/composer/studio.ts) 与 Workspace 管理当前状态、预览和历史。 |
| 实例与动作 | [World Query](habitat/world-query.md) 管理实体查询和已注册能力，物件移动与外观变化不应复制其业务身份。 |
| 计划、规则与伴侣 | [Planner](habitat/world-planner.md)、[Skills](habitat/world-skills.md) 和 [Companion](habitat/companion-living.md) 分别处理局部计划、持久行为和双身份协作。 |
| 能力与本地计算 | [四段式存档](habitat/capability-compute.md) 区分 `definition`、`binding`、`instanceState` 和 `evidence`。目标世代发生变化时绑定暂停，公开分享剥离私有实例状态与证据。受信任 S0 适配器在隔离 Worker 中运行受限 Wasm。 |
| 外观与表现 | [角色塑形与换装](habitat/actor-customize.md) 通过可选 Actor 接口接入，当前界面编辑伴侣形象。WebGL 2 负责绘制，外观变化不应决定规则结果。 |
| 插件与交付 | [S0 插件](plugins.md) 在构建时装配已审阅实现，蓝图选择注册能力。离线播放器随公开世界打包所需运行时和资源。 |

本地解析器、历史回放和真实模型请求是不同来源。[规划记录](habitat/world-planner.md#调用与字节)区分 `offline_rule`、`replay` 和 `real_model`，缺少真实用量时保留未知。回环服务的模拟用量不能当成真实推理。离线运行的零 Token 指已打包的规则和本地计算，不能代表此前创作、资产生成或在线请求没有成本。

## 从已有动作到现场开发

在[书房注册表](../src/world-query/home-registry.ts)中，`desk_book` 和 `desk_cup` 都能绑定 `lamp_remote`。灯光变化由同一个动作执行器验证。换外套或把杯子挪到窗边不需要重新生成几何。遇到新的要求，先区分三种情况。

| 用户想改变什么 | 走哪条路径 | 停止条件 |
| --- | --- | --- |
| 原物件的用途 | [规划器](../src/world-planner/planner.ts)组合已注册动作，[执行器](../src/world-planner/executor.ts)逐步预演。按需写成[事件技能](../src/world-skills/execution.ts)，由[伴侣](../src/world-companion/index.ts)或用户执行。 | 未授权、指代不清或目标不可达时保留原因，不发布部分结果。 |
| 房间里缺一件物品 | [资产查询](../src/world-planner/inventory.ts)寻找已有候选。仅装配可取得并已核验的资源。 | 目录查询出错与查无结果分开呈现。缺少新几何时，当前规划器停在创作建议。 |
| 物件需要做新的计算 | [能力运行时](../src/world-capabilities/runtime.ts)按目标世代绑定已审查的算法，[计算接口](../src/world-capabilities/contract.ts)限定输入、预算和显示效果。 | 无解、缺数据、输入无效和超时分别返回。目标换代或撤销后，旧计算不能写回。 |

**主线已经可以藏星灯。** [空间查询](habitat/spatial-query.md)检查坐姿视线、可达站点和物件占用。[藏灯玩法](habitat/star-lantern-hide-seek.md)移动同一个纪念物。把书从桌上移走后再查，原来被占的书位也能参加选择。这段交互依靠现有算法，重新选位置无需模型。

**现场开发还在实验中。** 主线已能[导入和复验第三方程序](habitat/capability-compute.md#发现能力和导入第三方程序)，也有[本地开发服务](habitat/capability-dev.md)。[P1-D 分支](https://github.com/lisihao/forma/blob/aa611a75e2bc0d825dad4981e1cef7aebba2ded9/docs/habitat/in-room-capability-dev.md)将缺少能力的提示接到可编辑简报、后台生成和候选预览。本机模型在简单算术上有成功记录。更复杂的报价题里，独立验算拦住了错误程序。[复核记录与后续验收](development-plan.md#现场开发的证据)区分房间内真实生成、固定回放和房间外提供的源码。

### 从计算结果到世界动作

下一步用一次渡口提示串起五条研发主线。以下接口变化均为设计目标。

| 边界 | 当前实现 | 下一步 | 谁能决定结果 |
| --- | --- | --- | --- |
| A 数据与动作 | [绑定](../src/world-capabilities/schema.ts)读取本机或样例输入，效果限于 `show-summary` | 按授权读取本局事件，返回「请举灯」等动作提案 | 宿主重查对象、控制权和授权。生成的程序不能直接写场景。 |
| B 伴侣生活 | [整理任务](../src/world-companion/index.ts)可暂停并按现场恢复 | 接到邀请后放下手中物件、走向电视，回来再决定是否续做 | 用户能叫停。伴侣使用自己的站位和可达性。 |
| C 应用 | [卡带](../plugins/world-co-built-home/config.ts)限定为 `star-ferry` | 独立游戏通过同一协议接收参与者、归还控制权和奖励 | 应用声明可以带回什么，宿主核验后写入。 |
| D 角色 | [角色接口](../src/plugins/types.ts)支持换装、预览和能力查询 | 在不同造型上复用拿取和举灯动作 | 渲染只表现动作，换衣、切换精度和帧率不得改变判定。 |
| E 共建 | [离线改作](habitat/q2-remix.md)允许再次导出 | 带着触发条件到另一间家，由接收者选择风铃等兼容物件 | 接收者确认新绑定，私人经历和输入留在原设备。 |

## 可以亲自查看的成果

| 成果 | 已有画面与边界 |
| --- | --- |
| [共建家与星灯渡口](habitat/co-built-home.md) | [夜航获胜](habitat/co-built-home/win.webp)后把星灯带回家，采纳挂灯规则后，它会随时段变化。游戏引导是本地确定性玩法。 |
| [D1 塑形与多版型换装](habitat/actor-customize.md) | [长风衣](habitat/actor-customize/same-palette-long.webp)和[短外套](habitat/actor-customize/same-palette-cropped.webp)在同配色、同机位下对照。形象草稿可确认与撤销，分享使用公开形象。 |
| [Q4E 开放式 AI 世界交互](habitat/world-query.md) | [计划预览](habitat/world-planner.md)、[持久技能](habitat/world-skills.md)和[伴侣生活](habitat/companion-living.md)共用现场状态。现有验收聚焦共建家，模型回环测试不是真实 LLM 推理。 |
| [P1-A/B/C 能力计算与交付](habitat/capability-compute.md) | 排程、书架计算和导入的第三方程序可以共存。公开能力随房间导出，接收者断网换输入重算。 |
| [R10 藏星灯](habitat/star-lantern-hide-seek.md) | 从阅读椅起身寻找同一盏灯。一步内无解时可以放宽步数，改变摆放后重新查询。 |
| [五幕 90 秒发布会实录](habitat/launch-film.md) | 成片为 1080p60（1920 × 1080、60 fps），[预览帧](habitat/launch-film/night-reading.webp)已入仓。完整视频、原始帧和回执保存在本地，录制采用虚拟时钟，部分镜头加速且无音轨。 |

实体 iOS、Android 与外部陌生作者接力仍需现场证据。桌面浏览器触控模拟、隔离窗口和合成夹具分别证明其被测范围，不能替代这些现场验收。操作与记录见[手机准备](habitat/q5-readiness.md)、[作者上手包](stranger-author-kit.md)和[现场记录表](q5-field-trials.md)。

## 茶席与原有模块导航

同一份[茶席蓝图](../examples/habitat/tea-ceremony.world.json)让一把茶壶给五只杯子斟茶。每只杯子保存各自的水位，撤销时一起恢复。[浏览器画面与测量记录](habitat/ecs-world.md)展示这条已有路径。另见[资产引用蓝图](../examples/habitat/island-beacon.world.json)和茶席架构插画的[桌面版](visuals/architecture.webp)与[窄屏版](visuals/architecture-mobile.webp)。

## 两条创作路径

模型和人都可以写 World IR（支持 `kind: "asset"` 引用 [Asset Hub 活体资产库](habitat/asset-hub.md) 或 `kind: "sculta"` 现场编译）。表格还有一条更短的路径，[列推断](../src/composer/table-inference.ts)和[赋形适配器](../src/composer/shape-table.ts)把行与字段直接映射成应用声明，无需先发给模型。两条路径都生成 `HabitatSpec`，由同一套会话、渲染与导出逻辑处理。WebGL 2 负责零安装网页与单文件离线传播，原生光追出口仍是研究方向（见 [BACKLOG.md](BACKLOG.md)）。

[![模型草案或手写 JSON 经过 World IR 编译，CSV 或 TSV 经过表格赋形，两路汇入 HabitatSpec。Micro-ECS 计算传递结果，Workspace 保存历史，S0 插件装配场景，可在网页或离线 HTML 使用。](visuals/runtime.svg)](visuals/runtime.svg)

## 沿着一次点击读源码

**写下意图。** [World IR](../src/world-ir/ir.ts) 是版本化的世界蓝图。可以手写 JSON，也可以让[模型提供方](ai-providers.md)起草。`world` 选场景、镜头和角色，`domain` 放计量、账目和任务，`laws` 描述环境规则，`objects` 列出物件。茶壶用 `ecs.transfer` 指定目标标签和单次倒入量，杯子用 `ecs.container` 记录容量与水位。

**把蓝图编译成应用。** [本机编译服务](../tools/world-compiler.ts)调用外部 Sculta，核对几何、部件与材质绑定。[世界编译器](../src/world-ir/compiler.ts)把物件装配成控件，复用相同的几何，生成 `HabitatSpec`。它会检查公式与声明的一致性。用户仍需在预览中核对原意。静态站的茶席直接核对随站点提供的两份[预编译模型](../public/habitat/tea-models.json)，无需安装 Sculta。

**点一下茶壶。** [传递系统](../src/ecs/transfer.ts)按声明顺序找出第一只符合标签且未满的杯子。[交互模块](../src/composer/interaction.ts)算出动画起点和最终水位。[会话](../src/composer/habitat-session.ts)把结果一次提交给工作区，[表现层](../src/habitat/interaction-layer.ts)据此播放倾倒。连续斟茶共用一个撤销点，撤销后尚未播完的动作不会重新写入水位。

**带走这个世界。** [山谷插件](../plugins/world-coastal-valley/)提供鸟瞰机位、漫游范围和灯塔等地标。WebGL 2 在需要时绘制。导出时[播放器](../src/habitat/app.ts)将应用快照、运行时与所需资源打进 HTML。打开它可以继续倒茶。重新生成几何需要本机创作服务。

## 哪一层适合扩展

已有物件能完成的需求先改声明。需要新的动作、展示方式或物理驱动时，再选相应的扩展接口。

| 你要改的内容 | 入口 | 例子 |
| --- | --- | --- |
| 数据和已有规则 | [Habitat 声明](../src/composer/habitat.ts) | 改咖啡预算、替换账目、设定晴雨条件 |
| 跨物件行为 | [交互声明](../src/composer/interaction.ts)与 [Micro-ECS](../src/ecs/) | 改目标标签或单次传递量，按条件向容器分配 |
| 关节和槽位 | [PhysicsProvider](../src/physics/) 与 [AssetArticulation](../src/physics/types.ts) | 开门放杯、拉开抽屉、导出 URDF |
| 外观和取景 | [World、Lens、Actor](../src/plugins/types.ts) | 换成临海山谷、调整镜头、载入 VRM 角色 |
| 新控件和输入 | [Widget、Importer、Model](plugins.md) | 加一个专注表盘、导入数据、接入模型 |
| 历史与分支 | [StudioSession](../src/composer/studio.ts) 与 [平行未来](habitat/phase4.md) | 先在副本里试，再采纳结果或撤销 |

当前 [S0 扩展口](../src/plugins/types.ts)涵盖控件、世界、导入、模型、镜头、角色、物理与能力注册。[局部计算适配器](habitat/capability-compute.md#s0-执行契约)另提供计算调用，生命周期沿用能力注册命名空间。经审阅的插件源码在 [plugins/index.ts](../plugins/index.ts) 装配，蓝图只选择已注册的能力。

## 物件怎样接入不同的物理引擎

[活体工坊](habitat/physics-articulation.md)的烤箱和账册柜复用了 [S8 公共目录](../public/assets/hub/catalog.json)里的两份机构声明。资产提供方负责交付可核验的几何与声明，物理提供方接收[从 HabitatSpec 提取的场景](../src/composer/mechanics.ts)。场景只含物件标识、米制位置、尺寸、机构和可选重力，模型字节、业务账本和凭据都不随之传输。

### PhysicsProvider 的三档实现

`forma.world.v1` 可加顶层 `"physics": { "provider": "kinematic-ecs", "gravity": [0, -9.81, 0] }`。未指定驱动时使用内置运动学。没有关节声明的旧场景不会挂载物理层或启动步进循环。

- **L1 运动学（`kinematic`）。** [kinematic-ecs](../src/physics/kinematic.ts) 以 10 ms 固定步长驱动 Micro-ECS，300 ms 平滑插值，精确停在限位内。检查占用与门禁，不做自由刚体求解。
- **L2 浏览器动力学（`browser-rigid`）。** 可选的 [physics-dynamics](../plugins/physics-dynamics/) 插件计算受约束弹簧、惯性、摩擦阻尼、止挡回弹和沿 Y 轴的重力落槽。`rigidBody`、`forceTorque` 均为 `false`。可另写 `physics-rapier` 适配器，在驱动加载时单独取得 Wasm。当前未打包 Rapier。
- **L3 外部仿真桥接（`simulation-bridge`）。** [SimulationBridgeProvider](../src/physics/bridge.ts) 接收显式传输函数和对端能力，经 [JSON-RPC 2.0](https://www.jsonrpc.org/specification) 调用 `reset`、`act`、`step`、`observe`、`snapshot`、`restore`、`dispose`，方法均带 `physics.` 前缀。当前仅实测独立内存端。接入 MuJoCo、PhysX、Isaac Sim 或 Genesis 仍需对端适配器。回执不明会阻断后续写入，调用方须先核对执行结果。

S0 通过 `host.physics.register({ id, title, tier, create })` 登记工厂，每个场景独占一个[驱动实例](../src/physics/types.ts)。调用方按 `joints`、`colliders`、`rigidBody`、`forceTorque`、`deterministic`、`sleepToIdle` 选择能力。先 `load(scene)`，再用 `act(command)` 和 `step(dtMs)` 推进，`observe()` 读取关节、占用、落槽高度与休眠状态。`snapshot()` 还包含目标、速度、插值进度和剩余时间。换引擎时[用同一场景加载新实例并恢复快照](../src/physics/transfer.ts)，成功后再释放旧实例。浏览器内置路径是同步的，外部传输可以异步。

### AssetArticulation 与业务规则

[协议校验](../src/physics/schema.ts)同时适用于物件和目录资产。物件的 `articulation` 可整体覆盖目录声明。模型以底面中心为原点，Y 向上，长度单位为米。各关节相对物件基座，`part` 是主部件，`parts` 列出同一运动连杆携带的其余网格。

- `joints` 的 `revolute` 使用 `pivot`、`axis` 和以度表示的 `range`、`initial`。`prismatic` 沿轴滑动，限位和初值以米表示。部件不能被两个关节同时驱动。
- `colliders` 声明局部中心、全尺寸和可选 XYZ 欧拉角（弧度）。[分离轴检查](../src/physics/geometry.ts)允许表面接触，拒绝越界、重叠和穿过障碍的垂直落槽。没有做所有运动部件的连续刚体碰撞。
- `slots` 声明底面中心 `position`、净空 `size` 和可选随动部件。`requiresJoint: { id: "door", min: 60 }` 对放入和取出都生效。柜门合拢保留已放入的物件。同一个物件一次只能占一个槽。
- `dynamics` 提供 `mass`（kg）、`friction`、`restitution` 和 `damping`。插件将这些值用于约束运动，未标定实际电机或接触材料。

[蓝图](../examples/habitat/living-mechanics.world.json)里的 `laws` 和 `rule` 共享变量域。`oven_door >= 60` 读取角度，`drawer_slide >= 0.15` 读取位移，`oven_slot == 1` 表示有杯。带门禁的槽位还提供 `oven_slot_closed`，只有已占用且关节到达下限时才为 1。这让“放杯”和“关门亮灯”成为两个可观察的动作，空箱合门也不会亮灯。

[Workspace](../src/composer/habitat-session.ts) 一次提交一个动作的结算快照，派生指标、规则和管家提示一起进入撤销历史。[视口](../src/habitat/physics-layer.ts)按需播放过渡，休眠后不再请求帧。撤销、切换空间或重开存档后，旧动画不能回写新状态。L1/L2 选择属于当前会话，切换不改变源蓝图，也不消耗撤销点。

### 机器人描述和场景语义

[URDF 导出器](../src/physics/urdf.ts)提供两个纯函数。`exportAssetToURDF(asset)` 接受单个 S8 资产。`exportWorldToURDF(physicsSceneFor(spec), name)` 接受装配后的物理场景。两者均返回独立 XML 字符串。

导出器按 [URDF 连杆树](https://ros-industrial.github.io/ros2_i_training/_source/urdf/introduction.html)生成刚性连杆、父子关节和碰撞盒，固定根绕 X 轴旋转 π/2，将 Y 向上转换为 Z 向上。子连杆几何相对支点表达，关节轴归一化，旋转上下限转换成弧度。质量在各物件的基座和运动连杆间均分，惯量按包围盒近似。关节摩擦和阻尼写入 `dynamics`。[解析器要求的 effort 和 velocity](https://github.com/ros/urdfdom/blob/master/urdf_parser/src/joint.cpp) 均用 1 占位，使用方需要按执行器参数替换。URDF 描述零位结构，重力、恢复系数、当前姿态、门禁、槽内物件和业务规则仍由场景或快照承载。

与 [OpenUSD 的 UsdPhysics](https://openusd.org/release/api/usd_physics_page_front.html) 对接时，关节分别对应 RevoluteJoint 和 PrismaticJoint，碰撞盒、质量和关节树根对应 CollisionAPI、MassAPI 和 ArticulationRootAPI。适配器还需处理局部关节坐标系、轴和舞台单位。当前只做语义对齐，未生成 USD 文件。

## 技术进展

这里按已交付能力和待验证目标分列。开发次序见[四周开发计划](development-plan.md)，历史里程碑与长期方向见[社区课题](BACKLOG.md)。

| 方向 | 已有的能力和证据 | 接下来要验证的事 |
| --- | --- | --- |
| S0 插件 | [注册接口](../src/plugins/types.ts)与[插件自检](plugins.md) | 外部贡献者能否独立接入新行为与资产源 |
| S1 运行内核 | [工作区、传递、撤销和重开](habitat/ecs-world.md) | 让其他物件和地标也能使用容器状态 |
| S2 世界编译 | [模型路由、蓝图与多物件装配](habitat/world-ir.md) | 跨场景复用含关节和槽位的蓝图 |
| S3 持续创作 | [局部改造与条件反例](habitat/ai-refine.md) | 记录真实模型处理陌生需求的全过程 |
| S4 画质 | [烘焙](habitat/phase2.md)、[镜头](habitat/phase3.md)、[程序材质](habitat/matsynth.md) | 让创作者复用高质量角色与材质 |
| S5 空间交互 | [临海山谷、漫游与鸟瞰](habitat/ecs-world.md) | 让距离、遮挡和取用顺序参与更多应用决策 |
| S6 分发 | [单文件与断网回放](habitat/ecs-world.md) | 实体 iOS 和 Android 的持续交互体验 |
| S7 共建 | [在线试玩](https://lisihao.github.io/forma/)、[首个空间](developer-quickstart.md)、[插件教程](plugins.md) | 用陌生作者和第三人接力验证离线改作 |
| S8 活体资产库 | [版本化资产](habitat/asset-hub.md)、[活体关节与槽位](habitat/physics-articulation.md) | 由外部作者验证新机构的跨场景复用 |
| S9 原生出口 | 目前交付 Web 播放器 | 研究复用蓝图的原生构建与硬件光追 |
| Q4E 世界交互 | [查询](habitat/world-query.md)、[局部规划](habitat/world-planner.md)、[技能](habitat/world-skills.md)和[双身份伴侣](habitat/companion-living.md) | 外部需求下的泛化与真实模型质量，现有结果集中在共建家 |
| D1 角色 | [塑形、长短外套和本机造型](habitat/actor-customize.md) | 更多角色适配器和动作姿态，当前画面不能保证所有姿态无穿插 |
| P1 能力计算 | [四段式存档、导入和本地 Wasm](habitat/capability-compute.md)、[开发服务](habitat/capability-dev.md) | 冻结宿主后由真实模型完成三道未预设的需求，接入获准的世界数据与动作 |
| Q5 现场证据 | [发布会制作记录](habitat/launch-film.md)、[手机与作者试做准备](habitat/q5-readiness.md) | 实体 iOS、Android 与外部陌生作者接力 |

[跨世界航标灯](habitat/asset-hub.md)用 `cup5_level` 读取第五杯水位。[活体工坊](habitat/physics-articulation.md)把同样的规则机制用到关节和槽位。

## 空间运行时与模型验算

下面保留创作台、客厅、空间求解与早期原型的实现说明。它们共用部分底层能力，各自的入口和声明范围有所不同。当前 Habitat 的主要交互见[共建家](#一句话怎样改变同一个世界)和[茶席示例](#沿着一次点击读源码)。

## 场景、模型与动作如何组合

[房间声明](spatial-models.md)和网页商品先编译成一个 `SceneScript` 项目。物件上的字段、空间中的距离、预算和计时状态都可以成为公式的输入。生成器只提议数据，验证器检查授权符号、单位与独立样例。只有用户采用的动作会进入同一份可重放历史。

<details>
<summary>展开建模与验算流程图</summary>

```mermaid
flowchart LR
  K["开发者 / Coding Agent<br/>房间、变量、假设、核对样例"] --> C["compileRoomKit"]
  W["网页商品、尺寸和价格"] --> C2["catalogueWorld"]
  C & C2 --> S["SceneScript + Workspace"]
  S --> V["物件状态、几何测距"]
  T["本机模型<br/>目标表达式或指标选择"] --> M["受限候选"]
  B["标定数据"] --> D["按量纲搜索关系"] --> M
  V & M --> G["独立样例核对<br/>网格求解及反向复核"]
  G --> P["预览和确认"]
  P --> S
  S --> R["共用三维舞台、控件、存档和离线 HTML"]
```

</details>

移动物件后，当前读数按新的姿态重算。小网格可以开启只读估计。更换目标保留原式与原始证据，不能以新公式的输出冒充独立测量。网页生成的商品保持同一计价身份，网格以角色和变换适配部件。渲染只影响显示，不参与决定预算或可行性。详细边界见[新题与测量](spatial-results.md)。

## 一句话如何生成一个空间应用

在[创作台](studio.md)输入一条意图，点击采用后继续操作，或导出一份离线 HTML。对象、条件、算式和动作在同一份版本化数据里。下图中的箭头表示数据的去向。

<details>
<summary>展开创作台预览与采纳流程图</summary>

```mermaid
flowchart LR
  U["用户的几句话"] --> P["本机小模型或显式规则"]
  A["开发者和编程代理"] --> D["应用声明 / 数学模型 / GLB"]
  P --> V["核对原始值、单位、范围与独立算例"]
  D --> V
  V --> |通过| C["编译物件、工具和约束"]
  V --> |有矛盾| Q["指出缺参或不支持的要求"]
  C --> T["独立预览"]
  T --> |用户采用| S["StudioSession + Workspace"]
  S --> R["读取同一场景状态"]
  R --> M["三维舞台、标签与仪表"]
  R --> B["无界面 CLI 和复核"]
  M --> |拾取、拖动、调整| S
  S --> F["声明和操作历史 → 独立 HTML"]
```

</details>

| 层 | 框架承担的工作 | 可替换输入 |
| --- | --- | --- |
| 编程入口 | [描述能力、草案与编译](create-cli.md)，按名称绑定物件 | 用户输入、模型输出、JSON、静态 GLB |
| 应用行为 | [多角色事务](behavior-batches.md)、逐项标记、超支提示、拒绝规则、历史恢复 | 触发条件、公式、分区、件数上限、可编辑参数 |
| 建模 | [离散计划](experiment-plan.md)、单位检查、全网格遍历、独立样本、反向复算 | 决策变量、实测值、约束、目标和反例 |
| 物件 | [导入](asset-import.md)、[标识与版本](asset-revisions.md)、[投影与拾取](asset-view.md) | 稳定部件标识、碰撞代理和几何 |
| 展现 | 由输入和输出声明生成[微缩模型](miniatures.md)、[可拖仪表](level-gauge.md)与文字读数 | 造型、颜色、量程、操作方式 |

对传统表单应用，开发者通常把输入框、校验、结果列表和回调分别连接起来。在这里，物件可以同时是输入、输出和操作目标。点选一件商品会改变合计。把同一条预算从“提示”改成“禁止”，框架先在副本重放已有选择。若已选总价超过新上限，用户会看见具体原因，已有物件和金额保持不变。

创作台的动作历史记录用户操作。交互循环只执行已验证的本地程序。模型仅在指定的生成环节出现。AI 可以提出新的有界关系和工具组合，新增传感器、渲染后端、交互原语或外部服务仍需开发和验证。输入新应用会经过预览；进行中的请求被取消、被替代或面对新版本时，迟到结果无法接管应用。校验失败和用户取消分别记录。

A1 的外部工具设想在本轮只落到可交换资产和本地运行边界。没有引入 Angelo、WorldMirror 或 Mote 运行时。A2 将身份、承托和计价分开。A3 规定如何检验泛化及错误行为。A4 提供可复核的建模工具。A5 在购物、导购和真实商品数据上使用这些机制。参见[当前实测与未完成项](studio-validation.md)。

## 从一句话到可操作的三维房间

创作台有两种明确的入口。“本地规则”执行已支持的短语和修改。“本机模型”将新应用请求交给系统模型识别能力和类别，按结构返回草案。类型选择不先经过本地规则分类器。模型无权执行脚本、加载任意 URL、下单或改动待采用的工作区。名称、量纲、预算和方位有独立核对。核对只能发现部分错误，预览中仍需确认行为和检查漏项。

<details>
<summary>展开房间装配流程图</summary>

```mermaid
flowchart TD
    P["自然语言"] --> M["本机模型选择能力和类别"]
    M --> D["生成有类型的草案"]
    D --> W["WorldPlan · 尺寸 / 物件 / 位置 / 交互 / 人物"]
    J["编程代理提交声明"] --> W
    D --> F["数值 / 分区 / 有限实验"]
    F --> E["公式槽编译与试算"]
    W --> S["编译布局、计价主体、通道、动作和条件台词"]
    S --> G["SceneScript · Workspace"]
    E --> V["独立预览与确认"]
    G --> V
    V -->|按字段修改| W
    V -->|采用| T["StudioSession · 当前应用与历史"]
    T --> R["房间、网格、人物共用画布和深度"]
    R --> I["拾取 / 拆装 / 试坐 / 购物篮"]
    I -->|原子操作| T
    T --> U["本机安装新读数 · 独立算例验算"]
    U --> V
    T --> O["声明、操作、依赖资源 → 单文件 HTML"]
```

</details>

- **给模型的最小任务**　为房间填写尺度、物件与位置、计价、点击、巡检和角色。数值应用使用聚合、系数和常数槽位，表达式由框架编译。新读数还可以走有界公式与独立算例的路径。
- **框架复用**　`src/composer/world-plan.ts` 依据资产声明安排空间和行为。`src/spatial/workspace.ts` 执行事务与约束。人物目标、实物网格和交互命中共享空间坐标。时钟只在有效交互期运行，重放保留经过验证的巡检事件。安装读数、修改草案与回放属于不同操作。
- **渲染边界**　房间使用单画布 WebGL2 光栅化，带贴图的静态 GLB、可拆部件和 GNM 网格共享深度。软件绘制保留交互，细节和分辨率不同。原客厅保留 SDF 及照片投影路径。WebGPU 目前仅用于隔离对照。
- **迁移边界**　新的房间应用走空间主干。旧版 Places、桌面示例、网站客厅仍能独立运行，尚未统一所有入口、意图解析与撤销栈。未实现任意网站到三维室内的自动转换。

详见[同一份声明的现场验收、成本和失败样例](world-validation.md)。

## A5 从网站到可交互物件

<details>
<summary>展开商品与物件流程图</summary>

```mermaid
flowchart TD
    Site["网页、快照、用户照片"] --> Parse["抽取事实与标定"]
    Parse --> App["声明式物件、测量与约束"]
    CLI["编程代理 / JSON / CLI"] --> App
    User["自然语言"] --> Author["离线规则或可选本机模型"]
    Author --> Check["单位、事件、权限、独立算例"]
    Check --> Preview["预览与确认"]
    App --> W["Workspace 版本化状态"]
    Preview --> W
    W --> Draw["共享布局与投影"]
    Draw --> GPU["WebGL 2 · SDF + 骨骼网格"]
    Draw --> CPU["Wasm · SDF + 软件光栅"]
    Draw --> List["列表、俯视图、无界面验算"]
    GPU --> Pick["帧号、部件编号和深度"]
    CPU --> Pick
    Pick --> Move["拿取、移动、坐下、购物篮"]
    Move --> W
    W --> Rules["条件、公式与局部记忆"]
    Rules --> Draw
```

</details>

[公开入口](../src/spatial/index.ts)可以从浏览器或 Node 加载。应用声明给出领域数据和用户可执行的能力。每次修改先对副本试算，含候选截断、身份、数量、量纲、价格和承托检查。应用决定是否展示预览，提交须使用同一运行时签发的未消费票据。状态变更和撤销使旧票据过期。本机模型只提交可审查的数据，没有网络、商家写入和任意脚本权限。

价格牌、导购和部件响应已发布的相机帧。动过镜头不等于换了布局。换布局后，旧的寻路和坐面失效。人物层使用房间的深度图，微表情更新不需要重绘整个房间。近景交流时保留眨眼和呼吸，常规房间静止后暂停重绘。导购能讲解已知商品事实，尚无长期记忆或自主目标。

[客厅](../src/home)负责购物词汇、选款数据、界面和导购台词。[空间 SDK](spatial-sdk.md)负责状态、场景、公式、寻路、部件和显示接口。[实测](home-validation.md)列出可以更换输入的部分和仍需开发的部分。A5 复用 A4 的有界表达式。A4 的通用数值模型、反例和最优化接口仍可独立组合使用，客厅的几何约束求解有独立的占地复核器。

## A4 如何装配

画廊、摆钟与步道使用独立的[数值模块](modeling.md)。它们与原有 Places 示例共享表达式语言、相机和实体几何。实验室中的虚拟调整由 `createReview` 管理，未改写 Places 的存档或事务格式。

<details>
<summary>展开空间 SDK 装配流程图</summary>

```mermaid
flowchart LR
  H[应用声明与允许的操作] --> P[带单位和假设的公开问题]
  P --> A[编程代理或本机模型]
  A --> C[候选表达式]
  C --> K[受限编译与准入检查]
  H --> V[独立样本和检查器]
  V --> K
  K --> R[本地计算与逐次验算]
  V --> R
  U[用户手势或语义草稿] --> R
  S[当前标定与版本] --> R
  R -->|通过| D[空间预览]
  R -->|缺测或反例| F[请求补测或停止采用]
  D -->|用户采纳| T[核对当前版本再提交]
  T --> B[CPU 或 GPU 场景]
  S -->|变化| F
```

</details>

模型可提出关系，宿主独立决定能否运行。除了解析式，还可把同一类约束交给有界的数值后端。应用的数据与提案不能替换验证器。图中的采纳流程适用于有状态的灯光变更，摆钟与步道的只读数值会随手势直接更新。渲染器不参与最优性判断。[Mote 的思路和可选环境层](mote.md)另有讨论。

## R2 物件与区域

这是一套可验证方向的小型原型。在使用中，开发者声明空间、物件、可用事实和约束。用户通过小模型或受控文本把这些要素编成新的空间应用。每次移动由本地运行时重新推导是否可放、各区的数值和限制。展示目标是把使用中的生成、可交互的近场几何和真实业务动作连成一条完整路径。

## 边界

| 层 | 输入 | 产物和所有权 |
| --- | --- | --- |
| 应用 | 开发者定义、用户意图、许可资产键 | 目录、场景草案、可核对的来源与成本 |
| 实例 | 冻结的能力和资产清单 | 同一套定义、预演、挂载、恢复入口。不修改进程全局目录 |
| Places | 物件、位置、状态与声明 | 一个有版本的 World。交互、校验和历史共用一份物件身份 |
| 事务 | 命令、替换草案或历史目标 | 克隆候选，整批校验，资源就绪后一次提交。修订号只增不回退 |
| 能力 | 只读世界和本实例解码的配置 | 有界的数值和提示，不可写入其他能力。已有动作和受限表达式处理主动行为 |
| Stage | 显示帧、相机、手势、资源 | 只掌管临时姿态和交互，松手时才把落点交回事务 |
| 后端 | 已装配场景、镜头、世界修订 | 带物件编号、深度和镜头的显示帧。渲染调度编号和世界版本各司其职 |

保留 Places 的开发接口、表达式、Session、CPU 渲染器和原有场景。新版本从旧工程抽取必要的闭包，旧目录作为可回归的基准。历史照片重建和客厅的成像协议暂不合并。移除独立的购物行为解释器，物件类别和传统灯、借阅指令继续兼容。

## 事务与扩展的三个决策

**一次提交。** 先撤销再载入资源会向宿主暴露中间状态，回滚还可能移动后续历史。一次已生效的宿主修改可能在清理失效选择时被报成失败。采用先窥看候选、准备所需资源、核对修订和票据、一次换入的顺序。切换后统一清理失效的视图、选择、拖动、对话与预览。通知队列固定每次操作的修订、快照和事实，避免监听器重入导致事件和状态错配。存档内有单条不识别的能力时保留原条目，其他条目继续读取。

**按操作复核。** 整景替换和规则修改会覆盖用户内容，必须核对发起时的修订和请求身份。保守保留一个有效异步写入意图，过期、失败和销毁各自结束等待，不允许旧请求清理新请求。全局版本比较会使拖放被无关计数打断。空间手势因物件被删除、换景、历史跳转、占地或源姿态变化而失效。无关状态更新后可在当前世界重新检查。放置使用已显示帧的镜头与视口。调整视图不能把旧像素投到另一个托盘。

**受限扩展。** 开发者注册带键和版本的纯投影器，主动命令沿用已有入口。每个实例只允许同一能力的一份配置。扩展不接收可写草稿。第三方行为不增加核心指令或 Swift 中的业务公式。替换规则只换目标配置，既有物件 ID、姿态、书页和其他状态不动。整景重建不按自动分配的相同编号移植状态。

## 空间规则的可证伪约定

- 区域是承托面坐标中的矩形。物件中心决定归属。区域必须互不重叠，边界有唯一归属。只有在场且没有被收起或借出的物件参与聚合，留位规则仍可为归还保留位置。
- 每件有独立的数值字段和可选标签。同区近邻按承托面内的中心距离计算，半径单位为米，包含边界并排除自身。具名事实和原有 World.state 分离。空盘也检查表达式、读集和单位。
- 金额按分、重量按克。每件求值后四舍五入到最小单位再汇总。值必须有限、非负、安全。用相同的投影器处理寄售和装箱，只有数据、单位、文案和约束不同。
- 物理碰撞、未知引用和无效公式始终拒绝。新规则可暴露已有超额，显示警告。不能继续增加超限区域的负担，但总能移出物件。即使移出会让其他物品失去组合优惠，也允许取回。只对一批操作的最终状态作决定。
- 显式代理决定业务占地。菜单中的资产键指向已知尺寸和允许的本机资源。加载时检查实际外观包络，不能靠视觉缩放改变合法落点。旧动态几何无代理时继续按实际外观推导。不同轮廓无需逐像素相等。
- R2 保留混合网格与解析体、SDF 后端。A4 在实验室增加可选的 WebGL2 实体和表面点路径，旧物店和 Places 仍使用原有软件绘制。人物网格和复杂器皿未接入新增的灯光后端。远景全景只提供外观，不能重建其背面。

## 验收

在新仓运行原有样例、事务和几何测试，单独覆盖历史准备失败、旧草案、重入通知、过期手势、区域边界、移出与重载。以两组独立业务数据验证同一能力；测试在旧宿主挂载、拒绝和显示事实。新场景必须有桌面与手机操作证据、禁用浏览器 GPU 的实际渲染、模型请求与无模型路径分别记账。模型只填有界槽位，字段、数值、来源与试算均可查，选定固定提示集报告所有失败。不能由软件渲染推出全机低功耗。

本文记录设计边界和验收目标。实际运行结果与未覆盖范围单独记录。
