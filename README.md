# Forma · 赋形

> **让意图成形，让世界可用。**<br>*Give intent form. Make the world interactive.*
>
> **Web 1.0 was pages. Web 2.0 was apps. Forma is worlds you actually live in.**<br>*Built by AI once. Verifiable forever. Zero tokens to live in.*

**3D Game is App.** Forma 是一个 AI 原生的三维应用框架原型。你和 AI 共享一个能动手改造的世界。一扇窗可以计算遮阳角度，一本书可以学会排程，朋友也能接着修改你交给他的作品。

**[进入山海谷工作室](https://lisihao.github.io/forma/habitat.html#seaside-residence)**　[试算窗边海景](https://lisihao.github.io/forma/habitat.html#seaside-atelier)　[回到共建家](https://lisihao.github.io/forma/habitat.html#co-built-home)　[架构图](#世界运行与现场开发)　[研发路线图](#研发路线图)　[加入共建](#加入共建)

[![山海谷实拍。赛璐璐设计搭档站在木桌旁，桌上是一栋可以拆开、改尺寸和继续建造的临海住宅。点击打开工作室](docs/habitat/parametric-assembly/residence.webp)](https://lisihao.github.io/forma/habitat.html#seaside-residence)

## 把盖到一半的房子交给朋友

在[临海宅邸](https://lisihao.github.io/forma/habitat.html#seaside-residence)点「对话」，输入下面这句话。

> 把宅邸宽度改成 15 米，首层层高改为 3.5 米，搭建到第 6 步。

绕到侧面，看看二层平台从首层挑出了多远。满意就采纳，点「导出」。把这一个 HTML 文件发给朋友，对方断网打开也能从第六步接着盖，撤销一次就回到你交出的进度。

| [第六步，预览新尺寸](docs/habitat/parametric-assembly.md) | [建完二楼，换个角度看](https://lisihao.github.io/forma/habitat.html#seaside-residence) |
| --- | --- |
| [![修改宽度和层高的预览](docs/habitat/parametric-assembly/revision.webp)](docs/habitat/parametric-assembly.md) | [![绕到住宅另一侧](docs/habitat/parametric-assembly/orbit.webp)](https://lisihao.github.io/forma/habitat.html#seaside-residence) |

换成[桌面音箱](https://lisihao.github.io/forma/habitat.html#seaside-speaker)，试试「箱体宽度改为 80 厘米，格栅数量改为 7 根」。[住宅蓝图](examples/habitat/seaside-residence.world.json)与[音箱蓝图](examples/habitat/seaside-speaker.world.json)由作者编写，复用同一个[参数装配插件](plugins/widget-assembly/)。浏览器按声明解析尺寸、重建相关部件，日常修改无需模型。

## 挡住西晒，还能看见多少海？

打开[独立窗墙实验](https://lisihao.github.io/forma/habitat.html#seaside-atelier)，点「对话」，将模拟时间调到 **16:00**，选西窗。

> 西晒时自动调节格栅，从长凳看海，保留至少 80% 的视野。

[![左右两组窗墙。打开对话可以预览叶片角度，比较挡光与长凳视野](docs/habitat/component-programs/proposal.webp)](https://lisihao.github.io/forma/habitat.html#seaside-atelier)

点「授权试算」。西窗叶片转到 −65°，按场景几何采样可保留 **85%** 视野。把要求改为 **90%**，西窗无解，东窗却能满足。移动长凳后，原来的方案也要重新检查。

[查看计算过程与反例](docs/habitat/component-programs.md)。这里运行的是作者提供的本地 Wasm 程序。住宅的窗已经能独立调整宽度。复用这里的自动遮阳程序还需要把叶片、观察点和日照观测一起接入。

## 收到一张样品照片

| [在桌上核对原件](docs/habitat/photo-design.md) | [拆开 14 件，只给壶盖换材质](docs/habitat/photo-design.md) |
| --- | --- |
| [![工作台上的黄铜摩卡壶](docs/habitat/photo-design/moka-opened.webp)](docs/habitat/photo-design.md) | [![拆开摩卡壶并选中壶盖](docs/habitat/photo-design/moka-parts.webp)](docs/habitat/photo-design.md) |

在开发机安装依赖后运行 `npm run dev`，打开 `/habitat.html#design`。选本机图片或手动选择 Gmail 附件。Forma 在本机匹配资产库里的三维原件，供你从各个角度核对、拆件、修改和导出 GLB。没有可靠匹配就停下。单图浮雕需要另选。

[照片造物实测](docs/habitat/photo-design.md)使用合成邮件和已有的摩卡壶、小亭。真实邮箱与任意样品的完整多视角重建仍待验证。静态网页和离线文件不会连接邮箱。

### 从照片到能走进去的房子

在[工作室分支](docs/habitat/design-studio.md)运行本机视觉服务，选一张房屋照片。模型提出楼层、屋顶和开窗估计，你补充客户给的尺寸，再由 Forma 在桌面搭建。打开门进屋，走到窗边看一看。退出时，桌上仍是刚才那栋房子。

| [红砖住宅](docs/habitat/design-studio.md) | [进门后](docs/habitat/design-studio.md) |
| --- | --- |
| ![山海谷桌面上的双坡顶红砖住宅](docs/habitat/design-studio/Brick-House-Viewer.webp) | ![同一住宅的室内视角和工作台](docs/habitat/design-studio/Brick-House-Inside.webp) |

这次本机模型把红砖住宅的两层看成了三层。核对简报时改回两层，重新搭建无需再调模型。照片没拍到的内部布局仍是设计建议。客户可以拿到查看版，另一位设计师可以拿到断网也能继续修改的作者版。

## 世界运行与现场开发

先问房间里有什么，再决定要创造什么。杯子能控制灯就直接用，已有动作能组合就存成技能。找不到物件时先查资产库。**如果缺的是一种从未写过的算法呢？**

[![用户和伴侣共享现场。实线展示已有能力的规划、采纳和离线运行，虚线展示实验中的现场开发与独立验证](docs/visuals/unified-architecture.svg)](docs/architecture.md)

[放大架构图](docs/visuals/unified-architecture.svg) · [沿着一次操作读源码](docs/architecture.md#一句话怎样改变同一个世界) · [S0 插件](docs/plugins.md) · [World IR 蓝图](docs/habitat/world-ir.md)

### 给正在使用的应用增加新能力

在本机打开共建家，提出当前书本不会做的计算。你可以核对需求、公开算例和发送范围，选择编程模型。开发服务在后台编译候选程序。写程序的模型看不到留出算例，浏览器复验通过后，由你决定是否安装。下次翻书时，本地运行时用新输入重新计算。

**冻结宿主后，三道陌生计算题全部通过。** 真实模型共调用 3 次，10 个公开算例、21 个隐藏算例和 18 个新增输入全部吻合。范围限于有界整数计算。生成过程有成本，已安装的程序可以断网运行。[独立复核与失败记录](docs/development-plan.md#现场开发的证据) · [本机开发入口](docs/habitat/in-room-capability-dev.md) · [能力包与复验](docs/habitat/capability-compute.md)

“Zero tokens” 指已打包的交互、规则和本地计算。创作时选择的模型可能产生费用。[本地规则、回放与真实推理分别记账](docs/habitat/world-planner.md#调用与字节)。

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

**两条线在同一张桌上验收。** 设计师确认房屋草案，给窗户授权，试用模型写出的尺寸程序。把同一份程序交给音箱，只需重新选取尺寸字段、单位和输入。两次试用都可以撤回。

| 方向 | 工作室分支已验证 | 接下来要验证 |
| --- | --- | --- |
| [A · 通用世界能力](docs/habitat/design-studio.md#同一程序两种物件) | 门、窗、家具独立寻址。真实程序经授权改变两个物件。参观可暂停、存档、恢复、交还 | 外部作者增加第三类构件，跨物件重绑时核对单位和约束 |
| [B · AI 设计与画质](docs/habitat/design-studio.md) | 两张库外照片生成可编辑住宅，能进屋，能交付查看版和作者版 | 用额外角度校核遮挡和背面。让搭档的操作跟随实际设计进度 |
| [加载与分发](docs/habitat/world-startup.md) | 两个世界各 20 次启动请求，合流后离线文件约 8.6 MB | 继续缩短弱网首屏，实测 iPhone 和 Android |

[线上体验](https://lisihao.github.io/forma/)跟随已发布版本。以上分支功能和测量见[工作室验收记录](docs/habitat/design-studio.md)。

### 五项验收目标

- [x] 冻结宿主后，[真实模型完成三道未预设的计算需求](docs/development-plan.md#现场开发的证据)。
- [x] [窗墙程序读取现场数据并经授权改变格栅](docs/habitat/component-programs.md)。另用[本机模型生成的程序](docs/habitat/design-studio.md#同一程序两种物件)改变窗宽和音箱宽度，生成与导入分步验证。
- [ ] 外部作者通过公开接口接入一项新应用或物件，零修改 Forma 核心。
- [ ] 至少三位陌生作者试做，其中至少一项作品完成真人接力。
- [ ] 实体 iPhone 和 Android 各完成一次持续十分钟的交互记录。

[四周开发计划](docs/development-plan.md) · [验收说明](docs/development-plan.md#怎样验收) · [现场记录表](docs/q5-field-trials.md) · [历史里程碑与社区课题](docs/BACKLOG.md)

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

想给住宅加一扇会调光的窗、写一个建模工具，或让搭档指向正在修改的部件？[按方向找任务](docs/development-plan.md#从哪里参与)，也可以从下面的十分钟练习开始。

从[陌生作者上手包](docs/stranger-author-kit.md)选一件小事。例如，写一个能亮的控件，或教伴侣在你合书时关灯。把作品交给朋友，看看对方能否断网重开、修改规则并再次导出。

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

## 以前的世界也能继续玩

[共建家](https://lisihao.github.io/forma/habitat.html#co-built-home)　[山海茶会](https://lisihao.github.io/forma/habitat.html#island-beacon)　[项目之岛](https://lisihao.github.io/forma/habitat.html#project-island)　[五幕实录](docs/habitat/launch-film.md)

<details>
<summary>在共建家换装、教伴侣点灯，给书本和矮柜增加计算能力</summary>

## 改变同一个家

### 给伴侣捏脸，试穿两种版型

点「伴侣」，调眼形、脸颊、下颌、肩宽和腰身。保持颜色不变，把长风衣换成短外套，再抬臂试穿。两件衣服的衣摆和袖口都有不同的几何轮廓。

| 长风衣 | 短外套 |
| --- | --- |
| [![长风衣，衣摆垂到小腿](docs/habitat/actor-customize/same-palette-long.webp)](docs/habitat/actor-customize/same-palette-long.webp) | [![同一机位和配色，短外套露出腰带与腿部](docs/habitat/actor-customize/same-palette-cropped.webp)](docs/habitat/actor-customize/same-palette-cropped.webp) |

[试衣间的正面、侧面、背面与动作实拍](docs/habitat/actor-customize.md)记录了两套造型的保存、撤销、倒茶和渡口往返。造型保存在本机，公开分享的共建家从默认形象开始。

### 教她夜里翻书才开灯

> 以后晚上我翻开书，就用这只杯子把灯点亮。

这次控制的是书桌上的灯。先关灯，在对话面板里选本地离线解析器，输入上面这句话。核对预览后点「存为事件规则」。切到夜晚，灯仍然关着。**亲自翻开书**，她才会用茶杯开灯。撤销一次，书和灯一起复原。

[![保存前的夜读提案，区分给杯子添加的能力和以后开书时才执行的动作](docs/habitat/companion-living/night-plan.webp)](docs/habitat/companion-living.md#教她夜间开书才点灯)

<details>
<summary>这条规则怎样找到原来的杯子？</summary>


- [World Query](docs/habitat/world-query.md) 找到原杯 `desk_cup`。移到窗边矮柜，再按位置查，还是同一个实例。
- [World Planner](docs/habitat/world-planner.md) 组合已登记的动作，先在草稿上试，再由你采纳。目标有歧义、够不到或能力缺失时会给出原因。
- [World Skills](docs/habitat/world-skills.md) 保存规则。开书是事件，夜晚是条件，重开存档不会再次点灯。
- [Companion](docs/habitat/companion-living.md) 区分触发者和执行者。你可以暂停伴侣的整理，去玩一局，回家再让她按物品的新位置继续。

</details>

### 让书本做排程，让矮柜选书位

打开「实体与查询」里的「本地计算」，给书安装排程能力。把公开样例从 8 卡改成 6 卡，加权等待由 5 变为 7。改成 1 卡，结果为「无解」。书仍然能翻开，也能保留原来的遥控动作。

| [排程本，按输入重算](docs/habitat/capability-compute.md#换数据再翻书) | [书架，跳过预留格选位](docs/habitat/capability-compute.md) |
| --- | --- |
| [![书本旁的排程面板，8 卡样例的加权等待为 5](docs/habitat/capability-compute/schedule-eight.webp)](docs/habitat/capability-compute/schedule-eight.webp) | [![矮柜旁的选位结果，保留第三格和第七格](docs/habitat/capability-compute/shelf-result.webp)](docs/habitat/capability-compute/shelf-result.webp) |

你还可以[导入第三方计算程序](docs/habitat/capability-compute.md#发现能力和导入第三方程序)，绑定到同一本书。宿主在独立的 Worker 里复验 Wasm，再由你决定是否安装。[四段式存档](docs/habitat/capability-compute.md#哪些信息会带到另一个家)把公开能力和本机数据分开。朋友拿到 HTML 可以断网换数据重算。

</details>

<details>
<summary>星灯渡口、藏灯玩法与原版 90 秒实录</summary>

## 把昨晚赢的星灯挂到窗边

点电视进入[《星灯渡口》](docs/habitat/co-built-home.md)。伴侣可以举灯指路，你负责操舟。16 秒里接住八颗星中的六颗，点「带回家」。在「共建窗灯」里预览摆放和规则，点「采纳」，再把房间切到夜晚。

| 渡口，沿着光束接星 | 回家，拾星灯在入夜时亮起 |
| --- | --- |
| [![一束光指向左航道，玩家选择航向](docs/habitat/launch-film/ferry.webp)](docs/habitat/co-built-home.md#从电视到窗边) | [![伴侣身旁的窗灯亮起](docs/habitat/launch-film/lantern.webp)](docs/habitat/co-built-home.md#谁在行动谁在写入) |

**试试撤销。** 刚挂好的灯和它的规则会一起从房间撤下，赢来的收藏还在。重做后再导出，朋友能带走这间有灯的家，私人收藏留在你的浏览器。

### 再请伴侣把灯藏起来

> 坐着看不见，三步内能找到，不重复上次位置。

挂好灯后点「藏星灯」。从阅读椅起身，走到书桌转角，看看电视挡住的那盏灯。直接点它，挂回窗边，夜灯规则还在。这里一步指移到相邻站点，起身也算一步。

把上限改成 **1 步**，看系统为什么找不到合适的位置。试试「放宽至 2 步并重试」。再开一局前，把桌上的书移到窗边矮柜，原书位也能成为藏点。[藏灯玩法](docs/habitat/star-lantern-hide-seek.md)用[空间查询](docs/habitat/spatial-query.md)重算遮挡、占用和路线，全程在本地执行。

## 五幕发布会实录

[![第一幕，掠过黄金草坡，远处是海湾和灯塔。点击查看五幕实拍、分镜和本地录制命令](docs/habitat/launch-film/overlook.webp)](docs/habitat/launch-film.md)

[看 21 张成片截图、分镜和本地复现步骤](docs/habitat/launch-film.md)。从黄金草坡飞到项目之岛，走进活体工坊，回到共建家接星，最后用 24 秒演示换装、打断整理、移杯和夜读。

**5 幕，31 个镜头，90 秒，1080p60。** 仓内预览取自解码后的成片，完整 MP4 留在本地。Chrome 使用虚拟时钟逐帧采集，部分镜头加速，成片无音轨。60 fps 是播放规格，不能据此推断手机实时帧率。全片用本地规则完成，没有调用模型。

</details>

## 运行测试

```sh
npm run check
npm run build
npm test
npm run test:render
npm run accept
```

<details>
<summary>更多 CLI 命令与专项检查</summary>

`npm run accept` 用 Chrome 检查完整三维原件、独立部件和两代离线作品，拒绝用单图浮雕替代完整物件。[验收范围](docs/habitat/photo-design.md#完整三维的硬验收)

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
