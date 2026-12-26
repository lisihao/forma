# A+B · 从一张账单到可带走的 3D 空间

**先试一个可以核对的结果。** 在首页点「截图与表格赋形 → 截图 → 个人消费账单」。三笔支出分别为 520、280 和 480 元。选江南书房与实拍镜头，点「赋形到空间」，天平旁会显示已计入 1,280 元、余量 720 元。打开「透视台 → 插件」切换到 VRM 形象，点人物看表情。导出 HTML、断网再打开，仍能换世、改账和撤销。

[浏览器原始读数](ab/verified.json) · [六种新插件的隔离装配记录](ab/authoring.json) · [模型校验记录](ab/gltf.json) · [插件开发指南](../plugins.md)

![生产首页的四个直达入口和保留的应用导航](ab/pages-home.webp)

## 发布条件与可复现范围

预留地址为 [首页](https://lisihao.github.io/forma/) 和 [活体空间](https://lisihao.github.io/forma/habitat.html)，可加 `#tour`、`#shape`、`#plugins`。本轮只向 `feat/pages-and-open-plugins` 推送。检查时仓库的 `has_pages` 为 `false`，尚无公网部署验收。仓库启用 **Settings → Pages → Source → GitHub Actions** 并让[工作流](../../.github/workflows/pages.yml)进入默认分支后，可由 `main` 推送或手动触发首次发布。[GitHub 自定义 Pages 工作流说明](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)介绍了环境和权限要求。

构建任务只有读取源码与 Pages 配置的权限，在 Node 22.14.0 上执行 `npm ci` 和 `npm run build`，上传 `dist/`。部署任务依赖构建，仅持有 `pages: write` 和 `id-token: write`，目标为 `github-pages`。分支 CI 验证代码和插件，不执行部署。

本轮生产浏览器测试使用 2026-12-26 的[运行源码 `17e61e3`](https://github.com/lisihao/forma/commit/17e61e3199b29e877c0c45b29e66d62f5263ecfb)和 [CI 记录](https://github.com/lisihao/forma/actions/runs/51889483797)。[验收脚本提交 `647aaff`](https://github.com/lisihao/forma/commit/647aaff04c10d772d966126631cf256cc1d65172) 增加了检查和 CI 命令，未更改运行源码。测试脚本与锁文件的 SHA-256、浏览器版本、播放器和模型的摘要见原始读数。测试环境为 Apple M4、16 GiB、macOS 27.2 arm64、Node 24.13.0、Chrome 159.0.8154.113，WebGL 2 通过 ANGLE Metal 运行。**手机数据来自 Chrome 的 390 × 844 触屏模拟**。没有实体 iPhone 或 Android 的帧时间、温升、能耗和内存峰值数据。

## A · 纯静态子路径

[验收脚本](../../tools/pages-check.mjs)只把构建产物挂在 [`/forma/`](../../tools/pages-static.mjs)。服务只接受 GET 和 HEAD，路径越界、缺失文件和 API 请求均返回 404，不提供根目录别名、Vite 中间件或模型后端。另一个端口只为用户明确发起的 Vision 协议测试服务。浏览器记录请求、失败、控制台和脚本异常，静态服务另记实际收到的路径。

共访问 168 个不同的静态路径。下表的 HTTP 次数包含重复导航、导出所需的资源读取和每端 5 个受控的 mock 请求。没有向真实模型发请求，也没有 CORS 错误。

| 浏览器视口 | HTTP 请求 | 404 | 控制台错误 | 脚本错误 | 剧场实际用时 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1440 × 900 | 781 | 0 | 0 | 0 | 86.765 秒 |
| 390 × 844 | 781 | 0 | 0 | 0 | 87.182 秒 |

- 两个视口都检查首页四个入口完全落在首屏内，静置 1.1 秒新增 rAF 为 0。随后点击入口，切换个人月账与 Sprint，看插件热开关是否改变可用的导入方式。剧场从真实链接启动，按顺序等待入场、验算、双门、迁入、Sprint 和结束，不跳时间。产品标称 90 秒，剧本终点为第 87 秒。
- 测试也访问旧物店 `table.html`、客厅、Studio、配载工作台、资产装配、生活空间、建模实验室、开发台和 `scale.html`。旧物店另用禁用 WebGL 的 Chrome 回归拿取、试算、撤销、失败恢复和 390 像素触屏操作。
- 真实读取 WASM、Basis、KTX2、Opus、GLB、VRM 与两份导出模板。普通资源键仍写作 `/habitat/…`，在发起网络请求时解析为当前页面目录下的地址。离线文件先查内嵌字典，缺失时直接报错。独立音频检查解码了 16、15、14 秒的雨、鸟、风三轨，并验证快速停启与延迟挂起。

## B1 · 先看来源，再确认内容

![桌面截图导入界面，示例来源、像素分析、明细和确认前预览同时可见](ab/screenshot-import.webp)

[截图插件](../../plugins/importer-screenshot/)提供两张原创虚构应用截图。它们由[生成脚本](../../plugins/importer-screenshot/generate-samples.mjs)在浏览器里渲染为 960 × 620 PNG，分别为 43,494 和 43,595 字节。示例账单和看板附作者填写的参考结构。用另一个文件替换示例会清空这些行。选择同一张 PNG 的外部副本也按自选图片处理。

| 输入 | 可观察结果 |
| --- | --- |
| 随包账单 | 3 笔合计 1,280 元，阈值 2,000 元。像素推荐现代画室和标准镜头，交付文件手动选用江南书房与实拍镜头 |
| 随包看板 | 4 项中 3 项待办，推荐深夜暖灯工坊与电影镜头 |
| 自选 PNG、JPEG、WebP | 暖色图、冷色图、暗图分别推荐江南书房、现代画室和深夜工坊。明确显示「仅提取画面氛围，请补填或配置视觉模型抽取文字」。未补数据时禁止确认 |
| 手填与模型草案 | 手填 1 个待办，另用 mock 返回 346.25 元和 1 个待办，手改为 346.75 元后采纳。核对前原存档不变，换世后工作区和存档不变，一步撤销回到原存档 |

[像素算法](../../plugins/importer-screenshot/analysis.ts)在浏览器解码后将最长边缩至不超过 256 像素，忽略接近全透明的像素，用 RGB 分箱找主色、红蓝差估计冷暖，同时统计亮度分布。冷暖是视觉启发式分类，没有测量物理色温。该路径没有 OCR、推理或 token 消耗。

配置兼容视觉端点后，只有点击「发送图片并提取」才会发送原图。本轮每个视口主动向独立回环 mock POST 5 次，覆盖无效 JSON、越界数值、缺阈值、正常延迟回执和换图后到达的旧回执。浏览器验证 CORS、所选 PNG 与服务收到的字节哈希、重复点击只发送一次、失败后不可提交、旧回执不能覆盖新图。插件自测另覆盖断连、超时、HTTP 失败、过大响应与未知字段。输出先过严格结构约束，再由宿主 `prepareImport` 和 Zod 校验，分叉试算后只在确认时提交。模型不能直接提供可执行规则。

mock 的 123 输入、45 输出 token 是协议测试值。没有调用真实视觉服务，也没有识别率、云端耗时或费用测量。离线文件禁用网络提取，仍能分析自选 WebP、采用示例看板并撤销。导出的应用不携带临时密钥、端点或自选截图原图。

## B2 · 开源库、骨架与导出

![实际渲染的 Atelier 与核对后的三笔账目，角色接受同一窗口天光](ab/vrm-actor.webp)

[Actor](../../plugins/actor-vrm/)通过 `GLTFLoader` 注册 [@pixiv/three-vrm](https://github.com/pixiv/three-vrm) 3.7.0，复用宿主的 Three.js 0.187.0。生产构建按需加载角色模块，Vite 报告该块 196.26 kB，gzip 后 49.50 kB。离线播放器内联模块与模型。[完整 MIT 声明](../../public/NOTICES.txt)覆盖本次安装的 15 个同许可 pixiv 包，导出文件也内含声明。未修改 `node_modules`。

[程序生成的 Atelier](../../plugins/actor-vrm/generate.mjs)为原创 VRM 1.0，963,372 字节，53 根人形骨骼、14 个网格。隔离重生成模型和示例 PNG 均与仓库逐字节相同。Khronos glTF Validator 2.0.0-dev.3.10 报告 0 错误、0 警告、15 条信息，其中 14 条为未用的 UV，另外 1 条指出该验证器不识别 `VRMC_vrm`。因此另按 [VRM-C](https://github.com/vrm-c/vrm-specification/tree/master/specification/VRMC_vrm-1.0/schema) 和 [Khronos](https://github.com/KhronosGroup/glTF/tree/main/specification/2.0/schema) 两个根 schema 及其依赖共 47 份文件校验，两个根均为 0 错误。另查过 108 个 accessor、关节索引、权重、表情绑定和二进制缓冲区。模型许可信息在 VRM 元数据中，库的 MIT 许可不替代模型授权。

人物姓名和台词由应用声明决定，切换 Actor 改变模型与表现。PBR 材质使用室内窗口参数，MToon 走场景光。入场与台词触发有限时长的骨骼和表情更新。对 3D 人物执行鼠标点击或触屏轻点，在 1 秒内采到非零呼吸、眨眼和口型值，随后回到静止。没有常驻待机计时器。

| 运行方式 | 实际画布像素 | 场景绘制 / 三角形 | 环视帧 / 新增阴影更新 | 静置时长 | 新增 rAF / GL 绘制 / 渲染帧 |
| --- | --- | ---: | ---: | ---: | ---: |
| 静态页 1440 × 900 | 1440 × 745 | 33 / 101,203 | 11 / 0 | 1103.8 ms | 0 / 0 / 0 |
| 静态页 390 × 844 | 780 × 1288 | 33 / 101,203 | 11 / 0 | 1103.7 ms | 0 / 0 / 0 |
| 断网文件 1440 × 900 | 1440 × 745 | 33 / 101,203 | 12 / 0 | 1103.6 ms | 0 / 0 / 0 |
| 断网文件 390 × 844 | 780 × 1288 | 33 / 101,203 | 34 / 0 | 1104.4 ms | 0 / 0 / 0 |

画布不包含页面工具栏。桌面 DPR 为 1，竖屏请求 DPR 3，渲染器实际使用 2。场景绘制和三角形来自收敛后的 `sceneCalls` 与 `sceneTriangles`，不含额外的光学合成和阴影通道。环视通过鼠标拖动或 CDP 触摸事件触发，确认相机角度真正发生变化后检查阴影增量。静置检查在动画、曝光和布局收敛后，直接拦截浏览器的 rAF 与 WebGL 2 绘制入口计数。该读数不代表 GPU 功耗。

![390 × 844 Chrome 触屏模拟，角色、账单与操作栏](ab/phone-vrm.webp)

[句柄测试](../../tools/pages-actor-check.mjs)在浏览器装载代码前记录 10 类 WebGL 2 对象的创建和删除。每轮顺序为林岚、VRM、禁用 VRM、恢复 VRM。每个上下文预热 2 轮，静态页再测 3 轮，断网页再测 2 轮。两个视口共 72 次状态转换。各轮同状态的逐类存活数相等，恢复与启用态一致，禁用后 Buffer 和 Texture 下降，GL 没有报错。该结果描述观察窗口内的句柄增量，未推算显存字节或设备续航。

以静态桌面视口的预热后数据为例。表内是存活对象数，所有状态的 Shader、Sampler、Query 和 TransformFeedback 都为 0。每种状态的第一轮和末轮原始值均保存在浏览器记录中。

| 状态 | Texture | Buffer | Framebuffer | Renderbuffer | VertexArray | Program |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| GNM | 29 | 95 | 44 | 2 | 33 | 25 |
| VRM | 34 | 173 | 44 | 2 | 59 | 26 |
| 禁用 | 28 | 89 | 44 | 2 | 31 | 24 |
| 恢复 | 34 | 173 | 44 | 2 | 59 | 26 |

文件选择器另载入由 Atelier 派生、带内嵌 PNG 且名称为 `Local fabric` 的测试文件，核对所选文件与导出字典中的字节一致，断网重开后再核对模型身份。损坏文件保留原角色。跨领域切换前发起的慢读取，即便回到原领域也不能抢回当前会话。模型须为自包含的二进制 VRM，外部缓冲和贴图引用会被拒绝。个别第三方模型可能没有眨眼或口型绑定。分享带有自选模型的 HTML 前需核对再分发权。

还分别在桌面与竖屏模拟下通过 Chrome 直接打开交付目录中的 `With-VRM.html`，保持断网，换入 963,660 字节的 `Local fabric`，再从浏览器导出 8,407,450 字节的新文件。重开后核对模型、应用存档和换世结果，两端均无 HTTP 或脚本错误。原文件与再导出文件的静置读数见独立记录中的 `offlineReExport`。

**额外的外部文件互操作测试。** 从 [VRM Consortium 测试集的固定版本](https://github.com/vrm-c/vrm-specification/tree/94e82dd346fa6cf0337c4421728640e5252dd38e/samples)选了 pixiv Inc. 提供的两个 VRM 1.0 文件。它们使用 [VRM Public License 1.0](https://vrm.dev/en/licenses/1.0/)，只在本机测试，仓库和交付物不含这些模型。两份文件都从本地选择器导入，静态桌面和离线桌面各停启 4 轮。导出前后模型字节一致，预热后句柄数稳定，静置 rAF 和 GL 绘制均为 0。详见[独立记录](ab/vrm-conformance.json)。

| 外部测试模型 | 模型字节 | 导出 HTML 字节 | 验证范围 |
| --- | ---: | ---: | --- |
| VRMC_materials_mtoon_UV_Animation_Test | 61,732 | 7,207,294 | MToon 材质的导入、显示和释放。该样本没有眨眼或口型 |
| VRM1_Constraint_Twist_Sample | 10,776,032 | 21,493,027 | 带弹簧骨和节点约束的 54 骨骼模型，加载后 13 个网格 |

这些检查覆盖所列模型的载入、回放和资源生命周期，未做材质逐像素比对、弹簧骨精度评测或全部 VRM 0.x 兼容性认证。

## 对 S0 的改动范围

**A+B 确实修改了宿主。** 相对 `cb5ba21`，`src/` 下 27 个文件有变化，其中包括前端入口和各应用的静态路径适配。没有增加第七个扩展口。像素规则、Vision 报文、示例数据、VRM 解析、灯光材质和骨骼控制都留在独立插件。未改动 `src/composer/habitat.ts`、`src/composer/habitat-session.ts`、`src/engine/` 或 Rust 渲染器。

| 原因 | 全部受影响的宿主源码，相对仓库根目录 |
| --- | --- |
| 保留稳定的资源键，把站点 URL 和资源字节分开处理，支持本地角色替换、精确体积与离线再导出 | `src/site-url.ts`、`src/spatial/assets.ts`、`src/composer/world-resources.ts`、`src/composer/portable.ts` |
| 静态站跳过无后端的状态探测、生成和网页抓取，保留本机根路径服务及 Node 适配器 | `src/field/editor.ts`、`src/home/actions.ts`、`src/home/author.ts`、`src/home/imports.ts`、`src/lab/intent.ts`、`src/places/intent.ts`、`src/spatial/furniture-source.ts`、`src/studio/app.ts`、`src/studio/catalogue-panel.ts`、`src/studio/controls.ts`、`src/table/intent.ts`、`src/table/session.ts` |
| 四个首屏入口、旧入口导航、深链接、规则用量标注与当前会话协调 | `src/entry/entry.css`、`src/habitat/app.ts`、`src/habitat/law.ts` |
| Importer 可选的交互核对、Actor 文件声明及资源校验、短时动画请求，内置形象标明 GNM 来源 | `src/plugins/types.ts`、`src/plugins/registry.ts`、`src/plugins/builtin-actors.ts` |
| 通用核对区、拖放、撤回失效预览和对话框生命周期 | `src/habitat/shape-dialog.ts`、`src/habitat/shape-dialog.css` |
| 角色选择、文件校验与面板布局，挂载失效保护，按需停帧和阴影刷新 | `src/habitat/plugin-panel.ts`、`src/habitat/habitat.css`、`src/habitat/stage.ts` |

旧的同步 `infer` 接口无法承载异步解码、人工补填和撤回过期结果。新 `review(ctx)` 在宿主提供的独立元素里工作，只能提交纯数据供预览。原 Actor 依赖声明里的固定资源，新增 `file` 只可替换本角色已声明的键。角色接入宿主帧调度，异步完成时可一次请求短动画和阴影更新。禁用时中止挂载，旧回调无权提交。两个插件的业务代码均通过 [plugins/index.ts](../../plugins/index.ts) 装配，附加样式由 [plugins/index.css](../../plugins/index.css) 装配。

隔离装配实验从运行源码的 Git 快照生成 Widget、World、Importer、Model、Lens、Actor 各一个，只改装配清单和示例。实验前后 272 个 `src/` 文件的哈希完全相同，离线播放器中有 21 项注册，0 HTTP、0 模型调用、0 错误。这个结果只衡量**再接入六个插件**需要的核心改动。

仓库其他变更包括 Pages 与 CI 工作流、HTML 入口、Vite 多页构建、安装清单和锁文件、示例资产与声明、插件和测试。播放器的内容策略仅为 Habitat 增加本地 blob 与 data 读取，SDK 服务补上 VRM 文件类型。旧物店的测试、录制和 SDK 打包指向 `table.html`。Phase 4 工具通过注册表枚举资源，保留原有归档。

## 验收与复现

实测交付文件 `deliverables/Habitat-AB/With-VRM.html` 为 **8,407,313 字节**。桌面与触屏模拟分别通过真实下载生成，文件 SHA-256 相同。断网 Chrome 使用 `file://` 回放两端的导出，并另验 Studio 文件和带自选模型的导出。两端分别记录到 **0 HTTP、0 模型请求、0 控制台错误、0 脚本错误**。交付目录遵循仓库的忽略规则，HTML 与 `SHA256SUMS` 仅保留在本机，`verified.json` 在本报告旁保留同字节副本。

```text
85dde8c9332d8e291b4f0c69259e0e1ffab433ea226d3458ddb78710f50855e1  With-VRM.html
e38daab3997f3d34aae0e206d7326fc018ab560ede8b8ba819696bf9e73db6cf  verified.json
```

下面的命令在有 Git 历史的源码仓库执行。需要 Node.js 22.14+、本机 Chrome 和可离线运行渲染器测试的 Rust 工具链。先在一个终端运行前四条命令并让 Vite 保持运行。它只用于四项可选单元测试。所有生产页面与断网检查另起独立环境。

```sh
npm ci
npm run check
npm run build
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5527 --strictPort
```

另开终端运行余下检查。完成 `npm test` 后可关闭 Vite。

```sh
FORMA_GPU_TEST=1 FORMA_PREVIEW_TEST=1 FORMA_FIELD_TOUCH_TEST=1 \
  FORMA_URL=http://127.0.0.1:5527 npm test
npm run test:render
node tools/habitat.mjs check-plugin plugins/importer-screenshot
node tools/habitat.mjs check-plugin plugins/actor-vrm
npm run test:habitat
npm run test:habitat:audio
npm run bake:habitat -- --check
node tools/habitat-author-check.mjs
node tools/pages-check.mjs
```

默认的 Pages 检查写入 `test-results/habitat-ab/pages/`。要生成同样的交付目录与 WebP 图，安装可执行的 `cwebp` 后，将最后一行换成 `FORMA_AB_DELIVER=1 node tools/pages-check.mjs`。检查包含两段实时剧场，请让机器在运行时保持唤醒。归档和浏览器截图只在两个断网回放都成功后复制至目标位置。复验当前交付物可执行以下命令。

```sh
cd deliverables/Habitat-AB
shasum -a 256 -c SHA256SUMS
```

| 验收 | 本轮结果 |
| --- | --- |
| 类型检查、生产构建、渲染器 | TypeScript 通过，WASM 导出与构建路径通过，Rust 46/46，忽略 0 |
| 全量单测 | 浏览器开关全开，724/724，跳过 0，原 712 项全部保留。Linux CI 也启用四项 Chrome 测试，跳过数必须为 0。性能和静置读数取自本机 |
| 两个独立插件 | 均通过清单、注册、启停、卸载和 `selftest.test.ts` 检查。CI 新增两条显式的 `check-plugin` 命令 |
| Habitat、音频、烘焙 | 全链路通过，覆盖命令行、表格、双门、剧场、插件、离线再导出、降级压缩格式、音频停启和 4 组烘焙匹配 |
| 六口装配与 Pages | 隔离装配及生产浏览器验证结果见上文原始记录 |
| 额外 SDK 回归 | 隔离副本运行 `npm run bundle`，14 个文件通过校验，SDK 压缩包完整。解压后验证 CLI 描述与打包、旧物店离线运行和触屏操作 |

**计算与时间。** 新场景输入是两张虚构截图、参考条目与程序生成的角色。框架复用同一工作区、校验器、撤销和渲染器，未另写账单或看板渲染循环。运行时本地像素路径与断网包的模型请求和 token 均为 0。TypeScript 测试耗时 41.57 秒，Rust 单测 0.91 秒，Vite 打包 1.53 秒，Habitat 全流程 549 秒。最终 Pages 验收含两次剧场与断网回放，用时 370.0 秒。这些是单项实测用时，部分检查并行。未采集开发阶段 AI token、整机电耗或手机功耗。

本次验证中修正过三类问题。早期静态站检测误拦了 Node 适配器，用 `e4b0b6a` 恢复并经原回归测试验证。追加离线拖图测试时，脚本曾向模态框后的画布投递，已改为向可见区域派发并检查事件被接收。另一次实测遇到系统休眠导致剧场超时，保持原时间断言，机器唤醒后重新执行。以上未完成运行的读数均未纳入交付记录。
