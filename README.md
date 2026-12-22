# Forma

**3D video game is app.** 让空间里的动作直接完成应用任务。一个可运行的三维旧物店、一套可嵌入的浏览器 SDK，以及一个独立的发货台示例。

![Forma 旧物店。黄铜瓶与铜鲸同在右盘，相距 21.3 厘米时共计 1,024 元。](docs/shop.jpg)

## 先试这一个动作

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
- [发货台](http://127.0.0.1:5350/scale.html) 从 [一个浏览器模块](examples/scale.mjs) 挂载。把茶样和样册放到秤上，再修改限重重新试一次。
- [Places](http://127.0.0.1:5350/places.html) 包含陶坊、书房、展廊、可交互角色与可携带的计数工具。可以改变器形、导出 STL，或导入文本阅读。

`npm start -- --offline` 跳过本机模型。`npm run dev` 启动开发服务器，地址以终端输出为准。开发包用 `node start.mjs` 启动，端口可用 `FORMA_PORT` 修改。

## 框架与模型的分工

| 部分 | 负责的工作 |
| --- | --- |
| 开发者 | 定义资产目录、物件字段、单位、区域、可用动作与界面外壳。 |
| 可选的本机模型 | 返回场地、布局、物件、简单费率等短字段。当前适配器使用兼容 Mac 上的 Apple 本机模型，需要可用的系统模型和 Swift 工具链。 |
| Forma | 校验字段，生成承托面和陈列，测算碰撞、距离与金额，管理历史、存档与渲染。拖动、计价、撤销无需模型调用。 |
| 用户 | 核对原始草案、试算和修正后决定是否应用。开发台可查看用量、耗时和渲染信息。 |

本地指令可以识别有限的中文表达。组合折扣、限重等明确指令由本地编译器处理。Shift + Enter 仅用本地指令。开发台允许编辑受限的规则数据，不能执行任意生成代码。

演示用 12 件已准备的三维物件、三处全景环境和四种摆法进行组合。Rust / WebAssembly 在 CPU 上绘制解析几何、SDF 和带材质的网格。全景只提供远景。物件细节、镜头范围和分辨率都有上限。尚未实现任意照片或网页到完整三维世界的转换。示例价格与重量为演示数据，没有真实扣款、下单或寄送。

## 开发与复现

- [架构与设计取舍](docs/architecture.md) · [SDK 入门](docs/sdk.md) · [测试和实测数据](docs/verification.md)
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
npm run test:local
npm run bench:table
```

`test:local` 会实际请求本机模型。`bench:table` 的进程级计量依赖 macOS 和 C 编译器。`npm run bundle` 在构建后生成离线 HTML 和 SDK ZIP，需要系统提供 `zip`。`npm run test:file` 直接打开生成的 HTML 跑交互检查。`npm run record` 用 Chrome 和 FFmpeg 录制实际操作，增加 `-- --device` 才启用本机推理。

当前仓库以概念验证为目标，接口可能调整。素材与依赖适用各自的许可。
