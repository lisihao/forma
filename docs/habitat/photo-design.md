# 山海谷工作室 · 从样品照片到桌面模型

[路线图](../development-plan.md) · [参数化装配](parametric-assembly.md) · [公开样品测量](photo-design/measures.json)

在开发机打开 `/habitat.html#design`。选择一张样品照片，确认在本机处理，检查厚度和侧面，再决定是否把它放上大桌。可以导出一件独立的 GLB，也能把整个工作台交给另一个人断网修改。

![咖啡壶在桌面上的参数预览](photo-design/adjusted.webp)

这里使用仓库内[咖啡壶四视图](../../public/plugins/forge-sculta/espresso-pot.quad.png)的正面截图作输入。展示的是**有厚度的单图浮雕**。正面保留可辨识的纹理，侧边和背壳由轮廓、估计深度和用户设定的厚度生成。遮挡后的结构、真实背面、绝对尺寸和材料都需要核对。请勿直接把模型用于生产或加工。

| 正面 | 转到侧面 | 推断的素色背壳 |
| --- | --- | --- |
| ![围桌视角](photo-design/placed.webp) | ![侧面检查](photo-design/side.webp) | ![背面检查](photo-design/back.webp) |

## 怎样使用

1. 选「本机图片」，或打开「从 Gmail 选择」，输入搜索条件并点选一封邮件，再点击想读取的那张附件。仅接受 8 MiB 内的单帧 JPEG、PNG、WebP。建议选择轮廓清楚、背景简单的单件产品。
2. 核对缩略图，自己填写或确认设计要求。应用不会把整封邮件转交给模型。勾选允许本机处理后生成提案。也可以手动选择仅估计深度，自行设置展示参数。
3. 桌上依次显示承托、素模和上色结果。厚度是相对于主体高度的比例。检查侧面和底座，采纳前可以改转角、材质、配色或移除附加底座。关闭或取消会丢弃当前提案。
4. 采纳后通过「部件透视」修改参数，或点「对话」输入「主体高度改为 32 厘米，展示转角改为 6 度」。这类修改由声明对应的本地语法执行。可以撤销、重做、分步查看、漫游或放大检查。
5. 「导出 GLB」保存已上色的物件，主体按设定高度转换为米。「导出」保存可离线编辑和再次导出的工作台。两种文件都包含由照片生成的表面纹理，分享前请检查授权。移除输入不会撤回已导出的文件。

## 启动条件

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

## 输入与执行边界

- [本机中间件](../../tools/design/middleware.ts)仅挂到 Vite 开发服务，要求回环地址、同源 POST 和每次打开独立的选择标识。[Gmail 适配器](../../tools/design/gmail.ts)按次查询，最多列出 20 条匹配结果。详情请求可能在本机收到正文，只向页面返回附件清单。选定图片使用独立临时目录读取并清理。关闭选择器或五分钟到期后，旧选择不能复用。
- [本机图像规划](../../native/DesignPlanner.swift)从有限类别中选择外观观察和展示参数。程序把类别转为中文，限制输出内容。此前用简单色块测试时出现过错误物品分类，需要人工判断。模型不会获得邮箱账号、邮件头或其他附件。
- [估深与分割](../../tools/design/estimate.py)从原图预测相对深度，结合透明度、边缘背景及局部深度估计前景。复杂背景、深色物体、细杆和内部孔隙可能出现碎边或局部缺失。
- [蓝图编译](../../src/world-ir/photo-design.ts)将视觉输出与[公开工作台声明](../../examples/design/coastal.json)组合成 World IR，经 `assembleAssets`、[S0 物件插件](../../plugins/widget-photo-solid/index.ts)、[闭合网格构建](../../plugins/widget-photo-solid/geometry.ts)及原有 StudioSession 预览采纳。修改经过 `reviseAssembly` 和世界动作注册表。原始邮件、模型对话、授权标识和原始图片字节不进入蓝图。生成的深度场和纹理作为作品数据保留。
- 当前可编辑的对象是一个展示件和承托。尚未将照片中的门窗、把手等独立识别为可运动部件。连续操作电脑的角色动作、多视图融合、真人接力与实体手机仍待验证。

## 复核

```sh
npm run build
node --import tsx --test tests/design-gmail.test.ts tests/photo-design.test.ts tests/photo-solid-geometry.test.ts
python3 tools/design/test_estimate.py
node tools/design/test-native.mjs --live
node tools/design/verify-glb.mjs
node --import tsx tools/design/check.mjs
```

[浏览器脚本](../../tools/design/check.mjs)替换 Gmail 命令传输，按真实选择协议运行。它先验证取消，再调用本机模型生成方案，主动调整参数，验收撤销、重做、对话修改、GLB、两代离线 HTML 与 390 × 844 触控模拟。默认用公开咖啡壶，在 `test-results/photo-public/` 保存证据。传入 `FORMA_SAMPLE_IMAGE` 时写到被 Git 忽略的 `test-results/photo-local/`，请勿发布客户材料。

本次公开样例的 Apple 图像提案用时 3,765 ms，666 输入、61 输出 Token。估深模型用时 243.9 ms，包含估深在内的图片处理为 426.06 ms。表面网格为 335 × 392 的采样网格，未测 GPU 帧时。GLB 为 8,374,496 字节，工作台首次导出 15,468,340 字节、再次导出 15,467,963 字节。两代断网打开共 0 HTTP 请求，桌面和模拟手机静止窗口均为 0 rAF 请求、0 GL 绘制、0 新帧。

<img src="photo-design/mobile.webp" width="275" alt="Chrome 触控模拟打开二次导出的咖啡壶工作台">
