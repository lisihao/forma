# Forma · 赋形

> **让意图成形，让世界可用。**<br>
> *Give intent form. Make the world interactive.*
>
> **Web 1.0 was pages. Web 2.0 was apps. Forma is worlds you actually live in.**<br>
> *Built by AI once. Verifiable forever. Zero tokens to live in.*

Forma 是一个 3D 空间应用开发框架原型。和林岚去渡口接星，把赢来的灯挂在家里。你还可以教她一条新规则，再把能运行、能修改的世界装进一个 HTML 文件，交给朋友断网接着玩。

**[进入共建家](https://lisihao.github.io/forma/habitat.html#co-built-home)**　[五幕实录](docs/habitat/launch-film.md)　[动手改作](docs/stranger-author-kit.md)　[架构](docs/architecture.md)　[共建](#加入共建)

[![共建家实录画面。桌上放着书与茶杯，电视通往星灯渡口，林岚身旁挂着赢来的拾星灯](docs/habitat/launch-film/home.webp)](https://lisihao.github.io/forma/habitat.html#co-built-home)

## 把昨晚赢的星灯挂到窗边

点电视进入[《星灯渡口》](docs/habitat/co-built-home.md)。林岚可以举灯指路，你负责操舟。16 秒里接住八颗星中的六颗，点「带回家」。在「共建窗灯」里预览摆放和规则，点「采纳」，再把房间切到夜晚。

| 渡口，沿着光束接星 | 回家，拾星灯在入夜时亮起 |
| --- | --- |
| [![一束光指向左航道，玩家选择航向](docs/habitat/launch-film/ferry.webp)](docs/habitat/co-built-home.md#从电视到窗边) | [![林岚身旁的窗灯亮起](docs/habitat/launch-film/lantern.webp)](docs/habitat/co-built-home.md#谁在行动谁在写入) |

**试试撤销。** 刚挂好的灯和它的规则会一起从房间撤下，赢来的收藏还在。重做后再导出，朋友能带走这间有灯的家，私人收藏留在你的浏览器。

## 改变同一个家

### D1 · 给林岚捏脸，试穿两种版型

点「伴侣」，调眼形、脸颊、下颌、肩宽和腰身。保持颜色不变，把长风衣换成短外套，再抬臂试穿。两件衣服的衣摆和袖口都有不同的几何轮廓。

| 长风衣 | 短外套 |
| --- | --- |
| [![长风衣，衣摆垂到小腿](docs/habitat/actor-customize/same-palette-long.webp)](docs/habitat/actor-customize/same-palette-long.webp) | [![同一机位和配色，短外套露出腰带与腿部](docs/habitat/actor-customize/same-palette-cropped.webp)](docs/habitat/actor-customize/same-palette-cropped.webp) |

[试衣间的正面、侧面、背面与动作实拍](docs/habitat/actor-customize.md)记录了两套造型的保存、撤销、倒茶和渡口往返。造型保存在本机，公开分享的共建家从默认形象开始。

### Q4E · 教她夜里翻书才开灯

> 以后晚上我翻开书，就用这只杯子把灯点亮。

这次控制的是书桌上的灯。先关灯，在「房间指令」里选本地离线解析器，输入上面这句话。核对预览后点「存为事件规则」。切到夜晚，灯仍然关着。**亲自翻开书**，林岚才会用茶杯开灯。撤销一次，书和灯一起复原。

[![保存前的夜读提案，区分给杯子添加的能力和以后开书时才执行的动作](docs/habitat/companion-living/night-plan.webp)](docs/habitat/companion-living.md#教她夜间开书才点灯)

这条开放式 AI 世界交互路径可以逐步核对。

- [World Query](docs/habitat/world-query.md) 找到原杯 `desk_cup`。移到窗边矮柜，再按位置查，还是同一个实例。
- [World Planner](docs/habitat/world-planner.md) 组合已登记的动作，先在草稿上试，再由你采纳。目标有歧义、够不到或能力缺失时会给出原因。
- [World Skills](docs/habitat/world-skills.md) 保存规则。开书是事件，夜晚是条件，重开存档不会再次点灯。
- [Companion](docs/habitat/companion-living.md) 区分触发者和执行者。你可以暂停林岚的整理，去玩一局，回家再让她按物品的新位置继续。

### P1-A · 让书本做排程，让矮柜选书位

打开「本地计算」，给书安装排程能力。把公开样例从 8 卡改成 6 卡，加权等待由 5 变为 7。改成 1 卡，结果为「无解」。书仍然能翻开，也能保留原来的遥控动作。

| [排程本，按输入重算](docs/habitat/capability-compute.md#换数据再翻书) | [书架，跳过预留格选位](docs/habitat/capability-compute.md) |
| --- | --- |
| [![书本旁的排程面板，8 卡样例的加权等待为 5](docs/habitat/capability-compute/schedule-eight.webp)](docs/habitat/capability-compute/schedule-eight.webp) | [![矮柜旁的选位结果，保留第三格和第七格](docs/habitat/capability-compute/shelf-result.webp)](docs/habitat/capability-compute/shelf-result.webp) |

[Capabilities 四段式存档](docs/habitat/capability-compute.md#哪些信息会带到另一个家)分开保存定义、绑定、实例状态和验证证据。受信任的 S0 插件在 Worker 内运行两个已审查的 Wasm 算法。接收者可以断网换输入重算，公开文件剥离私有数据和本机证据。结果只提供建议，不会提交集群作业或搬动实物。

## 五幕发布会实录

[![第一幕，掠过黄金草坡，远处是海湾和灯塔。点击查看五幕实拍、分镜和本地录制命令](docs/habitat/launch-film/overlook.webp)](docs/habitat/launch-film.md)

[看 21 张成片截图、分镜和本地复现步骤](docs/habitat/launch-film.md)。从黄金草坡飞到项目之岛，走进活体工坊，回到共建家接星，最后用 24 秒演示换装、打断整理、移杯和夜读。

**5 幕，31 个镜头，90 秒，1080p60。** 仓内预览取自解码后的成片，完整 MP4 留在本地。Chrome 使用虚拟时钟逐帧采集，部分镜头加速，成片无音轨。60 fps 是播放规格，不能据此推断手机实时帧率。全片用本地规则完成，没有调用模型。

## 世界运行与现场开发

一个人翻书，另一个人用杯子点灯。用户化身 `userAvatar` 与伴侣 `aiCompanion` 各有站位、可用动作和控制权，读写同一份世界。图中实线是当前运行流程，虚线是待验证的现场开发流程。

[![统一架构。World Query 提供现场事实，Planner 组合动作，用户预览后采纳。Skills、Capabilities 与 S0 插件共用工作区，公开世界可导出为离线 HTML。现场开发仍在规划中](docs/visuals/unified-architecture.svg)](docs/architecture.md)

[放大架构图](docs/visuals/unified-architecture.svg) · [沿着一次操作读源码](docs/architecture.md#一句话怎样改变同一个世界) · [S0 插件](docs/plugins.md) · [World IR 蓝图](docs/habitat/world-ir.md)

已有动作可以直接组合。遇到缺少的算法，规划器会说明缺口。让 Coding Agent 在后台编写新算法、独立验证并交回原房间试用，仍需现场验证。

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

从[陌生作者上手包](docs/stranger-author-kit.md)选一件小事。给星灯渡口做一件新奖励，写一个能亮的控件，给卡带改名，或让林岚在你合书时关灯。把第二代作品交给第三人，看看对方能否断网重开并验证改动。

| 你想做什么 | 从这里开始 |
| --- | --- |
| 给别人一个能复现的想法 | [提出具体场景](https://github.com/lisihao/forma/issues/new)，写清操作对象和预期变化 |
| 做一个新控件或世界 | [十分钟贡献指南](docs/contribute.md)、[专注表盘](plugins/widget-focus-dial/)、[临海山谷](plugins/world-coastal-valley/) |
| 让 Coding Agent 参与 | [llms.txt](public/llms.txt)、[能力清单](forma.capabilities.json)、[插件装配入口](plugins/index.ts) |
| 贡献一件能复用的物品 | [资产库](docs/habitat/asset-hub.md)、[Sculta 配方](examples/sculta/)、[关节和槽位](docs/habitat/physics-articulation.md) |

## 研发路线图

从[山海茶会](docs/habitat/ecs-world.md)到[项目之岛](docs/habitat/project-island.md)，再到[黄金草坡](docs/habitat/golden-meadow.md)和共建家，当前主线已经合入 Q4E、D1、P1-A 及五幕实录工具。详见[完整路线图与社区课题](docs/BACKLOG.md)和[技术进展](docs/architecture.md#技术进展)。

**Q5 现场验收仍在等待证据。** [手机探针](docs/habitat/q5-readiness.md)的桌面触控模拟和作者自动化只覆盖可复现操作。实体 iOS Safari、Android Chrome 各需合格原件与操作人见证，外部首次作者还需完成真人改作和第三人接力。[现场记录表与核验命令](docs/q5-field-trials.md)列出具体步骤。请勿提交私人回执。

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
