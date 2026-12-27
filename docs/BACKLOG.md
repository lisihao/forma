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

### 🔥 Q3.5 · 架构升级：可插拔物理引擎抽象（`PhysicsProvider`）与活体物件关节协议（S0 / S1 / S8 · 面向物理智能仿真可扩展）

**分支已实测，待合入。** [活体工坊实拍与复现步骤](habitat/physics-articulation.md)覆盖 L1、L2、关节门禁、撤销和断网重开。L2 用轻量约束动力学插件验证切换，Rapier 保留适配接口。L3 通过内存模拟端验证协议，外部仿真进程尚未接入。详见[三档契约](architecture.md#物件怎样接入不同的物理引擎)。

> 架构硬要求（与 `AssetStoreProvider` 同级的核心扩展缝）：严守原型铁则，不在内核写死重型刚体物理引擎，而是锁死干净协议与三档可插拔驱动，使同一份 `World IR` 与 S8 活体资产既能在手机 Web 轻量运行，也能无缝向上扩展到物理智能 / 具身机器人仿真环境。

- **S8 活体物件关节与物理元数据（`AssetArticulation`，对齐 URDF / OpenUSD Articulation 语义）**：声明式支持 `joints`（`revolute` 铰链旋转、`prismatic` 直线滑轨）、`colliders`（部件级简化碰撞体 AABB/OBB）、`slots`（内部容器槽位）及可选 `dynamics`（`mass` / `friction` / `restitution` / `damping`）；
- **`PhysicsProvider` 三档可插拔驱动接口**：
  - **L1 轻量默认（内置 · Web/手机 3D App）**：`Micro-ECS` 确定性运动学求解器（`setJoint` / `step` / 碰撞盒与槽位吸附、静止 0 rAF、一步撤销）；
  - **L2 浏览器真物理（可选 S0 插件接口）**：面向 `physics-rapier`（Rapier3D WASM，确定性 + 休眠停帧）的按需挂载契约与可切换验证；
  - **L3 重量级物理智能仿真桥接契约（远期外接 / S9）**：统一 `observe() / act() / step() / snapshot() / restore()` 与标准 **URDF** 导出/校验接口，面向 MuJoCo / NVIDIA PhysX / Isaac Sim / Genesis / Physika 零改蓝图挂载；
- **直观可玩验收**：用多部件活体物件验证“点击/指令平滑开门（`revolute`）、拉抽屉（`prismatic`）、将物件放入内部槽位触发业务规则、切换物理驱动、一步撤销与离线重开”。

---

### 🟢 Q4 · 标志性视觉与交互标杆、高颜值角色工坊与 CC0 写实材质（S4 / S5 / S8）
- **Q4.1 高颜值角色三件套全链路（升级为 2.5D + 真 3D 双路径运行时，彻底替换偏僵硬的默认小人）**：
  - 上游姿势词典：[`pbvcity/figurecue-open-library`](https://github.com/pbvcity/figurecue-open-library)（CC BY 4.0，语义标签供 AI Agent 自查）；
  - 中游原画与部件工厂：[`sleepy-zone/sleepy-character-lab`](https://github.com/sleepy-zone/sleepy-character-lab)（统一画风角色卡 + 原子部件库 + 标准正/侧/背四视图与 360° 序列图）；
  - 下游双路径 S0 `ActorExtension` + S8 `kind: "actor"`：**路径 A `actor-turntable`**（2.5D/360° 随环视切角、1 Draw Call、手机 120fps，10 秒快换立绘管家/NPC）；**路径 B `actor-anime-code`**（吸收 [`andrewtdiz/anime-pilot`](https://github.com/andrewtdiz/anime-pilot) MIT 方法论：GLSL 数学大眼秒换瞳色与眨眼 + 赛璐璐双色阴影描边 + 发丝/衣摆轻弹簧 + 程序化步态，精简至 2–3 万面 / < 2.5 MB，改 `World IR` 几行参数即刻变身，并提供「四视图 → 离线造人 Skill → 上架 S8 资产库」创作者路径）。
- **Q4.2 CC0 4K 真实扫描材质包（KTX2）+ WebGL2 `antiRepeat` + 4 行物理做旧着色器**：
  - 从 [`IanCadle/synth-6k`](https://github.com/IanCadle/synth-6k) 整理的 34 套 CC0-1.0 清单挑 10–15 套极品（人字拼木、大理石、花砖、旧皮革、老粉墙、红砖、青苔石、熔岩等）压 KTX2 上架免费材质包；
  - WebGL2 管线增加 4×4 `antiRepeat` 去重复平铺、`PerInstanceCustomData` 实例种子差异化，以及基于局部高度的 4 行物理成因做旧着色器（墙脚返潮 + 檐口水渍同步驱动 `BaseColor` 与 `Roughness`，0 KB 贴图增量）。
- **Q4.3 室外 VeriStreet `/field/` 级 + 室内 Green Chair × 江南老家照片级双标杆（WebGL2 兜底 + WebGPU 渐进增强）**：
  - **室外自然标杆**：程序化单叶草海 + 枯茎 + 少量高精度 WebP 野花实例化底座（< 1.5 MB），动态踏草压弯（Trample）、1.65 m 临界阻尼弹簧漫游、`Walk / Drone` 一键丝滑切换、实时太阳历法与大气雾滑杆、URL 机位分享，并引入 ECS 距离分级表现（`LOD → Data-Only`）；
  - **室内照片级标杆**：升级 Cycles 烘焙为 **2–4 通道可混合光照图集**（日光 + 室内灯 + 业务告警/氛围灯，学 Green Chair Apartment，0 实时光追开销实现实时开关灯与业务变光）+ **Floor Plan 平面图导航 / Views 画廊 / Lighting 面板** + 轻量真实环境声景（雨声/风声/茶沸声）；
  - **视觉校准铁律**：按 [`garycaogan/gary-hometown-3d`](https://github.com/garycaogan/gary-hometown-3d)「真照片五条尺子」校准写实世界（影子发青只暗 0.7–1.8 档、旧痕有来路、自然叠压不摆样板间、半米近景有肌理、饱和度中位 15–23%），并在 S0 `LensExtension` 内置 `Cinema / Film / Natural` 胶片光学滤镜 + 透视台法线/AO/深度/线框检查模式；
  - 同步补齐 Hyper3D 余下 3 项交互（空间包围盒占位、草稿↔精雕双档、点部件绑 ECS 动作）。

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
| **R4** | [`ThreeRT`](https://github.com/meshy-dev/ThreeRT)（MIT）9.9 MB 跨端原生 App 出口 + Three.js r188 Meshlet & 硬件 Ray Queries | S6 / S9 | Web 主线验证价值后启动 v2 原生出口（免离线烘焙实时 GI/反射），或由图形专家认领 |
| **R5** | [`mote`](mote.md) 密度场/3DGS 宏观星球插件 + 代码程序化 GPU 实例化植被生态（树叶/草/花/竹林） | S4 / S5 | 高配桌面大尺度开放世界需求与社区共建 |
| **R6** | [`PixRenderer`](https://github.com/Enderfga/PixRenderer)（Apache-2.0）云端 Colab / 本地 GPU 神经渲染出口（Seedance / Gemini 文生图首帧 → 4K 成片 & `Neural Lens`） | S4 / S7 / S9 | 有确定性交互世界与云端/本地 24GB+ CUDA GPU 时接入 |
| **R7** | [`ftlc`](https://github.com/rysana-os/ftlc)（MIT）AI 现场编 C23/C++23 → 毫秒级 `.wasm` 高性能算子 | S0 / S3 | 现有 TS / Rust WASM 行为系统遇到高性能自定义算子瓶颈时接入 |
| **R8** | 真实图片、视频与现实空间 3D 重建适配器（含 [`gary-hometown-3d`](https://github.com/garycaogan/gary-hometown-3d) MIT `video-to-scene/`、可选外部 `MeshGeneratorProvider`：Hyper3D / fal.ai / 开源 Hunyuan3D / TRELLIS） | S2 / S4 / S8 | 通用 World IR 与资产绑定接口稳定后扩展，一次入库永久复用，核心不绑死闭源 |
| **R9** | 独立专业资产商城（CDN / 鉴权 / 创作者分成） | S7 / S8 | 通过 Q1 `AssetStoreProvider` 协议无缝切换，待社区持续产资产后启动 |
| **R10** | 高级空间关系求解（距离/优先级/遮挡/可达性/有限资源转移） | S1 / S2 / S5 | 从具体业务场景提炼通用空间约束与决策原语 |
| **R11** | [`@sparkjsdev/spark`](https://github.com/sparkjsdev/spark)（MIT）3DGS 混合世界插件（`world-splat` + `importer-splat` + S8 `.spz/.sog/.rad` 资产支持） | S4 / S5 / S8 | 原生兼容 Forma 当前 `three 0.187.0` + WebGL2 98%+ 设备；支持手机实扫真实房间或世界模型 `.spz` 与活体 Mesh 同场深度遮挡、透明代理放置面与静止停帧（阶段复盘时可提权提前实施） |
