[![Forma 赋形，3D Game is App。点击进入临海山谷的山海茶会](docs/visuals/forma-valley.webp)](https://lisihao.github.io/forma/habitat.html#island-beacon)

# 造一个能运行的世界

> **让意图成形，让世界可用。**<br>
> *Give intent form. Make the world interactive.*
>
> **Web 1.0 was pages. Web 2.0 was apps. Forma is worlds you actually live in.**<br>
> *Built by AI once. Verifiable forever. Zero tokens to live in.*

**[Forma · 赋形](#forma-五大核心要素)** 是一个 3D 空间应用开发框架原型。你可以让 AI 起草蓝图，自己改规则，再把整个世界装进一个 HTML 文件。朋友收到后，断网也能接着玩。

**[试玩茶席](https://lisihao.github.io/forma/habitat.html#world)**　[愿景](#为什么需要-forma)　[创作](#改一个世界)　[架构](#一把茶壶怎样成为应用的一部分)　[共建](#加入共建)　[路线图](#研发路线图)

## 从山谷飞到茶席

[打开山海茶会](https://lisihao.github.io/forma/habitat.html#island-beacon)。切到「鸟瞰」，点露台回到桌前。**点一下壶，看看它会给哪只杯子倒茶。**

[![茶席运行实拍。第三杯正在接茶，前两杯已满，后两杯还空着](docs/habitat/ecs-world/pour.webp)](https://lisihao.github.io/forma/habitat.html#island-beacon)

前两杯满了，壶会跳过它们。第五杯满时，航标灯亮起。撤销一次，第五杯变空，灯熄灭。也可以只倒一杯就导出 HTML，断网打开后从第二杯接着倒。

**换个世界，试试另一种选择。** 在[平行未来互动剧场](https://lisihao.github.io/forma/habitat.html#tour)里，一边买下相机，一边退掉相机。随时接管，把左边的相机拖到右边。预算和天气跟着变，右边刚完成的待办依然保留。

[![江南书房的两个未来，左侧超支下雨，右侧结余放晴](docs/habitat/phase4/portals.webp)](https://lisihao.github.io/forma/habitat.html#tour)

## 为什么需要 Forma

**为什么到了今天，人类每天还要活在 1973 年施乐帕克研究中心（Xerox PARC）发明的“二维纸片隐喻”里？**

窗口、文件夹、列表、勾选框、下拉菜单——这套范式诞生于硬件连一个三维球体都画不出来的年代。人类大脑进化了一亿年，天生擅长**空间记忆宫殿、物理重量、光影情绪、声音氛围与面对面交谈**，但现代软件把我们的人生切碎关进了 47 个彼此孤立的扁平矩形框里。

**Forma 的信念很简单：3D Game is App.**<br>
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

## 一把茶壶怎样成为应用的一部分

在[茶席蓝图](examples/habitat/tea-ceremony.world.json)里，茶壶声明一次倒多少、倒给谁。五只杯子共用一份几何，各自记住水位。下面这张架构示意图沿着一份蓝图，追到最终可以带走的应用。

<picture>
  <source media="(max-width: 900px)" srcset="docs/visuals/architecture-mobile.webp">
  <img src="docs/visuals/architecture.webp" width="100%" alt="Forma 茶席架构示意。World IR 定义物件与规则，编译器装配 Sculta 几何和 Matsynth 材质，Micro-ECS 处理斟茶，Workspace 保存水位与撤销历史，WebGL 2 绘制场景，可导出离线 HTML。">
</picture>

[放大架构图](docs/visuals/architecture.webp) · [两条创作路径](docs/architecture.md#两条创作路径) · [从蓝图读到源码](docs/architecture.md#沿着一次点击读源码) · [茶席运行记录](docs/habitat/ecs-world.md)

**模型负责起草，用户决定采纳。** 编译器检查几何、材质绑定和规则。采纳后，斟茶、算账、切换场景和撤销都不需要再次请求模型。想改世界时，可以回到蓝图继续创作。

## 改一个世界

### 直接在浏览器里改

[在窗边挂一盏赢来的灯](docs/habitat/co-built-home.md)。从本地首页进入「共建家与星灯渡口」，和林岚一起接星。也可以在「改造世界」里把卡带的奖励改成月光风铃，导出给另一个人从头玩。

[让第二杯点亮一盏薄荷绿灯](docs/habitat/q2-remix.md)。从山海茶会导出带 World IR 的单文件，在浏览器里打开「改造世界」，把 `cup5_level >= 1` 改成 `cup2_level >= 1`，把灯色改成 `mint`。点「重编译并应用」，再导出发给朋友。

打开[表格赋形](https://lisihao.github.io/forma/habitat.html#shape)，粘贴下面三行，确认「度量列」为 `amount`，把阈值设为 50，再进入空间。拿走「画框」这块木牌，总量从 90 降到 30，天平翻转，窗外放晴。

```csv
name,amount,category
咖啡,30,日常
画框,60,学习
```

还可以打开[个人月账](https://lisihao.github.io/forma/habitat.html)，点「立规矩」，试试这句话。

> 月结余超过 3000 时，窗外雨停天晴，院里柿子树多结一颗果子。

### 从 24 行声明开始

本机需要 Node.js 22.14 或更新版本。下面的命令会复制[咖啡预算示例](examples/habitat/hello-world.json)，启动预览并打印访问地址。

```sh
git clone https://github.com/lisihao/forma.git
cd forma
npm ci
npm run build
node tools/habitat.mjs init my-space.json
node tools/habitat.mjs serve my-space.json
```

把 `my-space.json` 中的 `"amount": 30` 改成 `"amount": 60`，保存后刷新。预算只有 50 元，秤盘会沉下去。按 Ctrl+C 停止预览后，运行 `node tools/habitat.mjs pack my-space.json > my-space.html` 就能分享。

[第一个空间](docs/developer-quickstart.md) · [40 行 Sprint 看板](examples/habitat/sprint-board.json) · [空间 SDK](docs/spatial-sdk.md) · [平行未来与撤销](docs/habitat/phase4.md)

### 让 AI 参与创作

> 建一间深夜海边咖啡馆。原料支出达到 800 元时点亮航标灯，灵感卡积到两张时让手冲壶升起倾斜。

[![潮汐咖啡馆实拍。桌上有手冲壶、预算航标灯和专注表盘](docs/habitat/world-ir/night.webp)](docs/habitat/world-ir.md)

按[本机装配指南](docs/agent-setup.md)准备 Sculta 0.5.1，运行 `npm run dev`，打开终端所示地址下的 `/habitat.html#world`。选[模型提供方](docs/ai-providers.md)生成蓝图，或点「直接编译示例」跳过模型。进入咖啡馆，拿走烟熏海盐，支出从 860 元降至 700 元，灯罩随之熄灭。

在线茶席使用预编译模型。上图的[咖啡馆验收](docs/habitat/world-ir.md)采用脚本模拟模型响应，几何编译和浏览器交互均为实测。想看模型真正做对了什么、漏掉了什么，可以读 [Apple 本机模型的六次造物记录](docs/habitat/ai-forge.md)。

<details>
<summary>复制给 Coding Agent 的装配指令</summary>

请读取仓库里的 `forma.capabilities.json` 和 `docs/agent-setup.md`。检查依赖后，用 `node tools/habitat.mjs capabilities --json` 查看本机能力。按手册安装并核验缺少的 Sculta 0.5.1，启动 `npm run dev`，进入 `/habitat.html#forge`。修改摩卡壶的 `knob_r`，编译四视图，等我确认后再放上桌。

[能力清单](forma.capabilities.json) · [原生几何与四视图](docs/habitat/sculta-forge.md) · [持续雕琢与意图核对](docs/habitat/ai-refine.md) · [Matsynth 材质](docs/habitat/matsynth.md)

</details>

## 加入共建

**拿走别人做的物件，改出一个原作者没想到的应用。** [咖啡馆的预算航标灯](docs/habitat/asset-hub.md)在山谷里能读懂茶杯水位。你会让它响应什么？从[十分钟贡献指南](docs/contribute.md)挑一件小事，或把 [llms.txt](public/llms.txt) 交给你的 Coding Agent。

| 你想做什么 | 从这里开始 |
| --- | --- |
| 提一个应用想法 | [写下一个具体场景](https://github.com/lisihao/forma/issues/new)，说清想操作哪件东西、希望什么随之改变 |
| 造一件可以带走的物品 | 从[摩卡壶和小亭的 Sculta 配方](examples/sculta/)开始，为它选材质、设动作 |
| 做一个新控件 | 跟着[插件指南](docs/plugins.md)做可点击的控件，或拆开[专注表盘](plugins/widget-focus-dial/) |
| 做一个新世界 | 参考[临海山谷插件](plugins/world-coastal-valley/)设置鸟瞰机位、可行走区域和地标 |
| 接入模型、数据或角色 | 阅读[模型配置](docs/ai-providers.md)、[截图导入与 VRM](docs/habitat/ab.md)，试用[插件面板](https://lisihao.github.io/forma/habitat.html#plugins) |

```sh
node tools/habitat.mjs create-plugin widget signal-block
node tools/habitat.mjs check-plugin plugins/signal-block
```

自检通过后，按[装配步骤](docs/plugins.md)把插件加入 `plugins/index.ts` 并重新构建。提交作品时，附一张实际画面和一句别人可以照着做的操作说明。

## 研发路线图

| 阶段 | 想让你亲手做到的事 | 进展 |
| --- | --- | --- |
| Q0 山海茶会 | 从鸟瞰落到茶席，斟茶、撤销、离线续倒 | [已上线](https://lisihao.github.io/forma/habitat.html#world) |
| Q1 活体资产库 | 把咖啡馆的灯带进茶席，重新指定亮灯条件 | [已合入主线](docs/habitat/asset-hub.md) |
| Q2 分享与再创作 | 收到一个世界，打开蓝图，改成自己的版本 | [已合入主线](docs/habitat/q2-remix.md) |
| Q3 我的项目之岛 | 用五只杯子跟踪项目，拆件改材质，体验真实模型创作的蓝染台 | [已合入主线](docs/habitat/project-island.md) |
| Q3.5 可插拔物理与活体关节 | 开门暖杯、拉抽屉收纳，切换动力学并导出 URDF | [已合入主线](docs/habitat/physics-articulation.md) |
| Q4 绝美数字伴侣与照片级世界 | [Q4A 伴侣表演](docs/habitat/companion-q4a.md) → [Q4B 黄金草坡](docs/habitat/golden-meadow.md) → [Q4C-1 3DGS 与亲手交互](docs/habitat/splat-companion.md) → [赛璐璐伴侣](docs/habitat/anime-pilot-actor.md) → [Q4C-2 共建家与星灯渡口](docs/habitat/co-built-home.md) | Q4C-2 待主线审计 |
| Q5 实录与真人体验 | 在真实手机上操作，邀请外部创作者独立完成第一件作品 | 计划中 |

[完整 Backlog 与 R1–R10 社区课题](docs/BACKLOG.md) · [S0–S9 技术进展](docs/architecture.md#技术进展) · [讨论与提案](https://github.com/lisihao/forma/issues)

<details>
<summary>展开 S0–S9 技术看板</summary>

| 方向 | 现在可以做什么 | 下一步 |
| --- | --- | --- |
| S0 插件 | [六类模板和七个扩展口](docs/plugins.md)，含物理驱动 | 接入外部行为和资产源 |
| S1 内核 | [物件传递](src/ecs/transfer.ts)、分支、撤销、保存 | 让不同物件共享状态 |
| S2 世界编译 | [World IR](docs/habitat/world-ir.md) 装配多件造物 | 用水位等物件状态写规则 |
| S3 持续创作 | [修改部件并保留规则](docs/habitat/ai-refine.md)、[真实模型创作实录](docs/habitat/project-island.md#真实模型创作实录) | 陌生创作者实测 |
| S4 画质 | [烘焙光照](docs/habitat/phase2.md)、镜头和材质 | 共享角色与材质包 |
| S5 交互 | [鸟瞰、漫游、斟茶](docs/habitat/ecs-world.md) | 让距离和遮挡影响更多决策 |
| S6 分发 | [单文件离线运行和二次导出](docs/habitat/q2-remix.md) | 实体手机持续体验 |
| S7 共建 | [试玩站](https://lisihao.github.io/forma/)和[首次贡献指南](docs/contribute.md) | 陌生创作者实测 |
| S8 资产库 | [公共目录与本地注册](docs/habitat/asset-hub.md)、[关节与槽位](docs/habitat/physics-articulation.md) | 由社区贡献更多可复用物件 |
| S9 原生应用 | 目前交付 Web 播放器 | 原生构建与硬件光追列入远期探索 |

</details>

## 运行记录

临海山谷在 Apple M4、Chrome 159、WebGL 2 上鸟瞰整场为 **61 次绘制**。停下后采样 1.11 秒，新增 **0 帧、0 次绘制**。带第一杯水位的离线文件为 **10,724,244 字节**，断网重开后没有 HTTP 请求。390 × 844 是浏览器触控模拟，实体手机实测列在 Q5。[查看测试条件与实拍](docs/habitat/ecs-world.md)

<details>
<summary>更多演示、实测和开发资料</summary>

| 试玩与实验 | 可以观察什么 |
| --- | --- |
| [货船配载](https://lisihao.github.io/forma/field.html?fresh) | 同一份货单在 3D 甲板与 2D 货位图间切换，换成音乐节清单。[对照实验](docs/field-study.md) |
| [日光摄影棚](https://lisihao.github.io/forma/studio.html?optics) | 移动灯具，重新计算距离和照度约束。[建模与求解记录](docs/spatial-results.md) |
| [客厅试摆](https://lisihao.github.io/forma/studio.html?world&fresh) | 试坐、拆装、核对预算。[生成与回放记录](docs/world-validation.md) |
| [资产装配](https://lisihao.github.io/forma/objects.html) | 预览部件与版本替换。[资产身份](docs/asset-revisions.md) |
| [造物台](https://lisihao.github.io/forma/habitat.html#forge) | 回放 Apple 线轴实录。新几何编译需要本机服务。[造物记录](docs/habitat/ai-forge.md) |

[江南书房与烘焙](docs/habitat/phase2.md) · [镜头和表格](docs/habitat/phase3.md) · [空间录音](docs/habitat/audio.md) · [插件生命周期](docs/habitat/s0.md) · [离线应用](docs/habitat.md)

</details>

### 运行测试

```sh
npm run check
npm test
npm run test:render
```

<details>
<summary>更多 CLI 命令与专项检查</summary>

```sh
node tools/habitat.mjs describe
node tools/habitat.mjs inspect examples/habitat/sprint-board.json
node tools/habitat.mjs diff-futures examples/habitat/personal-study.json
node tools/habitat.mjs capabilities --json
npm run test:habitat
npm run test:habitat:sculta
npm run test:habitat:matsynth
node tools/pages-check.mjs
node tools/habitat-author-check.mjs
```

</details>

[持续集成](https://github.com/lisihao/forma/actions/workflows/ci.yml) · [浏览器专项检查](docs/habitat.md) · [插件作者自检](tools/habitat-author-check.mjs) · [Pages 子路径验收](tools/pages-check.mjs)

## 许可与致谢

Forma 自有代码采用 [MIT + NO CLAUDE（MITNC-1.0）](LICENSE)，属于源码可见许可，含针对 Anthropic 及相关主体的排除条款。使用和分发前请阅读原文。

[Matsynth](third_party/matsynth/README.md) 按 MPL-2.0 独立分发，随附[对应源码](public/plugins/material-matsynth/source.zip)。Sculta 和 Blender 通过独立进程调用，播放器不包含这两个程序本体。[烘焙脚本](tools/lightmap/bake.py)单独采用 [GPL-3.0-or-later](tools/lightmap/COPYING)。角色、字体、录音和其他第三方素材见[许可清单](public/NOTICES.txt)与[资产说明](docs/assets.md)。
