# Forma · 赋形

**在一个可以运行的 3D 世界里，和 AI 一起开发。** 给伴侣裁一件随海风起伏的礼服，在甲板上画一道光，再把她学会的技能连同整个黄昏交给朋友。

[![黄昏山海谷实拍。身穿绯红夜曲的伴侣站在灯塔前的甲板上。](docs/visuals/dusk-showcase.webp)](docs/community-quickstart.md#试玩)

**[本地试玩](docs/community-quickstart.md#试玩)**　[十分钟二创](docs/community-quickstart.md)　[如何贡献](CONTRIBUTING.md)　[架构图](#世界运行与现场开发)　[许可](#许可与致谢)

## 一个文件夹，四种改法

任选一条。新建包、构建后刷新，Forma 会把它加入对应的操作菜单和 AI 能力目录。移出目录再构建即可卸载，无需修改宿主代码。已分享的离线文件保留当时的内容。

| 想改什么 | 放在 `public/plugins/` 下 | 仓内示例 | 跟做一遍 |
| --- | --- | --- | --- |
| 唇妆、黑丝与发丝光泽 | `aesthetic-packs/<id>/recipe.json` | [晚宴玫瑰](public/plugins/aesthetic-packs/rose-soiree/recipe.json) | [暮色莓果](docs/recipes/add-aesthetic-recipe.md) |
| 动态礼服的裙长、褶数和配色 | `garment-packs/<id>/garment.json` | [绯红夜曲](public/plugins/garment-packs/garnet/garment.json) | [梅雨](docs/recipes/add-garment-pack.md) |
| 光绘的形状、颜色和旋转 | `showcase-packs/<id>/skill.json` | [月潮星环](public/plugins/showcase-packs/moon-tide/skill.json) | [玫瑰星弧](docs/recipes/add-showcase-skill.md) |
| VRMA 人形动作 | `motion-packs/<id>/` 下的 `motion.json`、VRMA 和 `NOTICE.txt` | [遮阳远眺](public/plugins/motion-packs/horizon/) | [举手望远](docs/recipes/add-vrma-motion.md) |

在本分支的项目根目录运行下面的命令。需要 Node.js 22.14+ 和支持 WebGL 2 的浏览器，无需模型密钥。

```sh
npm ci
node tools/community/check-pack.mjs
npx --no-install vite build
npx --no-install vite preview --host 127.0.0.1 --port 4173 --strictPort
```

打开[本机黄昏场景](http://127.0.0.1:4173/habitat.html#dusk-showcase)，输入「换上潮汐蓝绸」，打开海风。点座椅体验落座和换腿，起身后在甲板画圈，点「把这个技能教给她」，再分享离线作品。对方用浏览器打开 HTML，输入「再放一次星潮」即可复演。

**验证进度**　自动化净室验证 4/4 通过；陌生人类开发者真人盲测与外部轻量模型（Flash 等）盲测仍待测。十分钟是上手目标。上述步骤使用本地标题匹配和真实控件。[线上站点](https://lisihao.github.io/forma/)跟随已发布版本，本分支尚未发布。

## 还能用 Forma 做什么

[![山海谷工作室实拍。桌上的临海住宅可以拆开、改尺寸和继续建造。](docs/habitat/parametric-assembly/residence.webp)](docs/habitat/design-studio.md)

- **交付一个能改的房子。** 在[设计工作室](docs/habitat/design-studio.md)打开委托，按部件搭建住宅。[改尺寸、进屋和离线交接](docs/habitat/parametric-assembly.md)。
- **让物件自己行动。** 试算[挡住西晒还能看见多少海](docs/habitat/component-programs.md)，或者让[书房里的杯子在夜间翻书时开灯](docs/habitat/world-skills.md)。
- **让同伴使用物件。** 了解[人形动作与座椅接触](docs/habitat/humanoid-motion.md)、[房间应用](docs/habitat/studio-apps.md)和[可插拔角色](docs/habitat/actor-customize.md)。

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

### 五项验收目标

- [x] 冻结宿主后，[真实模型完成三道未预设的计算需求](docs/development-plan.md#现场开发的证据)。
- [x] [窗墙程序读取现场数据并经授权改变格栅](docs/habitat/component-programs.md)。另用[本机模型生成的程序](docs/habitat/design-studio.md#同一程序两种物件)改变窗宽和音箱宽度，生成与导入分步验证。
- [ ] 外部作者通过公开接口接入一项新应用或物件，零修改 Forma 核心。
- [ ] 至少三位陌生作者试做，其中至少一项作品完成真人接力。
- [ ] 实体 iPhone 和 Android 各完成一次持续十分钟的交互记录。

[四周开发计划](docs/development-plan.md) · [验收说明](docs/development-plan.md#怎样验收) · [现场记录表](docs/q5-field-trials.md) · [历史里程碑与社区课题](docs/BACKLOG.md)

## 参与共建

[社区包与拉取请求](CONTRIBUTING.md) · [开发者架构](docs/architecture.md) · [新人做第一个物件](docs/contribute.md) · [首次作者任务包](docs/stranger-author-kit.md) · [给 Agent 的入口](public/llms.txt)

贡献社区包时只需运行对应教程的命令。改动运行时后，用 `node tools/ci/affected.mjs --plan` 查看受影响范围，再运行 `node tools/ci/affected.mjs` 做定向检查。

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

## 许可与致谢

Forma 自有代码采用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)（`LicenseRef-MITNC-1.0`），属于源码可见许可，含针对 Anthropic 及相关主体的排除条款。使用和分发前请阅读原文。

Three.js、NixieFX、RaySynapse（`raysynapse/navigation`）与 Ajian Motion 样本采用 MIT，Google GNM Body 4.0 采用 Apache-2.0。ACCAD Female 1 节选适用 CC BY 3.0，Mesh2Motion 动作适用 CC0，详见[动作署名和改动](public/plugins/motion-poise/NOTICE.txt)。[Horizon 动作及其声明](public/plugins/motion-packs/horizon/NOTICE.txt)单独采用 CC0。

[Matsynth](third_party/matsynth/README.md) 按 MPL-2.0 独立分发，随附[对应源码](public/plugins/material-matsynth/source.zip)。Sculta 和 Blender 通过独立进程调用，播放器不包含这两个程序本体。[烘焙脚本](tools/lightmap/bake.py)单独采用 [GPL-3.0-or-later](tools/lightmap/COPYING)。角色、字体、录音和其他第三方素材见[许可清单](public/NOTICES.txt)与[资产说明](docs/assets.md)。

### 开源项目、研究与创作者致谢

Forma 的演进吸收了许多开源项目、图形学研究与独立创作者公开分享的工程思想。以下清单既作长期备忘，也向所有无私分享的作者致谢。**其中仅第一组为仓库直接集成或复用；其余项目均为公开调研、架构思路启发或仓外/远期候选，不包含其源码、权重或受限资产，各自许可保持独立。**

#### 已集成或复用的开源项目与素材
- **[Three.js](https://threejs.org/)**（MIT）· **[@pixiv/three-vrm](https://github.com/pixiv/three-vrm)**（MIT）· **[@sparkjsdev/spark](https://github.com/sparkjsdev/spark)**（MIT）· **[Niantic SPZ](https://github.com/nianticlabs/spz)**（MIT）
- **[Google GNM Body 4.0](https://github.com/google-deepmind/gnm)**（Apache-2.0）· **[MatSynth](https://github.com/gvecchio/MatSynth)**（MPL-2.0）
- **[NixieFX (`azakhary/nixie-fx`)](https://github.com/azakhary/nixie-fx)**（MIT）— 懒加载光绘与粒子特效运行时
- **[RaySynapse (`georgevibing/raysynapse`)](https://github.com/georgevibing/raysynapse)**（MIT）— 独立 `raysynapse/navigation` 连续导航网格与动态避障模块（并借鉴其模块化设计、动画图、口型与二级运动思路）
- **[Ajian Motion (`Ajian-Motion/ajian-motion`)](https://github.com/Ajian-Motion/ajian-motion)**（MIT）— v6.5.0 51 骨米制 JSON → VRMA 全身动作转换与 3 条代表性样本
- **[Depth Interior Mapping (`janekm/depth-interior-mapping`)](https://github.com/janekm/depth-interior-mapping)**（MIT）— 实时深度视差窗内景与离轴烘焙工具
- **[Humanoit (`azakhary/humanoit`)](https://github.com/azakhary/humanoit)**（MIT）— 数字人捏脸台与原生 MCP 桥接
- **ACCAD Female 1**（CC BY 3.0）· **Mesh2Motion**（CC0-1.0）· **Horizon 原创动作**（CC0-1.0）

#### 重点调研、思想借鉴与长期技术储备
- **数字人、捏人、表情与 3DGS**：[LHM++ (`aigc3d/LHM-plusplus`)](https://github.com/aigc3d/LHM-plusplus) · [Gaussian-VRM (`naruya/gaussian-vrm`)](https://github.com/naruya/gaussian-vrm) · [Gaussian-Splat-Lite (`WilliamLiu-1997/Gaussian-Splat-Lite`)](https://github.com/WilliamLiu-1997/Gaussian-Splat-Lite) · [Kara (`DashDashDesign/Kara`)](https://github.com/DashDashDesign/Kara) · [OpenPersonGS (`justianbuilds/OpenPersonGS`)](https://github.com/justianbuilds/OpenPersonGS) · [Sleepy Character Lab (`sleepy-zone/sleepy-character-lab`)](https://github.com/sleepy-zone/sleepy-character-lab) · [FigureCue Open Library (`pbvcity/figurecue-open-library`)](https://github.com/pbvcity/figurecue-open-library) · [Super-Real (`ddalcu/super-real`)](https://github.com/ddalcu/super-real) & [Claudia (`hidoba/claudia.actor`)](https://github.com/hidoba/claudia.actor)（仅参考眼/皮/发渲染思路，严格遵守 AGPL 隔离）· [Portrait Acting Studio](https://huggingface.co/spaces/rafaelcaricio/portrait-acting-studio) · [SAM 3D Body (`facebookresearch/sam-3d-body`)](https://github.com/facebookresearch/sam-3d-body) & [SAM 3D Objects (`facebookresearch/sam-3d-objects`)](https://github.com/facebookresearch/sam-3d-objects) · [Microsoft TRELLIS.3](https://microsoft.github.io/TRELLIS.3/) · [Kandinsky 3D (`ai-forever/Kandinsky3D`)](https://github.com/ai-forever/Kandinsky3D)
- **布料物理、造物工具与服装研究**：[Physika (`voyager-so/physika`)](https://github.com/voyager-so/physika) · [Angelo (`call-me-sensei-app/angelo`)](https://github.com/call-me-sensei-app/angelo) · [Clay Engine](https://clayengine.com/) · [Lumen (`lumiscia/lumen`)](https://github.com/lumiscia/lumen) · [Tambora (`ZDisket/Tambora`)](https://github.com/ZDisket/Tambora) · [Honey Greenhouse (`azakhary/honey-greenhouse`)](https://github.com/azakhary/honey-greenhouse) · [DressAgent](https://arxiv.org/html/2610.15582v1) · [GarmentCode](https://igl.ethz.ch/projects/garmentcode/) · [TailorNet](https://arxiv.org/pdf/2003.04583) · [Roblox Layered Clothing](https://create.roblox.com/docs/avatar/layered-accessories/fitting-maps)
- **世界生成、地形、草海与实时着色器**：[Talus 4.1 (`osfv/talus`)](https://github.com/osfv/talus) · [CliffGen (`eridervishi/cliffgen`)](https://github.com/eridervishi/cliffgen) · [Anime Meadow (`andrewtdiz/anime-meadow`)](https://github.com/andrewtdiz/anime-meadow) · [Mote (`3merillon/mote`)](https://github.com/3merillon/mote) & [3merillon](https://3merillon.com/en) · [Hull Lang Universe (`hull-lang/examples`)](https://github.com/hull-lang/examples/tree/main/universe) · [Flat Cobbles · POM](https://guillerming.es/blog/flat-cobbles) · [Alpine Sunrise (`mitte.ai/azer/alpine-sunrise`)](https://mitte.ai/azer/alpine-sunrise) · [Silverwood](https://silverwood.igorls1.chatgpt.site/) · [Island](https://island.davidbalzan.com/?seed=5) · [Anstap](https://anstap.pages.dev/) · [Hollow Light / Neural Network Playground](https://neural-network-playground.emmelleppi.me/hollow-light/) · [DeepMint Splat Model](https://splat-model.deepmint.studio) · [Winter Mail](https://gokayfem.github.io/winter-mail/)

#### 致谢启发过 Forma 的 X 创作者与图形学分享者
- [@iquilezles](https://x.com/iquilezles)（Inigo Quilez，SDF 与 [Shadertoy](https://iquilezles.org/articles/) 基础图形学文献）
- [@ty_kra_lab](https://x.com/ty_kra_lab)（极简自然语言交互壳、高反差逆光与 WebGPU / SDF 实验）
- [@3merillon](https://x.com/3merillon)（箱庭式 3D 游戏演示理念与 `mote`）
- [@janekm](https://x.com/janekm)（深度视差光场室内映射）
- [@jasteinerman](https://x.com/jasteinerman)（AI 辅助 3D 与 Web 图形工程实践梳理）
- [@gokayfem](https://x.com/gokayfem)（Web 交互式 3D 体验与 Winter Mail）
- [@eridots](https://x.com/eridots)（`cliffgen` 程序化侵蚀山海地形与俯冲镜头）
- [@tabaga_](https://x.com/tabaga_)（数学建模微距树叶、26 条侧脉与绒毛细节思路）
- [@toncijukic](https://x.com/toncijukic) & [@NedjoK](https://x.com/NedjoK)（Kapi Engine 共享物理状态场与确定性可观测仿真理念）
- [@ravisparikh](https://x.com/ravisparikh) · [@startvoyager](https://x.com/startvoyager) · [@dhruvalgolakiya](https://x.com/dhruvalgolakiya)（Physika 实时与云端布料模拟展示）
- [@theredpix](https://x.com/theredpix)（实时物理引擎演示）
- [@juminoz](https://x.com/juminoz)（Angelo 3D 视口标注与 AI 协作交互）
- [@owensbla](https://x.com/owensbla)（Hull Lang 宇宙可视化）
- [@quietpartsx](https://x.com/quietpartsx) · [@wisdom1courag](https://x.com/wisdom1courag)（数字人与 3D 开源前沿动态分享）
