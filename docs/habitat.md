# 活体故居 · 把同一笔支出放到桌上

个人月账有两种可能。保留 6,800 元的相机，本月超出预算 3,400 元，结余 600 元。取下相机，结余变成 7,400 元。给窗外立一条规矩，看看这一笔选择能不能让雨停下来。

[拖动比较两版实拍](habitat/compare.html) · [Phase 2 工程与实测](habitat/phase2.md) · [雨天超支](habitat/phase2/rain.png) · [晴天结柿](habitat/phase2/sun.png) · [现代画室](habitat/phase2/modern.png) · [手机竖屏](habitat/phase2/phone.png) · [手机透视台](habitat/phase2/phone-inspector.png)

![江南书房放晴，低枝上亮起一颗柿子](habitat/phase2/sun.png)

## 走一遍五幕

源码仓库使用 Node.js 22.14 或更高版本，先执行 `npm ci`、`npm run build`、`npm start`。解压好的 SDK 直接执行 `node start.mjs`。在本机打开 [habitat.html](http://127.0.0.1:5350/habitat.html)。三维画面需要 WebGL 2。默认从房间开始，首次打开不调用模型。

1. 点[表格](habitat/table.png)，改金额、增删账目和待办，或导入一张表。取消计入相机，点“赋形”进入房间。表格和房间共用当前工作区。
2. 把相机木牌拖到左秤盘。观察秤杆、桌沿和林岚的话，再点一本书归架。切回表格确认勾选状态，试试撤销和重做。点击木牌也能切换是否计入。移动有共同标签的未完成书册，距离不超过 0.56 米时会连线。拖空白处环视，滚轮或双指缩放。在手机上按住木牌或书册可[滑动查看](habitat/phase2/phone-peek.png)，松手不修改。轻点会执行原操作，随后显示[金额](habitat/phase2/phone-focus.png)或[书册状态](habitat/phase2/phone-book.png)。
3. 点“立规矩”。保留默认句子“月结余超过 3000 时，窗外雨停天晴，院里柿子树多结一颗果子”。选离线规则，或在支持的 Mac 本机服务上选 Apple 本机模型。[预览](habitat/phase2/apple.png)用 2,700、3,000、3,300 元分别核对不触发、不触发、触发。采纳后移出相机，确认天气、果实、对白和账目一起变化。撤销按操作顺序逐笔恢复。
4. 点[平行未来](habitat/futures.png)，在两条分支分别操作。比如只在“退回相机”一侧归架一本书。切回“留下相机”，会看到那本书仍在桌上。“回到现在”放弃两份试算。“就活在这个未来”先核对分叉点，再把当前分支的修改作为一笔事务写回，可一步撤销。
5. 点窗景右上角的房间名切换书房与画室。点唱机或音量键开启本地空间环境音。用“导出”保存当前应用的离线 HTML，断网后双击即可运行。文件包含当前账目、待办、规则、皮肤和所需资源。打开后可继续操作、撤销、重做和重新导出。旧页面的撤销栈、未采纳草案和模型账单不随文件转移。文件含明文数据，分享前请核对内容。

### 导入自己的数据

在“导入 CSV / 粘贴”选择账目或待办。支持 UTF-8 文件和制表符粘贴。下例分别导入，每次替换所选整张表，可撤销。替换账目会清空引用旧账目标识的预设，改用最后一项的计入与移出做对比。

```csv
名称,金额,类别,计入
车票,128.50,出行,是
增购镜头,1350,摄影,否
```

```csv
名称,紧急度,标签,完成
挑选样片,3,摄影|出版,否
准备封面,2,出版,是
```

金额以人民币元输入，最多两位小数。紧急度为 1 至 3，标签以 `|` 分隔。桌面最多 16 件，其中待办最多 12 件。超过预算默认给出提示，声明中的 `meta.hardLimit` 可另设硬上限。

## 开发者输入与框架分工

| 内置声明 | 行数 | UTF-8 字节 | 业务输入 |
| --- | ---: | ---: | --- |
| [个人月账](../examples/habitat/personal-study.json) | 46 | 1,757 | 月收入 12,000 元，预算 8,000 元，4 笔支出和 4 项待办 |
| [工作室季账](../examples/habitat/studio-ops.json) | 43 | 1,781 | 季度收入 62,000 元，预算 50,000 元，4 笔支出和 4 个里程碑 |

点击左上角的账本名称或[透视台](habitat/phase2/inspector.png)里的“切换领域”。两个示例各自保留当前会话和未提交的编辑草稿。试把个人声明中的 `"budget": 8000` 改成 `6000`，依次预览、采纳、撤销。草稿若落后于已提交数据，页面会阻止旧草稿覆盖新内容。行数按可编辑文本实时计算，新增数据和规则会改变它。

- `HabitatSpec` 把账目、任务、台词、环境条件和未来预设交给同一个编译器。两个示例共享一套页面、三维舞台和交互代码，切换时只换声明。季度示例沿用协议字段 `monthlyIncome` 表示当期收入。
- 编译结果是 `SceneScript`。表格和三维操作经 `StudioSession` 提交到 `Workspace`，金额按分聚合。可视皮肤独立保存在 `forma.habitat/1` 外层。换世核对的工作区快照为 6,188 字节，逐字节差异为 0，应用归档也相同。
- 条件走同一套表达式编译器。现场立规矩支持单个结余、支出或未完成数比较，效果限定为晴雨、增果、桌面雾气和禁止新增待办。另一条可试的规则是“未完成任务超过 3 本时桌面起雾禁止新增”。模型结果需与原文证据、比较方向和算例一致。每个现场效果替换上一条同名效果，增果在当前底数上相加，最多显示 8 颗。模型不可用或核对失败时保留错误，可改用离线规则。
- 框架合批处理窗格、桌面物件和庭院，按需绘图。雨丝在画面停稳后暂停。空间音频由用户手势开启，支持替换已授权的音频缓冲。人物与材质沿用[林岚](home-assets.md)、[室内纹理](room-textures.md)和[扫描花瓶](assets.md)。GLB 导入支持第二套纹理坐标 `TEXCOORD_1` 与可选 `material.extras.formaLightMap`。室内已接入 Cycles 2K 光照图和接触遮蔽。庭院分别烘焙天光与日照。空间音频采用[三段 CC0 实地录音](habitat/audio.md)。

### 无头使用

在有 `dist/` 的仓库或 SDK 根目录运行。输入可以是声明、导出用 JSON 快照或标准输入 `-`。只有 `pack` 的标准输出是 HTML。

```sh
node tools/habitat.mjs describe
node tools/habitat.mjs compile examples/habitat/personal-study.json
node tools/habitat.mjs inspect examples/habitat/studio-ops.json
node tools/habitat.mjs diff-futures examples/habitat/personal-study.json
node tools/habitat.mjs switch-skin examples/habitat/personal-study.json modern-studio | node tools/habitat.mjs pack - > my-habitat.html
```

## Phase 2 验收

带现场规则的单文件为 **6,835,365 字节**。桌面和手机触屏模拟的实测稳态绘制为 21–22 次。静置一秒和环视测试分别录得 0 次新增绘制、0 次阴影更新。浏览器、CLI 和离线再导出的三个文件都从断网 `file://` 打开，HTTP 请求和模型调用均为 0。详细条件见[制作和验收记录](habitat/phase2.md)与[原始读数](habitat/phase2/results.json)。

## Phase 1 历史基线

[原图与历史读数](habitat/results.json) · [雨景](habitat/rain.png) · [晴景](habitat/sun.png) · [画室](habitat/modern.png) · [手机](habitat/phone.png) · [手机透视台](habitat/phone-inspector.png)

2026 年 12 月 25 日，上海时间。Apple M4，macOS 27.2，Chrome 159.0.8154.113，ANGLE Metal，WebGL 2 和 AgX，DPR 1。手机项使用同一台 Mac 的 Chrome 触屏模拟，视口 390 × 844。未在实体手机上测帧率、功耗或温度。

| 场景 | 画布像素 | 稳态 Draw Calls | 三角面 | 过渡收敛 | 环视新增阴影更新 | 静置新增绘制 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 江南雨天超支 | 1440 × 745 | 21 | 176,053 | 1,000.12 ms | 0 | 0 |
| 江南天晴结柿 | 1440 × 745 | 21 | 174,007 | 1,001.38 ms | 0 | 0 |
| 现代画室换世 | 1440 × 745 | 21 | 157,069 | 75.82 ms | 0 | 0 |
| 竖屏天晴结柿 | 390 × 619 | 21 | 174,007 | 999.48 ms | 0 | 0 |

桌面浏览器视口为 1440 × 900。收敛从舞台启动过渡算到最后一次渲染提交，含对应的人物动作，不含首次加载和换肤前的资产准备。每项另测 10 帧环视与缩放、超过 1,030 ms 的无操作区间。静置期间不轮询，前后对比渲染帧及 WebGL 绘制计数，增量均为 0。透视台的 Shadow Updates 是累计值。换世时有一帧共 33 次提交，其中 12 次属于阴影。稳态 21 次指无需重建阴影时主动绘制一帧的成本。

| 规则预览路径 | 输入 / 输出 token | 模型及传输 | 框架编译与复核 | 总耗时 |
| --- | ---: | ---: | ---: | ---: |
| Apple Foundation Models | 530 / 69 | 3,364.13 ms | 4.13 ms | 3,368.35 ms |
| 离线规则 | 0 / 0 | 无请求 | 3.17 ms | 3.21 ms |

同一句话的浏览器单次读数，计时截止于预览草案可用，未计人工确认。实测 Apple 通道发出一次请求，采纳后移出和重新计入相机均未再请求模型。以上是应用运行时用量，开发与调试的总 token 和算力未统一计量。

浏览器实际下载的应用为 **13,346,424 字节**，包含现场规则、一项已完成待办和当前画室皮肤。CLI 把原始个人月账切到画室后打包为 **13,345,859 字节**。两份文件均在新建、断网的 Chrome 上下文里从 `file://` 打开，均观察到 **0 次 HTTP 请求、0 次模型请求**。文件大小随数据变化。这两项数据用于和 Phase 2 的离线包做同口径对照。

### 在源码仓库复测

```sh
npm run check
npm run build
npm test
npm run test:render
npm run test:habitat
```

最后一项要求本机 Chrome，会启动临时回环预览服务，运行 CLI、五幕、双领域和离线文件检查，截图与记录写入 `test-results/habitat/`。在支持本机模型的 Mac 上先执行 `npm run native`，再用 `npm run test:habitat -- --device` 追加真实模型核对。只需验证音频生命周期时执行 `node tools/habitat-audio-check.mjs`。

默认 `npm test` 跳过 4 项可选浏览器检查。另开终端在 5527 端口运行 `npm run dev -- --port 5527 --strictPort`，再执行以下命令可包含这 4 项。Phase 2 全开通过 630 项，跳过 0 项。Rust 渲染器测试通过 46 项。

```sh
FORMA_GPU_TEST=1 FORMA_PREVIEW_TEST=1 FORMA_FIELD_TOUCH_TEST=1 FORMA_URL=http://127.0.0.1:5527 npm test
```
