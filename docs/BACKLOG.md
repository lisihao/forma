# Forma 研发路线图与 Backlog（审计刷新版 V3 · Q0–Q5 / R1–R10）

> **下一阶段最高目标**：让第一个从未参与 Forma 开发的人，使用第二个人创造的物件和世界，构建出一个连 Forma 作者都没有预想过的应用，并让第三个人能够直接使用和继续修改它。
>
> **项目基本铁则**：原型 / Demo 优先，做得好、做得酷、架构开放以吸引开发者共建，严禁过度开发、过度设计与过度测试；真 AI、回环模拟与预制资产严格区分披露。

---

## 一、Forma 六项核心命题（愿景达成看板）

| 核心命题 | 当前状态 |
| :--- | :---: |
| 3D 世界能够承载真实应用并确定性运行 | 🟢 已证明 |
| AI 创造的应用能够脱离模型独立运行 | 🟢 已证明 |
| 用户能够在使用过程中持续修改应用 | 🟢 已证明（Q2 离线 `file://` 146ms 重编译 + 撤销 + 二次分享） |
| 不同物件能够组合出新的应用行为 | 🟢 已证明（Q1 跨世界重绑航标灯 + 茶杯水位触发） |
| 陌生开发者能够低成本创造全新类型的空间应用 | 🟡 入口已铺好（Q2 `llms.txt` + `contribute.md`），待 Q3 / Q5 真人验证 |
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

### 🟢 Q3 · 标杆应用《我的项目之岛》与真 AI 创作闭环（S1 / S2 / S3 / S5 / S7）
- 复用临海山谷：5 只茶杯对应 5 个推进中的项目，完成任务茶壶自动斟满，延期触发远处灯塔亮红灯并点击定位，平行未来对比延期两周方案并合成，导出给朋友换数据独立运行；
- 用真实强模型（DeepSeek / Codex `gpt-6-sol` / ≥ Qwen4-35B）跑通一次完整的陌生需求端到端创作实录，诚实披露真实延迟与 Token；
- **可控 3D 创作交互（吸收 Hyper3D 产品特性，全走 Forma 原生栈）**：排入 Q3.2 / Q4 落地 5 大原生体验——① 一键爆炸拆件（Explode to Parts）；② 局部点选部件精修（Partial Edit，锁定其余部件与规则）；③ 空间包围盒占位控制（Bounding-Box Control）；④ 极速草稿 ↔ 精雕双档（Fast Draft ↔ High Detail）；⑤ 点部件 + 自然语言直接绑定 Micro-ECS 动作。

---

### 🟢 Q4 · 标志性视觉与交互标杆、高颜值角色工坊与 CC0 写实材质（S4 / S5 / S8）
- **Q4.1 高颜值角色三件套全链路（升级为 2.5D + 真 3D 双路径运行时，彻底替换偏僵硬的默认小人）**：
  - 上游姿势词典：[`pbvcity/figurecue-open-library`](https://github.com/pbvcity/figurecue-open-library)（CC BY 4.0，语义标签供 AI Agent 自查）；
  - 中游原画与部件工厂：[`sleepy-zone/sleepy-character-lab`](https://github.com/sleepy-zone/sleepy-character-lab)（统一画风角色卡 + 原子部件库 + 标准正/侧/背四视图与 360° 序列图）；
  - 下游双路径 S0 `ActorExtension` + S8 `kind: "actor"`：**路径 A `actor-turntable`**（2.5D/360° 随环视切角、1 Draw Call、手机 120fps，10 秒快换立绘管家/NPC）；**路径 B `actor-anime-code`**（吸收 [`andrewtdiz/anime-pilot`](https://github.com/andrewtdiz/anime-pilot) MIT 方法论：GLSL 数学大眼秒换瞳色与眨眼 + 赛璐璐双色阴影描边 + 发丝/衣摆轻弹簧 + 程序化步态，精简至 2–3 万面 / < 2.5 MB，改 `World IR` 几行参数即刻变身，并提供「四视图 → 离线造人 Skill → 上架 S8 资产库」创作者路径）。
- **Q4.2 CC0 4K 真实扫描材质包（KTX2）+ WebGL2 `antiRepeat`**：从 [`IanCadle/synth-6k`](https://github.com/IanCadle/synth-6k) 整理的 34 套 CC0-1.0 清单挑 10–15 套极品（人字拼木、大理石、花砖、旧皮革、老粉墙、红砖、青苔石、熔岩等）压 KTX2 上架免费材质包，并在 WebGL2 管线加 4×4 去重复平铺 Shader；
- **Q4.3 VeriStreet `/field/` 级视效·材质·交互标杆（WebGL2 全端兜底 + WebGPU 渐进增强）**：
  - 程序化单叶草海 + 枯茎 + 少量高精度 WebP 野花实例化底座（< 1.5 MB），远景融入 `antiRepeat` 地皮；
  - 交互手感升级：动态踏草压弯（Trample）、1.65 m 人眼高度临界阻尼弹簧漫游、`Walk / Drone` 一键丝滑切换、实时太阳历法与大气雾滑杆、URL 机位分享；
  - S0 `LensExtension` 内置 `Cinema / Film / Natural` 胶片光学滤镜 + 透视台新增法线/AO/深度/线框检查模式（严守 10 MB 轻量与静止停帧铁律）。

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
| **R8** | 真实图片、视频与现实空间 3D 重建适配器（含可选外部 `MeshGeneratorProvider`：Hyper3D / fal.ai / 开源 Hunyuan3D / TRELLIS） | S2 / S4 / S8 | 通用 World IR 与资产绑定接口稳定后扩展，一次入库永久复用，核心不绑死闭源 |
| **R9** | 独立专业资产商城（CDN / 鉴权 / 创作者分成） | S7 / S8 | 通过 Q1 `AssetStoreProvider` 协议无缝切换，待社区持续产资产后启动 |
| **R10** | 高级空间关系求解（距离/优先级/遮挡/可达性/有限资源转移） | S1 / S2 / S5 | 从具体业务场景提炼通用空间约束与决策原语 |
| **R11** | [`@sparkjsdev/spark`](https://github.com/sparkjsdev/spark)（MIT）3DGS 混合世界插件（`world-splat` + `importer-splat` + S8 `.spz/.sog/.rad` 资产支持） | S4 / S5 / S8 | 原生兼容 Forma 当前 `three 0.187.0` + WebGL2 98%+ 设备；支持手机实扫真实房间或世界模型 `.spz` 与活体 Mesh 同场深度遮挡、透明代理放置面与静止停帧（阶段复盘时可提权提前实施） |
