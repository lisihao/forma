# Forma · 赋形

> **让意图成形，让世界可用。**  
> *Give intent form. Make the world interactive.*
>
> **Web 1.0 was pages. Web 2.0 was apps. Forma is worlds you actually live in.**  
> *Built by AI once. Verifiable forever. Zero tokens to live in.*

[![Live Demo](https://img.shields.io/badge/Live_Demo-GitHub_Pages-0f766e.svg)](https://lisihao.github.io/forma/)
[![CI](https://github.com/lisihao/forma/actions/workflows/ci.yml/badge.svg)](https://github.com/lisihao/forma/actions/workflows/ci.yml)
[![License: MITNC-1.0 (No Anthropic/Claude)](https://img.shields.io/badge/License-MITNC--1.0_No_Anthropic%2FClaude-c0392b.svg)](LICENSE)
[![Node >= 22.14](https://img.shields.io/badge/Node-%3E%3D22.14-3c873a.svg)](package.json)

[在线试玩](https://lisihao.github.io/forma/) · [核心愿景](#为什么需要-forma) · [AI 原生铁三角](#sculta--matsynth--formaai-原生造物铁三角) · [40 行声明开发](#40-行声明一张任意表格造出实拍级-3d-应用) · [开放插件架构](#技术架构与-s0-开放插件体系) · [实测进展](#当前实测进展与边界) · [路线图](#路线图与-backlog) · [快速上手](#3-分钟上手) · [加入共建](#加入共建)

### 立即体验（零安装 · 浏览器/手机直达）

- **在线试玩站**：[首页](https://lisihao.github.io/forma/) · [活体 3D 空间](https://lisihao.github.io/forma/habitat.html) · [Sculta 造物台](https://lisihao.github.io/forma/habitat.html#forge) · [90 秒互动剧场](https://lisihao.github.io/forma/habitat.html#tour) · [截图与表格赋形](https://lisihao.github.io/forma/habitat.html#shape) · [开放插件热开关](https://lisihao.github.io/forma/habitat.html#plugins)
- **把下面一句话贴给你的 AI Agent（Codex / Claude / Gemini / DSH），自动配齐本机满血造物台**（[中英装配手册](docs/agent-setup.md) · [能力清单](forma.capabilities.json)）：

> 请读取 https://github.com/lisihao/forma 的 `forma.capabilities.json` 和 `docs/agent-setup.md`，装配本机造物台；缺少依赖时执行 `npm ci`，运行 `node tools/habitat.mjs capabilities --json`，缺少 Sculta 0.5.1 时用 `node tools/habitat.mjs install sculta` 核验 SHA-256 并安装到用户目录，复验后启动 `npm run dev` 打开 `/habitat.html#forge`，修改 `knob_r` 并编译四视图，等我确认后再放上桌。

![本机原生 Sculta 0.5.1 在 20.7 ms 内编译 14 部件水密黄铜摩卡壶，叠加 Matsynth 88.5 KB 程序 PBR 材质与四视图自检，零刷新热替换进实拍 3D 桌面](docs/habitat/sculta/sculta-pipe-live.webp)

---

## 临海山谷与茶席 · S5

[![从海湾上空俯瞰木桌、灯塔与亭台](docs/habitat/ecs-world/coastal-valley.webp)](docs/habitat/ecs-world.md)

在 `/habitat.html#world` 选 **茶席倒水**，从鸟瞰点露台落桌，点壶依次斟满五杯。换到漫游，沿栈道走到灯塔前。试试把[蓝图](examples/habitat/tea-ceremony.world.json)里的目标改成花盆。见 [Micro-ECS 接口、游戏操作和断网实拍](docs/habitat/ecs-world.md)。

## 一句话建世界 · World IR

> 建一间深夜海边咖啡馆，原料支出达到 800 元就点亮航标灯，灵感卡积到两张时让黄铜手冲壶升起倾斜。

[![潮汐咖啡馆，手冲壶、预算航标灯和专注表盘](docs/habitat/world-ir/night.webp)](docs/habitat/world-ir.md)

本机运行 `npm run dev`，打开 `/habitat.html#world`。选择[模型提供方](docs/ai-providers.md)，或点「直接编译示例」用本机 Sculta 从蓝图造出两件水密物件，再装上专注表盘。点秤上的海盐，看灯罩熄灭。可以继续追问，也可以手改 JSON，零 Token 重编译整座空间。[蓝图、实拍与离线验收](docs/habitat/world-ir.md)使用回环模拟模型响应，几何、材质和浏览器交互均为实测。

## AI 造物与持续雕琢 · S2 × S3

打开 `/habitat.html` 的个人月度账本，在「透视台 → 造物」选 **回放 Apple 实录**。核对线轴的四视图、材质、多点算例和修复账单，点「确认放上桌」。点线轴可旋转，办完最后一项待办会亮暖光。撤销后灯灭。导出的单文件 HTML 断网也能继续用。

要现场创作，按[装配手册](docs/agent-setup.md)准备 Sculta 0.5.1，运行 `npm run dev`，选择 OpenAI 兼容端点，推荐 Qwen4-35B 及以上。在预览或已放置的作品上选「继续雕琢」，试试「换成木座，只让灯芯亮，保留原规则」。对比两版，点算例试用，确认替换后可一步撤销。[航标灯实拍与反例](docs/habitat/ai-refine.md)使用真实 Sculta 和回环模拟响应。静态站和离线文件可以回放与交互，不请求模型。

**模型仍会误读要求。** 此前在 M4 上用 Apple 本机模型另取三条未参与调试的需求，三件都通过技术校验，只有一件完整符合所要求的交互。确认前请逐项核对。见[实拍、失败记录与 Token 账单](docs/habitat/ai-forge.md) · [插件接口](docs/plugins.md#造物台--sculta-forge) · [后续计划，包括开放世界与真机实测](docs/BACKLOG.md)。

---

## 为什么需要 Forma

**为什么到了今天，人类每天还要活在 1973 年施乐帕克研究中心（Xerox PARC）发明的“二维纸片隐喻”里？**

窗口、文件夹、列表、勾选框、下拉菜单——这套范式诞生于硬件连一个三维球体都画不出来的年代。人类大脑进化了一亿年，天生擅长**空间记忆宫殿、物理重量、光影情绪、声音氛围与面对面交谈**，但现代软件把我们的人生切碎关进了 47 个彼此孤立的扁平矩形框里。

**Forma 的信念很简单：3D Game is App.**  
但我们拒绝两种死胡同：
- **不做“只有画面、不能算账”的纯视频世界模型**——画素流无法承载精准的物件身份、预算拦截、撤销重做与离线严肃业务；
- **不做“越改越崩、疯狂烧 Token”的一次性 Vibe Coding**——每次改规则都要云端大模型重写几千行面条代码，高成本且充满幻觉。

**Forma 的解法是「AI 原生能力装配 + 确定性空间事务内核 + 极简开放插件生态」**：
- **创作态怎么强怎么来**：仓库不囤积、不打包重型外部工具，而是用 `forma.capabilities.json` 声明能力，让开发者和用户的 AI 自动按需安装本机原生满血工具（如 Sculta、Blender、Ollama/MLX）；
- **运行态怎么快怎么来**：一旦生成并经宿主校验采纳，所有点击、拖拽、算账、换世、撤销与离线分享全部在本地 **0 Token、极低 GPU 开销、静止 0 重绘、断网可运行**。

---

## FORMA 五大核心要素

| 字母 | 含义 | 在 Forma 中承担的职责 |
| :-: | :--- | :--- |
| **F** | **Fields · 场** | 用有符号距离场（SDF）与空间场表达几何边界、通道净空、遮挡与物理环境响应。 |
| **O** | **Objects · 物件** | 物件即应用本体：铜秤筹码承载金额，线装书承载待办与关联，表盘承载专注计时，Sculta 锻造的多部件 `.glb` 保留独立部件身份与材质绑定。 |
| **R** | **Rules · 规则** | 统一有界表达式编译器 + 独立算例防幻觉验算，将预算、负载、通道、物理约束与天气/环境反馈变成可证伪的可执行法则。 |
| **M** | **Motion · 动作** | 拖拽、放上秤盘、归架、转动造物、跨屏迁入等自然动作直接驱动原子事务，步步可预览、可撤销、可重放。 |
| **A** | **Agents · 智能体** | 强 Coding Agent 按声明装配工具、编写插件与生成 3D 世界；本地小模型（~500–1,200 token）负责使用中现场立规矩与局部演进。 |

---

## Sculta + Matsynth + Forma：AI 原生造物铁三角

Forma 通过 **S0 六大开放扩展口**，已经实战串起 3 个不同许可证的头部开源项目——**全部独立隔离、0 破坏核心架构、0 许可污染**：

| 1. 88.5 KB 纯数学无限缩放 PBR（[Matsynth](docs/habitat/matsynth.md) · `MPL-2.0`） | 2. 9–20 ms 原生造水密多部件 GLB（[Sculta](docs/habitat/sculta-forge.md) · `GPL-3.0` 外挂） |
| :---: | :---: |
| ![88.5 KB Matsynth WASM 实时合成的木纹木结、压纹皮革与拉丝黄铜极近距微距特写](docs/habitat/matsynth/closeup-wood-brass.webp) | ![本机原生 Sculta 0.5.1 编译的 89 部件水密微缩江南小亭，花岗岩/木柱/宝顶自动叠加 Matsynth PBR](docs/habitat/sculta/phone-forged.webp) |
| **3. 40 行声明直出实拍 3D 应用 + 实时 GPU 监控** | **4. 开放插件热开关 + 2D 截图赋形 + `@pixiv/three-vrm`** |
| ![40 行 JSON 声明直出研发 Sprint 3D 看板，含 Real-Camera ISP 实拍镜头与 0 静止重绘](docs/habitat/phase3/sprint-inspector.png) | ![开发者透视台插件热开关面板：专注表盘、深夜暖灯工坊、OpenAI 兼容模型与 10 个内置插件](docs/habitat/s0/plugins-inspector.webp) |

- **造物层 · 原生 Sculta 热注入（[sculta-forge.md](docs/habitat/sculta-forge.md)）**：本机 `sculta v0.5.1` 通过独立子进程编译 `Sculta-Pipe` 脚本，实测 14 部件黄铜摩卡壶 **20.7 ms**、89 部件江南小亭 **9.1 ms**（0 条几何诊断、100% 水密），配四视图核对（[quad-verify.webp](docs/habitat/sculta/quad-verify.webp)）后 **中位数 338.9 ms** 零刷新热替换进 3D 桌面；仓库与离线 HTML 内 **0 字节 Sculta 源码、二进制或 WASM**。
- **质感层 · Matsynth 程序 PBR（[matsynth.md](docs/habitat/matsynth.md)）**：将 [`xirtus/Matsynth`](https://github.com/xirtus/Matsynth) 的 27 种通体材质编成仅 **88,577 字节**的独立 MPL-2.0 WASM，浏览器按需实时合成 `Albedo / Normal / Roughness / Height`（512² 整批 7 种材质约 0.89 秒，支持升采样最高 4096²，任意 Seed 切换，[拖动对比页](docs/habitat/matsynth/Compare.html)），通过 `bindFinish()` 自动赋予 Sculta 造物与任意新世界。
- **虚拟人与多模态 · VRM & 截图赋形（[ab.md](docs/habitat/ab.md)）**：真实集成 MIT 开源库 **`@pixiv/three-vrm 3.7.0`**（支持一键热切换「林岚 GNM ⇄ VRM 虚拟人」与载入本地任意 `.vrm`，通过 VRM Consortium 官方双样本互操作验证，[vrm-actor.webp](docs/habitat/ab/vrm-actor.webp)）；新增 **[截图赋形插件](docs/habitat/ab/screenshot-import.webp)**（本地像素氛围分析 + 可选 OpenAI 兼容视觉模型抽取，严守来源透明不伪造 OCR）。

---

## 40 行声明、一张任意表格，造出实拍级 3D 应用

在传统前端里，做一个带实拍光影、物理联动天平、2D/3D 双向同步表格、自然语言立规矩、双方案对照、一键换肤、空间录音、撤销重做与离线单文件导出的应用，通常需要数千行胶水代码。

在 Forma 里，开发者或 AI 只需编写 **15–40 行**声明（如 [focus-desk.json](examples/habitat/focus-desk.json) 仅 15 行、[hello-world.json](examples/habitat/hello-world.json) 仅 24 行、下方 [sprint-board.json](examples/habitat/sprint-board.json) 仅 40 行），框架自动接管渲染、三维拾取、事务撤销与表格同步，`"camera": "handheld-real"` 一行开启实拍镜头引擎：

```json
{
  "meta": {
    "id": "sprint-board",
    "title": "研发 Sprint 看板",
    "skin": "modern-studio",
    "camera": "handheld-real",
    "budget": 20,
    "measure": {"unit":"点","amount":"工作量","budget":"容量","surplus":"余量","over":"超载","tasks":"阻塞"}
  },
  "ledger": [
    {"id":"login","name":"登录流程","amount":5,"included":true,"category":"研发"},
    {"id":"search","name":"搜索改进","amount":5,"included":true,"category":"研发"},
    {"id":"payment","name":"支付联调","amount":7,"included":true,"category":"研发"},
    {"id":"report","name":"报表导出","amount":8,"included":true,"category":"研发"}
  ],
  "tasks": [
    {"id":"api","name":"等待接口契约","urgency":3,"done":false,"tags":["联调"]},
    {"id":"testdata","name":"准备测试数据","urgency":2,"done":false,"tags":["联调"]},
    {"id":"review","name":"确认验收口径","urgency":2,"done":false,"tags":["验收"]}
  ],
  "character": {
    "name": "林岚",
    "role": "迭代伙伴",
    "greeting": "还有 {pending} 项阻塞待处理。",
    "lines": [
      {"when":"total > budget","say":"超载 {over} 点，可调整报表导出。"},
      {"when":"total == budget","say":"容量已排满，留意阻塞。"}
    ]
  },
  "envBindings": [
    {"id":"balance","title":"负载天平","when":"budget > 0","target":"scaleTilt","value":"max(-0.28,min(0.28,(spent / budget - 1) * 0.6))","unit":"rad"},
    {"id":"sun","title":"容量有余时放晴","when":"surplus > 0","target":"weather","value":"1"},
    {"id":"overload","title":"超载亮灯","when":"over > 0","target":"lampGlow","value":"1"},
    {"id":"blocked","title":"阻塞提醒","when":"pending > 2","target":"deskFog","value":"0.15"}
  ],
  "portals": [
    {"title":"本轮做报表","ledgerId":"report","included":true},
    {"title":"报表移至下轮","ledgerId":"report","included":false}
  ]
}
```

### 更多核心实拍与深度报告

| 能力模块 | 实拍与验证入口 | 核心亮点 |
| :--- | :--- | :--- |
| **Real-Camera ISP 实拍镜头** | [同机位对比](docs/habitat/phase3/compare.png) · [扫窗 AE 滞后](docs/habitat/phase3/compare-ae.png) · [Phase 3 报告](docs/habitat/phase3.md) | 合并 1/4 分辨率窗口溢光、临界阻尼动态 AE、真实手机曲线与暗部青色偏移，饱和度中位 `31.1% → 18.5%`，配 [`tools/photoreal-ruler.mjs`](tools/photoreal-ruler.mjs) 真照片尺子 |
| **Cycles Metal 烘焙 & 一键换世** | [晴天结柿](docs/habitat/phase2/sun.png) · [深夜暖灯工坊](docs/habitat/s0/night-atelier.webp) · [Phase 2 报告](docs/habitat/phase2.md) | 隔离式 Blender 4.5.9 LTS Cycles Metal 2K UV2 天光与接触 AO 烘焙 + KTX2（ASTC/BC7/ETC2）+ 3 轨 CC0 实景 Opus 录音；三套皮肤热切换快照 **0 字节差异** |
| **任意表格 & 2D 截图赋形** | [陌生天文 CSV 赋形](docs/habitat/phase3/desktop-csv-preview.png) · [截图赋形](docs/habitat/ab/screenshot-import.webp) | 拖入/粘贴任意 UTF-8 CSV / TSV / Markdown 表或 2D App 截图，0 token 推断结构/氛围并原子撤销；4 份跨领域示例共用同一运行时 |
| **双方案同屏对照 & 87 秒剧场** | [双方案对照](docs/habitat/phase4/portals.webp) · [手机竖屏](docs/habitat/phase4/phone-portals.webp) · [12 帧实录联系表](docs/habitat/phase4/Forma-Demo-contact.jpg) | 同画布双方案联动环视、跨屏迁入合成新方案、原子采纳与撤销；87 秒可随时打断接管的活体导览剧场（[Phase 4 报告](docs/habitat/phase4.md)） |
| **离线永生单文件 HTML** | [开发上手指南](docs/developer-quickstart.md) · [插件开发指南](docs/plugins.md) | 一键导出独立 HTML（6.88–9.78 MB），断网 `file://` 双击即玩：**0 HTTP、0 模型请求、0 脚本错误**，内含规则、撤销、换世与程序材质重算 |

---

## 技术架构与 S0 开放插件体系

Forma 采用**「AI 原生能力装配」×「极薄不可变内核」×「六大正交扩展口」**分层设计——在隔离实验中同时新增全部 6 类新插件完成构建与断网交互，**272 个核心 `src/` 文件 SHA-256 哈希 0 改动**：

```mermaid
flowchart TB
  subgraph PROV["AI 原生能力装配层（forma.capabilities.json · 0 重工具入库）"]
    SC["原生 Sculta CLI（GPL-3.0 外部进程）\n9–20 ms 编译水密多部件 .glb + 四视图"]
    BL["Blender Cycles Metal（GPL-3.0 Sidecar）\n2K UV2 天光与接触 AO 烘焙"]
    LLM["本地 / 云端模型（Apple / Ollama / DeepSeek / Vision）\n产出受限草案，绝不绕过宿主校验"]
  end

  subgraph CORE["极薄不可变核心（src/ · MITNC-1.0）"]
    W["Workspace + StudioSession\n版本化事务 · 唯一表达式与算例验算 · 撤销/重做"]
    REG["S0 PluginRegistry & Sidecar 协议\n错误隔离 · 自动 dispose() 防句柄泄漏"]
  end

  subgraph EXT["六大正交扩展口（plugins/ · 10 内置 + 8 独立示范插件）"]
    P1["Widget · 3D 空间控件\n（铜秤书册 / 专注表盘 / Sculta 造物台）"]
    P2["World · 多尺度世界外壳\n（desk 江南书房·画室·深夜工坊 / world 临海山谷）"]
    P3["Lens · 实拍镜头与后处理\n（handheld-real / cinema / clean）"]
    P4["Actor · 常驻虚拟人\n（GNM 林岚 ⇄ @pixiv/three-vrm）"]
    P5["Importer & Model · 吞噬与规划\n（CSV·TSV / 2D 截图 / OpenAI 兼容）"]
    P6["Material · Matsynth PBR（MPL-2.0 隔离）\n（88.5 KB WASM · 27 种无限缩放材质）"]
  end

  subgraph OUT["高速运行与零依赖分发"]
    RUN["单画布 WebGL 2 · 静止 0 rAF / 0 GL 绘制\nGitHub Pages 静态站 · 断网单文件 HTML"]
  end

  SC -->|纯数据 .glb| P1
  BL -->|KTX2 Lightmap| P2
  LLM -->|结构化草案| P5
  P1 & P2 & P3 & P4 & P5 & P6 <--> REG
  REG <--> W
  W --> RUN
  P6 -.bindFinish().-> P1
  P6 -.bindFinish().-> P2
```

### 面向未来与生产环境的 5 条工程铁律
1. **单画布 WebGL 2 + 严格停帧**：静态合批 + 2K UV2 KTX2（ASTC/BC7/ETC2）+ 88.5 KB Matsynth 程序 PBR；纯环视新增阴影更新 **0 次**；动画、曝光与 VRM 表情收敛后彻底停帧（静置 1.1 秒新增 rAF 与 GL 绘制 **0 次**）。
2. **宿主不信任 AI，算例与几何双门禁**：AI 只能产出结构化草案，规则必过全仓唯一的[有界表达式编译器](src/engine/expression.ts)与独立算例验算，Sculta 几何必过 `--strict` 水密与四视图核对，预览确认后方能提交 `Workspace`。
3. **许可证与进程边界彻底清晰**：核心 `MITNC-1.0`、Matsynth 独立 `MPL-2.0`、`@pixiv/three-vrm` 独立 `MIT`、外部 `GPL-3.0` 编译器（Sculta）与渲染器（Blender）本体未并入播放器（离线烘焙脚本 `tools/lightmap/bake.py` 独立隔离存放）——互不污染。
4. **插件热启停零泄漏**：68 次插件热开关、72 次 VRM 角色热切换、16 次原生 Sculta 热替换 + 8 次卸载，10 类 WebGL 2 句柄预热后均无持续增长。
5. **诚实度量、拒绝自嗨**：所有基准如实区分本机 M4 实测、Chrome 触屏模拟、回环 mock 与 Linux CI，绝不掩盖未测项或模型边界。

深入设计见[架构文档](docs/architecture.md)、[插件与开源集成指南](docs/plugins.md)与[空间 SDK 指南](docs/spatial-sdk.md)。

---

## 更多已验证的多领域空间应用（同一套运行时）

除主入口 `habitat.html` 外，仓库已用同一套核心运行时验证了另外 3 类差异巨大的真实空间领域：

| 领域演示 | 实拍预览 | 验证的核心能力 | 详细报告 |
| :--- | :---: | :--- | :--- |
| **日光摄影棚 & 空间建模**<br>`studio.html?optics` | ![日光摄影棚功率优化](docs/spatial-lighting.jpg) | 依据三维真实距离实时推导光照约束、多目标功率优化（80W+20W ↔ 55W+55W）、标定失效自动拦截与从网页引入商品试摆 | [spatial-models.md](docs/spatial-models.md)<br>[spatial-results.md](docs/spatial-results.md) |
| **自然语言生成客厅**<br>`studio.html?world&fresh` | ![自然语言生成阳光客厅](docs/world-room-pbr.jpg) | 一段话经 Apple 本机模型（1,213 入 / 184 出 token）生成真 3D 房间 + 13 部件可拆 PBR 沙发 + GNM 导购林岚 + 预算拦截 + 现场自动修正错式 | [world-validation.md](docs/world-validation.md)<br>[实录 MP4](docs/world-studio.mp4) |
| **室外货船 / 音乐节配载**<br>`field.html?fresh` | ![室外货船甲板配载](docs/field-deck.jpg) | 同一份货单 3D 甲板 ↔ 2D 分层货位图实时同步；不改产品代码换 854 字节音乐节清单（518 入 / 61 出 token）切 3 列 3 层堆场 | [field-study.md](docs/field-study.md)<br>[field-sdk.md](docs/field-sdk.md) |

---

## 当前实测进展与边界

数据实测于 Apple M4（16 GB）、macOS 27.2、Chrome 159、Node.js 24、Rust 1.99，对应 `main`（[CI 全绿记录](https://github.com/lisihao/forma/actions)）。

| 维度 | 当前实测结果 | 坦诚边界（仍在推进中） |
| :--- | :--- | :--- |
| **自动化验证** | TypeScript **785/785**（0 跳过）+ Rust **46/46** + Linux GitHub CI 全绿 + Pages `/forma/` **170 路径 0 404** | WebGL 性能、原生 Sculta 编译与触屏验收在本机 M4 完成 |
| **S0 插件与开源集成** | 6 大扩展口 + 10 内置插件 + 8 独立示范插件（含临海山谷 `scale: 'world'`、专注表盘、深夜工坊、OpenAI 兼容、截图赋形、`@pixiv/three-vrm`、`Matsynth`、`Sculta`）；新增 6 类插件核心 272 文件 **0 改动** | 新增前端插件目前需写入 `plugins/index.ts` 并构建 |
| **Micro-ECS & S5 宏观世界** | 323 行独立纯 TS `Forma Micro-ECS` 跑通茶壶依次倒满 5 杯 + 水流/液面/热气 + 一步撤销；`临海山谷` 鸟瞰整场 **61 Draw Calls**、几何与实例 2.7 MB；自由漫游停下 1.11s **0 rAF / 0 绘制** | 实体手机持续 60 fps 与整机显存待真机复核 |
| **Sculta 原生热造物** | 原生 `sculta v0.5.1` 编译摩卡壶（14 部件）**20.7 ms**、江南小亭（89 部件）**9.1 ms**；完整热替换中位数 **338.9 ms**；16 次热变体 + 8 次卸载 0 句柄增长 | 原生编译需本机安装 `sculta`（AI 可按声明自动装）；静态页与离线包展示已核验成品 |
| **Matsynth 程序 PBR** | **88,577 字节** WASM 涵盖 27 种通体材质；7 种整批合成 `512²` **891 ms**、`1024²` **3,368 ms**（最高支持 `4096²`）；禁用释放全部 21 张纹理 | 计时不含 GPU 上传；极近距部分自然表面仍有程序感 |
| **实时渲染与停帧** | 室内单屏稳态 **22–23 Draw Calls**，双方案同屏 **47 次**；桌面与竖屏模拟均约 **60 fps**；环视 **0 阴影更新**；静置 1.1s **0 rAF / 0 GL 绘制** | 手机指标来自 Chrome 390×844 触屏模拟，**实体 iOS/Android 真机帧率、Safari 内存与发热待实测** |
| **实拍镜头 & 离线包** | Real-Camera ISP 将雨天饱和度中位从 `31.1%` 压至 `18.5%`，暗部转青；离线单文件（6.88–10.72 MB）断网 `file://` 回放 **0 HTTP / 0 模型请求 / 0 报错** | 林岚底层造型与内置示范 VRM 近看仍偏模型感；录音经自动解码验证，未经实体手机扬声器人工听审 |
| **多 AI 与 World IR 建世界** | 支持 `codex`（默认免 Key CLI `gpt-6-sol`）、`neon`、`ds`、`local`（Ollama/MLX）可配置路由；真机实测 DeepSeek **5.4s** / Codex CLI **36.3s** 1 轮直出多部件水密世界；手改 JSON 0-token 重编译、局部持续雕琢与一步撤销全通 | 真实 Vision 识别准确率与大规模复杂盲测待继续扩展 |

---

## 路线图与 Backlog

### 已完成里程碑（均已合入 `main`）
- [x] **Phase 1–2 · 声明式底座 + Cycles Metal 2K 烘焙 + KTX2 + CC0 实景录音**（[habitat.md](docs/habitat.md) · [phase2.md](docs/habitat/phase2.md)）
- [x] **Phase 3 · 通用 Real-Camera ISP 实拍镜头 + 真照片尺子 + 任意 CSV/TSV 表格赋形**（[phase3.md](docs/habitat/phase3.md)）
- [x] **Phase 4 · 双方案同屏对照 + 87 秒可接管互动剧场 + 24 行 Hello World 与 `init`/`serve` CLI**（[phase4.md](docs/habitat/phase4.md)）
- [x] **S0 · 开放插件架构（6 大扩展口 + Sidecar 协议 + 单目录脚手架与自检）**（[s0.md](docs/habitat/s0.md)）
- [x] **A+B · GitHub Pages 公网在线体验站 + 截图赋形 + 真实 `@pixiv/three-vrm` 开源虚拟人热切换**（[ab.md](docs/habitat/ab.md)）
- [x] **S4 × S0 · Matsynth 88.5 KB WASM 无限缩放程序 PBR 材质管线**（[matsynth.md](docs/habitat/matsynth.md)）
- [x] **AI 原生能力装配 + 原生 Sculta 0.5.1 水密造物与 338.9 ms 热注入管线**（[sculta-forge.md](docs/habitat/sculta-forge.md)）
- [x] **S2 × S3 · 一句话 AI 驱动铁三角闭环（`Sculta-Pipe` + Matsynth PBR + 规则自修复热注入）**（[ai-forge.md](docs/habitat/ai-forge.md)）
- [x] **AI 持续雕琢 + 四维意图校验 + S0 轻量解耦**（[ai-refine.md](docs/habitat/ai-refine.md)）
- [x] **S2 · 多 AI 可配置网关（Codex `gpt-6-sol` / Neon / DeepSeek / 本地 AI）+ `World IR` 结构化世界编译器**（[world-ir.md](docs/habitat/world-ir.md) · [ai-providers.md](docs/ai-providers.md)）
- [x] **S1 × S5 · 独立轻量 `Forma Micro-ECS` 交互引擎（茶壶倒五杯 + 撤销）+ 自由漫游与 `临海山谷` 宏观开放世界**（[ecs-world.md](docs/habitat/ecs-world.md)）

### 演进路线与 Backlog（S0–S9 全量清单见 [docs/BACKLOG.md](docs/BACKLOG.md)）
- [ ] **队列 #1（S8 + S2 + S7 · 下一棒）· Forma 活体资产商城（Asset Hub）**：默认对接 GitHub 静态 `catalog.json` AI 语义目录 + 本地库，通过 `AssetStoreProvider` 协议无缝切换未来独立专业商城；支持可跨世界重绑规则的活体物件、AI 优先查库（`kind: "asset"`）、接入 [`OpenCities`](https://github.com/william-wei-zhu/opencities) 联邦真实城市源，并刷新官网旧标题、离线内嵌 World IR 与 `llms.txt` AI 一键共建入口。
- [ ] **队列 #2（S4 × S8）· 高颜值角色工坊封装**：封装 `sleepy-character-lab` / `figurecue` 为 `actor-turntable` 2.5D/360° 高颜值转盘角色插件与精美免费 VRM，替换偏僵硬的默认角色。
- [ ] **队列 #3（S4 × S8）· CC0 4K 写实扫描材质包（KTX2）+ WebGL2 `antiRepeat`**：从 `synth-6k` 的 34 套 CC0 清单挑 10–15 套压 KTX2 上架商城，并加 4×4 去重复平铺 Shader。
- [ ] **队列 #4（S7 × S6）· 终极 90 秒全能力王炸发布片 + 实体手机实测**：联合 [`Cinetic 3.1`](https://github.com/Leonxlnx/cinetic)（MIT）+ AI 自动挑机位制作 1080p60 发布会成片，补齐实体 iOS / Android 真机实测。
- [ ] **远期 / 社区悬赏**：`Sculta + Physika` 刚体/破碎动画 `.glb`、`synth-6k` `.s6k` 神经材质上传与训练、`ThreeRT`（S9）9.9 MB 原生 App + r188 Meshlet & 硬件 Ray Queries、`mote` + 程序化实例化植被、`PixRenderer`（Colab/本地 GPU + Seedance/Gemini 首帧）4K 成片与 `Neural Lens`、以及 `ftlc` AI 即时编译 C/C++ → WASM。

---

## 3 分钟上手

需要 Node.js 22.14 或更高版本。也可以先零安装体验在线站：[https://lisihao.github.io/forma/](https://lisihao.github.io/forma/)。

```sh
git clone https://github.com/lisihao/forma.git
cd forma
npm ci
npm run build
npm start
```

无需本机模型也可完整离线体验：

```sh
npm start -- --offline
```

启动后打开（默认端口 `5350`，可用 `FORMA_PORT` 修改）：
- **试玩首页**：`http://127.0.0.1:5350/`（旧物店位于 `/table.html`）
- **活体 3D 空间（推荐首看）**：`http://127.0.0.1:5350/habitat.html`（造物台直达 `/habitat.html#forge`）
- **日光摄影棚与空间建模**：`http://127.0.0.1:5350/studio.html?optics`
- **自然语言生成客厅回放**：`http://127.0.0.1:5350/studio.html?world&fresh`
- **室外货船与音乐节配载**：`http://127.0.0.1:5350/field.html?fresh`
- **GLB 资产部件装配与换版**：`http://127.0.0.1:5350/objects.html`

> 需使用本机原生 Sculta 热造物或自定义视觉端点时，请使用 `npm run dev` 启动本地创作服务，详见 [AI 一键装配手册](docs/agent-setup.md) 与 [视觉配置与隐私说明](docs/plugins.md#截图赋形--screenshot-import)。

### 创建自己的 3D 应用或插件

```sh
# 1. 从 24 行 JSON（或任意 CSV）秒建并打包独立离线 3D 应用（详见 docs/developer-quickstart.md）
node tools/habitat.mjs init my-space.json
node tools/habitat.mjs serve my-space.json
node tools/habitat.mjs pack my-space.json > my-space.html

# 2. 创建并自检一个独立 S0 插件（详见 docs/plugins.md）
node tools/habitat.mjs create-plugin widget signal-block
node tools/habitat.mjs check-plugin plugins/signal-block

# 3. 检查或安装本机原生能力（如 Sculta 0.5.1）
node tools/habitat.mjs capabilities --json
node tools/habitat.mjs install sculta
```

### 无头 CLI 与常用验证

```sh
node tools/habitat.mjs describe                                       # 查看声明契约
node tools/habitat.mjs inspect examples/habitat/sprint-board.json     # 检查 40 行 Sprint 声明
node tools/habitat.mjs diff-futures examples/habitat/personal-study.json
node tools/habitat.mjs pack examples/habitat/forged-desk.json > Forged-Desk.html
node tools/habitat.mjs pack examples/habitat/focus-desk.json > Matsynth-Atelier.html
node tools/matsynth-sidecar.mjs --material floorboard --size 1024 --seed 7 --out test-results/wood-7
node tools/photoreal-ruler.mjs docs/habitat/phase2/rain.png docs/habitat/phase3/cafe.png

npm run check                         # TypeScript 类型检查
npm test                              # 核心单元测试
npm run test:render                   # Rust 渲染器单元测试（46 项）
npm run test:habitat                  # 活体空间全流程浏览器 + CLI + 插件验收
npm run test:habitat:sculta           # Sculta 静态/离线验收（加 -- --native 测本机热编）
npm run test:habitat:matsynth         # Matsynth WASM 与 GPU 句柄验收
node tools/pages-check.mjs            # GitHub Pages /forma/ 子路径零 404 验收
node tools/habitat-author-check.mjs   # 隔离验证新增 6 类插件核心 0 改动
```

---

## 加入共建

我们正在寻找同样厌倦“把人类关在 47 个二维矩形框里”、相信 **3D Game is App** 的开发者、图形工程师、设计师与 AI 研究者一起共建 Forma。**你不需要改懂整个仓库**——一句话、一张你最讨厌的 2D App 截图、一份 CSV、一段 `Sculta-Pipe` 或一个你喜欢的开源库，都可以成为下一个独立插件：

1. **Call for 3D Apps**：在 [Issue](https://github.com/lisihao/forma/issues) 甩一句话或一张 2D App 截图，告诉我们你想把什么做成 3D 应用，我们一起沉淀为可复用的开源插件。
2. **可组合 3D 控件与 `Sculta` 配方库**：贡献新的 `Widget` 插件与 `.sculta` 精品日常/办公/交互物件配方。
3. **多尺度世界**。以[临海山谷](plugins/world-coastal-valley/)为例，通过 S0 `World` 扩展口设计新地貌、鸟瞰机位和行走路线。
4. **程序材质与实拍光影**：扩展 `Matsynth` 材质预设、Blender Cycles 烘焙管线与实体手机（iOS Safari / Android Chrome）真机性能功耗实测。
5. **外部开源集成（`Model` / `Importer` / `Actor`）**：扩展 Ollama / MLX / WebLLM、高质量开源 VRM 角色、Notion / Linear / Excel 与多模态截图/视频吞噬。

欢迎直接提 [Issue](https://github.com/lisihao/forma/issues)、讨论构想，或提交 Pull Request！

---

## 许可协议与致谢

- Forma 自有代码默认采用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)（`SPDX-License-Identifier: LicenseRef-MITNC-1.0`，Source-Available，非 OSI 开源许可）：对除被排除主体外的所有个人、团队与商业机构保留完整的 MIT 使用、修改、分发与商用权限；明确排除 Anthropic, PBC 及其关联方与 Claude / ClaudeBot 等系统的使用、抓取、训练、评测与蒸馏权限，并声明 EU Directive 2019/790 Art. 4(3) 文本与数据挖掘（TDM）权利保留。
- [Matsynth by Andreas Xirtus and contributors](https://github.com/xirtus/Matsynth/tree/43de6b6ff9ce85756360b4a750c2d28e41ec39f0) 的[独立源码、修改和构建说明](third_party/matsynth/)与相应 WASM 按 [MPL-2.0](third_party/matsynth/LICENSE-MPL-2.0) 分发，不受 MITNC-1.0 附加限制。浏览器与离线播放器均提供[对应源码 ZIP](public/plugins/material-matsynth/source.zip) 和完整声明。
- `wrong-nebula/sculta` 为独立的 `GPL-3.0` 外部工具，仅通过 `forma.capabilities.json` 声明由用户侧按需独立安装调用；外部 GPL 编译器（Sculta）与渲染器（Blender）本体均未并入 Forma 播放器，离线烘焙脚本 [`tools/lightmap/bake.py`](tools/lightmap/bake.py) 及其 [`COPYING`](tools/lightmap/COPYING) 独立存放。
- 第三方库 `@pixiv/three-vrm` 的完整 MIT 声明，以及字体、CC0 3D 扫描模型、全景贴图与 Google GNM 衍生模型许可及校验摘要见 [public/NOTICES.txt](public/NOTICES.txt)、[docs/assets.md](docs/assets.md)、[docs/home-assets.md](docs/home-assets.md) 与 [docs/room-textures.md](docs/room-textures.md)（上游第三方代码与素材仍遵循其各自原有许可）。
