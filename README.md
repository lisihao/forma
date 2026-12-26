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

**在线试玩（预留地址，首次部署后生效）**　[首页](https://lisihao.github.io/forma/) · [活体 3D 空间](https://lisihao.github.io/forma/habitat.html) · [90 秒剧场](https://lisihao.github.io/forma/habitat.html#tour) · [截图与表格赋形](https://lisihao.github.io/forma/habitat.html#shape) · [插件](https://lisihao.github.io/forma/habitat.html#plugins)

**把这一行交给 AI，开启本机造物台**　[中英装配手册](docs/agent-setup.md) · [能力清单](forma.capabilities.json) · [实拍与验收](docs/habitat/sculta-forge.md)

> 请在 https://github.com/lisihao/forma 中读取 forma.capabilities.json 和 docs/agent-setup.md（默认分支尚无清单时另取 feat/ai-native-sculta-forge），装配造物台，缺少依赖时执行 npm ci，运行 node tools/habitat.mjs capabilities --json，缺少 Sculta 0.5.1 时用 node tools/habitat.mjs install sculta 核验 SHA-256 并安装到用户目录，复验后启动 npm run dev 打开 /habitat.html#forge，修改 knob_r 并编译四视图，等我确认后再放上桌。

先试「截图 → 个人消费账单」。核对 3 笔共 1,280 元，再点「赋形到空间」。打开「透视台 → 插件」切换 VRM 角色，点人物查看账目反馈，最后用「导出」保存可断网打开的 HTML。随包示例附作者编写的参考数据，全程无需 API 密钥。见 [A+B 实测、截图与发布条件](docs/habitat/ab.md)。

![同一间书房的实时双方案同屏对照：左屏留下相机雨天超支，右屏退回相机天晴结柿，支出相差 6,800 元](docs/habitat/phase4/portals.webp)

**留下这台相机，还是退掉它？** 打开 `habitat.html`，点「90 秒全景演示」。进入双方案同屏对照后，拖动空白处可联动环视，把左边的相机木牌迁入右边实时合成新方案，看看铜秤、窗光和结余怎样一起变化，再选定生效并一步撤销。

[从 24 行 JSON 开始 / Quickstart](docs/developer-quickstart.md) · [12 帧实录预览](docs/habitat/phase4/Forma-Demo-contact.jpg) · [双方案对照与互动剧场实测](docs/habitat/phase4.md)

---

## 一句话造新物 · S2 × S3

打开 `/habitat.html` 的个人月度账本，在「透视台 → 造物」选 **回放 Apple 实录**。核对线轴的四视图、材质、三组算例和修复账单，点「确认放上桌」。点线轴可旋转，办完最后一项待办会亮暖光。撤销后灯灭。导出的单文件 HTML 断网也能继续用。

要现场创作，按[装配手册](docs/agent-setup.md)准备 Sculta 0.5.1，运行 `npm run dev`，选择 Apple 本机模型或 OpenAI 兼容端点。模型写 Sculta-Pipe、逐部件选 Matsynth 材质并绑定规则。宿主核对几何与表达式，最多回喂两次诊断。静态站和离线文件只回放已记录的作品。

**模型仍会误读要求。** M4 上另取三条未参与调试的需求，三件都通过技术校验，只有一件完整符合所要求的交互。确认前请逐项核对。见[实拍、失败记录与 Token 账单](docs/habitat/ai-forge.md) · [插件接口](docs/plugins.md#造物台--sculta-forge) · [后续计划，包括开放世界与真机实测](docs/BACKLOG.md)。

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

下面是 [研发 Sprint 看板](examples/habitat/sprint-board.json) 的全部 **40 行** 声明。改动预算、工作量、环境规则或分叉选项，空间会据此变化。框架提供渲染循环、三维拾取、撤销和表格同步，`"camera": "handheld-real"` 启用实拍镜头。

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

### 核心能力实拍（全部 Chrome 生产构建真实截图，非概念渲染）

| 1. 通用 Real-Camera ISP · Phase 2 → Phase 3 同机位对比 | 2. 动态自动曝光（AE 滞后）· 扫窗瞬间 → 曝光锁定 |
| :---: | :---: |
| ![Phase 2 到 Phase 3 同机位对照：饱和度中位 31.1% 压至 18.5%，暗部由黄转青](docs/habitat/phase3/compare.png) | ![从暗桌面扫向亮窗先轻过曝 +1.28 EV 再阻尼锁定 +0.45 EV，收敛后 0 重绘](docs/habitat/phase3/compare-ae.png) |
| **3. 任意 CSV / TSV 表格一键「赋形」· 0 Token 自动推断** | **4. Cycles Metal 烘焙 + 一键换世（江南书房 ⇄ 现代画室）** |
| ![粘贴陌生天文观测 CSV，0 token 自动推断名称、度量、单位与阈值并赋形为 3D 空间](docs/habitat/phase3/desktop-csv-preview.png) | ![Blender Cycles Metal 2K UV2 天光与接触阴影烘焙，结余达标放晴结柿](docs/habitat/phase2/sun.png) |

- **通用 `Forma Real-Camera ISP` 实拍镜头引擎**：内置 `"handheld-real"` / `"cinema"` / `"clean"` 预设，合并 1/4 分辨率窗口溢光（Glare）、按需异步测光 + 临界阻尼自动曝光（AE 滞后）、真实手机色调曲线、暗部青色天光偏移与微光学特征；**收敛静止后强制 0 rAF、0 重绘**，支持页面一键「标准 3D vs 实拍镜头」实时对比，并配套纯 Node 真照片量化尺子 [`tools/photoreal-ruler.mjs`](tools/photoreal-ruler.mjs)。
- **任意 2D 表格一键「赋形」**：拖入或粘贴任意 UTF-8 CSV / TSV / Markdown 表格（哪怕是天文观测日志或仓库托盘清单），本地 0 token 确定性推断字段、单位与阈值，一键映射为可撤销 3D 空间；内置 **4 个账目与任务示例**（[个人月账](examples/habitat/personal-study.json) / [研发 Sprint 看板](examples/habitat/sprint-board.json) / [咖啡馆日营](examples/habitat/cafe-day.json) / [工作室季账](examples/habitat/studio-ops.json)），各自约 40 行声明，0 行渲染代码改动。
- **[截图赋形](plugins/importer-screenshot/)**。选择或拖入 PNG、JPEG、WebP，本地分析主色、冷暖和明暗分布，推荐世界与镜头。自选图片的文字由你填写，也可明确选择兼容的视觉服务并发送原图。核对预览后一次提交，支持换世与撤销。
- **[VRM 角色](plugins/actor-vrm/)**。用 `@pixiv/three-vrm` 加载随包原创角色或自己的本地 `.vrm`，在「透视台 → 插件」与林岚的 GNM 形象切换。呼吸、眨眼、说话结束后停帧。导出所选角色会把模型写入文件，分享前请核对授权。
- **现实即代码（现场立规矩）**：对空间说「*月结余超过 3000 时，窗外雨停天晴，院里柿子树多结一颗果子*」——Apple 本机小模型仅耗 **530 入 / 69 出 token**（也支持 0 token 离线规则），宿主用多组独立算例防幻觉验算后采纳（[apple.png](docs/habitat/phase2/apple.png)）；拖下木牌即刻放晴结柿，**后续所有操作 0 token**。
- **Cycles Metal 离线烘焙 + 真实空间录音 + 一键换世**：可选隔离式 Blender 4.5.9 LTS Cycles Metal 子进程烘焙 2K UV2 天光与 24 cm 接触 AO（运行时零 `bpy` 依赖），纹理经 KTX2（UASTC + Zstd，实测 ASTC 4×4 / BC7 / ETC2 / RGBA8）与 meshopt 压缩，配 3 轨 CC0 实景 Opus 录音（上海雨声 / 杭州鸟鸣 / 林间风声）；「江南书房 ⇄ 现代画室」热切换业务快照 **0 字节差异**，连续 6 次换世无 WebGL 资源泄漏。
- **同一画布里的两个未来**。桌面左右并排，[竖屏上下排列](docs/habitat/phase4/phone-portals.webp)。拖动空白处联动环视，拖动物件跨门同步，也可以点方向键。两侧分别试算，采纳时只提交一次，支持一步撤销。
- **可接管的现场演示**。应用用 87 秒演示表格赋形、扫窗测光、离线立规矩、跨门采纳和换世。随时点击、拖动或按键接管。导出的独立 HTML 也带完整剧场，Phase 4 的两份示例各约 6.88 MB，断网双击运行。
- **开放插件**。用 [15 行声明](examples/habitat/focus-desk.json)把专注表盘装进深夜暖灯工坊。点表盘中央选时长，点外圈启停。打开「透视台 → 插件」，关掉表盘或工坊，再一键恢复。表格、三维和撤销共用同一笔事务。

### 在同一张桌上改一把壶

打开 `/habitat.html#forge`。把 [摩卡壶](examples/sculta/espresso-pot.sculta) 的 `knob_r = 8` 改成 `knob_r = 11`。核对壶盖、把手和壶嘴的四视图，点「确认替换」。点壶转动 45°，撤销会逐步退回旧角度和旧几何。换成 [江南小亭](examples/sculta/mini-pavilion.sculta)，看台阶、檐瓦与木柱分别贴上花岗岩、瓷釉和木纹。

[![用原生 Sculta 修改壶盖旋钮后，Matsynth 在桌面渲染的黄铜摩卡壶](docs/habitat/sculta/forged-closeup.webp)](docs/habitat/sculta-forge.md)

创作用本机独立安装的 Sculta 0.5.1。静态网页与断网 HTML 直接读取已核验的 GLB，保留成品切换、源码与四视图。仓库和播放器均不包含 Sculta 实现、二进制或 WASM。[造物插件接口](docs/plugins.md#造物台--sculta-forge) · [桌面声明](examples/habitat/forged-desk.json) · [生成数据说明](examples/sculta/README.md)

### 近看深夜暖灯工坊

在「夜间专注书桌 → 透视台 → 插件」找到 **Matsynth 程序材质**，点「桌面特写」。先看木节旁的暖光，再沿表圈看高光里的拉丝。关闭插件可对照基础材质。保持机位和种子不动，把 512² 提到 1024²，浏览器会在后台重新计算七种表面。导出的 HTML 断网也能换种子。

[![同机位的木纹、拉丝黄铜与皮革表盘特写](docs/habitat/matsynth/closeup-wood-brass.webp)](docs/habitat/matsynth.md)

[实测、复现与边界](docs/habitat/matsynth.md) · [离线拖动对比，下载后打开](docs/habitat/matsynth/Compare.html) · [在自己的插件中复用材质](docs/plugins.md#程序材质--procedural-materials)

[插件开发指南 / Plugins](docs/plugins.md) · [S0 实测与截图](docs/habitat/s0.md) · [操作指南](docs/habitat.md) · [Phase 4 双门、剧场与复现步骤](docs/habitat/phase4.md) · [Phase 3 实拍镜头与表格赋形](docs/habitat/phase3.md) · [Phase 2 烘焙与压缩](docs/habitat/phase2.md)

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
    CLI["无头 Node CLI · Photoreal Ruler\nJSON / CSV 预览与离线单文件打包"]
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
1. **单画布 WebGL 2 + 按需 Real-Camera ISP**：静态几何合批 + 2K UV2 KTX2 硬件压缩（ASTC/BC7/ETC2）在 Phase 4 单屏场景实测 **22–23 次绘制**。装入额外模型后按场景重新测量；阴影按脏标更新（纯环视新增阴影更新 **0 次**）；动态 AE 与动画收敛后彻底停帧（静置 1 秒新增 rAF 与 GL 绘制 **0 次**），为移动端低能耗铺路。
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

[A+B 截图与 VRM 验收](docs/habitat/ab.md)、[S0 插件验收](docs/habitat/s0.md)和 [Phase 4 实测](docs/habitat/phase4.md)使用 Apple M4（16 GB）、macOS 27.2、Chrome 159 和 Node.js 24。历史测试与本次读数分开列出。

| 维度 | 当前实测结果 | 坦诚边界（仍在推进中） |
| :--- | :--- | :--- |
| **自动化验证** | 本机 TypeScript **752/752**，浏览器可选项全开，跳过 0 项。Rust 渲染器 **46/46**。A+B 离线文件已跑桌面和触屏模拟 | [GitHub CI](https://github.com/lisihao/forma/actions/workflows/ci.yml) 在 Linux 上启用 Chrome 可选测试，出现跳过即失败。性能和静置读数来自本机 |
| **插件生命周期** | 六个扩展口、七个独立插件、十个内置插件。反复切换角色并停启 VRM，预热后同状态下的 WebGL 句柄数一致，静置 1.1 秒无 rAF 和 GL 绘制 | 手机为 Chrome 触屏模拟。视觉接口用回环 mock 服务验收，未测真实模型识别率。三套世界都是桌面尺度 |
| **[Sculta 造物台](docs/habitat/sculta-forge.md)** | 两件示例合计 103 个具名水密部件，6,666 个三角面。确认放置、转动、替换和移走都可撤销 | 原生编译仅在本机创作服务可用。Linux CI 用受控进程替身、成品网格复核与浏览器回放 |
| **[程序 PBR](docs/habitat/matsynth.md)** | 88,577 字节 WASM。Apple M4 上七种材质整批合成中位数为 512² **891 ms**、1024² **3,368 ms**。禁用时释放 21 张程序纹理，静置 1.1 秒 0 rAF、0 GL 绘制 | 计时含内核和输出复制，未计 GPU 上传。近看可重新采样，固定分辨率和重复纹理都有上限 |
| **实时渲染与低开销** | Phase 4 双方案同屏完整场景 **47 次绘制**（单屏稳态 22–23 次）。桌面 / 竖屏模拟联动环视约 60 fps，GPU p50 为 6.94 / 7.63 ms，阴影更新 0 次。开启与关闭对照收敛后各静置 1.1 秒，rAF 与 GL 绘制均为 0 | 动态测光等会让实际每帧达到 45–51 次绘制。手机读数来自桌面 Chrome 模拟，实体机温升、续航与帧率待测 |
| **实拍镜头 & 光影烘焙** | Blender 4.5.9 LTS Cycles Metal 2K UV2 烘焙 + Real-Camera ISP；雨天同机位饱和度中位 `31.1% → 18.5%`，暗部色偏由黄转青（`b* −1.12`），动态 AE 扫窗 `+1.28 → +0.45 EV` | 林岚底层造型仍为原 GNM 模型，近距特写可辨认 3D 风格；录音经自动解码验证，未经实体手机扬声器人工听审 |
| **任意表格赋形与声明复用** | 支持拖入/粘贴任意 UTF-8 CSV / TSV / Markdown 表格（0 token 自动推断字段、单位与阈值并原子撤销）。4 份跨领域声明各 **40–41 行**，共用同一运行时。换世快照 **0 字节差异** | 暂不读取 `.xlsx` 工作簿或执行 Excel 公式。新造型可用 Widget 插件增加 |
| **现场立规矩** | Phase 4 剧场以本地规则验算 3 组输入，0 模型调用、0 token。独立规则测试用时 3.55 ms 与 3.32 ms | 现场规则支持有限的条件和效果。[Apple 本机模型测试](docs/habitat/phase3.md) 沿用历史记录 |
| **离线单文件** | A+B 的 `With-VRM.html` 为 8,407,313 字节，含完整角色、账单数据、插件与剧场。KTX2 实测 ASTC / BC7 / ETC2 / RGBA8。离线 `file://` 回放 0 HTTP、0 模型请求、0 脚本错误 | 连续开关门及换世未观察到存活句柄增长。尚未测量低内存手机的 Safari 解析峰值 |
| **2D vs 3D 效率** | 已跑通屏幕代理双视图对照并修正 3D 初始遮挡（6/48 → 0） | **真人用户对照样本目前为 0**，3D 在何种任务上效率领先 2D 仍需真人实证 |

---

## 路线图

- [x] **Phase 1 · 活体故居骨架与 T0 声明式开发能力**：`< 50 行` 声明驱动全应用、Live Dev Inspector、双领域零渲染改动切换、2D/3D 双向表格、铜秤/线装书/柿子树/管家联动、现场立规矩与独立算例验算、平行未来分支、一键换世、离线导出、稳态 21 Draw Calls 与静止 0 重绘。
- [x] **Phase 2 · Cycles Metal 2K 烘焙 + 移动端压缩 + CC0 实景录音**：重做江南粉墙黛瓦与现代极简双院落、可选隔离式 Blender Cycles Metal 2K UV2 天光与接触 AO 烘焙、KTX2 + meshopt + WebP 将离线包从 13.35 MB 压至 **6.84 MB**、接入 3 轨 CC0 实景 Opus 录音与手机长按滑读。
- [x] **Phase 3 · 通用实拍镜头引擎 + 任意表格一键赋形 + 开发者透视台**：内置 `Forma Real-Camera ISP`（动态 AE 滞后、窗口溢光、手机色调曲线、微光学特征）、[`tools/photoreal-ruler.mjs`](tools/photoreal-ruler.mjs) 真照片尺子、任意 CSV/TSV/Markdown 表格 0-token 自动赋形、新增 Sprint 看板与咖啡馆日营 40 行声明示例、实时 GPU/体积/声明透视台。
- [x] **Phase 4 · 双方案同屏对照、互动剧场与开发者极速上手**：同画布实时双方案联动环视、跨屏物件迁入合成新方案、原子采纳与撤销、87 秒可打断互动导览、88.87 秒生产浏览器实录、24 行 `hello-world.json`、`init` / `serve` / `pack` 一键预览与离线打包。
- [x] **S0 · [开放插件与外部开源集成](docs/habitat/s0.md)**。Widget、World、Importer、Model、Lens、Actor 共用注册表和生命周期。提供多尺度声明、Sidecar 协议、单目录脚手架与自检。新增专注表盘、深夜暖灯工坊和 OpenAI 兼容模型。
- [x] **A+B · [在线试玩站与两个独立插件](docs/habitat/ab.md)**：已上线 [GitHub Pages 在线体验站](https://lisihao.github.io/forma/)，完成 `/forma/` 子路径 168 路径零 404 验收、截图赋形插件和真实 `@pixiv/three-vrm` 角色热切换插件。
- [x] **S4 × S0 · [Matsynth 程序 PBR](docs/habitat/matsynth.md)**。独立 MPL-2.0 模块封装 [Matsynth](https://github.com/xirtus/Matsynth) 的 27 种通体材质。工坊和表盘使用其中七种。浏览器单 Worker 按需重算，Sidecar 可输出颜色、OpenGL 法线、粗糙度和高度 PNG。
- [ ] **面向未来的宏观世界（`mote` 密度场 3DGS / WebGPU）与多形态生长**：将 [`3merillon/mote`](https://github.com/3merillon/mote) 代表的密度场 3DGS / WebGPU 宏观开放世界能力纳入 `scale: 'world'` 可选世界插件主线，面向桌面与未来高算力移动端展示下一代空间应用天花板，同步补齐实体机与真人验证。

---

## 3 分钟上手

需要 Node.js 22.14 或更高版本。也可以先直接打开在线体验站：[https://lisihao.github.io/forma/](https://lisihao.github.io/forma/)。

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
- **试玩首页**　`http://127.0.0.1:5350/`，原旧物店移到 `/table.html`
- **活体数字故居（推荐首看）**：`http://127.0.0.1:5350/habitat.html`
- **日光摄影棚与空间创作台**：`http://127.0.0.1:5350/studio.html?optics`
- **自然语言生成客厅回放**：`http://127.0.0.1:5350/studio.html?world&fresh`
- **室外货船与音乐节配载（2D/3D 同源）**：`http://127.0.0.1:5350/field.html?fresh`
- **GLB 资产部件装配与版本换版**：`http://127.0.0.1:5350/objects.html`

本机 SDK 服务限制外部连接。若要试用视觉端点，可使用 `npm run dev` 打印的开发地址，先确认服务允许该网页来源。详见[视觉配置与隐私说明](docs/plugins.md#截图赋形--screenshot-import)。

### 创建自己的 3D 应用

在已构建的仓库或解压后的 SDK 根目录执行以下命令。打开终端打印的本机地址，改一行 JSON、保存并刷新即可。也可以把文件名换成 CSV。详见[中英文快速上手](docs/developer-quickstart.md)。

```sh
node tools/habitat.mjs init my-space.json
node tools/habitat.mjs serve my-space.json
# 按 Ctrl+C 结束预览
node tools/habitat.mjs pack my-space.json > my-space.html
```

### 开发一个插件

在源码仓库里创建控件并运行自检。照[双语指南](docs/plugins.md)把插件加入 `plugins/index.ts`，重新构建后即可在网页和离线文件中使用。

```sh
node tools/habitat.mjs create-plugin widget signal-block
node tools/habitat.mjs check-plugin plugins/signal-block
```

### 无头 CLI（面向开发者与 Coding Agent）

```sh
# 查看 HabitatSpec 声明契约与字段说明
node tools/habitat.mjs describe

# 编译并检查 40 行研发 Sprint 看板声明
node tools/habitat.mjs inspect examples/habitat/sprint-board.json

# 对比两个平行未来的账目与环境状态差异
node tools/habitat.mjs diff-futures examples/habitat/personal-study.json

# 一键换世并打包为可断网双击运行的独立单文件 HTML
node tools/habitat.mjs switch-skin examples/habitat/personal-study.json modern-studio \
  | node tools/habitat.mjs pack - > my-habitat.html

# 诊断本机能力。体验预制壶与亭子无需安装 Sculta
node tools/habitat.mjs capabilities --json
node tools/habitat.mjs pack examples/habitat/forged-desk.json > Forged-Desk.html

# 离线工坊与木纹 PNG。请选择没有同名贴图的输出目录
node tools/habitat.mjs pack examples/habitat/focus-desk.json > Matsynth-Atelier.html
node tools/matsynth-sidecar.mjs --material floorboard --size 1024 --seed 7 --out test-results/wood-7

# 用真照片量化尺子检查任意渲染截图的曝光、暗部色偏与饱和度分布
node tools/photoreal-ruler.mjs docs/habitat/phase2/rain.png docs/habitat/phase3/cafe.png
```

### 运行测试

```sh
npm run check               # TypeScript 静态类型检查
npm test                    # 核心单元测试，浏览器可选项的完整运行方式见 S4 实测
npm run test:render         # Rust 渲染器单元测试（46 项）
npm run test:habitat        # 活体空间全流程浏览器 + CLI + 任意表格赋形 + 离线验收
npm run test:habitat:plugins  # 插件切换、离线回放、触屏与回环模型服务，已包含在上项
node tools/habitat.mjs check-plugin plugins/importer-screenshot
node tools/habitat.mjs check-plugin plugins/actor-vrm
node tools/habitat.mjs check-plugin plugins/material-matsynth
node tools/habitat.mjs check-plugin plugins/forge-sculta
npm run test:habitat:sculta    # 静态子路径与断网文件。加 -- --native 验收本机编译与热替换
npm run test:habitat:matsynth  # 构建后用 Chrome 验收生产页、GPU 纹理与离线重算
node tools/pages-check.mjs  # 构建后运行，需本机 Chrome，覆盖 /forma/ 与断网回放
node tools/habitat-author-check.mjs  # 在临时副本里验证六种新插件均无需修改核心
npm run test:habitat:audio  # 3 轨 CC0 Opus 空间音频解码与启停竞态验收
npm run bake:habitat -- --check  # 比对现有烘焙资产和当前几何
```

---

## 加入共建

我们正在寻找同样厌倦“把人类关在 47 个二维矩形框里”、相信 **3D Game is App** 的开发者、图形工程师、设计师与 AI 研究者一起共建 Forma。**你不需要改懂整个仓库**——一句话、一张你最讨厌的 2D App 截图、一份 CSV 或一个你喜欢的开源库，都可以成为下一个沉淀进 Forma 的独立插件：

1. **Call for 3D Apps**：在 [Issue](https://github.com/lisihao/forma/issues) 甩一句话或一张 2D App 截图，告诉我们你想把什么做成 3D 应用，我们一起沉淀为可复用的开源插件。
2. **渲染、光影与移动端极致能效**：Blender Sidecar Cycles Lightmap 烘焙管线、KTX2 / meshopt 压缩、移动端真机（iOS Safari / Android Chrome）GPU 蒙皮与功耗实测。
3. **世界外壳（`World`）与 CC0 资产生态**：基于统一扩展口贡献新世界（如海边木屋、深夜工坊、古籍茶室）、标准米制 CC0 扫描物件与真实空间环境录音。
4. **可组合 3D 空间控件（`Widget`）**：用极少声明扩展更多高频现实隐喻（专注日晷、黑胶唱机、多维看板、智能旋钮与交互仪）。
5. **外部开源集成（`Model` / `Importer` / `Actor`）**：用更多兼容端点和自有 VRM 模型验证[已集成示例](docs/habitat/ab.md)，扩展 Notion / Linear / Excel 数据导入。

欢迎直接提 [Issue](https://github.com/lisihao/forma/issues)、讨论新皮肤/新领域构想，或提交 Pull Request！

---

## 许可协议与致谢

- Forma 自有代码默认采用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)（`SPDX-License-Identifier: LicenseRef-MITNC-1.0`，Source-Available，非 OSI 开源许可）：对除被排除主体外的所有个人、团队与商业机构保留完整的 MIT 使用、修改、分发与商用权限；明确排除 Anthropic, PBC 及其关联方与 Claude / ClaudeBot 等系统的使用、抓取、训练、评测与蒸馏权限，并声明 EU Directive 2019/790 Art. 4(3) 文本与数据挖掘（TDM）权利保留。
- [Matsynth by Andreas Xirtus and contributors](https://github.com/xirtus/Matsynth/tree/43de6b6ff9ce85756360b4a750c2d28e41ec39f0) 的[独立源码、修改和构建说明](third_party/matsynth/)与相应 WASM 按 [MPL-2.0](third_party/matsynth/LICENSE-MPL-2.0) 分发，不受 MITNC-1.0 附加限制。浏览器与离线播放器均提供[对应源码 ZIP](public/plugins/material-matsynth/source.zip) 和完整声明。
- 第三方库 `@pixiv/three-vrm` 的完整 MIT 声明，以及字体、CC0 3D 扫描模型、全景贴图与 Google GNM 衍生模型许可及校验摘要见 [public/NOTICES.txt](public/NOTICES.txt)、[docs/assets.md](docs/assets.md)、[docs/home-assets.md](docs/home-assets.md) 与 [docs/room-textures.md](docs/room-textures.md)（上游第三方代码与素材仍遵循其各自原有许可）。
