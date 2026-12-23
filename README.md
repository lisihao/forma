# Forma

**3D video game is app.** 写下你想做的事，Forma 把数据、物件和操作组合成能直接使用的三维应用。你可以拖动物件改变数值、在空间里看见约束，也可以现场增加一条原来没有的计算关系。先看预览，再决定是否采用。

[观看 80 秒实录](https://raw.githubusercontent.com/lisihao/forma/main/docs/studio-demo.mp4) · [开发者上手](docs/studio.md) · [架构](docs/architecture.md) · [盲测、失败和成本](docs/studio-validation.md)

![移动园区模型，实时测量中心间距。用电量和距离来自两条独立规则。](docs/studio-linked.jpg)

## 用两句话做一个应用

安装 Node.js 22.14 或更高版本，安装仓库依赖并启动本机服务。已解压 SDK 体验包的用户可直接运行 `node start.mjs`。使用 `node start.mjs --offline` 可跳过本机模型的准备工作。

```sh
npm ci
npm run build
npm start
```

打开[空间创作台](http://127.0.0.1:5350/studio.html)，输入下面这段话。选择“本地规则”可以离线复现。

> 做一个野餐选购空间。面包15元、果汁8元、奶酪22元，每样可选一份，预算40元，实时显示总价和是否超预算，初始未选。

1. 采用预览。点面包和奶酪，合计 37 元。加上果汁后可以试选，界面提示超预算 5 元。
2. 输入“总价不能超过40元”前，先移除果汁。采用新的上限后再加果汁，这一次整笔修改被拒绝。检查金额与已选物件，撤销后恢复提醒模式。
3. 打开生成记录，核对模型给了什么、框架纠正了什么、用了多少 token。打开文件菜单，导出独立应用。离线 HTML 内含场景、动作、当前状态与渲染器。

## 换一份数据，还是同一套运行时

| 想试什么 | 从哪里开始 | 怎么判断 |
| --- | --- | --- |
| 把物件当作输入 | [混水实验](examples/studio/mixing.json) · [版画工作室](examples/studio/print-5.json) | 在创作台打开声明。调整水量或作品数量，观察派生仪表和约束，再改变假设并重新求解。 |
| 把现成模型做成有行为的商品 | [资产装配](http://127.0.0.1:5350/objects.html) · [GLB 子集](docs/asset-import.md) | 将甲的音箱移到乙，移动乙。音箱随乙走，价格仍归甲。再预演换版、撤销和重做。 |
| 把表达式变成新工具 | [创作台指南](docs/studio.md) · [独立算例](docs/formula-examples.md) | 给出一句计算需求和独立算例，检查原式、试算和拒绝原因。 |
| 把网站商品带进房间 | [客厅](http://127.0.0.1:5350/home.html) · [客厅实录](https://raw.githubusercontent.com/lisihao/forma/main/docs/home-demo.mp4) | 核对商品覆盖、预算和占地，问导购哪里挡路，在本地篮核价。 |

![用同一个实验声明重新求解，调整容器初温后，最优热水和冷水分别为 2 kg 和 4 kg。](docs/studio-mix-updated.jpg)

这里验证的是概念原型。程序化微缩模型、SDF 家具、照片投影和骨骼网格各有用途。自然语言、模型导入和求解都有明确边界。对未见口语请求的首测表现、修复后回归结果及用户研究缺口，见[验收记录](docs/studio-validation.md)。

## A5 在客厅里试摆

![客厅中的沙发、人物、价格和通道](docs/home.jpg)

运行下方启动命令，打开[客厅](http://127.0.0.1:5350/home.html)。默认使用 10 款宜家中国商品的本地快照。也可以点“宜家中国”读取一个公开商品页，或从其他网站粘贴带商品结构化数据的 HTML。点房间名可换成自己的空房照片。设置实测尺寸、核对墙线，确认后开始试摆。

1. 拖动沙发，观察越过通道的部分变红。点“挡住通道”试试再留 10 厘米。每次建议先显示预览。长按靠垫，把它放到地上或另一张沙发，整件商品只计一次。
2. 把林岚拖到沙发上。她会寻找完整坐垫、绕开家具、转身坐下。把她拖回空地，她会先站起再走过去。点击姓名可看[人物近景](docs/home-guide.jpg)，左右拖动视角，观察讲解时的表情。人物使用 [Google GNM Body 的离线衍生网格](docs/home-assets.md)，姿态、交互与渲染由本机完成。
3. 点“新工具”，要求“每次移动家具后，如果通道通畅，把最近三个不同布局保存在墙上，点击可恢复”。查看草案，安装后拖动沙发三次，再点墙上的缩影。已安装的程序在本地处理这些动作。
4. 选“重放一次算错的模型草案”。小模型把运费算了三份。框架只用原有数字和运算符，找到了通过三组独立算例的写法。核对后把它装到房间，清单变化时人均金额跟着变。

| 试坐时核对坐面高度 | 拖入通道时检查侵入 |
| --- | --- |
| ![导购在选定的坐面上试坐](docs/home-sit.jpg) | ![红色标出发生通道冲突的范围](docs/home-aisle.jpg) |

打开[空间应用开发台](http://127.0.0.1:5350/workshop.html)，试试工位、双测点和厘米级展板。它们使用同一套拾取、测量、约束、状态与恢复接口。开发者也可以用 `node tools/space.mjs new` 创建第一个 JSON 应用，修改字段和公式后运行 `check`、`patch` 和 `replay`。

![Forma 画廊。两幅画分别要求 300 和 260 lx，预览功率 11.49 W。](docs/gallery.jpg)

## 先用一分钟试试空间建模

启动后打开[空间建模实验室](http://127.0.0.1:5350/lab.html)。点画作近看，拖动空白处环看，上下拖画调节目标照度。

1. 采纳 11.49 W 的灯光方案。把左灯沿轨道拖到尽头，原来的标定立即失效。点击“重新测量”，在新的光路下需要 18.40 W。
2. 打开“试一试”，要求左画至少 521 lx。两灯全开仍差 1 lx。再试平方响应，看看哪次测量推翻了模型。
3. 打开“建模台”，查看 139 字符的解析式与独立下界，替换一份模型，或让本机小模型生成一条电费公式。拖动画作，电费随之重算。

同一数值接口还用于[非线性摆钟](http://127.0.0.1:5350/lab.html?scene=clock)和[步道规划](http://127.0.0.1:5350/lab.html?scene=trail)。程序生成的步道地形可选择 WebGL2 或 CPU 绘制。打开[交互剖面](http://127.0.0.1:5350/lab.html?scene=trail&explain=field)，拖动坡度比较场值与距离。

| 摆钟按节拍反求摆长 | 步道同时检查日照和饮水 |
| --- | --- |
| ![摆钟](docs/pendulum.jpg) | ![步道](docs/trail.jpg) |

要写新功能，从[数值 SDK 与编程代理指南](docs/modeling.md)开始。这里有[失败版本和修订过程](examples/trail)、[实测数据](docs/verification.md)以及[为何只借鉴 Mote 的部分设计](docs/mote.md)。

## 在旧物店换一套业务规则

![Forma 旧物店。黄铜瓶与铜鲸同在右盘，相距 21.3 厘米时共计 1,024 元。](docs/shop.jpg)

在下方输入框中写下“右盘的两件铜器相距 32 厘米以内，都打八折”。确认预览，再把黄铜瓶和铜鲸放到右盘。靠近时合计 ¥1,024，拉开后恢复 ¥1,280。试着把 32 改成 25，再看相同位置会得到什么结果。

接着输入“换成装箱台，左盘限重 900 克，右盘限重 2500 克”。保持原来的摆放，右盘的读数会变成 2,490 克。再把青花瓶放进左盘，超重的放置会被拒绝。打开清单可以取回物品，或导出带场景和逐件读数的 JSON。

**可以做的第三件事**是现场改变规则。输入“左盘改成寄存，按标价的 17% 收费，每件另加 11 元，最多 3 件”。也可以在开发台里写表达式。换景时试试“画室，亚麻布台阶上展示陶壶、罗盘和铜鲸”。每份变更都先预演，再由用户确认。

## 运行

需要 Node.js 22.14 或更高版本。仓库包含已构建的 WebAssembly 渲染器。

```sh
npm ci
npm run build
npm start
```

- [旧物店](http://127.0.0.1:5350/) 支持点击近看、旋转缩放、拖放、撤销、规则试算和清单导出。可点底部星形按钮选择一条示例再改写。
- [实验室](http://127.0.0.1:5350/lab.html) 支持画廊、摆钟和步道，可选择 WebGL2 加速，也能在禁用 GPU 时运行。
- [发货台](http://127.0.0.1:5350/scale.html) 从 [一个浏览器模块](examples/scale.mjs) 挂载。把茶样和样册放到秤上，再修改限重重新试一次。
- [Places](http://127.0.0.1:5350/places.html) 包含陶坊、书房、展廊、可交互角色与可携带的计数工具。可以改变器形、导出 STL，或导入文本阅读。

`npm start -- --offline` 跳过本机模型并关闭直接读取商家网址的服务。仍可打开快照、粘贴 HTML、使用规则或编辑 JSON。`npm run dev` 启动开发服务器，地址以终端输出为准。开发包用 `node start.mjs` 启动，端口可用 `FORMA_PORT` 修改。

## 框架与模型的分工

| 部分 | 负责的工作 |
| --- | --- |
| 开发者 | 定义资产目录、物件字段、单位、区域、可用动作与界面外壳。 |
| 编程代理 | 可通过公开问题说明交付 JSON 模型卡，包含假设、反例和受限表达式。验收样本和检查器由应用拥有。 |
| 可选的本机模型 | 返回场地、布局、物件、简单费率、照度目标或新的只读指标。当前适配器使用兼容 Mac 上的 Apple 本机模型，需要可用的系统模型和 Swift 工具链。 |
| Forma | 校验字段，生成承托面和陈列，测算碰撞、距离与金额，管理历史、存档与渲染。拖动、计价、撤销无需模型调用。 |
| 用户 | 核对原始草案、试算和修正后决定是否应用。开发台可查看用量、耗时和渲染信息。 |

本地指令可以识别有限的中文表达。旧物店的组合折扣、限重等明确指令由本地编译器处理，Shift + Enter 仅用本地指令。开发台允许编辑受限的规则数据，不能执行任意生成代码。

旧物店用 12 件已准备的三维物件、三处全景环境和四种摆法进行组合。Rust / WebAssembly 在 CPU 上绘制解析几何、SDF 和带材质的网格。全景只提供远景。物件细节、镜头范围和分辨率都有上限。尚未实现任意照片或网页到完整三维世界的转换。价格、照度和行程为演示数据，没有真实交易或设备控制。

## 开发与复现

创作台和资产装配的测试命令见[本轮复现](docs/studio-validation.md#复现)。

- [空间 SDK 和编程代理契约](docs/spatial-sdk.md) · [客厅实测](docs/home-validation.md) · [人物与商品素材](docs/home-assets.md)

- [架构与设计取舍](docs/architecture.md) · [SDK 入门](docs/sdk.md) · [测试和实测数据](docs/verification.md)
- [建模与独立验算](src/modeling) · [表面采样与绘制](src/fields) · [画廊与步道的素材来源](docs/lab-assets.md)
- [区域与规则实现](src/capabilities/zones.ts) · [实例与公开入口](src/places/index.ts) · [空间事务](src/places/place.ts) · [CPU 渲染器](renderer/src/places)
- [物件来源](docs/assets.md) · [全景](docs/places/scenery.md) · [人物](docs/places/characters.md) · [木纹](docs/places/wood.md) · [第三方许可](public/NOTICES.txt)

```sh
npm test
npm run test:contracts
npm run verify
```

`verify` 额外需要 Rust 和 `wasm32-unknown-unknown` 目标。它执行 Rust 测试、重建 WASM、运行 TypeScript 测试并构建前端。以下检查需要已启动的本机服务和已安装的 Chrome。模型与基准测试分开运行。

```sh
npm run test:browser
npm run test:lab
npm run test:models
npm run bench:lab
npm run test:local
npm run bench:table
```

`test:local` 会实际请求本机模型。`bench:table` 的进程级计量依赖 macOS 和 C 编译器。`npm run bundle` 在构建后生成离线 HTML 和 SDK ZIP，需要系统提供 `zip`。`npm run test:file` 直接打开生成的 HTML 跑交互检查。`npm run record` 用 Chrome 和 FFmpeg 录制实际操作，增加 `-- --device` 才启用本机推理。

`npm run bundle` 同时生成实验室单文件 `deliverables/Forma/Forma-Lab.html`。通过 `npm run test:lab -- --file` 验证离线交互。用 `npm run record:lab` 录制实际操作，加上 `-- --device` 会请求一次兼容 Mac 的本机模型。

当前仓库以概念验证为目标，接口可能调整。素材与依赖适用各自的许可。

`npm run bundle` 也会生成可直接双击的 `deliverables/Forma/Forma-Home.html` 和带服务器、开发台、CLI 的 `Forma-SDK.zip`。实景版使用 WebGL 2 绘制 SDF 家具，浏览器禁用 GPU 时切换到 Rust / Wasm 和软件人物绘制。底图来自单张照片，未拍到的房间细节不可恢复。商品背面、靠垫划分和材料表观有估计成分。购物篮只在本机保存，不会向商家提交订单。
