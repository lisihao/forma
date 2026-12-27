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
| 用户能够在使用过程中持续修改应用 | 🟡 已部分证明 |
| 不同物件能够组合出新的应用行为 | 🟢 已证明（Q1 跨世界重绑航标灯 + 茶杯水位触发） |
| 陌生开发者能够低成本创造全新类型的空间应用 | 🔴 待 Q2 / Q3 证明 |
| 社区能够通过复用彼此的作品持续创造新软件 | 🟡 Q1 资产库与重绑已就绪，待 Q2 再创作与共建闭环 |

---

## 二、近期执行队列（Q0–Q5）

### ✅ Q0 · Micro-ECS 与临海山谷收口（已完成并合入 `main` `e7e0b6f`）
- 323 行独立纯 TypeScript `Forma Micro-ECS`（组件、系统、查询、脏追踪、快照与撤销）、茶壶依次倒满五杯、S0 `scale: 'world'` 临海山谷插件、自由漫游/鸟瞰/俯冲入席与离线单文件 0 HTTP 回放均已合入 `main` 并触发 Pages 部署。

---

### ✅ Q1 · 世界行为贯通 + Forma 活体资产库（已完成并合入 `main`）
- 放开 `World IR` 规则与 `laws` 指标引用 ECS 实体状态（`cup5_level >= 1`）与 Widget 状态（`focus_minutes`）；
- 落地 `AssetStoreProvider` 协议（默认 GitHub 13 项公共库 + 浏览器本地注册库 + 可无缝切换独立专业商城的 `httpStore()`）与 `kind: "asset"`（25 行极简 `island-beacon.world.json`）；
- 打穿「咖啡馆航标灯装进临海山谷茶席 → 重绑第 5 杯满自动亮灯 → 撤销灭灯 → 本地注册导出资产包 → 断网离线 HTML 续倒亮灯」全链路（790/790 测试全绿，见 [asset-hub.md](habitat/asset-hub.md)）。

---

### 🔥 Q2 · 创作者体验、分享再创作与 AI 共建入口（S2 / S3 / S6 / S7 · 当前开工）
- **首页叙事刷新**：将主标题从“把账单搬上书桌”升级为 **「Forma · 把你的想法，变成一个可以运行的世界」**（`Play · 玩一玩` / `Create · 创造` / `Build · 共建` 三入口）；
- **世界复制与再创作**：离线导出 HTML 支持内嵌可查看、可复制、可二次修改的 `World IR` 源蓝图（分享时可选剥离个人账目数据，复用既有几何零 Token 改数据与规则）；
- **AI Agent 共建入口**：上线 **`public/llms.txt`**（借鉴 True Scale Earth，面向非排除主体的 Codex / Gemini / DeepSeek / Qwen 等 Agent），提供机器可读的能力说明与 10 分钟首次贡献任务清单。

---

### 🟢 Q3 · 标杆应用《我的项目之岛》与真 AI 创作闭环（S1 / S2 / S3 / S5 / S7）
- 复用临海山谷：5 只茶杯对应 5 个推进中的项目，完成任务茶壶自动斟满，延期触发远处灯塔亮红灯并点击定位，平行未来对比延期两周方案并合成，导出给朋友换数据独立运行；
- 用真实强模型（DeepSeek / Codex `gpt-6-sol` / ≥ Qwen4-35B）跑通一次完整的陌生需求端到端创作实录，诚实披露真实延迟与 Token。

---

### 🟢 Q4 · 高颜值角色、写实 CC0 材质与标志性视觉标杆（S4 / S8）
- **Q4.1 高颜值角色工坊封装**：外部封装 [`sleepy-zone/sleepy-character-lab`](https://github.com/sleepy-zone/sleepy-character-lab) + [`pbvcity/figurecue-open-library`](https://github.com/pbvcity/figurecue-open-library)（CC BY 4.0）为 S0 `actor-turntable` 2.5D/360° 高颜值转盘角色插件（1 Draw Call、随环视切角度）与精美免费 VRM 上架资产库，替换偏僵硬的默认小人；
- **Q4.2 CC0 4K 真实扫描材质包（KTX2）+ WebGL2 `antiRepeat`**：从 [`IanCadle/synth-6k`](https://github.com/IanCadle/synth-6k) 整理的 34 套 CC0-1.0 清单挑 10–15 套极品（人字拼木、大理石、花砖、旧皮革、老粉墙、红砖、青苔石、熔岩等）压 KTX2 上架免费材质包，并在 WebGL2 管线加 4×4 去重复平铺 Shader；
- **Q4.3 标志性视觉标杆世界**：打磨一座让人过目难忘的代表世界（如江南故居或临海山谷精修版）。

---

### 🟢 Q5 · 终极 90 秒发布会成片 + 实体手机与真人共建验证（S6 / S7）
- **定位金句**：「同样用 AI 代码造景 + 程序化自然元素，传统 Blender/UE5 流程只出一段死视频，Forma 产出的是可走进去漫游、倒水、改规则、10 MB 离线永生的活体 3D 应用。」
- 联合开源技能 [`Leonxlnx/cinetic`](https://github.com/Leonxlnx/cinetic)（**Cinetic 3.1 · MIT**，`cinetic-studio`）+ AI 自动挑出片机位 + 实拍画面↔线框网格滑块对比，制作 1080p60 发布会成片；
- 补齐实体 iOS Safari / Android Chrome 真机核验，并邀请 3–4 位陌生开发者/创作者完成首次创作与反馈记录。

---

## 三、远期探索与社区悬赏 Backlog（R1–R10）

| 编号 | 技术方向与参考项目 | 对应目标 | 启动条件 / 说明 |
| :-: | :-- | :-: | :-- |
| **R1** | [`OpenCities`](https://github.com/william-wei-zhu/opencities)（MIT + ODbL）全球真实城市联邦资产源（≤10 MB/城、手机 2 秒开、MCP） | S5 / S8 | Q1 `AssetStoreProvider` 与跨世界重绑跑稳后接入（保留 ODbL 署名） |
| **R2** | `Sculta +` [`Physika`](https://github.com/voyager-so/physika)（MIT/Apache-2.0，外部 `uvx`）编译期刚体/破碎动画 `.glb` | S3 / S5 / S8 | 出现明确物理破坏/堆叠动效需求时按需接入，运行期 0 物理算力 |
| **R3** | [`synth-6k`](https://github.com/IanCadle/synth-6k)（MIT）`.s6k` 神经材质 WebGPU 插件（50+ 现成预设、用户上传与开发者训练上架） | S4 / S8 | WebGPU 路径与 Apple Silicon / 移动端兼容成熟后接入 |
| **R4** | [`ThreeRT`](https://github.com/meshy-dev/ThreeRT)（MIT）9.9 MB 跨端原生 App 出口 + Three.js r188 Meshlet & 硬件 Ray Queries | S6 / S9 | Web 主线验证价值后启动 v2 原生出口（免离线烘焙实时 GI/反射），或由图形专家认领 |
| **R5** | [`mote`](mote.md) 密度场/3DGS 宏观星球插件 + 代码程序化 GPU 实例化植被生态（树叶/草/花/竹林） | S4 / S5 | 高配桌面大尺度开放世界需求与社区共建 |
| **R6** | [`PixRenderer`](https://github.com/Enderfga/PixRenderer)（Apache-2.0）云端 Colab / 本地 GPU 神经渲染出口（Seedance / Gemini 文生图首帧 → 4K 成片 & `Neural Lens`） | S4 / S7 / S9 | 有确定性交互世界与云端/本地 24GB+ CUDA GPU 时接入 |
| **R7** | [`ftlc`](https://github.com/rysana-os/ftlc)（MIT）AI 现场编 C23/C++23 → 毫秒级 `.wasm` 高性能算子 | S0 / S3 | 现有 TS / Rust WASM 行为系统遇到高性能自定义算子瓶颈时接入 |
| **R8** | 真实图片、视频与现实空间 3D 重建适配器 | S2 / S4 / S8 | 通用 World IR 与资产绑定接口稳定后扩展 |
| **R9** | 独立专业资产商城（CDN / 鉴权 / 创作者分成） | S7 / S8 | 通过 Q1 `AssetStoreProvider` 协议无缝切换，待社区持续产资产后启动 |
| **R10** | 高级空间关系求解（距离/优先级/遮挡/可达性/有限资源转移） | S1 / S2 / S5 | 从具体业务场景提炼通用空间约束与决策原语 |
