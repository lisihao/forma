# Forma · 赋形

> **让意图成形，让世界可用。**<br>*Give intent form. Make the world interactive.*
>
> **Web 1.0 was pages. Web 2.0 was apps. Forma is worlds you actually live in.**<br>*Built by AI once. Verifiable forever. Zero tokens to live in.*

**3D Game is App.** Forma 是一个 3D 空间应用开发框架原型。你和 AI 住在同一个世界，也能一起改造它。点开电视，和林岚去渡口接星。赢来的灯可以带回家，还能变成下一场游戏的道具。

**[进入共建家](https://lisihao.github.io/forma/habitat.html#co-built-home)**　[看五幕实录](docs/habitat/launch-film.md)　[动手改作](docs/stranger-author-kit.md)　[架构图](#世界运行与现场开发)　[四周开发计划](#研发路线图)　[加入共建](#加入共建)

[![共建家实录画面。桌上放着书与茶杯，电视通往星灯渡口，林岚身旁挂着赢来的拾星灯](docs/habitat/launch-film/home.webp)](https://lisihao.github.io/forma/habitat.html#co-built-home)

**我们想住进怎样的应用？** 你有自己的化身，和你对话的 AI 也有自己的身体。她会在家里收拾书桌，听见你说「一起看电视吧」，便拿起遥控器。电视放大成播放器。切到游戏，你们一起进去，回家后还记得刚才一起做的事。

这是接下来的设计方向。今天可以先试试同一盏灯怎样穿过游戏、房间和朋友的浏览器。

## 把昨晚赢的星灯挂到窗边

点电视进入[《星灯渡口》](docs/habitat/co-built-home.md)。林岚可以举灯指路，你负责操舟。16 秒里接住八颗星中的六颗，点「带回家」。在「共建窗灯」里预览摆放和规则，点「采纳」，再把房间切到夜晚。

| 渡口，沿着光束接星 | 回家，拾星灯在入夜时亮起 |
| --- | --- |
| [![一束光指向左航道，玩家选择航向](docs/habitat/launch-film/ferry.webp)](docs/habitat/co-built-home.md#从电视到窗边) | [![林岚身旁的窗灯亮起](docs/habitat/launch-film/lantern.webp)](docs/habitat/co-built-home.md#谁在行动谁在写入) |

**试试撤销。** 刚挂好的灯和它的规则会一起从房间撤下，赢来的收藏还在。重做后再导出，朋友能带走这间有灯的家，私人收藏留在你的浏览器。

### 再请林岚把灯藏起来

> 坐着看不见，三步内能找到，不重复上次位置。

挂好灯后点「藏星灯」。从阅读椅起身，走到书桌转角，看看电视挡住的那盏灯。直接点它，挂回窗边，夜灯规则还在。这里一步指移到相邻站点，起身也算一步。

把上限改成 **1 步**，看系统为什么找不到合适的位置。试试「放宽至 2 步并重试」。再开一局前，把桌上的书移到窗边矮柜，原书位也能成为藏点。[藏灯玩法](docs/habitat/star-lantern-hide-seek.md)用[空间查询](docs/habitat/spatial-query.md)重算遮挡、占用和路线，全程在本地执行。

## 改变同一个家

### 给林岚捏脸，试穿两种版型

点「伴侣」，调眼形、脸颊、下颌、肩宽和腰身。保持颜色不变，把长风衣换成短外套，再抬臂试穿。两件衣服的衣摆和袖口都有不同的几何轮廓。

| 长风衣 | 短外套 |
| --- | --- |
| [![长风衣，衣摆垂到小腿](docs/habitat/actor-customize/same-palette-long.webp)](docs/habitat/actor-customize/same-palette-long.webp) | [![同一机位和配色，短外套露出腰带与腿部](docs/habitat/actor-customize/same-palette-cropped.webp)](docs/habitat/actor-customize/same-palette-cropped.webp) |

[试衣间的正面、侧面、背面与动作实拍](docs/habitat/actor-customize.md)记录了两套造型的保存、撤销、倒茶和渡口往返。造型保存在本机，公开分享的共建家从默认形象开始。

### 教她夜里翻书才开灯

> 以后晚上我翻开书，就用这只杯子把灯点亮。

这次控制的是书桌上的灯。先关灯，在「房间指令」里选本地离线解析器，输入上面这句话。核对预览后点「存为事件规则」。切到夜晚，灯仍然关着。**亲自翻开书**，林岚才会用茶杯开灯。撤销一次，书和灯一起复原。

[![保存前的夜读提案，区分给杯子添加的能力和以后开书时才执行的动作](docs/habitat/companion-living/night-plan.webp)](docs/habitat/companion-living.md#教她夜间开书才点灯)

<details>
<summary>这条规则怎样找到原来的杯子？</summary>


- [World Query](docs/habitat/world-query.md) 找到原杯 `desk_cup`。移到窗边矮柜，再按位置查，还是同一个实例。
- [World Planner](docs/habitat/world-planner.md) 组合已登记的动作，先在草稿上试，再由你采纳。目标有歧义、够不到或能力缺失时会给出原因。
- [World Skills](docs/habitat/world-skills.md) 保存规则。开书是事件，夜晚是条件，重开存档不会再次点灯。
- [Companion](docs/habitat/companion-living.md) 区分触发者和执行者。你可以暂停林岚的整理，去玩一局，回家再让她按物品的新位置继续。

</details>

### 让书本做排程，让矮柜选书位

打开「实体与查询」里的「本地计算」，给书安装排程能力。把公开样例从 8 卡改成 6 卡，加权等待由 5 变为 7。改成 1 卡，结果为「无解」。书仍然能翻开，也能保留原来的遥控动作。

| [排程本，按输入重算](docs/habitat/capability-compute.md#换数据再翻书) | [书架，跳过预留格选位](docs/habitat/capability-compute.md) |
| --- | --- |
| [![书本旁的排程面板，8 卡样例的加权等待为 5](docs/habitat/capability-compute/schedule-eight.webp)](docs/habitat/capability-compute/schedule-eight.webp) | [![矮柜旁的选位结果，保留第三格和第七格](docs/habitat/capability-compute/shelf-result.webp)](docs/habitat/capability-compute/shelf-result.webp) |

你还可以[导入第三方计算程序](docs/habitat/capability-compute.md#发现能力和导入第三方程序)，绑定到同一本书。宿主在独立的 Worker 里复验 Wasm，再由你决定是否安装。[四段式存档](docs/habitat/capability-compute.md#哪些信息会带到另一个家)把公开能力和本机数据分开。朋友拿到 HTML 可以断网换数据重算。

## 五幕发布会实录

[![第一幕，掠过黄金草坡，远处是海湾和灯塔。点击查看五幕实拍、分镜和本地录制命令](docs/habitat/launch-film/overlook.webp)](docs/habitat/launch-film.md)

[看 21 张成片截图、分镜和本地复现步骤](docs/habitat/launch-film.md)。从黄金草坡飞到项目之岛，走进活体工坊，回到共建家接星，最后用 24 秒演示换装、打断整理、移杯和夜读。

**5 幕，31 个镜头，90 秒，1080p60。** 仓内预览取自解码后的成片，完整 MP4 留在本地。Chrome 使用虚拟时钟逐帧采集，部分镜头加速，成片无音轨。60 fps 是播放规格，不能据此推断手机实时帧率。全片用本地规则完成，没有调用模型。

## 世界运行与现场开发

先问房间里有什么，再决定要创造什么。杯子能控制灯就直接用，已有动作能组合就存成技能。找不到物件时先查资产库。**如果缺的是一种从未写过的算法呢？**

[![用户和伴侣共享现场。实线展示已有能力的规划、采纳和离线运行，虚线展示实验中的现场开发与独立验证](docs/visuals/unified-architecture.svg)](docs/architecture.md)

[放大架构图](docs/visuals/unified-architecture.svg) · [沿着一次操作读源码](docs/architecture.md#一句话怎样改变同一个世界) · [S0 插件](docs/plugins.md) · [World IR 蓝图](docs/habitat/world-ir.md)

**实验进展**　我们试着让书学会装裱报价。画宽 10 厘米、高 20 厘米，每厘米边框 3 元，再加 7 元装配费，四边合计应为 **187 元**。Apple 本机模型的首稿算成了 208 元，宿主拒绝安装。另一次由 Codex CLI 从房间外提供程序，原稿通过 2 个公开算例和 8 个留出输入，断网翻书仍能重算。

主线已有[能力包安装](docs/habitat/capability-compute.md)和[本地开发服务](docs/habitat/capability-dev.md)。房间内让 AI 编写新算法的入口在 [P1-D 实验分支](https://github.com/lisihao/forma/blob/aa611a75e2bc0d825dad4981e1cef7aebba2ded9/docs/habitat/in-room-capability-dev.md)。简单算术已有成功记录，通用现场编程仍待验证。[看同题复核与下一步设计](docs/development-plan.md#现场开发的证据)

**下一步怎样分工？** 本机模型帮你整理需求，你决定是否请更强的模型编程。写程序的模型只能看到公开算例，独立复验另用它没见过的输入。通过后由你采纳。打开书、触发规则和再次计算交给本地运行时。

“Zero tokens” 指已打包的交互、规则和本地计算。创作时选用模型可能产生费用。[本地规则、脚本回环与真实推理分别记账](docs/habitat/world-planner.md#调用与字节)。要看真实模型做对了什么、漏掉了什么，可读 [Apple 本机模型的六次造物记录](docs/habitat/ai-forge.md)。

## FORMA 五大核心要素

**Fields · Objects · Rules · Motion · Agents**

| 字母 | 含义 | 在这间家里 |
| :---: | --- | --- |
| **F** | **Fields · 场** | 站在哪里，决定能否够到书桌上的灯。 |
| **O** | **Objects · 物件** | 茶杯移到窗边，身份和已绑定的用途随它一起走。 |
| **R** | **Rules · 规则** | 只有我在夜里翻开书，才触发这条点灯规则。 |
| **M** | **Motion · 动作** | 走近、翻书、挂灯改变世界，画面把过程呈现出来。 |
| **A** | **Agents · 智能体** | 伴侣可以协助或暂停，创作工具可以提案，用户决定采纳。 |

## 研发路线图

**山海谷的设计委托**　桌上的房子搭到第六步，你想把首层挑高 30 厘米。改好尺寸，导出一个 HTML，另一人断网打开就能接着盖二楼。[看实拍，自己试一遍](docs/habitat/parametric-assembly.md)

[![山海谷工作台上的临海宅邸](docs/habitat/parametric-assembly/residence.webp)](docs/habitat/parametric-assembly.md)

[临海宅邸](examples/habitat/seaside-residence.world.json)和[桌面音箱](examples/habitat/seaside-speaker.world.json)共用同一个 Forma 装配插件。它们由作者编写蓝图，用本地参数指令修改。另一个[窗墙实验](docs/habitat/component-programs.md)演示了怎样在遮挡西晒的同时保留看海视野。

**收到样品照片后，可以先在桌上试样。** 开发机上的[照片造物](docs/habitat/photo-design.md)先在本机查找已登记的 Sculta 原件。围着黄铜摩卡壶看一圈，拆开 14 个部件，单独给壶盖换材质，再断网打开作品继续改。没有可靠匹配就停下。单图浮雕需另选。当前用合成邮件验证，真实邮箱和陌生物件的多视角重建尚未验证。

这是接下来四周要验证的体验。[完整开发计划](docs/development-plan.md)按实测进度调整。

**A 持续开发　B 伴侣生活　C 世界应用　D 数字人　E 创作者生态**

| 每周主线 | 并行工作 | 本周验收 |
| --- | --- | --- |
| **[第一周](docs/development-plan.md#第一周-让物件和部件可寻址)**<br>A1 真实现场开发、A2 世界数据连接 | SDF、材质与画质基准 | 查到真实物件与部件，授权读取现场数据，撤权即停读 |
| **[第二周](docs/development-plan.md#第二周-让新能力改变现场)**<br>A3 世界行为组合、A4 能力复用 | B1 连续行动、D2 角色表现 | 新能力能通过已授权动作改变房间与伴侣行为 |
| **[第三周](docs/development-plan.md#第三周-让另一款应用住进家里)**<br>C1 应用协议、C2 Gmail 设计委托 | B2 自主生活、B3 基础记忆 | 从用户选定的附件生成可编辑的桌面方案，允许中断和修改 |
| **[第四周](docs/development-plan.md#第四周-把作品交给另一个家庭)**<br>E1 外部作者、E2 跨家庭复用 | 实体手机试用、更新演示片 | 陌生作者交付作品，另一人接收并继续改造 |

### 五项验收目标

以下五项均待验证。每项通过后，按[验收说明](docs/development-plan.md#怎样验收)附上证据再勾选。

- [ ] 冻结宿主后，完成至少三道非预设需求的真实模型开发。
- [ ] 至少一道新能力读取真实世界数据，并通过已授权动作改变世界。
- [ ] 外部作者通过公开接口接入一项新应用或物件，接入时不修改 Forma 核心。
- [ ] 至少三位陌生作者试做，其中至少一项作品完成真实人员之间的接力。
- [ ] 实体 iPhone 和 Android 各完成一次持续十分钟的交互体验记录。

[参与试做](docs/stranger-author-kit.md) · [手机探针](docs/habitat/q5-readiness.md) · [现场记录表](docs/q5-field-trials.md) · [技术进展](docs/architecture.md#技术进展) · [历史里程碑与社区课题](docs/BACKLOG.md)

## 改一个世界

**只用浏览器。** 打开[山海茶会](https://lisihao.github.io/forma/habitat.html#island-beacon)，进入「改造世界」。在 `beacon` 的 `rule` 里把 `metric` 改成 `cup2_level`，`when` 改成 `cup2_level >= 1`，`color` 改成 `mint`。重编译并应用，保留源蓝图导出单文件 HTML。朋友断网打开，点壶倒满第二杯就能看到薄荷绿的航标灯。[改作与二次导出](docs/habitat/q2-remix.md)

**从源码开始。** 使用 Node.js 22.14 或更新版本。以下命令启动一个[咖啡预算示例](examples/habitat/hello-world.json)。

```sh
git clone https://github.com/lisihao/forma.git
cd forma
npm ci
npm run build
node tools/habitat.mjs init my-space.json
node tools/habitat.mjs serve my-space.json
```

把 `my-space.json` 中的 `"amount": 30` 改成 `"amount": 60`，保存后刷新。预算只有 50 元，秤盘会沉下去。按 Ctrl+C 停止预览，运行 `node tools/habitat.mjs pack my-space.json > my-space.html` 打包。离线改作可复用内嵌资源，生成新几何需要相应创作工具。

[第一个空间](docs/developer-quickstart.md) · [共建家蓝图](examples/habitat/co-built-home.world.json) · [表格赋形](https://lisihao.github.io/forma/habitat.html#shape) · [平行未来互动剧场](https://lisihao.github.io/forma/habitat.html#tour) · [本机工具装配](docs/agent-setup.md) · [模型配置](docs/ai-providers.md)

## 加入共建

想做新游戏、陪伴动作或可穿戴的角色资产？[按方向找任务](docs/development-plan.md#从哪里参与)，也可以从下面的十分钟练习开始。

从[陌生作者上手包](docs/stranger-author-kit.md)选一件小事。给星灯渡口做一件新奖励，写一个能亮的控件，给卡带改名，或让林岚在你合书时关灯。把第二代作品交给第三人，看看对方能否断网重开并验证改动。

| 你想做什么 | 从这里开始 |
| --- | --- |
| 给别人一个能复现的想法 | [提出具体场景](https://github.com/lisihao/forma/issues/new)，写清操作对象和预期变化 |
| 做一个新控件或世界 | [十分钟贡献指南](docs/contribute.md)、[专注表盘](plugins/widget-focus-dial/)、[临海山谷](plugins/world-coastal-valley/) |
| 让 Coding Agent 参与 | [llms.txt](public/llms.txt)、[能力清单](forma.capabilities.json)、[插件装配入口](plugins/index.ts) |
| 贡献一件能复用的物品 | [资产库](docs/habitat/asset-hub.md)、[Sculta 配方](examples/sculta/)、[关节和槽位](docs/habitat/physics-articulation.md) |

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

## 运行测试

```sh
npm run check
npm run build
npm test
npm run test:render
```

<details>
<summary>更多 CLI 命令与专项检查</summary>

完整浏览器单测需要启动 Vite、安装 Chrome 并启用相应测试开关，见 [CI 配置](.github/workflows/ci.yml)。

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
