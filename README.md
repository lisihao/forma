# Forma · 赋形

> **让意图成形，让世界可用。**  
> *Give intent form. Make the world interactive.*
>
> **Web 1.0 was pages. Web 2.0 was apps. Forma is worlds you actually live in.**  
> *Built by AI once. Verifiable forever. Zero tokens to live in.*

[![CI](https://github.com/lisihao/forma/actions/workflows/ci.yml/badge.svg)](https://github.com/lisihao/forma/actions/workflows/ci.yml)
[![License: MITNC-1.0 (No Anthropic/Claude)](https://img.shields.io/badge/License-MITNC--1.0_No_Anthropic%2FClaude-c0392b.svg)](LICENSE)
[![Node >= 22.14](https://img.shields.io/badge/Node-%3E%3D22.14-3c873a.svg)](package.json)

[核心愿景](#为什么需要-forma) · [40 行声明与实拍引擎](#40-行声明一张任意表格造出实拍级-3d-应用) · [技术架构](#技术架构) · [实测进展](#当前实测进展与边界) · [路线图](#路线图) · [快速上手](#3-分钟上手) · [加入共建](#加入共建)

![40 行声明直出研发 Sprint 3D 看板：实拍镜头引擎、23 Draw Calls、静止 0 重绘、6.86 MB 单文件离线运行](docs/habitat/phase3/sprint-inspector.png)

---

## 为什么需要 Forma

**为什么到了今天，人类每天还要活在 1973 年施乐帕克研究中心（Xerox PARC）发明的“二维纸片隐喻”里？**

窗口、文件夹、列表、勾选框、下拉菜单——这套范式诞生于硬件连一个三维球体都画不出来的年代。人类大脑进化了一亿年，天生擅长**空间记忆宫殿、物理重量、光影情绪、声音氛围与面对面交谈**，但现代软件把我们的人生切碎关进了 47 个彼此孤立的扁平矩形框里。

**Forma 的信念很简单：3D Game is App.**  
但我们拒绝两种死胡同：
- **不做“只有画面、不能算账”的纯视频世界模型**——画素流无法承载精准的物件身份、预算拦截、撤销重做与离线严肃业务；
- **不做“越改越崩、疯狂烧 Token”的一次性 Vibe Coding**——每次改规则都要云端大模型重写几千行面条代码，高成本且充满幻觉。

**Forma 的解法是「确定性空间事务运行时 + 可验证低 Token AI 编排」**：AI 只做创世者与立法者，把自然语言、表格和声明编译成**受宿主数学与算例校验的可执行空间应用**；一旦采用，后续所有点击、拖拽、算账、换世与撤销全部在本地 **0 Token、低 GPU 开销、断网可运行**。

---

## FORMA 五大核心要素

| 字母 | 含义 | 在 Forma 中承担的职责 |
| :-: | :--- | :--- |
| **F** | **Fields · 场** | 用有符号距离场（SDF）与空间场表达几何边界、通道净空、遮挡与物理环境响应。 |
| **O** | **Objects · 物件** | 物件即应用本体：铜秤筹码承载金额，线装书承载待办与标签关联，可拆沙发靠垫保留独立身份与整体计价。 |
| **R** | **Rules · 规则** | 统一有界表达式编译器 + 独立算例防幻觉验算，将预算、通道、物理约束与天气/环境反馈变成可证伪的可执行法则。 |
| **M** | **Motion · 动作** | 拖拽、放上秤盘、移近连线、归架、试坐等自然动作直接驱动原子事务，步步可预览、可撤销、可重放。 |
| **A** | **Agents · 智能体** | 强 Coding Agent 负责跨领域构建与世界编译；本机小模型（~500–1,200 token）负责使用中现场立规矩与局部修补。 |

---

## 40 行声明、一张任意表格，造出实拍级 3D 应用

在传统前端里，做一个带实拍光影、物理联动天平、2D/3D 双向同步表格、自然语言立规矩、平行未来对比、一键换肤、空间录音、撤销重做与离线单文件导出的应用，通常需要数千行散落胶水代码。

在 Forma 里，开发者或 AI 只需编写一份 **40 行** 的声明（例如 [sprint-board.json](examples/habitat/sprint-board.json) 或 [personal-study.json](examples/habitat/personal-study.json)）：**0 行渲染循环、0 行 Raycaster 拾取代码、0 行撤销栈、0 行 2D 表格同步胶水**，只需一句 `"camera": "handheld-real"` 即可启用框架内置的实时实拍镜头引擎。

```json
{
  "meta": {
    "id": "sprint-board",
    "title": "研发 Sprint 看板",
    "skin": "modern-studio",
    "camera": "handheld-real",
    "measure": { "unit": "点", "amount": "工作量", "budget": "容量", "surplus": "余量", "over": "超载", "tasks": "阻塞" },
    "budget": 20
  },
  "ledger": [
    { "id": "login", "name": "登录流程", "amount": 5, "included": true, "category": "主链" },
    { "id": "search", "name": "搜索改进", "amount": 5, "included": true, "category": "主链" },
    { "id": "pay", "name": "支付联调", "amount": 7, "included": true, "category": "结算" },
    { "id": "export", "name": "报表导出", "amount": 8, "included": true, "category": "后台" }
  ],
  "tasks": [
    { "id": "api", "name": "等待接口契约", "urgency": 3, "done": false, "tags": ["联调"] },
    { "id": "fixture", "name": "准备测试数据", "urgency": 2, "done": false, "tags": ["联调"] },
    { "id": "accept", "name": "确认验收口径", "urgency": 3, "done": false, "tags": ["发布"] }
  ],
  "envBindings": [
    { "id": "balance", "title": "负载天平", "when": "budget > 0", "target": "scaleTilt", "value": "max(-0.28,min(0.28,(spent / budget - 1) * 0.6))", "unit": "rad" },
    { "id": "lamp", "title": "超载警示", "when": "over > 0", "target": "lampGlow", "value": "1" },
    { "id": "sky", "title": "余量放晴", "when": "over == 0", "target": "weather", "value": "1" }
  ]
}
```

### 核心能力实拍（全部 Chrome 生产构建真实截图，非概念渲染）

| 1. 通用 Real-Camera ISP · Phase 2 → Phase 3 同机位对比 | 2. 动态自动曝光（AE 滞后）· 扫窗瞬间 → 曝光锁定 |
| :---: | :---: |
| ![Phase 2 到 Phase 3 同机位对照：饱和度中位 31.1% 压至 18.5%，暗部由黄转青](docs/habitat/phase3/compare.png) | ![从暗桌面扫向亮窗先轻过曝 +1.28 EV 再阻尼锁定 +0.45 EV，收敛后 0 重绘](docs/habitat/phase3/compare-ae.png) |
| **3. 任意 CSV / TSV 表格一键「赋形」· 0 Token 自动推断** | **4. Cycles Metal 烘焙 + 一键换世（江南书房 ⇄ 现代画室）** |
| ![粘贴陌生天文观测 CSV，0 token 自动推断名称、度量、单位与阈值并赋形为 3D 空间](docs/habitat/phase3/desktop-csv-preview.png) | ![Blender Cycles Metal 2K UV2 天光与接触阴影烘焙，结余达标放晴结柿](docs/habitat/phase2/sun.png) |

- **通用 `Forma Real-Camera ISP` 实拍镜头引擎**：内置 `"handheld-real"` / `"cinema"` / `"clean"` 预设，合并 1/4 分辨率窗口溢光（Glare）、按需异步测光 + 临界阻尼自动曝光（AE 滞后）、真实手机色调曲线、暗部青色天光偏移与微光学特征；**收敛静止后强制 0 rAF、0 重绘**，支持页面一键「标准 3D vs 实拍镜头」实时对比，并配套纯 Node 真照片量化尺子 [`tools/photoreal-ruler.mjs`](tools/photoreal-ruler.mjs)。
- **任意 2D 表格一键「赋形」**：拖入或粘贴任意 UTF-8 CSV / TSV / Markdown 表格（哪怕是天文观测日志或仓库托盘清单），本地 0 token 确定性推断字段、单位与阈值，一键映射为可撤销 3D 空间；内置 **4 个截然不同领域示例**（[个人月账](examples/habitat/personal-study.json) / [研发 Sprint 看板](examples/habitat/sprint-board.json) / [咖啡馆日营](examples/habitat/cafe-day.json) / [工作室季账](examples/habitat/studio-ops.json)），各自约 40 行声明，0 行渲染代码改动。
- **现实即代码（现场立规矩）**：对空间说「*月结余超过 3000 时，窗外雨停天晴，院里柿子树多结一颗果子*」——Apple 本机小模型仅耗 **530 入 / 69 出 token**（也支持 0 token 离线规则），宿主用多组独立算例防幻觉验算后采纳（[apple.png](docs/habitat/phase2/apple.png)）；拖下木牌即刻放晴结柿，**后续所有操作 0 token**。
- **Cycles Metal 离线烘焙 + 真实空间录音 + 一键换世**：可选隔离式 Blender 4.5.9 LTS Cycles Metal 子进程烘焙 2K UV2 天光与 24 cm 接触 AO（运行时零 `bpy` 依赖），纹理经 KTX2（UASTC + Zstd，实测 ASTC 4×4 / BC7 / ETC2 / RGBA8）与 meshopt 压缩，配 3 轨 CC0 实景 Opus 录音（上海雨声 / 杭州鸟鸣 / 林间风声）；「江南书房 ⇄ 现代画室」热切换业务快照 **0 字节差异**，连续 6 次换世无 WebGL 资源泄漏。
- **平行未来对比 & 6.86 MB 离线永生导出**：一键分叉真实可操作未来并原子采纳（[futures.png](docs/habitat/futures.png)）；导出独立单文件 HTML（**6.86 MB**），在断网 `file://` 下双击即玩，**0 HTTP 请求、0 模型请求**，手机竖屏支持长按 380 ms 滑读预览不误触（[phone-retina.png](docs/habitat/phase3/phone-retina.png)）。

详见开发与实测报告：[上手指南](docs/habitat.md) · [Phase 2 烘焙与压缩](docs/habitat/phase2.md) · [Phase 3 实拍镜头与表格赋形](docs/habitat/phase3.md)。

---

## 技术架构

Forma 采用**「编译期声明与校验」与「运行期零 Token 确定性执行」彻底解耦**的分层设计：

```mermaid
flowchart TB
  subgraph IN["输入与创作层（自然语言 / 2D 表格 / 极简声明）"]
    U["用户自然语言 / CSV 表格"]
    D["开发者 / Coding Agent\n(< 100 行 HabitatSpec / SceneScript)"]
  end

  subgraph AI["可验证编译与防幻觉门禁"]
    M["本机小模型（Apple Foundation Models）\n或离线确定性规则"]
    V["Schema 校验 · 量纲检查\n独立算例反证 · 预览确认"]
  end

  subgraph CORE["唯一状态与事务主干（0 Token 本地运行）"]
    W["StudioSession + Workspace\n不可变版本化状态 · 原子提交 · 撤销/重做\n平行未来分支 · 表达式与约束引擎"]
  end

  subgraph PROJ["多态投影层（数据与表现完全解耦）"]
    R3D["单画布 WebGL 2 + Real-Camera ISP\nCycles 2K UV2 KTX2（ASTC/BC7/ETC2）\n动态 AE 滞后 · 脏标阴影 · 静止 0 重绘"]
    R2D["同源 2D 表格 / 任意 CSV·TSV 赋形\nLive Dev Inspector（40 行热改）"]
    SKIN["WorldSkin 世界皮肤\n（江南书房 ⇄ 现代画室 · 0 字节状态耦合）"]
    AUD["Web Audio 空间环境音\n（CC0 实景 Opus 雨声 / 鸟鸣 / 林风）"]
    CLI["无头 Node CLI · Photoreal Ruler\n离线单文件 HTML 打包（6.86 MB）"]
  end

  U --> M
  D --> V
  M --> V
  V -->|预览 → 用户采纳| W
  W --> R3D
  W --> R2D
  W --> AUD
  W --> CLI
  SKIN -.热切换外观.-> R3D
  SKIN -.热切换音景.-> AUD
  R3D -->|拖拽 / 点击 / 归架| W
  R2D -->|表格编辑 / CSV 导入| W
```

### 面向手机与生产环境的 5 条工程铁律
1. **单画布 WebGL 2 + 按需 Real-Camera ISP**：静态几何合批 + 2K UV2 KTX2 硬件压缩（ASTC/BC7/ETC2）将稳态控制在 **22–23 Draw Calls**；阴影按脏标更新（纯环视新增阴影更新 **0 次**）；动态 AE 与动画收敛后彻底停帧（静置 1 秒新增 rAF 与 GL 绘制 **0 次**），为移动端低能耗铺路。
2. **宿主不信任 AI，算例与量纲兜底**：AI 永远只输出受限结构化草案，无权执行任意脚本或联网写外部服务；公式与规则必须通过全仓唯一的[有界表达式编译器](src/engine/expression.ts)与独立算例验算，预览确认后方能进入 `Workspace`。
3. **资产、身份、承托与计价分离**：支持静态 glTF/GLB 导入（含线性空间 PBR 贴图与 `TEXCOORD_1` / Lightmap 槽位）、部件稳定身份与跨版本替换；拆下沙发靠垫或挪动物件不破坏商品归属与计价。
4. **视觉皮肤与业务状态零耦合**：`WorldSkin` 仅保存在外层信封；实测「江南书房 ⇄ 现代画室」切换前后，6,188 字节 `Workspace` 业务快照逐字节差异为 **0**，连续 6 次离线换世无 WebGL 对象增长。
5. **诚实度量、拒绝自嗨**：内置 [`tools/photoreal-ruler.mjs`](tools/photoreal-ruler.mjs) 与 `EXT_disjoint_timer_query_webgl2` 真实 GPU 计时，严格区分模拟视口与实体手机，如实公布失败用例、模型造型边界与未测项。

深入设计见[架构文档](docs/architecture.md)与[空间 SDK 指南](docs/spatial-sdk.md)。

---

## 更多已验证的多领域空间应用（同一套运行时）

除「活体故居」外，仓库已用同一套核心运行时验证了另外 3 类差异巨大的真实空间领域：

| 领域演示 | 实拍预览 | 验证的核心能力 | 详细报告 |
| :--- | :---: | :--- | :--- |
| **日光摄影棚 & 空间建模**<br>`studio.html?optics` | ![日光摄影棚功率优化](docs/spatial-lighting.jpg) | 依据三维真实距离实时推导光照约束、多目标功率优化（80W+20W ↔ 55W+55W）、标定失效自动拦截与从网页引入商品试摆 | [spatial-models.md](docs/spatial-models.md)<br>[spatial-results.md](docs/spatial-results.md) |
| **自然语言生成客厅**<br>`studio.html?world&fresh` | ![自然语言生成阳光客厅](docs/world-room-pbr.jpg) | 一段话经 Apple 本机模型（1,213 入 / 184 出 token）生成真 3D 房间 + 13 部件可拆 PBR 沙发 + GNM 导购林岚 + 预算拦截 + 现场自动修正错式 | [world-validation.md](docs/world-validation.md)<br>[实录 MP4](docs/world-studio.mp4) |
| **室外货船 / 音乐节配载**<br>`field.html?fresh` | ![室外货船甲板配载](docs/field-deck.jpg) | 同一份货单 3D 甲板 ↔ 2D 分层货位图实时同步；不改产品代码换 854 字节音乐节清单（518 入 / 61 出 token）切 3 列 3 层堆场 | [field-study.md](docs/field-study.md)<br>[field-sdk.md](docs/field-sdk.md) |

---

## 当前实测进展与边界

所有数据实测于 Apple M4（16 GB）、macOS 27.2、Chrome 159、Node.js 24、Rust 1.99，对应 Phase 3 交付提交 `99889ed`（[CI 全绿记录](https://github.com/lisihao/forma/actions)）。

| 维度 | 当前实测结果 | 坦诚边界（仍在推进中） |
| :--- | :--- | :--- |
| **自动化验证** | TypeScript 测试 **663/663**（含浏览器可选项 0 跳过）、Rust 渲染器 **46/46**、生产浏览器检查 **29 项** 与 GitHub CI 全绿 | 实体手机真机帧率/温升/功耗与跨品牌 GPU 矩阵尚未覆盖 |
| **实时渲染与低开销** | 稳态 **22–23 Draw Calls**；M4 桌面/手机模拟均 **60.0 fps**（实拍模式 GPU p50 5.85 / 6.47 ms）；纯环视阴影更新 **0 次**；收敛后静止 1 秒 rAF 与 GL 绘制 **0 次** | 实拍模式活动期 p95 GPU 耗时高于标准模式（10.04 / 11.72 ms）；手机读数仍来自桌面 Chrome 触屏模拟 |
| **实拍镜头 & 光影烘焙** | Blender 4.5.9 LTS Cycles Metal 2K UV2 烘焙 + Real-Camera ISP；雨天同机位饱和度中位 `31.1% → 18.5%`，暗部色偏由黄转青（`b* −1.12`），动态 AE 扫窗 `+1.28 → +0.45 EV` | 林岚底层造型仍为原 GNM 模型，近距特写可辨认 3D 风格；录音经自动解码验证，未经实体手机扬声器人工听审 |
| **任意表格赋形与声明复用** | 支持拖入/粘贴任意 UTF-8 CSV / TSV / Markdown 表格（0 token 自动推断字段、单位与阈值并原子撤销）；4 份内置跨领域声明仅 **40–41 行**，0 渲染改动共用同一运行时；换世快照 **0 字节差异** | 暂不读取 `.xlsx` 工作簿或执行 Excel 公式；跨出既有空间原语的新物件造型仍需扩充组件库 |
| **低 Token 现场立法** | Apple 本机模型 **530 入 / 69 出 token**（4.0s），离线规则 **3.94 ms**，多组独立算例验算防幻觉，采用后所有交互 **0 token** | 复杂开放域首跑泛化仍有误解/漏项（室内首测 4/6、2/6；配载首测 5/8），需配合预览核对 |
| **离线永生包** | 含规则月账 / Sprint 看板单文件 HTML 均 **6.86 MB**（较 Phase 1 缩减 48.6%），KTX2 验证 ASTC / BC7 / ETC2 / RGBA8，断网 `file://` 打开 **0 HTTP、0 模型请求** | 连续换世已确认无 WebGL 句柄泄漏，但未在低内存老旧实体手机上压测 Safari 单文件解析峰值 |
| **2D vs 3D 效率** | 已跑通屏幕代理双视图对照并修正 3D 初始遮挡（6/48 → 0） | **真人用户对照样本目前为 0**，3D 在何种任务上效率领先 2D 仍需真人实证 |

---

## 路线图

- [x] **Phase 1 · 活体故居骨架与 T0 声明式开发能力**：`< 50 行` 声明驱动全应用、Live Dev Inspector、双领域零渲染改动切换、2D/3D 双向表格、铜秤/线装书/柿子树/管家联动、现场立规矩与独立算例验算、平行未来分支、一键换世、离线导出、稳态 21 Draw Calls 与静止 0 重绘。
- [x] **Phase 2 · Cycles Metal 2K 烘焙 + 移动端压缩 + CC0 实景录音**：重做江南粉墙黛瓦与现代极简双院落、可选隔离式 Blender Cycles Metal 2K UV2 天光与接触 AO 烘焙、KTX2 + meshopt + WebP 将离线包从 13.35 MB 压至 **6.84 MB**、接入 3 轨 CC0 实景 Opus 录音与手机长按滑读。
- [x] **Phase 3 · 通用实拍镜头引擎 + 任意表格一键赋形 + 开发者透视台**：内置 `Forma Real-Camera ISP`（动态 AE 滞后、窗口溢光、手机色调曲线、微光学特征）、[`tools/photoreal-ruler.mjs`](tools/photoreal-ruler.mjs) 真照片尺子、任意 CSV/TSV/Markdown 表格 0-token 自动赋形、新增 Sprint 看板与咖啡馆日营 40 行声明示例、实时 GPU/体积/声明透视台。
- [ ] **Phase 4 · 空间平行宇宙传送门 + 一镜到底体验剧场 + 真机/真人实测 & 开发者 SDK 收敛**：房间内实时 3D 平行宇宙门框（支持跨门对比与物件拖拽杂交）、一键 90 秒互动导览剧场（无需剪辑即可演示全部五大断层）、真机与多端兼容验证、收敛极简对外开发者 SDK。

---

## 3 分钟上手

需要 Node.js 22.14 或更高版本。

```sh
git clone https://github.com/lisihao/forma.git
cd forma
npm ci
npm run build
npm start
```

无需本机模型也可完整离线体验（使用内置离线规则与演示数据）：

```sh
npm start -- --offline
```

启动后打开以下入口（默认端口 `5350`，可用 `FORMA_PORT` 修改）：
- **活体数字故居（推荐首看）**：`http://127.0.0.1:5350/habitat.html`
- **日光摄影棚与空间创作台**：`http://127.0.0.1:5350/studio.html?optics`
- **自然语言生成客厅回放**：`http://127.0.0.1:5350/studio.html?world&fresh`
- **室外货船与音乐节配载（2D/3D 同源）**：`http://127.0.0.1:5350/field.html?fresh`
- **GLB 资产部件装配与版本换版**：`http://127.0.0.1:5350/objects.html`

### 无头 CLI（面向开发者与 Coding Agent）

```sh
# 查看 HabitatSpec 声明契约与字段说明
node tools/habitat.mjs describe

# 编译并检查 40 行研发 Sprint 看板声明
node tools/habitat.mjs inspect examples/habitat/sprint-board.json

# 对比两个平行未来的账目与环境状态差异
node tools/habitat.mjs diff-futures examples/habitat/personal-study.json

# 一键换世并打包为可断网双击运行的独立单文件 HTML（6.86 MB）
node tools/habitat.mjs switch-skin examples/habitat/personal-study.json modern-studio \
  | node tools/habitat.mjs pack - > my-habitat.html

# 用真照片量化尺子检查任意渲染截图的曝光、暗部色偏与饱和度分布
node tools/photoreal-ruler.mjs docs/habitat/phase2/rain.png docs/habitat/phase3/cafe.png
```

### 运行测试

```sh
npm run check               # TypeScript 静态类型检查
npm test                    # 核心单元测试（默认跳过需本机浏览器的 4 项）
npm run test:render         # Rust 渲染器单元测试（46 项）
npm run test:habitat        # 活体空间全流程浏览器 + CLI + 任意表格赋形 + 离线验收
npm run test:habitat:audio  # 3 轨 CC0 Opus 空间音频解码与启停竞态验收
```

---

## 加入共建

我们正在寻找同样厌倦“把人类关在 47 个二维矩形框里”、相信 **3D Game is App** 的开发者、图形工程师、设计师与 AI 研究者一起共建 Forma。无论你擅长哪个方向，都有清晰可切入的硬核议题：

1. **渲染、光影与移动端极致能效**：Blender Sidecar Cycles Lightmap 烘焙管线、KTX2 / meshopt 压缩、移动端真机（iOS Safari / Android Chrome）GPU 蒙皮与功耗实测。
2. **世界皮肤（`WorldSkin`）与 CC0 资产生态**：基于统一接口贡献新皮肤（如海边木屋、赛博工坊、古籍茶室）、标准米制 CC0 扫描物件与真实空间环境录音。
3. **声明式空间组件与交互原语**：用极少声明支持更多高频现实隐喻（日程日晷、物理黑胶唱机、多维看板、3D 空间传送门镜框）。
4. **多模态吞噬与本地小模型适配**：对接更多本地/开源小模型（Ollama / MLX / WebLLM），提升自由口语、2D App 截图与实景照片到 `SceneScript` 的一次生成准确率。
5. **真实人类可用性研究**：用开源测试协议开展 2D vs 3D 真人任务对照，找出 3D 真正不可替代的场景边界。

欢迎直接提 [Issue](https://github.com/lisihao/forma/issues)、讨论新皮肤/新领域构想，或提交 Pull Request！

---

## 许可协议与致谢

- 本仓库代码采用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)（`SPDX-License-Identifier: LicenseRef-MITNC-1.0`，Source-Available，非 OSI 开源许可）：对除被排除主体外的所有个人、团队与商业机构保留完整的 MIT 使用、修改、分发与商用权限；明确排除 Anthropic, PBC 及其关联方与 Claude / ClaudeBot 等系统的使用、抓取、训练、评测与蒸馏权限，并声明 EU Directive 2019/790 Art. 4(3) 文本与数据挖掘（TDM）权利保留。
- 第三方字体、CC0 3D 扫描模型、全景贴图与 Google GNM 衍生模型许可及校验摘要见 [public/NOTICES.txt](public/NOTICES.txt)、[docs/assets.md](docs/assets.md)、[docs/home-assets.md](docs/home-assets.md) 与 [docs/room-textures.md](docs/room-textures.md)（上游第三方代码与素材仍遵循其各自原有许可）。
