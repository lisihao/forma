# Forma · 赋形

> **让意图成形，让世界可用。**  
> *Give intent form. Make the world interactive.*
>
> **Web 1.0 was pages. Web 2.0 was apps. Forma is worlds you actually live in.**  
> *Built by AI once. Verifiable forever. Zero tokens to live in.*

[![CI](https://github.com/lisihao/forma/actions/workflows/ci.yml/badge.svg)](https://github.com/lisihao/forma/actions/workflows/ci.yml)
[![License: MITNC-1.0 (No Anthropic/Claude)](https://img.shields.io/badge/License-MITNC--1.0_No_Anthropic%2FClaude-c0392b.svg)](LICENSE)
[![Node >= 22.14](https://img.shields.io/badge/Node-%3E%3D22.14-3c873a.svg)](package.json)

[核心愿景](#为什么需要-forma) · [活体故居演示](#46-行声明造出一座活体数字故居) · [技术架构](#技术架构) · [实测进展](#当前实测进展与边界) · [四阶段路线图](#路线图) · [快速上手](#3-分钟上手) · [加入共建](#加入共建)

![相机移出铜秤后，江南书房雨停天晴，窗外柿树低枝亮起一颗红柿子](docs/habitat/sun.png)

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

## 46 行声明，造出一座「活体数字故居」

在传统前端里，做一个带 3D 场景、物理倾斜铜秤、2D/3D 双向同步表格、自然语言立规矩、平行未来对比、一键换肤、撤销重做和离线单文件导出的应用，通常需要数千行散落胶水代码。

在 Forma 里，开发者或 AI 只需编写一份 **46 行** 的声明（[personal-study.json](examples/habitat/personal-study.json)）：**0 行渲染循环、0 行 Raycaster 拾取代码、0 行撤销栈、0 行 2D 表格同步胶水。**

```json
{
  "meta": {
    "id": "personal-study",
    "title": "个人月度账本",
    "skin": "jiangnan-study",
    "currency": "CNY",
    "budget": 8000,
    "monthlyIncome": 12000
  },
  "ledger": [
    {"id":"rent","name":"房租","amount":3200,"included":true,"category":"居住"},
    {"id":"food","name":"日常餐食","amount":1050,"included":true,"category":"餐饮"},
    {"id":"travel","name":"通勤","amount":350,"included":true,"category":"出行"},
    {"id":"camera","name":"复古胶片相机","amount":6800,"included":true,"category":"爱好"}
  ],
  "tasks": [
    {"id":"edit","name":"校对书稿","urgency":3,"done":false,"tags":["出版"]},
    {"id":"cover","name":"绘制封面","urgency":2,"done":false,"tags":["出版"]},
    {"id":"print","name":"冲洗照片","urgency":1,"done":false,"tags":["影像"]},
    {"id":"post","name":"寄送样片","urgency":2,"done":false,"tags":["影像"]}
  ],
  "envBindings": [
    {"id":"balance","title":"收支天平","when":"budget > 0","target":"scaleTilt","value":"max(-0.28,min(0.28,(spent / budget - 1) * 0.6))","unit":"rad"},
    {"id":"lamp","title":"超支警示","when":"over > 0","target":"lampGlow","value":"1"}
  ],
  "portals": [
    {"title":"留下相机","ledgerId":"camera","included":true},
    {"title":"退回相机","ledgerId":"camera","included":false}
  ]
}
```

### 五大断层能力实拍（全部真实运行截图，非概念渲染）

| 1. 雨天超支 · 铜秤压斜 & 管家预警 | 2. 一键换世 · 现代极简画室（0 字节数据丢失） |
| :---: | :---: |
| ![雨天超支，复古相机压斜铜秤，桌面红光预警，林岚提示超支](docs/habitat/rain.png) | ![一键换世到现代极简画室，账本、书册关联与柿子树状态 0 字节丢失](docs/habitat/modern.png) |
| **3. 手机竖屏 `390×844` · 稳态 21 Draw Calls** | **4. 内置开发者透视台 · 热改声明 & 实时 GPU 监控** |
| ![手机 390x844 竖屏活体故居](docs/habitat/phone.png) | ![手机端开发者透视台，实时查看 48 行源码与 21 Draw Calls、0 静止重绘](docs/habitat/phone-inspector.png) |

- **吞噬 2D 表格**：点击「表格」直接编辑或粘贴 CSV 账单/待办，点「赋形」回到 3D 书房，2D 与 3D 共用同一份 `Workspace` 实时同步（[table.png](docs/habitat/table.png)）。
- **现实即代码（现场立规矩）**：对书房说「*月结余超过 3000 时，窗外雨停天晴，院里柿子树多结一颗果子*」——Apple 本机小模型仅耗 **530 入 / 69 出 token**（也支持 0 token 离线规则），宿主用 3 组独立算例防幻觉验算后采纳（[apple.png](docs/habitat/apple.png)）；拖下相机木牌，雨声渐歇、暖阳透过木格窗洒满案头、窗外低枝亮出红柿子，**后续所有操作 0 token**。
- **平行未来对比**：一键分叉出两个真实可操作的 `Workspace` 未来（「留下相机」vs「退回相机」），自由穿行试验后点击「就活在这个未来」原子提交，一步撤销（[futures.png](docs/habitat/futures.png)）。
- **零渲染代码跨领域复用**：同一运行时直接切换至 43 行的[工作室季度经费与里程碑声明](examples/habitat/studio-ops.json)，0 行渲染代码修改。
- **离线永生导出**：一键导出独立 HTML，在断网 `file://` 下双击打开，0 HTTP 请求、0 模型请求，账目、规则、皮肤切换与撤销重做全部活着。

详见[活体故居完整开发指南与实测记录](docs/habitat.md)。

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
    R3D["单画布 WebGL 2（AgX + PMREM）\n静态合批 · 脏标阴影 · 静止 0 重绘\n原生预留 UV2 Lightmap 接口"]
    R2D["同源 2D 表格 / 货位图\nLive Dev Inspector"]
    SKIN["WorldSkin 世界皮肤\n（江南书房 ⇄ 现代画室 · 0 字节状态耦合）"]
    AUD["Web Audio 空间环境音\n（雨声 / 鸟鸣 / 落桌拟音）"]
    CLI["无头 Node CLI &\n离线单文件 HTML 打包"]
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
1. **单画布 WebGL 2 + 极低 GPU 调用**：静态几何合批将稳态压至 **21 Draw Calls**；阴影按脏标更新（纯环视新增阴影更新 **0 次**）；过渡动画收敛后立即停帧（静置 1 秒新增绘制 **0 次**），为移动端低能耗铺路。
2. **宿主不信任 AI，算例与量纲兜底**：AI 永远只输出受限结构化草案，无权执行任意脚本或联网写外部服务；公式与规则必须通过全仓唯一的[有界表达式编译器](src/engine/expression.ts)与独立算例验算，预览确认后方能进入 `Workspace`。
3. **资产、身份、承托与计价分离**：支持静态 glTF/GLB 导入（含线性空间 PBR 贴图与第二套纹理坐标 `TEXCOORD_1` / Lightmap 槽位）、部件稳定身份与跨版本替换；拆下沙发靠垫或挪动物件不破坏商品归属与计价。
4. **视觉皮肤与业务状态零耦合**：`WorldSkin` 仅保存在外层信封；实测「江南书房 ⇄ 现代画室」切换前后，6,188 字节 `Workspace` 业务快照逐字节差异为 **0**。
5. **诚实度量、拒绝自嗨**：所有基准严格区分冻结盲测首跑与迭代回归，如实公布失败用例、包体短板、未测项（如实体手机功耗与真人样本为 0）。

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

所有数据实测于 Apple M4（16 GB）、macOS 27.2、Chrome 159、Node.js 24、Rust 1.99，对应提交 `4e632f2`（[CI 全绿记录](https://github.com/lisihao/forma/actions)）。

| 维度 | 当前实测结果 | 坦诚边界（仍在推进中） |
| :--- | :--- | :--- |
| **自动化验证** | TypeScript 测试 **612/612**（含浏览器可选项 0 跳过）、Rust 渲染器 **46/46**、生产构建与 GitHub CI 全绿 | 实体手机真机帧率/功耗与跨品牌 GPU 矩阵尚未覆盖 |
| **手机低 GPU 调用** | 活体故居桌面/390×844 竖屏稳态 **21 Draw Calls**；纯环视阴影更新 **0 次**；过渡收敛后静置 1 秒重绘 **0 次** | 手机数据目前来自桌面 Chrome 触屏模拟，未采实体机整机功耗 |
| **低 Token 现场立法** | 活体故居 Apple 本机模型 **530 入 / 69 出 token**（3.37s），离线规则 **3.21 ms**，采用后交互 **0 token** | 复杂开放域首跑泛化仍有误解/漏项（室内首测 4/6、2/6；配载首测 5/8），需配合预览核对 |
| **声明复用度** | 活体故居「个人月账（46 行）」与「工作室季账（43 行）」0 渲染改动共用同一运行时；换世快照 **0 字节差异** | 跨出既有原型组件的新造型仍需补充资产与通用空间组件库 |
| **离线永生包** | 导出单文件 HTML 断网 `file://` 打开 **0 HTTP、0 模型请求**，全部交互与撤销可用 | 当前含规则离线包约 **13.3 MB**（人物纹理仍为 PNG），正在 Phase 2 压缩至 **≤ 8 MB** |
| **2D vs 3D 效率** | 已跑通屏幕代理双视图对照并修正 3D 初始遮挡（6/48 → 0） | **真人用户对照样本目前为 0**，3D 在何种任务上效率领先 2D 仍需真人实证 |

---

## 路线图

- [x] **Phase 1 · 活体故居骨架与 T0 声明式开发能力**：`< 50 行` 声明驱动全应用、Live Dev Inspector、双领域零渲染改动切换、2D/3D 双向表格、铜秤/线装书/柿子树/管家联动、现场立规矩与独立算例验算、平行未来分支、一键换世、离线导出、稳态 21 Draw Calls 与静止 0 重绘。
- [ ] **Phase 2 · 电影级画质跃迁 & 离线包 ≤ 8 MB 瘦身（进行中）**：江南院落建筑细节升级（粉墙黛瓦/青石地坪）、可选外部 **Blender Sidecar（独立进程隔离 GPLv3）Cycles Metal 烘焙 2K UV2 Lightmap**、人物与几何压缩（WebP/KTX2 + meshopt）将单文件离线包压至 **≤ 8 MB**、真实 CC0 空间环境录音替换。
- [ ] **Phase 3 · 空间传送门 & 多模态世界吞噬 & 移动端深化**：房间内真 3D 平行宇宙传送门镜框（跨门拖物合并）、图片/视频/旧 2D App 截图多模态翻建与 3D 重建适配器、按手机实测数据推进 GPU 蒙皮与真机功耗剖析。
- [ ] **Phase 4 · 90 秒标杆实录 & 真人任务对照 & 核心收敛**：一镜到底 90 秒核弹级演示、小样本真人 2D/3D 任务对照、收敛统一对外 SDK 与 `.forma` 开放格式规范。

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

# 编译并检查 43 行工作室声明
node tools/habitat.mjs inspect examples/habitat/studio-ops.json

# 对比两个平行未来的账目与环境状态差异
node tools/habitat.mjs diff-futures examples/habitat/personal-study.json

# 一键换世并打包为可断网双击运行的独立单文件 HTML
node tools/habitat.mjs switch-skin examples/habitat/personal-study.json modern-studio \
  | node tools/habitat.mjs pack - > my-habitat.html
```

### 运行测试

```sh
npm run check           # TypeScript 静态类型检查
npm test                # 核心单元测试（默认跳过需本机浏览器的 4 项）
npm run test:render     # Rust 渲染器单元测试（46 项）
npm run test:habitat    # 活体故居全流程浏览器 + CLI + 离线 HTML 验收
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
