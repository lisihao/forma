# S4 × S0 · 在深夜暖灯工坊近看程序材质

**看表圈左下方那道反光。** 暖光横穿桌面，绕过木节，在表圈边缘收成几条亮线。切回基础材质后，表盘、灯、相机都留在原位。拖动[离线对照页](matsynth/Compare.html)的分割线，可以分清哪些细节来自材质，哪些来自造型和灯光。请下载 HTML 后用浏览器打开。

![左边为基础材质，右边为程序 PBR，同一视角的深夜暖灯工坊](matsynth/compare-before-after.webp)

[完整工坊截图](matsynth/atelier-full.webp) · [浏览器原始读数](matsynth/verified.json) · [六类插件装配记录](matsynth/authoring.json) · [插件与 Sidecar 用法](../plugins.md) · [固定版本的上游](https://github.com/xirtus/Matsynth/tree/43de6b6ff9ce85756360b4a750c2d28e41ec39f0)

## 在自己的机器上试

1. 在 `habitat.html` 选「夜间专注书桌」，或断网打开 `deliverables/Habitat-Matsynth/Matsynth-Atelier.html`。首次进入时先显示基础材质，后台合成完成后自动重绘。
2. 打开「透视台 → 插件 → Matsynth 程序材质」。关掉开关观察基础表面，再开启。输入整数种子 8 并确认，观察木节和石纹变化。改回 7 会得到原来的贴图。
3. 点「桌面特写」，在同一机位从标准 512² 切到特写 1024²。收起透视台看全幅。滚轮或双指可继续缩放，用取景按钮复位。插件开关、种子与清晰度属于本页设置，不写入工作区、撤销历史或下次导出。
4. 只想看差异时，打开 `Compare.html`。前两项分别对照全景、特写的基础材质与程序 PBR。「清晰度」对照同一种子在 6.5 倍下的两次真实合成。支持拖动、触摸、方向键微调和导出 WebP。这里的放大按钮只放大已拍画面，实时重算在工坊内完成。

![6.5 倍、种子 7、1024² 下的木纹、黄铜表圈与皮革盘面](matsynth/closeup-wood-brass.webp)

## 变化从哪里来

[工坊插件](../../plugins/world-night-atelier/finishes.ts)和[表盘插件](../../plugins/widget-focus-dial/index.ts)共用[材质绑定](../../plugins/material-matsynth/finish.ts)。场景只选择材质、UV、色调、金属度和起伏强度。15 行[专注桌声明](../../examples/habitat/focus-desk.json)没有增加图像地址、生成脚本或模型请求。

| 物件 | Matsynth 材质 | 可观察的变化 |
| --- | --- | --- |
| 写字桌 | `floorboard` | 暖灯反光沿生长纹、木节和板缝变化。纹理和粗糙度使用相同采样位置 |
| 灰泥墙、灯座 | `stone`、`granite` | 侧墙的粗糙石质与小底座的抛光颗粒分开处理 |
| 任务书 | `linen` | 编织纹只覆盖布面，原有字签、状态章和拾取保留 |
| 杯与文具 | `porcelain` | 釉面随入射角出现窄高光 |
| 表圈、底座、灯臂 | `brushed_steel` | 表圈沿车削轮廓展开 UV，拉丝随圆弧转向。用暖色金属参数模拟黄铜 |
| 表盘内衬 | `leather` | 冷色皮纹衬托亮刻度，读数仍由专注钟实时绘制 |

本轮还调整了表圈倒角与底座、接触阴影、暖灯和侧向补光，加入瓷杯。**对照的两侧都使用这批造型和光照**。左图是在本次构建关闭插件后的画面，不能当作旧版 `main` 的历史截图。桌面和书封的原始资源保留给关闭、失败回退和其他世界。表盘计时与业务规则保持原有逻辑。

![生产版离线工坊全景，左侧暖灯照亮桌面，右侧书签保留任务名称](matsynth/atelier-full.webp)

## 同机位量化

2026-12-26 使用[运行源码 f130b0c](https://github.com/lisihao/forma/commit/f130b0cdc9f8bd771afa02fe8bb060af82aaca76)，在 Apple M4、16 GiB、macOS 27.2 arm64、Node 24.13.0、Chrome 159.0.8154.113 上运行[生产验收](../../tools/matsynth-check.mjs)。固定 `handheld-real` 镜头、种子 7，等待自动曝光和画布尺寸收敛。全景的偏航、仰角、倍率为 `0 / 0.335 / 1`，特写为 `0.185 / 0.79 / 6.5`。脚本逐组核对了机位、DPR 和画布尺寸。

[photoreal-ruler](../../tools/photoreal-ruler.mjs)读取 ISP 输出的 2160 × 1267 原始 PNG，不含网页控件。它将长边缩至 960，计算 220 个完整的 48 × 48 区块。`hf50` 为亮度拉普拉斯标准差的中位数，`flat` 为该标准差低于 3 的区块占比，`over` 为任一 RGB 通道达到 250 的像素占比，`p50` 为 0–255 亮度中位数。WebP 仅用于展示，读数取自压缩前的原图。

| 机位与表面 | hf50 | flat | over | p50 |
| --- | ---: | ---: | ---: | ---: |
| 全景 · 基础 | 16.53 | 0.45% | 0.055% | 70.90 |
| 全景 · 1024² | 17.11 | 0.45% | 0.034% | 69.80 |
| 特写 · 基础 | 1.66 | 64.55% | 1.492% | 87.40 |
| 特写 · 512² | 7.69 | 21.82% | 0.438% | 102.34 |
| 特写 · 1024² | 19.28 | 3.18% | 0.211% | 100.53 |

**最明显的收益出现在近景。** 全景里窗框、字签、雨丝等本来就有高频边缘。特写里，木头和表盘占据大部分画面，两次合成的差异更容易辨认。高频值也会受锐利边缘、噪声和明暗反差影响。以上读数只能说明这组截图中的局部起伏和亮部变化，无法证明拟真程度或还原真实材料的误差。

## 合成开销

[合成器](../../third_party/matsynth/src/lib.rs)读取通体材质的成品正面。在固定物理范围内改变采样间距，沿两个方向各用末端 13% 的重叠区混合平移样本，再对未量化高度做环绕中心差分。Rust 测试对全部 27 种材质，在每条边取 32 个位置，核对相对边的线性 RGB、高度和粗糙度。另测了法线方向、非二次幂尺寸、同种子重放和换种子。

[Worker](../../plugins/material-matsynth/worker.ts)只在某个控件或世界需要贴图时启动。页面共用一次编译，等待 Worker 发出就绪消息后，逐张合成并转移缓冲区。新批次取代旧请求，迟到结果不得发布。最后一个绑定释放后，清除该材质缓存。没有常驻 Worker 或合成帧循环。无消费者的个人月账页面未请求 Matsynth WASM。

以下是静态站桌面视口、种子 8、两轮预热后三轮实测的中位数，单位为毫秒。Worker 从调用 WASM 前计时到复制输出完成，包含高度、法线和通道打包。未计入页面加载、编译、Worker 启动、GPU 上传与下一帧。整批取各轮总和的中位数。

| 材质 | 512² | 1024² |
| --- | ---: | ---: |
| 木桌 `floorboard` | 223.3 | 894.7 |
| 石墙 `stone` | 191.2 | 726.1 |
| 皮革 `leather` | 192.6 | 708.1 |
| 花岗岩 `granite` | 161.0 | 553.5 |
| 亚麻 `linen` | 58.6 | 231.2 |
| 拉丝金属 `brushed_steel` | 41.0 | 162.1 |
| 瓷质 `porcelain` | 22.7 | 91.0 |
| **七种串行合成** | **890.7** | **3,367.7** |

三轮总耗时范围为 889.1–897.7 ms 和 3,364.8–3,369.7 ms。断网首次生成种子 7 的 512² 用时合计 898.1 ms。升级至 1024² 用时合计 3,355.4 ms，从切档到主线程观察到合成结束约 3,403.4 ms，期间 50 ms 定时器完成 66 次。它证明主线程仍在处理事件，不能据此推算每帧的输入延迟。

**运行时算力。** Rust WASM 在 CPU 上合成，WebGL 2 负责着色。每个像素占 10 字节，分别为 sRGB RGBA8 颜色、线性 RGBA8 切线法线、线性 RG8 高度与粗糙度。七组 CPU 输出裸数据分别为 17.5 MiB 和 70 MiB。切换时旧纹理持续显示到新批次就绪，期间两批资源可同时占用内存。此数值不含临时高度场、WASM 堆、GPU 副本、mipmap 或浏览器开销。材质生成与离线重放均为 0 模型请求、0 推理 token。开发过程的助手用量没有纳入运行成本。

## 插件边界和回收

**给另一个世界上材质只需绑定已有网格。** 在带 UV 的 `MeshStandardMaterial` 上调用 `bindFinish(ctx, material, 'pine', { color: 0xffffff })`，保存返回的释放函数。挂载信号中止也会自动释放。同一表面和 UV 重复参数可复用三张 GPU 纹理。还可以在普通书桌的插件面板添加「材质样板」，点击更换材质，撤销恢复。

- 仍用 S0 的六个扩展口。`material-matsynth` 走 Widget 口，提供样板、局部控件和资源清单。通用 `inspector({ root, signal, frame })` 由宿主管理，可以供其他控件复用。
- 这次调整了宿主的七个文件。`src/plugins/types.ts` 和 `registry.ts` 声明并校验可选工具，`src/habitat/app.ts`、`plugin-panel.ts` 和 `stage.ts` 接入工具与镜头，`src/spatial/desk-furnishings.ts` 和 `desktop-items.ts` 标识笔具、书封和实例类型。原有 0.74–3.5 倍取景不变，继续放大时镜头转向桌面，上限为 8 倍。离线模板 `tools/player.ts` 允许本地 blob Worker。
- `Workspace`、`src/engine/`、`renderer/` 均未改动。另用[隔离验收](../../tools/habitat-author-check.mjs)在 Git 快照中新建 Widget、World、Importer、Model、Lens、Actor 各一个，装配前后 272 个 `src/` 文件哈希相同。这个结果衡量的是后续扩展成本。

[浏览器探针](../../tools/matsynth-lifecycle.mjs)在真实 WebGL 2 上传时按缓冲区、尺寸和通道核对像素。两轮预热后测三轮，依次切种子、升分辨率、禁用、恢复、降分辨率、还原种子，另做快速连续切换。七组贴图都随种子变化，恢复同一参数后像素摘要一致。程序纹理的旧对象逐个核对删除，共 609 次。各轮相同状态的十类存活句柄一致。

| 静态页状态 | Texture | Buffer | Framebuffer | Renderbuffer | VertexArray | Program | Shader / Sampler / Query / TransformFeedback |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 512²、换种子、1024² | 49 | 284 | 44 | 2 | 106 | 35 | 0 / 0 / 0 / 0 |
| 关闭 | 28 | 284 | 44 | 2 | 106 | 35 | 0 / 0 / 0 / 0 |
| 恢复并回到 512² | 49 | 284 | 44 | 2 | 106 | 35 | 0 / 0 / 0 / 0 |

专项静态页共编译一次 WASM，30 个 Worker 顺次创建并全部终止，并发峰值为 1。静态桌面、断网桌面和竖屏模拟收敛后各静置约 1.1 秒，新增 rAF、GL 绘制和渲染帧均为 0。静态与断网桌面环视的新增阴影更新均为 0。计时结束时保留未提交的种子输入。另一份江南书房断网样例模拟 Worker 首次启动失败，重试后能点样板从花岗岩切到石英，两次撤销恢复原存档及纹理数。

<img src="matsynth/phone-matsynth.webp" width="390" alt="390 × 844 触屏模拟，双指放大至 3.25 倍，完整表盘与桌面反光">

## 文件、许可证与复现

| 文件 | 用途 |
| --- | --- |
| [third_party/matsynth/](../../third_party/matsynth/) | 独立的 MPL-2.0 crate。固定 Andreas Xirtus 及贡献者的 [Matsynth `43de6b6`](https://github.com/xirtus/Matsynth/tree/43de6b6ff9ce85756360b4a750c2d28e41ec39f0)，保留[完整许可证](../../third_party/matsynth/LICENSE-MPL-2.0) |
| `src/solid.rs`、`src/solid/{fittings,worn}.rs`、`src/shaders/{tools,solid}.wgsl` | 路径相对上述 crate。唯一的上游源码改动是使 `raw` 在 crate 内可见。WGSL 供上游引用，运行时执行 Rust CPU 路径。没有移植到 Forma 核心 `src/` |
| `third_party/matsynth/src/lib.rs` | 同样采用 MPL-2.0 的周期采样、法线和 WASM 接口。模块与相应源码不受 Forma 的 MITNC-1.0 附加限制 |
| [matsynth.wasm](../../public/plugins/material-matsynth/matsynth.wasm) 与 [source.zip](../../public/plugins/material-matsynth/source.zip) | 分别为 **88,577** 和 **47,549** 字节。[校验清单](../../third_party/matsynth/SHA256SUMS)覆盖源文件、构建说明和两个产物。解压后用记录的工具链离线重建，WASM 与提交文件逐字节一致 |
| [public/NOTICES.txt](../../public/NOTICES.txt) | 归属、修改说明、[MPL-2.0 全文](https://www.mozilla.org/en-US/MPL/2.0/)与取源方式。独立播放器 `credits` 包含同一声明，`forma-world-resources` 内嵌对应源码 ZIP，可从「MPL 源码」按钮取回 |

**离线工坊。** 浏览器下载与 CLI 打包结果逐字节相同，文件为 **8,615,599 字节**，包括运行时、原有模型、音频、基础贴图、源码 ZIP 和 WASM。七套程序贴图在本地现算。断网 `file://` 桌面与触屏模拟都记录到 0 HTTP、0 模型请求、0 控制台错误、0 脚本错误。播放器、对照页和图片的 SHA-256 见[原始记录](matsynth/verified.json)。按仓库惯例，大型运行交付物位于被忽略的 `deliverables/Habitat-Matsynth/`，四张实拍、对照页和读数随源码提交。

```sh
npm ci
npm run build
node tools/habitat.mjs pack examples/habitat/focus-desk.json > Matsynth-Atelier.html
node tools/matsynth-sidecar.mjs --material floorboard --size 1024 --seed 7 --out test-results/wood-7
# 本机有 Chrome 和 cwebp 时，重新生成离线包、三组对照和四张实拍
npm run test:habitat:matsynth -- --deliver
```

常规构建只用 Node 核对预编译模块。维护者才需要 Rust、`wasm32-unknown-unknown` 目标和 Python 3，按[构建说明](../../third_party/matsynth/README.md)运行 `npm run wasm:matsynth`。crate 无第三方依赖，Cargo 使用 `--offline --locked`。Sidecar 输出 sRGB 颜色、OpenGL +Y 法线、粗糙度和高度四张 PNG，另支持 S0 `synth-material`。实际用 `brushed_steel`、种子 `-91921` 导出并解码了 2048² 四件套。未运行 Blender 重新烘焙。

### 验收范围

本轮干净检出使用本机 npm 缓存执行 `npm ci --offline`，构建时 Cargo 缓存为空且禁止联网。开启真实浏览器可选项的 `npm test` 通过 736 项，跳过 0 项。Rust 渲染器 46 项，材质 crate 另有 1 项覆盖 27 种材质。Linux CI 的两个 A5 浏览器测试显式选择 [Chromium 的 SwiftShader 驱动](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/gpu/swiftshader.md)，本机实拍使用 Apple M4。专项静态测试从 `/forma/` 访问 63 个不同路径，0 次 404。验收使用本地生产构建，未向公网部署此分支。

复现浏览器单测时先按 [CI 的配置](../../.github/workflows/ci.yml) 在 `127.0.0.1:5527` 启动 Vite，设置 `FORMA_GPU_TEST=1`、`FORMA_PREVIEW_TEST=1`、`FORMA_FIELD_TOUCH_TEST=1` 和 `CHROME_PATH`。单测结束后再运行 `npm run test:habitat`，避免把临时生成的故障插件当作正式插件检查。其余命令见 [README](../../README.md#运行测试)。

## 视觉边界

[上游对森林材质的说明](https://github.com/xirtus/Matsynth/blob/43de6b6ff9ce85756360b4a750c2d28e41ec39f0/README.md#L55-L57)指出树皮、草叶和岩缝近看仍有合成感。这是作者对森林预设的评价。工坊使用[通体材质](https://github.com/xirtus/Matsynth/blob/43de6b6ff9ce85756360b4a750c2d28e41ec39f0/README.md#L125-L146)的平面切片，我们观察到的局限是重复木节、规则的皮纹以及人工强化的金属反光。黄铜没有实测光谱，归一化高度也没有改变几何轮廓。人物和窗外天际线依然是风格化造型。

这里的“无限缩放”指同一数学表面可以按需要重新采样。当前 ABI 支持 1–4096 的整数边长，面板提供 512² 和 1024²，继续放大仍会看到采样上限。种子接受 JS 安全整数，折叠为上游 32 位值，可能发生碰撞。竖屏截图为 Chrome 390 × 844 触屏模拟，未测实体手机的帧率、温升或内存峰值。
