# Forma 研发路线图与 Backlog

> **下一阶段最高目标**：让第一个从未参与 Forma 开发的人，使用第二个人创造的物件和世界，构建出一个连 Forma 作者都没有预想过的应用，并让第三个人能够直接使用和继续修改它。
>
> **项目基本铁则**：原型 / Demo 优先，做得好、做得酷、架构开放以吸引开发者共建，严禁过度开发、过度设计与过度测试；真 AI、回环模拟与预制资产严格区分披露。

## 下一阶段的四周计划

**开发铁则**　所有功能都用 Forma 开发。缺少的能力先补入可复用框架或插件，应用再用同一条路径完成交付。每次用另一个物件或输入复核并分列推理、资产与运行成本。

当前工作场景为[山海谷工作室](habitat/seaside-atelier.md)。[第二周工作记录](habitat/component-programs.md)覆盖授权动作、能力复用、材质与双后端对照。下方保留既往成果，游戏专项已暂停。

**第三周进展**　[参数化装配与断网续建](habitat/parametric-assembly.md)已合入主线。宅邸与音箱使用作者蓝图。[照片造物](habitat/photo-design.md)默认查找已有三维原件，合成邮件摩卡壶与本机图片小亭分别保留 14 和 89 个部件。单图估深仅用于主动选择的浮雕。`npm run accept` 拦截完整物件被替换为浮雕、丢件及离线改作失效。真实邮箱选信、陌生样品的独立部件识别与多视角重建、搭档操作电脑、外部作者和实体手机尚待验证。

[四周开发计划](development-plan.md)按用户体验排期，[五项验收目标](../README.md#五项验收目标)在首页统一跟踪。A–E 表示这轮产品分工，S0–S9 继续标识技术子系统。下方 Q0–Q5 保留历次交付及当时的测量，R1–R11 保留社区课题。

| 阶段 | 本周交付 | 依赖与并行 |
| --- | --- | --- |
| [第一周](development-plan.md#第一周-让物件和部件可寻址) | A1 真实模型生成新能力，A2 接入已授权的世界数据 | 先冻结宿主并保留独立复验题。B1 准备伴侣动作与路径。 |
| [第二周](development-plan.md#第二周-让新能力改变现场) | A3 让计算结果触发授权动作，A4 复用能力与技能 | 沿用第一周的数据接口。B1 完成连续行动，D2 改善角色表现。 |
| [第三周](development-plan.md#第三周-让另一款应用住进家里) | C1 物件应用协议，C2 用户选定的 Gmail 设计委托 | B2 自主生活、B3 可管理的共同记忆，共用双身份和控制权。 |
| [第四周](development-plan.md#第四周-把作品交给另一个家庭) | E1 陌生作者试做，E2 另一家庭接收、改作与再交付 | 在两类实体手机上分别连续操作十分钟，更新演示片。 |

**当前基线**　山海谷工作室已合入主线，包含 [A1 真实模型开发与盲测汇总](development-plan.md#现场开发的证据)、按字段授权、组件动作、参数化装配和库内三维原件复用。Q4E、D1、P1-A 至 D 和 R10 保留。下方按当时的版本记录结果，Apple 本机编程实验和后来的强模型盲测分开统计。

**下一步**　[联合验收](development-plan.md#下一次联合验收)先把可编程的窗嵌入住宅，再连接模型生成的计算程序与受控动作。真实 Gmail、库外建模、搭档连续操作、外部作者和实体手机需各自取证。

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

## 二、已交付里程碑与现场待办（Q0–Q5）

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

### ✅ S8 · NVIDIA SimReady Assets 3,285 项 CC BY 4.0 资产库接入（已合入 `main` · [实测报告](habitat/simready-assets.md)）

- 111.7 KB（gzip 19 KB）紧凑索引覆盖 17 分类 3,285 项公开 OpenUSD 资产（0 字节模型入库）、0.12–0.34 ms 毫秒检索、481 字符 AI 规划分类摘要、`file://` 离线 0 HTTP 请求；
- 支持按需单包下载校验与真实 `usd2gltf` 转 GLB 独立渲染验证（马克杯 4.82 MB USD → 3.00 MB GLB、眼镜 163.48 MB USD → 85.82 MB GLB，881/881 测试全绿）；下一步补齐 World IR 通用 GLB 自动装配。

---

### ✅ Q4 · 绝美数字伴侣与照片级双世界标杆（Q4A / Q4B / Q4C-1 / Q4C-Anime / Q4C-2 均已合入 `main`）

> **核心产品共识**：用户将在 Forma 创造的世界里使用、交互、生活、工作、娱乐，并与自己的数字伴侣朝夕相处。**「10 分绝美容颜」是第一生命线与核心愿景，绝不妥协**；在此之上叠加「懂空间、会指点、能协同解决问题」的活体灵魂，颜值与交互双拉满。

#### ✅ Q4A（已完成并合入 `main` · [实测报告](habitat/companion-q4a.md)）· 数字伴侣空间表演协议、360° 转盘与四角色热切底座（S0 / S4 / S8）
- **核心架构与交互已打穿**：统一 `Actor.perform()` 空间指点/眼神跟随协议（指向误差 ~0.60°）、ARKit 情绪/口型双层解耦、四角色（赛璐璐 3D / 360° 1-DrawCall 转盘 / VRM / 经典 GNM）无损热切试衣间、`World IR` 外观持久化、静止 0 rAF、848/848 测试全绿；
- **重要审美复盘（直面短板）**：纯 TypeScript 手工几何捏出来的赛璐璐 3D 人物仍偏复古漫画感，距离真正照片级惊艳美女差距明显——**已确立铁律：不再靠纯代码手搓“写实美女”，真正 10 分照片级绝美数字伴侣由 Q4C 的 `actor-splat-gnm`（Spark 3DGS + Google GNM）与高清外部实拍/精绘原画角色包承担！**

#### ✅ Q4B（已完成并合入 `main` · [实测报告](habitat/golden-meadow.md)）· 室外黄金草坡 × 踏草压弯 × 无天空盒体积云/风暴闪电（S4 / S5）
- 450,294 片单叶弯曲草 + 8,487 根枯穗 + 2,425 朵野花 + 3 组 CC0 扫描地皮（4×4 `antiRepeat`），黄金主图饱和度中位 17.1%，1080p 微风 16.7 ms 满帧（GPU 7.53 ms），离线包增量仅 893 KB；
- 动态踏草压弯（1.02 m 半径、5.8 s 回弹）、1.65 m 弹簧漫游与 `Walk / Drone` 切换、URL 机位分享、0 B 天空盒程序化体积云 + 项目延期/超支真实触发雷暴闪电、胶片 Lens 与透视台五种渲染检查模式，五种静止场景均 0 rAF / 0 GL 绘制，865/865 测试全绿。

#### ✅ Q4C-1（已完成并合入 `main` `b0bcfde` · [实测报告](habitat/splat-companion.md)）· 伴侣亲手倒茶/开门拉抽屉 × Spark 3DGS 运行时 × IndexedDB 多伴侣库（S0 / S1 / S4 / S5 / S8）
- **① 人物 × 物品耦合互动与手腕修复**：扩展 S8 `anchors` 与 S0 `Actor.perform({ intent: 'manipulate' })`；40 次操作触达最大误差 `0.00524 mm`、握持锚点偏差 `< 0.001 mm`；独立修复林岚提壶/斟茶手腕折角（五条路线握持腕角峰值 `149.28° → 20.55°`，出水峰值 `126.80° → 18.09°`，掌面及五指与壶把最近间隙 `0.21–0.53 mm`）；
- **② Spark 3DGS 运行时与开发/运行彻底分离**：接入 MIT `@sparkjsdev/spark 2.5.0`（懒加载，选择前零请求）及 `plugins/actor-splat-gnm/`，配套 Colab / 本地 CUDA CLI / HTTP Worker 工坊脚本；新增运行态远程直链与 GitHub / Hugging Face 公开仓库扫描器（`SPZ/SOG/PLY/SPLAT/RAD/VRM/GLB`）及 `全景 / 近颜 / 背面` 机位，离线导出第三方外部资源仅保留 URL 引用；独立 AGPL-3.0 `rig2spz` 前端转换工具保持仓外解耦（Forma 主仓 `MITNC-1.0` 零第三方无授权资产、零 AGPL 代码）；
- **③ 光照融合、多伴侣持久库与底座**：新增 `ActorLighting` 环境光匹配与隐形投射阴影代理、`实拍镜头` 曝光反向补偿、`*.splat-rig.json` 命名兼容、浏览器 IndexedDB 多伴侣持久切换库（`forma-companions-v1`）及半身裁切 3DGS 的可切换落地底座（`minY > 0.18 m`）；
- **实测与诚实边界**：源分支 `6a5b981` CI 19/19 通过；合入 `main` 本地 `npm run check`、`npm run build`、7 项插件检查、`sculta-examples --check`、`npm test`（966 通过、0 失败、7 项需 CI 环境变量跳过）、`pages-check`（1440/390 与断网回放）及 Rust `46/46` 全通过，静止 0 rAF / 0 GL 绘制、10 类 WebGL 句柄回基线。遗留边界：工坊烤箱门手腕约 `117.5°` 本次未改；M4 未实跑 CUDA 真人重建；内置 `.spz` 仍为原创抽象自检体。

#### ✅ Q4C-Anime（已完成并合入 `main` `73ea70a` · [集成说明](habitat/anime-pilot-actor.md)）· MIT `anime-pilot` 现代二次元伴侣与三方串行整合
- 引入 MIT [`andrewtdiz/anime-pilot`](https://github.com/andrewtdiz/anime-pilot)（严格排除 `prompt/` 的 11 个原画对象，保留 Andrew DiZenzo MIT 署名）完整替换旧 19k 程序化漫画模型及旧 `kettle.ts` / `kettle-contact.ts`；4 个懒加载文件共 `4,135,269 B`（`pilot.glb` 3.67 MB + 3 张 PNG，未选角色 0 请求），Meshopt 压缩且 Node 22/24 烘焙逐字节一致，手枪配件默认隐藏可切换；
- 新小壶 `mist-teapot@2`（总宽 `239.7 mm`）使平提腕部重力矩估算 `5.25 → 1.17 N·m`（`-77.6%`），五条路线握持腕角峰值 `23.49°`、倾角 `42°`、掌面与五指最近间隙 `0.076–0.959 mm`、15 根指骨参与握持，中途撤销后腕及指骨偏差 `< 0.001°`；
- **串行整合与远端 CI 验收**：`feat/q4c-anime-pilot-main-integration@73ea70a`（[CI #52345553468](https://github.com/lisihao/forma/actions/runs/52345553468) 19/19 通过，耗时 14 分 39 秒）与 Q4C-1 IndexedDB 多伴侣库、3DGS 底座、远程加载、`ActorLighting` / 阴影代理及 S8 SimReady 共存通过；本地与远端 `npm test` **980 通过、0 失败、0 跳过**；59 个静止窗口（≥ 1.1 s）均为 0 rAF / 0 GL 绘制 / 0 新渲染帧，10 类 WebGL 句柄全部回基线；
- **诚实边界**：3DGS 仍为原创抽象自检体（雨景默认机位裁到上沿）；仓库选择器验收使用模拟响应、SimReady 验收未下载外部模型；390×844 为 Chrome 触控模拟；构建含大分包警告，`npm ci` 含 3 项高危依赖告警（本轮未动依赖版本）。

#### ✅ Q4C-2（已完成并合入 `main` `78a42fe` · [实测报告](habitat/co-built-home.md)）· 共建家房间薄闭环 × 双身份契约 × 纪念物规则 × 三轨风格（S0 / S4 / S5 / S8）
> **更新北极星愿景**：「用户和 AI 共建家，自己的化身生活、上网、穿越游戏，数字伴侣就是 AI 本尊，二人共同成长。」

[共建家操作与 Chrome 实拍](habitat/co-built-home.md) · [World IR 示例](../examples/habitat/co-built-home.world.json)。

- **① 确定性交互契约准则（吸收 Day 4 / Day 5 审计结论）**：
  - 「能否拿起物件、是否开电视、是否获得游戏纪念物」仅由可复现的世界状态、动作意图、稳定交互锚点与显式能力定义（如臂长/技能差异）决定，并由运行时提交一次；
  - 角色外观、渲染点数/LOD 与帧率（rAF）仅负责表现结果，不得作为业务状态判据；`4 × 3` 外观×风格确定性测试已通过，不固化 `lin.fgm` 骨骼号、单一手型或 `8 mm` 阈值。
- **② 薄闭环交付（不铺大而全的 OS）**：
  - 新增 `plugins/world-co-built-home/`（`#co-built-home` 窗畔书房、昼/暮/夜多通道光影、窗边挂点 `window_hook`、电视/游戏机入口 `home_console`、全局三轨风格 `anime / cinema / glamour`）与 `plugins/widget-keepsake/`；
  - 最小双身份契约（`userAvatar` 与 `aiCompanion`、控制权交还、`World IR` 与私人存档/衣橱分离，HTML 与蓝图导出均剥离私人数据）；
  - 《星灯渡口》确定性小游戏（16 秒 8 轮，两次游玩均 8/8）→ 奖励 `star-lantern@1` → 复用现有灯具与 World IR 规则完成「挂到窗边、天黑就亮」（预览→采纳→可撤销规则→夜晚亮灯→断网 `file://` 0 HTTP / 0 Token）；附独立 `moon-chime@1` 验证只改 `cartridges[0].reward` 即可替换奖励；
- **③ 实测指标与诚实边界**：
  - [CI #52361446441](https://github.com/lisihao/forma/actions/runs/52361446441) 20/20 步通过（26 分 9 秒），本地与远端 `npm test` **996 通过、0 失败、0 跳过**、14/14 插件、2/2 Sculta 示例、46/46 Rust、10/10 Python、1/1 Matsynth、双尺寸 Pages 检查零 404；
  - Apple M4 / Chrome 159（1440×900）：离线房间 `18,576,623 B`，拖动 CPU p50/p95 `2.500 / 2.900 ms`、GPU 独立计时 `6.494 / 8.477 ms`、帧间隔 `16.666 / 16.666 ms`，5 个静止窗口均为 0 rAF / 0 GL 绘制 / 0 新帧，桌面与窄屏 10/10 WebGL 句柄回基线，5 个断网上下文 0 HTTP / 0 token / 0 报错；
  - **诚实边界**：实拍使用明确标注的本地离线提案器，真实 LLM 仅通过协议夹具与本机回环验证；陌生作者与 390×844 为模拟环境；全景机位下 `glamour` 与 `anime` 影调区分较克制、左侧椅子为简化程序化几何；窗景复用已有 CC0 摄影素材与着色器混合；未引入 4DGS / CUDA / WebGPU。

---

#### ✅ Q4C-2B（已完成并合入 `main` `b6c05c5` · 源 `0de0797` CI 20/20 通过）· B-轻修（书房与写真打磨 + SimReady GLB 运行时装配）
- **阅读椅与写真影调**：左侧阅读椅替换为胡桃木弯扶手 + 渐细斜腿 + 亚麻圆角坐靠垫与滚边（`6,478` 三角形）；`glamour` 新增暖主光 + 玫瑰轮廓光 + 专用 `home-glamour` 镜头调色，与 `anime` 的 RGB 通道平均绝对差由 `5.895 / 7.913 / 7.133` 升至 **`19.203 / 30.795 / 19.158`**（全景 / 近颜 / 背面），`4 × 3` 确定性测试全绿；
- **SimReady GLB 运行时装配**：通过安全本地路由与 IndexedDB 装配本地已核验 `asset://nvidia-simready/<slug>@1` GLB（仓库零模型字节入库）；实测拉取并转换真实 `dishware_mug_a01`（`4,823,060 B` USD 包 → `3,000,928 B` GLB / `11,876` 三角形），含米制尺寸、投接影、点选检视、撤销重做与可见 CC BY 4.0 署名；
- **实测与诚实边界**：源提交 `0de0797` [CI #52421648634](https://github.com/lisihao/forma/actions/runs/52421648634) 20/20 步通过（`npm test` **1,003/1,003，0 failed，0 skipped**，14/14 插件，46/46 Rust，10/10 Python，1/1 Matsynth）；M4 Chrome 装入真实马克杯拖动 CPU p95 `2.800 ms`、GPU p95 `8.539 ms`、帧间隔 `16.666 ms`，7 段静止窗口 0 rAF / 0 GL 绘制 / 0 新帧，10/10 WebGL 句柄回基线，独立离线上下文 0 HTTP / 0 报错（马克杯版离线 HTML `22,586,259 B`）；仅实测 1 只马克杯（未验证全部 3,285 项），椅子对比使用固定特写机位，移动端为触控模拟。

---

### ✅ Q4E（P0 世界主线已完成 · `Q4E-1` / `Q4E-2` / `Q4E-3` / `Q4E-4` 均已合入 `main`）· 开放式 AI 世界交互（S0 / S1 / S2 / S3 / S5 / S8）

> **核心目标**：自然语言输入 → 模型拆为对现有世界的局部查询 → 在场且有能力即执行；缺物件先查个人/公共资产库（含 SimReady）复用装配，再按需 AI 造物；在场但缺能力则先组合现有组件/行为/插件，仍缺走受验证创作或如实说明。用户、伴侣、物件彼此都能交互，解决 AI 开放性与时延、Token 成本、执行不确定性的矛盾。**严禁按演示词逐句写分支。**
>
> **依赖与复用**：直接复用现有 `World IR`、`Asset Hub`、`Workspace`、`Micro-ECS`、`Physics` 与 `modelBill`；先在一间 `#co-built-home` 房内打通，不另起庞大平台。**世界主线继续沿用已合入的 `Anime Pilot`（`anime-code` / `anime` 赛璐璐影调）开发与测试，不等待新数字人模型**。数字人单图生成目标保留，真人写实后置，已收官 4DGS 不重启；不扩大付费、外发或发布权限。

- **① ✅ Q4E-1 · 世界查询与能力注册（已合入 `main` `d514b79` · [技术说明](habitat/world-query.md)）**：
  - 源分支 `31f9288` [CI #52442048034](https://github.com/lisihao/forma/actions/runs/52442048034) 全绿（`npm test` **1,013/1,013，0 failed，0 skipped**，14 插件、2 Sculta、46/46 Rust）；交付 `src/world-query/` 查询内核、`host.affordances` S0 动态能力注册、`entity-sync.ts` 与「实体与查询」抽屉；
  - 10 件可寻址书房实体（含窗边矮柜与动态 `window_keepsake`），单杯查询切片 **`338 B`** vs 完整公开 World IR **`1,590 B`**，茶杯移动后原位置 0 / 新位置 1 且 UUID 不变，支持无复制动态挂载 `lamp_remote` 遥控桌灯，场景绘制调用 `131 → 131`，`12/12` 外观×风格确定性通过，5 个静止窗口 0 rAF / 0 GL 绘制，10/10 WebGL 句柄回基线，2 次断网回放 0 HTTP / 0 Token / 0 报错；
  - 已核对新胡桃木休闲椅坐姿锚点（`reading_chair` `[0.82, 0.685, 1.45]` / `seated` 眼位 `1.36 m`，座垫顶面 `0.475 m`）；诚实边界：移动用预设站位、坐姿为第一人称机位、唱机仅联动唱臂与指示灯。
- **② ✅ Q4E-2 · 局部意图规划与执行（已合入 `main` `baed51c` · [实测报告](habitat/world-planner.md)）**：
  - 源分支 `44eb146` [CI #52454978608](https://github.com/lisihao/forma/actions/runs/52454978608) 通过（`npm test` **1,059/1,059，0 failed，0 skipped**，14/14 插件、46/46 Rust）；交付 `src/world-planner/`、`src/habitat/intent-panel.*` 与「房间指令」抽屉；
  - 局部切片 **`342–583 B`** vs 完整公开 World IR **`1,438–1,589 B`**；原杯 `desk_cup` 移至 `window_shelf` 后重查命中同一实例（UUID 不变，场内始终 1 例）；命中本机 SimReady 缓存真实装入 828 B 合成 GLB 夹具（12 三角形）并撤销恢复基线；原杯动态挂载 `lamp_remote` 遥控关灯，两次撤销/重做完整恢复；
  - 明确区分四类拒绝分支（`ambiguous` / `unreachable` 3.06 m vs 1.60 m / `not_found` / `missing_capability`）；`12/12` 外观×风格一致性通过；合入 `Q5-Hardening` 后实测 `world-planner-check.mjs` 通过（瘦身后 `Intent-Planner` **`14,910,249 B`**、`Intent-Planner-Remix` **`14,909,845 B`**，3 个静止窗口均 0 rAF / 0 GL 绘制 / 0 新帧，10/10 WebGL 句柄回基线，两次 `file://` 断网 0 HTTP / 0 Token / 0 报错）及 `mobile-probe-check.mjs` 窄屏 4 场景 `0/21`、`0/23`、`0/19`、`0/30`；
  - 本机 OpenAI-compat 回环两次 POST 按 `replay` 单独计量（真实 LLM 0 次、0 付费 Token）；诚实边界：仅覆盖共建家、窄屏为触控模拟、创作缺口仅给建议未自动造物、真实在线模型质量未实测。
- **③ ✅ Q4E-3 · 重复行为编译为持久化技能与事件规则（已合入 `main` `57d34fa` · [操作与实测报告](habitat/world-skills.md)）**：
  - 源分支 `14cbdfc` [CI #52465813683](https://github.com/lisihao/forma/actions/runs/52465813683) 2/2 通过（`npm test` **1,078/1,078，0 failed，0 skipped**，Rust 46/46）；交付 `src/world-skills/`、`src/habitat/skills-panel.*`、`src/habitat/home-room.ts` 及 `home_console.config.skills`（v1 紧凑 JSON 408 B，旧存档兼容）；
  - 实测：移杯至窗边矮柜后触发规则与手动技能均命中同一 `desk_cup`（UUID 不变、0 副本）；错误时段、重复时段、停用、删除、撤销、超距（5.31 m）与能力撤销等反例全部拒绝且房间与历史不变；`12/12` 外观×风格逻辑一致；两代离线 HTML（源分支 `14,920,074 B` / `14,919,668 B`；合入 `Q5-Sec` 后主线实测 **`14,899,273 B` / `14,898,867 B`**，差额 0 B）全程 0 HTTP / 0 模型调用 / 0 Token / 0 报错；5 个约 1.1 s 静止窗口 0 rAF / 0 GL 绘制 / 0 新帧，10/10 WebGL 句柄回基线；390×844 四场景 `0/21`、`0/23`、`0/19`、`0/30` 且无遮挡；
  - **诚实边界与时间守卫缺口单列**：已分别实现 `time_changed`（入夜触发）与 `entity_state_changed`（翻书触发）+ 实体 `guards`，但 `guards` 暂仅支持实体选择器、尚不支持房间时段守卫（`time === 'night'`），因此不把「入夜触发」等价于「夜间开书」；该缺口已显式拆出交由 `Q4E-4` 首项任务补齐验收。窄屏为触控模拟，未测实体手机或真实模型。
- **④ ✅ Q4E-4 · 夜间开书时间守卫与 AI 伴侣自主生活闭环（已合入 `main` `bc1af0f` · [图文操作与实测报告](habitat/companion-living.md)）**：
  - 源分支 `ec35481` [CI #52488251139](https://github.com/lisihao/forma/actions/runs/52488251139)（`verify` 25/25、`field` 11/11，`npm test` **1,099/1,099，0 failed，0 skipped**，Rust 46/46，本地 11/11 门禁全通）已解决 `.github/workflows/ci.yml` 单处冲突并 squash-merge 至 `main`（`bc1af0f`）；
  - **Task A 夜读规则补齐房间时段守卫与触发主体分离**（`timeGuard: 'night'`、`trigger.actor` 与 `executor` 分离，`skills` v1 紧凑 374 B 兼容旧档）：保存不即亮；白天/暮色翻书、单独入夜、手动关灯后换影调/换装/移杯/离线重开均不误触发；审计复核反例（伴侣执行技能在夜间开书触发「以后晚上我翻开书」规则）已修复，`trigger.actor`（`userAvatar` / `aiCompanion`）与 `executor` 独立存储校验，自主整理传 `'aiCompanion'`、时钟变更传 `'environment'`、无主语及旧规则省略 `actor` 保持泛匹配，夜间真由用户翻书命中窗边原杯（UUID 不变、0 副本）；
  - **双身份伴侣自主生活闭环**（`src/world-companion/index.ts`）：用户（`1.6 m`）与伴侣（`1.5 m`）独立站位与可达性；单次自主整理（收书/收杯）、点击或口令「等一下/先别收」暂停接管（清空占用保留待办）、渡口指路与交还、回家重查现场自适应续做或跳过，全链路撤销重做与公开隐私剥离；
  - **主线 `D1 + Q4E-4` 合流实测**：`npm run check && npm run build`、62/62 针对性单测、`mobile-probe-check.mjs`（390×844 四场景 `0/22`、`0/23`、`0/19`、`0/30`，共 94 目标 0 过小/0 遮挡）、`world-companion-check.mjs`（合入 `D1` 后离线成品 `Companion-Living` **`14,924,636 B`**、`Companion-Remix` **`14,924,246 B`**；源分支 `14,907,357 B` / `14,906,967 B`，7 段连续 1.102–1.108 s 空闲均 0 rAF / 0 GL / 0 新帧，10/10 WebGL 句柄回基线，离线 0 HTTP / 0 Token / 0 报错，12/12 角色×风格逻辑一致）及 `actor-customize-check.mjs`（`Public-Home` **`16,131,017 B`**、`Public-Remix` **`16,130,617 B`**，试衣间 72 控件 0 小目标/0 遮挡，同色轮廓变化 `21,155 px`，短外套握点 `< 0.001 mm` / 持壶腕角峰值 `23.49°`，8 静止窗口 0 rAF / 0 GL）全部通过；
  - **诚实边界**：离散站位与视线指向（未做连续寻路或物理抓书）；自主整理单次启动处理一件事；文字接管无语音识别；移动端为 Chrome 触控模拟（未测实体手机）；早期一次 SimReady 计数偏差未定位原因，后续复验与最终 CI 均通过。
- **验收与度量铁律**：用可运行场景证明「已有物件不重造且移动后仍能找到、缺失才装配或建造、给已有物件绑定一个意外的新用途、已保存规则断网重开/撤销/反例不误执行」；保留临场未预设指令与外部作者零改内核新组合。严格分开记录 **真实模型 / 离线规则 / 回放**，如实报告调用数、输入/输出 Token、耗时与失败，不把模拟当实测。

---

### ✅ P0 并行线 · 数字人子系统（D1 已合入 `main` `9f6bb14` · [试衣间与多角度实测报告](habitat/actor-customize.md)）
- **交付与验收**：源分支 `feat/d1-digital-human-morph-wardrobe@eafdb28` [CI #52486047853](https://github.com/lisihao/forma/actions/runs/52486047853)（`verify` 24/24、`field` 11/11，`npm test` **1,090/1,090，0 failed，0 skipped**，Rust 46/46，本地 10/10 门禁全通）已解决 `.github/workflows/ci.yml` 单处冲突并 squash-merge 至 `main`（`9f6bb14`）；
  - **5 项限幅连续真塑形**（`plugins/actor-anime-code/morph.ts` + `face.ts` 矢量曲线）：脸颊宽度 `2.334 mm / 6.01 px`、下颌轮廓 `2.680 mm / 7.15 px`、眼形 `7,366 px` 曲线变化、肩宽 `22.874 mm / 24.13 px`、腰身 `10.183 mm / 11.00 px`（不改臂长与 IK 锚点），保留瞳色/发色/挑染；
  - **真实多版型衣物与配饰**（`wardrobe.ts`）：`long-coat`（衣摆 `0.3727 m`）vs `cropped-jacket`（衣摆 `1.0545 m`，上移 **`681.84 mm`**，同色轮廓变化 `21,155–21,156 px`；合入 `main` 实测 `21,157 px`），外加独立 3D 星芒发夹（107 顶 / 156 三角），区别于 `uCoat` 独立调色；
  - **S0 契约、草稿与隐私**：复用 `ActorExtension` / `ActorInstance` / `ActorCue` / `ActorGrip`，新增可选 `customize` / `previewAppearance` / `capabilities`，解耦 `companion-panel.ts` 并提供 `companion-looks.ts` 本机具名造型库（`aiCompanion` 生效、`userAvatar` 预留同构）；草稿预览 0 历史 / 取消还原 / 一次确认单条撤销 / 撤销重做 / 本机重开恢复；内置 VRM 与损坏 GLB 均实测诚实降级（滑杆 `5 → 0 → 5`）并切回恢复；公开导出剥离私人造型，断网 0 HTTP / 0 Token / 0 报错；
  - **同档联验与主线叠加回归**：穿短外套倒茶（握点 `< 0.001 mm`、持壶腕角峰值 `23.49°`、中断清空水流）与《星灯渡口》8/8 往返恢复造型及控制权；合入 `main`（叠加 `Q4E-3`）实测 `npm run check && npm run build`、49/49 针对性单测、`mobile-probe-check.mjs`（390×844 四场景 `0/21`、`0/23`、`0/19`、`0/30` 无遮挡）、`actor-customize-check.mjs`（试衣间 72 控件 0 小目标/0 遮挡、8 个静止窗口 0 rAF / 0 GL / 0 新帧、10/10 句柄回基线、`Public-Home` `16,122,995 B`、角色素材 `+0 B`、标准播放器较 `4383db3` `+26,436 B`）及 `world-skills-check.mjs`（两代离线 HTML `14,916,720 B` / `14,916,314 B`，5 静止窗口 0 rAF / 0 GL）全通过；
  - **诚实边界**：倒茶同档补入茶具并调站位（原书房站位直加曾测得 14.02 mm 偏差）；袖口顶点距腕骨 `30.95 mm`，不保证所有连续姿态无穿插；无草稿时直接输入完整 6 位十六进制色号仍立即提交一次；移动端为 Chrome 触控模拟，未测实体手机或 4DGS（五天隔离预研保持收官不重启训练）。
  - **阶段收口决策（2026-12-29）**：二次元首版能用好用即收口，外观美观升级留待以后专项开发；保持 S0 `ActorExtension.customize` / `previewAppearance` / `capabilities` / `adapterData` 可插拔架构，随时无缝融入未来新数字人方案。

---

### 🟡 P1-D · 房间内非阻塞后台能力开发闭环（宿主能力安装与运行链路已验收并合入 `main` `f7660a0`，Apple 现场开发未通过 · [实施与实测报告](habitat/in-room-capability-dev.md)）
- **A1 / P1-E 强模型可选 + 独立隐藏复验 + 分账（分支 `feat/a1-strong-model-hidden-verify`，待独立出题盲测）**：在 `main@f7660a0` 之上新增 `#cap-dev-provider` / `#cap-dev-model` / `#cap-dev-disclosure`（默认本机 Apple `$0`，主动选择并披露后才调用 `codex` CLI 或已配置强模型 HTTP，`codex` CLI 强制 `--json`/`--ephemeral`/`--ignore-user-config`/`--sandbox read-only`/`--output-schema` 且零静默回退）、双端同步 `hiddenCases`/`independentHoldout`（编写者提示词完全隔离，失败仅返回盲诊断，浏览器 Blob Worker 采纳前复验）、`provenance.accounting` 分账（起草/编程/算例来源 `author_supplied`/`model_drafted`/`model_drafted_edited`/独立隐藏）、围栏 JSON 剥离与 `servedModel` 透传，并修复 `service.ts` `extractInputPositionLabels` 把「只接受」误判为变长的问题。实测：**98/98** 专项单测、`capability-dev-check.mjs`（`leaks: 0`）、`p1d-in-room-dev-check.mjs --ci`（硬编码 `badDraft` 被 2 项 UI 隐藏例拦截并盲修复 `1/2` 通过，离线 `14,994,245 B` `0 HTTP`，静止 `0 rAF / 0 GL`，`390×844` `18/18 ≥ 44 px`）、`mobile-probe-check.mjs`（`0/22`、`0/23`、`0/19`、`0/30`）全绿。单次真实 `codex` CLI Chrome E2E 自测（`TrainingFit`，3 公开 + 3 隐藏，**不计入独立盲测三题**）：`1` 次调用、`0/2` 修复、`23,251 in / 187 out`、`17,248 ms` 模型 / `1.5 ms` 编译 / `74.2 ms` 验算、费用 `null`（服务方计费）、`380 B` Wasm、`independentHoldout 3/3`（`revealedToCoder: false`）、NL 复用 `3`、翻书重算 `2`、离线 `14,994,327 B` `0 HTTP` 未见正向 `2` 与拒绝 `invalid_input`、静止 `0 rAF / 0 GL`、`390×844` `18/18 ≥ 44 px`、`errors: []`。
- **已打通全链路**：在 `#co-built-home`「房间指令」中完成 `missing_capability → 可编辑自然语言简报（含本机模型起草、一键「退回起草前」与同输入冲突校验）→ 授权非阻塞后台开发（取消丢弃迟到结果、目标变更 `stale_target`、失败/需重查徽章保留诊断）→ 浏览器 Blob Worker 复验 → 原物预览/采纳/撤销 → 自然语言直接复用 → 翻书自动重算 → 断网 `file://` 0 HTTP 重算`；支持旧 JSON AST、通用有界 signed-`i32` DSL `forma-calc/1`（含三元 `?:` 与 `loopLocals` 隔离修复）及宿主托管外壳的 `forma-expr/1`（`direct`/`loop`/`pair`，防注入并双存 `run.expr.json` + `run.calc`），Apple 端拆为 3 阶段聚焦调用并精确累计子调用与 token。
- **CI `fixed_replay` 全绿**：85/85 专项单测、`capability-dev-check.mjs`（`leaks: 0`、`lateWrites: 0`）、`p1d-in-room-dev-check.mjs --ci`（`TrainingFit`：`adoptUndoRedo`、`reusedViaNL: 3`、`bookOpenAutoRecompute: 2`、离线 `14,989,321 B` `0 HTTP`、在线/离线静止均 `0 rAF / 0 GL / 0 frames`、`390×844` `16/16 ≥ 44 px`、`errors: []`）。
- **独立冻结复核裁定与诚实边界（`2d37c86` / `e776437`）**：`9ca7789a` 裁定宿主准予按「能力安装与运行链路已验收」收口，Apple 端到端现场开发未通过；**P1-D 不得称产品内真模型现场编程已通**；停止 Apple 新一轮语法/格式试错，不下载权重、不付费、不再调用 Codex/外部模型、不将开封盲题写成专用分支、不扩大合并/上线/派单。`2d37c86` 独立审计中，Apple 盲题起草 `858/215 tok` 改错边数并误判 `[10,20,0] -> 147`，人工核正后 3 次（`4,142/483 tok`、`11.525 s`、`$0`）均返回 `73` 非 `187`，全部拒装且房间未误写（`entries: []`）；复用已留存首稿走 `human_supplied`（未发新请求）编译出 `318 B` 零导入 Wasm，通过 `2/2` 公开与 `8/8` 留题、预览/采纳/撤销/重做、NL `187`、断网翻书 `387`、`0 HTTP`（`14,989,099 B`）。`e776437`（在裁定抵达前已推送，随后即刻停止迭代）中，`TaskA-PackTotal` 3/4 通过（隔离 probe `5.3 s` / `3/3` 未见全过；Chrome `--apple` 含起草与退回、NL `25`、`book-open` `51`、离线 `14,989,099 B` `0 HTTP`），但 `DirectQuota`/`ThresholdCount`/`TrainingFit`/`BoundedSum` `0/4` 失败。后续待单独授权的方向：明确显示来源、仅用户主动选择条件下接入强模型编程，Apple 负责可编辑草稿，已安装能力继续本地离线运行。

### ✅ P1-B · 通用能力发现、动态 Wasm 装载、绑定与存档（源 `abce11c` · [实施文档与实拍](habitat/capability-compute.md)）
- **交付与验收**：源分支 `feat/p1b-general-capability-discovery-install@abce11c` [CI #52546165412](https://github.com/lisihao/forma/actions/runs/52546165412) `verify` + `field` 全绿；已合入 `main`（`7bebe34`）；
  - **版本化共享契约与只读投影**（`src/world-capabilities/{package-contract,package-schema,registry,verification}.ts`）：导出 `forma.capability-package/1`、`forma.capability-verification/1`（`world-capabilities/2`）与 `forma.world-projection/1` 及纯函数 `buildWorldProjection()`（剥离所有私有字段与私有输入行）；
  - **突破 2 项硬编码**：支持内置 + 最多 16 项经宿主独立 Worker 复验的动态 `wasm-base64` 能力包（`run(i32, i32, i32) -> i32` 二进制类型校验、SHA-256、零导入、1 页不可增长内存、正向与反例必过）；向后兼容旧 `habitat/1`、`skills v1` 和 `P1-A` 存档；
  - **修复自然语言发现 bug**：已装能力按声明的 `verbs` / `applicability` 投影进 `roomRegistry()`；未装时「用这本书帮我排程」如实报 `missing_capability`，装好后直接命中原绑定运行，零重复安装；
  - **冻结宿主第 3 程序实证**：测试内第 3 程序（ID 不出现在 `src/`/`plugins/`）经正式 UI 安装、三项共存、换输入、独立卸载、撤销/重做、两代离线 HTML（`14,960,380 B` / `14,959,982 B`，0 HTTP / 0 Token）、静止 0 rAF / 0 GL 与 390×844 `>= 44 px` 通过。诚实边界：第 3 程序来源为 `local_rule` 夹具，待外部盲题复核。

### ✅ P1-C · 本地 Coding Agent 能力开发服务与独立验算（源 `356aaef` · [实施文档](habitat/capability-dev.md)）
- **交付与验收**：源分支 `feat/p1c-local-capability-dev-service@356aaef` [CI #52545273444](https://github.com/lisihao/forma/actions/runs/52545273444) `verify` + `field` 全绿；已合入 `main`（`484de11`）并接入 `vite.config.ts` 仅开发期回环中间件与 `.github/workflows/ci.yml`；
  - **零外置二进制编译器与隔离验算**（`tools/capability-dev/`）：纯 TS 编译可读文本 → ABI-1 `wasm32`，经真实 `plugins/compute-wasm-local/worker.ts` 独立验算正向与反例，`maxRepairs <= 2`，严格区分 `real_model` / `human_supplied` / `fixed_replay` / `local_rule`；
  - **后台异步不锁房间与过期防护**：`service.ts` + HTTP `/api/capability-dev/jobs` + CLI + `src/habitat/capability-dev-client.ts`（`evaluateCandidateAdoption`）；实测 `capped-total`（166 B）初稿失败经 1/2 次修复通过，不可修候选在 2 次后干净停止报缺口，移无关物件 `desk_cup` 可采纳，取消零迟到写入，目标删除/换代拒绝为 `stale_target`，8 类隐私投影拒入/0 泄漏；
  - **主线联验**：新增 `tests/capability-pipeline-integration.test.ts`（`P1-B` + `P1-C` + `R10` 共 **96/96** 单测通过、`46/46` Rust、`pages-check` 通过），打通 `buildWorldProjection → L2 fixed_replay → L1 installCapabilityPackage → runCapability → NL「用这本书帮我合计」→ removeCapability`。诚实边界：本轮 `real_model` 未付费调用，在线模型质量待证；下一步合流 `P1-B`/`P1-C` 重复契约 schema 为单一真源。

### ✅ P1-A · 能力四段式存档与受信任 S0 局部 Wasm 计算适配器（源 `4e856d1` · [实施文档与实拍](habitat/capability-compute.md)）
- **交付与验收**：源分支 `feat/p1-capability-archive-wasm-compute@4e856d1` [CI #52513885287](https://github.com/lisihao/forma/actions/runs/52513885287) `verify` + `field` 全绿（`npm test` **1,138/1,138，0 失败、0 跳过**，**15/15** 插件自检）；合入后在 `.github/workflows/ci.yml` 补接 `solvers/build.mjs` 与 `world-capabilities-check.mjs --ci`；
  - **四段式存档与隐私隔离**（`src/world-capabilities/`）：拆清 `definition`（固定 `id` / `version` / SHA-256 / 预算 / 公开样例）、`binding`（含 `targetGeneration` 防同名重建静默重绑）、`instanceState`（原子提交/撤销，公开分享剥离或复位）、`evidence`（测试版本 / 反例 / 实测限制）；兼容不含能力字段的旧 `habitat/1` 与 `skills.version = 1`；私有行与原始向量不进实体状态、默认规划切片或公开 World IR / HTML；
  - **受信任 S0 局部 Wasm 隔离 Worker**（`plugins/compute-wasm-local/`）：`host.compute` 注册与 `plugins.compute.run('wasm-local', ...)` 调用，浏览器 Blob Web Worker / Node `worker_threads` 内实例化前强制校验 SHA-256、零导入、固定 1 页（65,536 B）不可增长内存与预算上限；严格区分 `ok` / `infeasible` / `invalid_input` / `missing_data` / `timeout`；采用确定性无依赖源码编码器生成两个真实 `wasm32` 模块（`scheduler.wasm` `980 B`：8 卡=`5`、6 卡=`7`、1 卡=`infeasible`、256/256 随机穷举对照一致、自定义本地离线重算=`274`；`shelf-fit.wasm` `921 B`：成本=`10` 与全占无解反例）；另附真实死循环 Wasm 超时终止及冻结后第 3 个外部扩展算法单测夹具；
  - **浏览器实测与诚实边界**：非默认态共建家（书开、灯灭）下共存、分叉、独立卸载/撤销、插件停用休眠与断网重算通过；两代离线 HTML `Capability-Home.html`（**`14,945,010 B`**）与 `Capability-Remix.html`（**`14,944,612 B`**）均 0 HTTP / 0 Token / 0 报错；静止 1,103–1,104 ms 均 0 rAF / 0 GL / 0 新帧，10/10 WebGL 句柄回基线；390×844 触控模拟最小 44×44 px、零横向溢出；诚实边界：第 3 算法为仓内单测夹具，未做外部真人盲测、实体手机、付费推理或现场代码生成。

---

### Q5 · 五幕实录与现场验收（S6 / S7）

实录、试做工具和见证校验均已合入。待采集实体 iPhone、Android 与首次作者真人接力记录，按[第四周验收要求](development-plan.md#怎样验收)汇总。

- **`✅ Q5-Film`（5 幕正式版 · 源 `45bf086` · [录制文档与 21 张实拍](habitat/launch-film.md)）**：[CI #52509258830](https://github.com/lisihao/forma/actions/runs/52509258830) `verify` + `field` 全绿（`npm test` **1,116/1,116，0 失败、0 跳过**，分镜测试 9/9）；激活第 5 幕 `act-q4e`（24 s / 1,440 帧：D1 捏人与长→短外套同色轮廓变化 **28,873 px**、自主整理与伸手暂停接管、原杯移至窗边保持 Three.js 引用一致、0 Token 离线教授夜读规则、`userAvatar` 翻书触发 `aiCompanion` 用窗边原杯点亮桌灯 `0 → 2.78`）并重平衡前 4 幕（12 / 14 / 11 / 29 s），总计 **5 幕 31 镜头、精确 `90.000 s` / `5,400` 帧 / `1920×1080` @ `60 fps` H.264（`176.73 MiB`）**；另含 360 帧线框横滑轨共实收 **5,760 张 Chrome 截图（`dropped: 0`，均速 `21.43 fps`）**；诚实边界：虚拟时钟采集、连续相同截图 1,099 张、抽屉/L2 旋钮/夜航 2 倍速、无伴侣步行动画、0 配音/BGM、0 LLM 调用、未测实体手机或显示器实时掉帧率。
- **`✅ Q5-Prep`（已合入 `main` `adfb013` · 源 `b6cd7b5` CI `#52439349918` 两项作业通过）**：`npm test` **1,006/1,006，0 failed，0 skipped**；交付 `/mobile-probe.html` + `--lan` HTTPS/二维码真机探针（[q5-readiness.md](habitat/q5-readiness.md)）、零改内核三任务陌生作者上手包（[stranger-author-kit.md](stranger-author-kit.md) · [q5-field-trials.md](q5-field-trials.md) · `tools/author-kit.mjs`）、`tools/bundle-report.mjs` 0 字节差额拆解（`18,576,623 B` 中 `pilot.glb` + VRM + 转台图集无损 gzip 试压可减 **`3,045,128 B` / `16.39%`**），及 3 项 `npm audit` 高危告警只读定位（生产依赖链 `linkedom@0.18.15 → htmlparser2@10.1.0 → domutils@3.2.2`，未改锁文件）；诚实边界：实体 iOS/Android 与陌生作者真人试做均待开展，窄屏 4 场景仍存在 `< 44 CSS px` 控件（`12/19`、`11/23`、`5/19`、`11/30`）。
- **`✅ Q5-Hardening`（已合入 `main` `577fe10` · 源 `4f75d22` CI `#52447296573` 2/2 通过）**：`npm test` **1,030/1,030，0 failed，0 skipped**；离线包无损选择性 gzip 瘦身 `18,585,155 B → 14,869,478 B`（**`-3,715,677 B` / `-19.99%`**，`0 B` 核算差额，26/44 资源 gzip 压缩，向后兼容旧包，5 个断网 `file://` 上下文 0 HTTP / 0 Token / 0 报错）；修复 4 场景 390×844 窄屏 `< 44 CSS px` 触控热区（源分支 `0/19`、`0/23`、`0/19`、`0/30`；合入 `Q4E-1` 后补齐 `world-query-panel.css` `min-width: 44px`，实测复核 `0/20`、`0/23`、`0/19`、`0/30` 且无遮挡，`author-kit.mjs verify all` 离线 0 HTTP 通过）；诚实边界：尚未经过实体 iOS/Android 真机验证。
- **`✅ Q5-Sec`（已合入 `main` `19874bc` · 源 `0e99e51` CI `#52455656127` 两项作业全绿 · [审计与包体报告](habitat/q5-readiness.md#q5-sec-家具解析依赖与审计)）**：`npm audit --omit=dev` 与 `npm audit` 均降为 **`0` 漏洞（退出码 0）**；彻底移除 `linkedom`（含全仓第 7 处 `widget-focus-dial` 自测，测试改用仅开发环境 `happy-dom@21.0.4` 保留 207 处断言），生产运行时迁移至 `htmlparser2@^12.0.0` + `css-select@^7.0.0` + `domutils@^4.1.2`；`furniture-source-*.js` 从 `358.21 kB → 127.56 kB`（**`−64.39%`**，gzip `108.44 kB → 56.54 kB` / **`−47.86%`**）；刷新 `public/NOTICES.txt` 与 `tools/asset-notices.txt`；Node / Chrome / Web Worker 7 组提取一致，15,000 层嵌套与 40,000 同级链接限时通过无栈溢出；源分支 `npm test` **1,055/1,055（0 失败、0 跳过）** 及 Rust 46/46 通过；合入后本地 `npm ci` + 双审计 0 漏洞 + 构建 + 74/74 相关测试通过。
- **`✅ Q5-Field`（源 `863eb3d` [CI #52509162797](https://github.com/lisihao/forma/actions/runs/52509162797) `verify` + `field` 全绿 · `npm test` **1,126/1,126，0 失败、0 跳过**）**：新增零改内核陌生作者任务 4「合书熄灯」（`examples/author-kit/last-page.skills.json` 便携 `skills` v1 规则），真实 Chrome 断网验证白天、错误主体（伴侣自主合书）、停用三类反例及夜晚正向触发、撤销、离线改为暮色与第二代重开（两代 HTML **`14,924,880 B` / `14,924,482 B`**，均 0 HTTP / 0 Token / 0 报错）；交付 `tools/q5-field-check.mjs` 现场回执校验器（严格校验 schema、UA/平台/手动触控、拒绝模拟与自动化冒充，按匿名编号去重统计）；**诚实未测边界**：实体 iOS Safari、实体 Android Chrome 及陌生作者真人试做（0 人）均仍为 `pending`（校验器如实返回退出码 1），且当前探针固定导出 `physicalDeviceVerified: false`，需可信设备核验来源。
- **`✅ Q5-Home`（源 `c193e3b` · [架构总览](architecture.md) · [现场记录表](q5-field-trials.md)）**：交付 `tools/q5-field-check.mjs` `forma.field-witness/1` SHA-256 绑定见证校验流程（绑定原件与见证摘要、保持原始 `physicalDeviceVerified: false` 不篡改、拒绝单字节篡改/伪造/重复/模拟回执，如实保留未采集设备与真人试做为 `pending` 并返回退出码 `1`，`18/18` 单测通过）；刷新 GitHub 首页 [README.md](../README.md)、[docs/architecture.md](architecture.md)、GitHub 可读 `docs/visuals/unified-architecture.svg` 与 `index.html`。诚实边界：SHA-256 见证不等同密码学硬件证明（hardware attestation）；实体 iOS Safari、Android Chrome 及陌生作者真人试做仍为 `pending`。
- **`✅ 《把昨晚赢的星灯藏起来》`（源 `328968c` · [玩法与实测报告](habitat/star-lantern-hide-seek.md)）**：在 R10 之上落地单身份 `window_keepsake` 藏找薄闭环（`hideSeekPanel`、`src/world-spatial/hide-seek.ts`、`plugins/widget-keepsake` 移动同一 Three.js 组与直点拾取、`window-night` 夜灯规则完整保留），支持「坐着看不见、三步内能找到、不重复上次位置」、离散站点走动与实时 `x/9` 遮挡读数、第 2 轮避重、3D 星灯直点拾取、`≤ 1 步` `infeasible` 与最小放宽 `maxSteps: 2`、移走 `desk_book` 实时重算使 `desk_book_slot` 加入候选、断网 `file://` 两代回放/二创（`14,968,552 B` / `14,968,492 B`，`0 HTTP / 0 Token / 0 报错`）、桌面与离线静止均 `0 rAF / 0 GL / 0 新帧`、`390×844` 触控模拟 `6/6` ≥ 44 px / 0 遮挡；同步修复 `tools/world-companion-check.mjs` 在 SwiftShader 下的 3-IPC 暂停竞态并接入 `.github/workflows/ci.yml`。诚实边界：默认离线可玩成品通过 World IR 改造挂载 `star-lantern@1` 公开样例（不伪造私人记忆，真实渡口赢灯路径保留）；「步」按房间离散站点段数口径计算；本地确定性解析 + R10 求解（0 付费 LLM 调用）；`VertexArray` 句柄差 `+1`（编辑后缓存）；窄屏为桌面 Chrome 触控模拟。
- **现场待办**　至少三位不同的陌生作者试做，至少一项作品由另一人接手改造。实体 iPhone 和 Android 每台各留一段十分钟记录。现有校验器通过也要逐项核实人数、时长和实际交付物。
- **演示片更新**　保留上面的五幕实录作为基线。新片跟随同一位伴侣从家进入应用、根据现场反例修改玩法、带回原房间并转交朋友。先取得可复现的交互证据，再剪辑。
- **4DGS 5 天隔离预研收官裁定（不自动续期、主线独立推进）**：已知拓扑驱动 + 官方 5 流 ZSTD SPZ v4（Spark 2.5 原生 WASM 解码）+ `F4R1` 裁定 **GO**（主仓既有 `inspectSpz` 仍仅接受 gzip v1–3）；桌面离线运行/画质与确定性代理道具交互裁定 **CONDITIONAL GO**（近景仍有彩噪/白边，手机真机/独立 GPU 计时/随机背景去白边与 `deepmint` 级照片画质未证）；单图未知拓扑真人重建裁定 **UNPROVEN / NO-GO**。当前不用这版高斯人物作 Q5 首发主角，Q4C-2 / Q5 保持独立推进。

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
| **R9** | 独立专业资产商城（CDN / 鉴权 / 创作者分成 / `distribution: "licensed-stream"` 付费场景与伴侣防离线随包外泄边界） | S7 / S8 | 通过 Q1 `AssetStoreProvider` 协议无缝切换；免费资产可打包离线传播，付费世界/伴侣在线鉴权流式分发以保护创作者收益 |
| **R10** | 高级空间关系求解（遮挡/可达/占用/候选放置） | S1 / S2 / S5 | 🟢 首版内核与《把昨晚赢的星灯藏起来》薄闭环均已合入 `main`（`b1420bc` + `328968c` · [spatial-query.md](habitat/spatial-query.md) · [star-lantern-hide-seek.md](habitat/star-lantern-hide-seek.md)）：真实 3D 射线×旋转盒 9 点遮挡、`graph-hops` 三步口径+米数、实时占用、第 2 轮避重与最小放宽建议 |
| **R11** | [`@sparkjsdev/spark`](https://github.com/sparkjsdev/spark)（MIT）3DGS 混合世界插件（`actor-splat-gnm` 已合入 Q4C-1；`world-splat` + `importer-splat` + `world-depth-parallax` 按需后置） | S4 / S5 / S8 | 伴侣运行时已于 `b0bcfde` 落地（兼容 `three 0.187.0` + WebGL 2、懒加载、远程链接只存引用）；4DGS 5 天隔离预研已收官（已知拓扑 SPZ v4 + `F4R1` GO，桌面离线/代理交互 CONDITIONAL GO，单图重建 UNPROVEN/NO-GO），主线不锁版 |
