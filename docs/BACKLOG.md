# Forma 研发路线图与 Backlog（审计刷新版 V3 · Q0–Q5 / R1–R10）

> **下一阶段最高目标**：让第一个从未参与 Forma 开发的人，使用第二个人创造的物件和世界，构建出一个连 Forma 作者都没有预想过的应用，并让第三个人能够直接使用和继续修改它。
>
> **项目基本铁则**：原型 / Demo 优先，做得好、做得酷、架构开放以吸引开发者共建，严禁过度开发、过度设计与过度测试；真 AI、回环模拟与预制资产严格区分披露。

---

## 一、Forma 六项核心命题（愿景达成看板）

| 核心命题 | 当前状态 |
| :--- | :---: |
| 3D 世界能够承载真实应用并确定性运行 | 🟢 已证明（Q3《我的项目之岛》彻底跳出记账/纯茶席） |
| AI 创造的应用能够脱离模型独立运行 | 🟢 已证明（Q3 真强模型《海岸蓝染打样台》断网 0 Token 运行） |
| 用户能够在使用过程中持续修改应用 | 🟢 已证明（离线改蓝图 + Q3 爆炸拆件单件直改材质/发光） |
| 不同物件能够组合出新的应用行为 | 🟢 已证明（跨世界重绑航标灯 + 项目风险双灯定位 + 染液分装联动） |
| 陌生开发者能够低成本创造全新类型的空间应用 | 🟡 真强模型陌生需求已自证，待 Q5 陌生开发者真人实测 |
| 社区能够通过复用彼此的作品持续创造新软件 | 🟡 全链路闭环已通，待外部创作者实测验证 |

---

## 二、近期执行队列（Q0–Q5）

### ✅ Q0 · Micro-ECS 与临海山谷收口（已完成并合入 `main` `e7e0b6f`）
- 323 行独立纯 TypeScript `Forma Micro-ECS`（组件、系统、查询、脏追踪、快照与撤销）、茶壶依次倒满五杯、S0 `scale: 'world'` 临海山谷插件、自由漫游/鸟瞰/俯冲入席与离线单文件 0 HTTP 回放均已合入 `main` 并触发 Pages 部署。

---

### ✅ Q1 · 世界行为贯通 + Forma 活体资产库（已完成并合入 `main` `4b5a9f4`）
- 放开 `World IR` 规则与 `laws` 指标引用 ECS 实体状态（`cup5_level >= 1`）与 Widget 状态（`focus_minutes`）；
- 落地 `AssetStoreProvider` 协议（默认 GitHub 13 项公共库 + 浏览器本地注册库 + 可无缝切换独立专业商城的 `httpStore()`）与 `kind: "asset"`（25 行极简 `island-beacon.world.json`）；
- 打穿「咖啡馆航标灯装进临海山谷茶席 → 重绑第 5 杯满自动亮灯 → 撤销灭灯 → 本地注册导出资产包 → 断网离线 HTML 续倒亮灯」全链路（790/790 测试全绿，见 [asset-hub.md](habitat/asset-hub.md)）。

---

### ✅ Q2 · 创作者体验、分享再创作与 AI 共建入口（已完成并合入 `main` · [实测报告](habitat/q2-remix.md)）
- 首页重构为「把你的想法，变成一个可以运行的世界。」并组织 Play、Create、Build 三个入口（桌面与手机竖屏均无横向溢出）；
- 离线 HTML 默认附带 World IR 并支持按需剥离账目与待办明细；接收者在断网 `file://` 下复用几何、改写规则（实测 146 ms / 0 HTTP / 0 Token）、撤销并二次导出；
- [llms.txt](../public/llms.txt) 与[十分钟贡献指南](contribute.md)提供五种入门任务，面向 MITNC-1.0 许可范围内的创作者与 Coding Agent（793/793 TS + 46/46 Rust 全绿）。

---

### ✅ Q3 · 标杆应用《我的项目之岛》、爆炸拆件与真 AI 创作闭环（已完成并合入 `main` · [实测报告](habitat/project-island.md)）
- **《我的项目之岛》**：复用临海山谷，5 只茶杯严格映射 5 个推进中的项目，桌面航标灯与远处灯塔双红灯定位风险项目，平行未来支持调配资源对比、单项迁入与一步撤销；
- **💥 一键爆炸拆件 + 点选单件直改**（Hyper3D 最炫前 2 项原生落地）：18 部件航标灯与 7 部件茶壶平滑展开/合拢（静置 0 rAF / 0 GL 绘制），点选单个部件直改 Matsynth 材质、发光颜色与局部粗糙度，锁死其余部件与业务规则不丢失并支持撤销重做及离线保存；
- **真实强模型陌生需求实录《海岸蓝染打样台》**：零回环造假、零自动修复，如实记录 `deepseek-v4-pro` 失败（179.5s）与本机真实 Codex `gpt-6-sol` 生成+追问全链路（两件 9 部件水密 Sculta + 3 复用试样皿 + 27/27 Matsynth），断网 `file://` 0 HTTP / 0 Token 运行（800/800 TS 测试全绿）；
- 余下 3 项 Hyper3D 可控交互（空间包围盒占位、极速草稿↔精雕双档、点部件绑 ECS 动作）顺延至 Q4 结合视觉标杆落地。

---

### ✅ Q3.5 · 架构升级：可插拔物理引擎抽象（`PhysicsProvider`）与活体物件关节协议（已完成并合入 `main` · [实测报告](habitat/physics-articulation.md)）

- **三档可插拔驱动（`src/physics/` + S0 物理扩展口）**：L1 内置 `Micro-ECS` 确定性运动学、L2 独立 S0 约束动力学插件（惯性回弹/阻尼/重力落槽，界面无损热切 `L1 ↔ L2`；预留 Rapier WASM 适配位）、L3 JSON-RPC 外部仿真桥接契约与标准 **URDF XML** 导出器（9 连杆、8 关节、24 碰撞盒，通过 `xmllint` + `urdfdom` 官方 XSD 校验；详见[架构说明](architecture.md#物件怎样接入不同的物理引擎)）；
- **活体工坊实测验收**：复古茶焙箱 `smart-oven@1`（105° 铰链门 + 门禁烤盘槽位 + 关门暖灯规则）与胡桃木账册柜 `archive-drawer@1`（0.260 m 滑轨抽屉收纳）全链路跑通，离线模板仅增 25 KB，静止 0 rAF / 0 GL 绘制，827/827 测试全绿。

---

### 🔥 Q4 · 绝美数字伴侣与照片级双世界标杆（拆分为 Q4A → Q4B → Q4C 三小棒，每棒独立出爆款 Demo）

> **核心产品共识**：用户将在 Forma 创造的世界里使用、交互、生活、工作、娱乐，并与自己的数字伴侣朝夕相处。**「10 分绝美容颜」是第一生命线与核心愿景，绝不妥协**；在此之上叠加「懂空间、会指点、能协同解决问题」的活体灵魂，颜值与交互双拉满。

#### 🔥 Q4A（进行中）· 绝美数字伴侣 × 空间陪伴交互（S0 / S4 / S8）
- **彻底替换偏僵硬默认小人，落地两套轻量高颜值 S0 伴侣插件（手机 60fps、10 MB 离线 HTML 装得下）**：
  - **`actor-anime-code`（绝美赛璐璐真 3D 伴侣，≤ 3 万面 / < 2.5 MB，吸收 [`andrewtdiz/anime-pilot`](https://github.com/andrewtdiz/anime-pilot) MIT 方法论）**：纯代码生成高颜值主角，内置 **GLSL 数学曲线动漫大眼（角膜高光滑移、自然眨眼、改十六进制色号秒换美瞳！）**、有色双色赛璐璐阴影与等宽描边、长发/衣摆轻弹簧物理与优雅步态、多套可切换伴侣外观预设（`World IR` 改几行参数秒换瞳色/发色/穿搭）；
  - **`actor-turntable`（2.5D/360° 极速高颜值伴侣，1 Draw Call）**：兼容 [`sleepy-zone/sleepy-character-lab`](https://github.com/sleepy-zone/sleepy-character-lab) 角色卡/360° 序列与 [`pbvcity/figurecue-open-library`](https://github.com/pbvcity/figurecue-open-library)（CC BY 4.0）姿势语义标签，支持 10 秒快换精绘立绘伴侣与自定义图集；
- **统一 S0 伴侣交互与表演接口（吸收 Lina 34 项实战经验，全角色通用）**：
  - 对齐 **ARKit 52 核心表情标准**，实现 **情绪层（眉眼：开心/担忧/专注/惊讶）× 口型层（音频时钟/节奏驱动，未来可直挂 CPU 20ms 实时口型与 Kokoro/Whisper 语音）双层解耦**，动作平滑分层（躯干头部沉稳、手势利落），动作结束严格静止 `0 rAF`；
  - 新增极窄可选表演指令（`targetId` + `look / point / speak`）：在《我的项目之岛》点红灯时伴侣自然低头看向对应项目杯、转头抬手指向并忧虑提醒，在《活体工坊》关门被拦时优雅指向门把手提醒；换任意伴侣外观（赛璐璐 3D / 360° / VRM / GNM）业务与表演零丢失。

#### 🟢 Q4B（下一棒）· 室外 VeriStreet 黄金草坡 × 踏草压弯 × 无天空盒体积云/风暴闪电（S4 / S5）
- **自然草海与微肌理**：程序化 GPU 单叶草海 + 枯茎 + 少量高精度 WebP 野花实例化底座（< 1.5 MB），远景平滑融入 [`IanCadle/synth-6k`](https://github.com/IanCadle/synth-6k) 整理的 CC0 4K 扫描地皮（KTX2 + 4×4 `antiRepeat` 去重复）与实例种子差异化，并引入 ECS 距离分级表现（`LOD → Data-Only`）；
- **无天空盒程序化昼夜体积云与风暴闪电（吸收 [`georgevibing/raysynapse`](https://github.com/georgevibing/raysynapse) MIT 天空思路）**：0 MB 天空盒贴图，直连 Forma `weather` 业务法则——预算超支/项目告警时海湾乌云翻滚、电闪雷鸣；风险清零后拨云见日、15° 黄金落日洒满草海；
- **游戏级漫游手感与开发者透视**：动态踏草压弯（Trample）、1.65 m 人眼高度临界阻尼弹簧漫游、`Walk / Drone` 一键丝滑切换、实时太阳历法滑杆、URL 机位分享、S0 `LensExtension`（`Cinema / Film / Natural` 胶片光学滤镜）与透视台法线/AO/深度/线框检查模式。

#### 🟢 Q4C（再下一棒）· 照片级多通道书房 × CC0 4K & 4 行物理做旧 × Spark 3DGS 实景与 8 MB 真人美女管家（S4 / S5 / S8 / R11 提权合体）
- **室内照片级标杆（Green Chair × [`garycaogan/gary-hometown-3d`](https://github.com/garycaogan/gary-hometown-3d) 合体）**：升级 Cycles 烘焙为 **2–4 通道可混合光照图集**（日光 + 室内灯 + 业务告警/氛围灯，学 Green Chair Apartment，0 实时光追实现实时开关灯与业务变光）+ **Floor Plan 平面图导航 / Views 画廊 / Lighting 面板** + 10–15 套 CC0 4K KTX2 材质 + 4 行物理成因做旧着色器（墙脚返潮 + 檐口水渍，0 KB 贴图增量）+ 轻量真实环境声景；按「真照片五条尺子」校准写实光影与低饱和度；
- **Spark 3DGS 一鱼两吃（一次性引入 MIT `@sparkjsdev/spark`，原生兼容 `three 0.187` + WebGL 2）**：
  - **`world-splat` + `importer-splat`**：支持单文件 `.spz/.sog/.rad` 及**混合场景包协议（背景 3DGS + 前景独立可移动 `.glb` 物件 + 位姿清单，上游无关通吃 HY-World 3 / Marble / 开源拆解器）**，搭配超轻 `< 300 KB` `world-depth-parallax`（15 KB 单目深度图 + 20 步 Ray Marching）窗外/实景纵深舞台；
  - **`actor-splat-gnm`（7–9 MB 照片级 3DGS 真人美女管家）**：严格独立干净实现（绝不碰 AGPL 代码与无授权模型），基于 Spark `dyno` GPU 变形（MIT）+ Google GNM Head v4（Apache-2.0）+ `open-annie` 手势（CC0）+ 手机预算红线 **≤ 25 万高斯点**，打造照片级东方美女数字伴侣；
- 同步补齐 Hyper3D 余下 3 项交互（空间包围盒占位、极速草稿↔精雕双档、点部件绑 ECS/关节动作）。

---

### 🟢 Q5 · 终极 90 秒发布会成片 + 实体手机与真人共建验证（S6 / S7）
- **定位金句**：「同样用 AI 代码造景 + 程序化自然元素，传统 Blender/UE5 流程只出一段死视频，Forma 产出的是可走进去漫游、倒水、改规则、10 MB 离线永生的活体 3D 应用。」
- 联合开源技能 [`Leonxlnx/cinetic`](https://github.com/Leonxlnx/cinetic)（**Cinetic 3.1 · MIT**，`cinetic-studio`）+ AI 自动挑出片机位 + 实拍画面↔线框网格滑块对比，制作 1080p60 发布会成片；
- 补齐实体 iOS Safari / Android Chrome 真机核验，并邀请 3–4 位陌生开发者/创作者完成首次创作与反馈记录。

---

## 三、远期探索与社区悬赏 Backlog（R1–R11）

| 编号 | 技术方向与参考项目 | 对应目标 | 启动条件 / 说明 |
| :-: | :-- | :-: | :-- |
| **R1** | [`OpenCities`](https://github.com/william-wei-zhu/opencities)（MIT + ODbL）联邦城市源 + VeriStreet `/concepts/` 开放地理数据程序化编译 | S5 / S8 | OSM/Overture/开放 DEM 高程 → 资产库程序化装配 → 叠加 Micro-ECS 与平行未来对比（保留 ODbL 署名；WebGPU 4×MSAA/Governor 作高配渐进增强） |
| **R2** | `Sculta +` [`Physika`](https://github.com/voyager-so/physika)（MIT/Apache-2.0，外部 `uvx`）编译期刚体/破碎动画 `.glb` | S3 / S5 / S8 | 出现明确物理破坏/堆叠动效需求时按需接入，运行期 0 物理算力 |
| **R3** | [`synth-6k`](https://github.com/IanCadle/synth-6k)（MIT）`.s6k` 神经材质 WebGPU 插件（50+ 现成预设、用户上传与开发者训练上架） | S4 / S8 | WebGPU 路径与 Apple Silicon / 移动端兼容成熟后接入 |
| **R4** | [`ThreeRT`](https://github.com/meshy-dev/ThreeRT)（MIT）9.9 MB 跨端原生 App 出口 + Three.js r188 Meshlet & 硬件 Ray Queries（附 [`RaySynapse`](https://github.com/georgevibing/raysynapse) MIT D3D12/WebGPU 渲染器参考） | S6 / S9 | Web 主线验证价值后启动 v2 原生出口（免离线烘焙实时 GI/反射），或由图形专家认领 |
| **R5** | [`mote`](mote.md) 密度场/3DGS 宏观星球插件 + 代码程序化 GPU 实例化植被生态（树叶/草/花/竹林） | S4 / S5 | 高配桌面大尺度开放世界需求与社区共建 |
| **R6** | [`PixRenderer`](https://github.com/Enderfga/PixRenderer)（Apache-2.0）云端 Colab / 本地 GPU 神经渲染出口（Seedance / Gemini 文生图首帧 → 4K 成片 & `Neural Lens`） | S4 / S7 / S9 | 有确定性交互世界与云端/本地 24GB+ CUDA GPU 时接入 |
| **R7** | [`ftlc`](https://github.com/rysana-os/ftlc)（MIT）AI 现场编 C23/C++23 → 毫秒级 `.wasm` 高性能算子 | S0 / S3 | 现有 TS / Rust WASM 行为系统遇到高性能自定义算子瓶颈时接入 |
| **R8** | 真实图片、视频与现实空间 3D 重建适配器（含 [`gary-hometown-3d`](https://github.com/garycaogan/gary-hometown-3d) MIT `video-to-scene/`、可选外部 `MeshGeneratorProvider`：Hyper3D / fal.ai / 开源 Hunyuan3D / TRELLIS） | S2 / S4 / S8 | 通用 World IR 与资产绑定接口稳定后扩展，一次入库永久复用，核心不绑死闭源 |
| **R9** | 独立专业资产商城（CDN / 鉴权 / 创作者分成） | S7 / S8 | 通过 Q1 `AssetStoreProvider` 协议无缝切换，待社区持续产资产后启动 |
| **R10** | 高级空间关系求解（距离/优先级/遮挡/可达性/有限资源转移） | S1 / S2 / S5 | 从具体业务场景提炼通用空间约束与决策原语 |
| **R11** | [`@sparkjsdev/spark`](https://github.com/sparkjsdev/spark)（MIT）3DGS 混合世界插件（`world-splat` + `importer-splat` 混合场景包协议 + `actor-splat-gnm` 8 MB 真人管家 + `world-depth-parallax` 超轻视差） | S4 / S5 / S8 | **已提权并入 Q4C 合体落地**：原生兼容 `three 0.187.0` + WebGL 2；通吃手机实扫、HY-World 3 / Marble 混合场景包（背景 3DGS + 前景独立 `.glb` 活体物件）与 7–9 MB 照片级 3DGS 东方美女管家 |
