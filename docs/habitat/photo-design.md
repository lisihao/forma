# 山海谷工作室 · 从样品照片到桌面模型

[路线图](../development-plan.md) · [参数化装配](parametric-assembly.md) · [摩卡壶 Sculta 源文件](../../examples/sculta/espresso-pot.sculta) · [原件 GLB](../../public/plugins/forge-sculta/espresso-pot.glb)

## 完整三维物件 · 默认查找原件

![山海谷大桌上的黄铜摩卡壶，离线工作台初次打开](photo-design/moka-opened.webp)

安装依赖后运行 `npm run dev -- --host 127.0.0.1`，打开 `/habitat.html#design`。从 Gmail 手动选一张附件，或选择本机图片。保留「完整三维物件」，允许本机匹配，点「查找三维原件」。可以截取[四视图](../../public/plugins/forge-sculta/espresso-pot.quad.png)左上角的单张正面图试用。无需估深模型。

| 侧面看把手 | 背面看壶嘴 | 俯看八棱壶身 |
| --- | --- | --- |
| ![右侧](photo-design/moka-right.webp) | ![背面](photo-design/moka-back.webp) | ![顶部](photo-design/moka-top.webp) |

确认外形后点「放上工作台」。拖动环视，滚轮或双指缩放，也可以选预设视角。点「拆件」并选 `brass_lid`，给壶盖换成白瓷。合拢后可以撤销、重做。导出 GLB 保留原尺寸和命名部件，编辑后写入颜色、金属度和粗糙度。程序纹理与发光联动请用离线 HTML 保留。

![打开拆件模式，独立选中壶盖](photo-design/moka-parts.webp)

[本机图像匹配](../../src/assets-hub/visual-match.ts)比较前景轮廓、宽高比和色彩，按 URI 合并多个视角。只使用有校验资料的库内 Sculta 物件。当前有摩卡壶和江南小亭。相似度不足或候选接近会停止，用户可以换图或主动改选浮雕。请自行核对候选，尤其是背景杂乱、遮挡和同型不同款的照片。

匹配只提供候选。选中的 Asset Hub 条目经 [World IR 编译](../../src/world-ir/photo-design.ts)和 `assembleAssets` 装配，S0 `forge` 读取核验过的三维几何，StudioSession 负责预览、采纳和历史。只把资产引用和部件修改写入作品。输入图、邮箱内容和授权不随原件分发。

### 完整三维的硬验收

`npm run accept` 使用本机 Chrome，见[浏览器验收](../../tools/acceptance/run.mjs)和[独立检查](../../tools/acceptance/forma-first.ts)。此命令已接入 `npm run verify` 和 CI，失败返回非零状态，不接受跳过或降级参数。每次运行生成独立的 `test-results/acceptance/run-*/result.json`。

1. 用与旧浮雕实验完全相同的摩卡壶正面截图作为合成邮件附件，再用本机图片输入另一件小亭。图片来自原件自己的参考图，验证范围只含库内复用。没有调用模型，不能据此判断陌生照片识别率或新几何生成能力。
2. 先核对未调参的预览、原场景和采纳后实际挂载的部件，再读取下载的 HTML 和 GLB。以独立固定的原件摘要为准，逐件核对名字、顶点、法线和索引。[去材质比较](../../tools/acceptance/shape.ts)还会对照正、侧、背、顶四个方向的轮廓和深度。压扁、加厚、只保留相同包围盒的空壳均有反例。
3. 在断网播放器中修改单个部件并检查其余部件，撤销必须恢复原件字节。重做、二次导出、重开再导出的 GLB 必须保留修改。把无关图片命名为 `espresso-pot.png` 仍须拒绝，不能替换桌面物件。

桌面 Chrome 159 实测，摩卡壶共 14 个封闭部件、1,252 个三角面，宽 × 高 × 深约 146 × 172 × 88 mm。未改 GLB 为 112,076 字节，与原件逐字节一致。小亭保留 89 件。两件作品离线重开均无 HTTP 和模型调用，静止约 1.1 秒均无新帧或绘制。390 × 844 为 Chrome 触控模拟。真实 Gmail、实体手机和库外样品的多视角重建尚未验证。

## 单图浮雕 · 需主动选择

以下是[旧版浮雕实验](photo-design/measures.json)的保留记录。旧版把同一张摩卡壶正面图转为纹理浮雕，厚度从初始 45% 手动改至 23%。这个结果在完整三维验收中会被拒绝。浮雕适合需要正面纹理和素色背壳的展示件。请勿直接用于生产或加工。

| 正面 | 转到侧面 | 推断的素色背壳 |
| --- | --- | --- |
| ![围桌视角](photo-design/placed.webp) | ![侧面检查](photo-design/side.webp) | ![背面检查](photo-design/back.webp) |

### 怎样制作浮雕

1. 选「本机图片」，或打开「从 Gmail 选择」，输入搜索条件并点选一封邮件，再点击想读取的那张附件。仅接受 8 MiB 内的单帧 JPEG、PNG、WebP。建议选择轮廓清楚、背景简单的单件产品。
2. 选择「单图浮雕」，核对缩略图并重新勾选允许本机处理。可用 Apple 本机设计或手动设置展示参数。
3. 桌上依次显示承托、素模和上色结果。厚度是相对于主体高度的比例。检查侧面和底座，采纳前可以改转角、材质、配色或移除附加底座。关闭或取消会丢弃当前提案。
4. 采纳后通过「部件透视」修改参数，或点「对话」输入「主体高度改为 32 厘米，展示转角改为 6 度」。这类修改由声明对应的本地语法执行。可以撤销、重做、分步查看、漫游或放大检查。
5. 「导出 GLB」保存已上色的物件，主体按设定高度转换为米。「导出」保存可离线编辑和再次导出的工作台。两种文件都包含由照片生成的表面纹理，分享前请检查授权。移除输入不会撤回已导出的文件。

### 浮雕模型与 Gmail 启动条件

在有依赖的 Forma 开发仓运行下列命令。估深使用本地 Depth Anything V2 Small ONNX，默认路径为 `.local/depth-small.onnx`，也可以显式指定已有文件。模型权重不随仓库分发，播放器不需要权重。

```sh
npm ci
npm run native
export FORMA_DEPTH_ONNX=/path/to/depth-small.onnx
npm run dev -- --host 127.0.0.1
```

- 本次使用 macOS 27.2、Apple M4、Chrome 159、Node 24、Python 3.9.6。估深环境使用 numpy 1.26.4、Pillow 11.3.0、scipy 1.13.1、onnxruntime 1.19.2。测试权重 SHA-256 为 `fcf51f1b230362b28690bb9d1809bf0431f29cad20534e3f589bd7285547f20d`。模型接受归一化 NCHW RGB 和 14 的整数倍边长。
- 本机提案需支持 macOS 27 图像附件的 Swift SDK、可用的 Apple FoundationModels。当前实测使用直接图像附件。缺少图像输入能力时的 Vision 分类回退有独立标记，尚未在这类设备上实测。模型不可用时仍可明确选择仅估深。
- 真实邮箱入口依赖本机已授权 Gmail 的 `gog`，按默认账号工作。本次核查了 v0.11.0 的命令帮助，浏览器验证采用合成邮件，未连接真实邮箱。静态站与离线文件不会发起选信或模型请求。

### 浮雕的输入与执行边界

- [本机中间件](../../tools/design/middleware.ts)仅挂到 Vite 开发服务，要求回环地址、同源 POST 和每次打开独立的选择标识。[Gmail 适配器](../../tools/design/gmail.ts)按次查询，最多列出 20 条匹配结果。详情请求可能在本机收到正文，只向页面返回附件清单。选定图片使用独立临时目录读取并清理。关闭选择器或五分钟到期后，旧选择不能复用。
- [本机图像规划](../../native/DesignPlanner.swift)从有限类别中选择外观观察和展示参数。程序把类别转为中文，限制输出内容。此前用简单色块测试时出现过错误物品分类，需要人工判断。模型不会获得邮箱账号、邮件头或其他附件。
- [估深与分割](../../tools/design/estimate.py)从原图预测相对深度，结合透明度、边缘背景及局部深度估计前景。复杂背景、深色物体、细杆和内部孔隙可能出现碎边或局部缺失。
- [蓝图编译](../../src/world-ir/photo-design.ts)将视觉输出与[公开工作台声明](../../examples/design/coastal.json)组合成 World IR，经 `assembleAssets`、[S0 物件插件](../../plugins/widget-photo-solid/index.ts)、[闭合网格构建](../../plugins/widget-photo-solid/geometry.ts)及原有 StudioSession 预览采纳。修改经过 `reviseAssembly` 和世界动作注册表。原始邮件、模型对话、授权标识和原始图片字节不进入蓝图。生成的深度场和纹理作为作品数据保留。
- 当前可编辑的对象是一个展示件和承托。尚未将照片中的门窗、把手等独立识别为可运动部件。连续操作电脑的角色动作、多视图融合、真人接力与实体手机仍待验证。

### 复核浮雕流程

```sh
npm run build
node --import tsx --test tests/design-gmail.test.ts tests/photo-design.test.ts tests/photo-solid-geometry.test.ts
python3 tools/design/test_estimate.py
node tools/design/test-native.mjs --live
node tools/design/verify-glb.mjs
node --import tsx tools/design/check.mjs
```

[浏览器脚本](../../tools/design/check.mjs)替换 Gmail 命令传输，按真实选择协议运行。它先验证取消，再调用本机模型生成方案，主动调整参数，验收撤销、重做、对话修改、GLB、两代离线 HTML 与 390 × 844 触控模拟。默认用公开咖啡壶，在 `test-results/photo-public/` 保存证据。传入 `FORMA_SAMPLE_IMAGE` 时写到被 Git 忽略的 `test-results/photo-local/`，请勿发布客户材料。

旧版浮雕的 Apple 图像提案用时 3,765 ms，666 输入、61 输出 Token。估深模型用时 243.9 ms，包含估深在内的图片处理为 426.06 ms。表面网格为 335 × 392 的采样网格，未测 GPU 帧时。GLB 为 8,374,496 字节，工作台首次导出 15,468,340 字节、再次导出 15,467,963 字节。两代断网打开共 0 HTTP 请求，桌面和模拟手机静止窗口均为 0 rAF 请求、0 GL 绘制、0 新帧。

<img src="photo-design/mobile.webp" width="275" alt="Chrome 触控模拟打开二次导出的咖啡壶工作台">
