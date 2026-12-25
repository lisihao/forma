# 活体故居 Phase 2 · 光照、触摸与离线分发

[拖动对照两版实拍](compare.html) · [走一遍五幕](../habitat.md) · [浏览器和 CLI 原始记录](phase2/results.json) · [音频测量](phase2/audio.json) · [交付文件回放](phase2/verified.json) · [验收文件校验值](phase2/SHA256SUMS)

同一笔相机支出、同一台 Mac 和同一桌面视口下，带规则导出从 13,346,424 字节降到 **6,835,365 字节**，减少 48.8%。江南雨天稳态绘制 22 次，放晴和现代画室各 21 次。五个测点在静止一秒内均未新增绘制，纯环视和缩放均未更新阴影。

![江南书房，移出相机后天晴结柿，窗外可以看到黛瓦、马头墙、圆窗和青石院落](phase2/sun.png)

| 情境 | 实拍 | 同机位关掉烘焙 |
| --- | --- | --- |
| 江南雨天，预算超出 3,400 元 | [雨景](phase2/rain.png) | [雨景对照](phase2/rain-unbaked.png) |
| 采纳规则，取下相机，结余 7,400 元 | [晴景](phase2/sun.png) | [晴景对照](phase2/sun-unbaked.png) |
| 保留业务数据换成极简画室 | [画室](phase2/modern.png) | |
| 手机 390 × 844 | [全景](phase2/phone.png) · [高像素密度](phase2/phone-retina.png) · [透视台](phase2/phone-inspector.png) | |
| 手机操作 | [按住滑读](phase2/phone-peek.png) · [木牌金额](phase2/phone-focus.png) · [书册归架](phase2/phone-book.png) | |
| 本机规则和跨领域复用 | [Apple 本机模型验算](phase2/apple.png) · [工作室季账](phase2/inspector.png) | |

对照页默认比较完整的两版。选择“只对比烘焙光照”可固定 Phase 2 的几何、材质、相机和景深，只关掉室内与院落的光照图。可在开发服务器的 `/habitat.html?lightmap=off` 复现。以上图片来自 Chrome 生产构建，未做后期润饰。人物和道具仍是实时渲染模型。

## 验收读数

测量开始于 2026 年 12 月 25 日 12:50，上海时间。Apple M4、macOS 27.2、Chrome 159.0.8154.113、ANGLE Metal、WebGL 2、AgX，Node.js 24.13.0。桌面视口为 1440 × 900，手机使用同一台 Mac 上的 Chrome 触屏模拟。尚无实体手机的帧率、耗电、温升或显存峰值实测。

| 场景 | 画布像素 | 稳态绘制 | 三角形 | 过渡收敛 ms | 环视新增阴影更新 | 静止新增绘制 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 江南雨天超支 | 1440 × 745 | 22 | 201,445 | 994.47 | 0 | 0 |
| 江南天晴结柿 | 1440 × 745 | 21 | 199,397 | 994.01 | 0 | 0 |
| 现代画室换世 | 1440 × 745 | 21 | 174,604 | 115.57 | 0 | 0 |
| 手机晴天，DPR 1 | 390 × 619 | 21 | 199,397 | 994.49 | 0 | 0 |
| 手机雨天，请求 DPR 3，渲染上限 2 | 780 × 1288 | 22 | 201,445 | 998.59 | 0 | 0 |

- 稳态值来自无需刷新阴影时主动绘制的一帧。Chrome 的 WebGL 调用计数独立于 Three.js 的统计，包含实例化和镜头处理。换世的最后一帧实测 33 次，其中 12 次为阴影绘制。透视台里的 Shadow Updates 是累计次数。
- 过渡计时从舞台收到更新到最后一帧提交，含人物动作，不含启动下载或切换皮肤前的装配。每个测点另测了 10 帧环视及缩放。静止区间为 1,032–1,035 ms，期间不轮询，帧数和实际 WebGL 绘制计数增量都为 0。
- 手机轻点仍会切换计入状态或将书册归架。按住约 380 ms 后可滑动查看不同物件，松手保留原状。实测从相机滑到书册，归档、版本号和绘制次数均未改变。抬手提示约 3.2 秒后收起，不申请三维帧。
- 换世前后 6,188 字节的工作区快照差异为 0，应用归档也相同。分别破坏一张室内和一张人物纹理做失败测试，两次均释放其余 13 个已解码位图，仍可使用表格。
- 两个领域共用一套渲染器。个人月账的可编辑声明为 46 行，工作室季账为 43 行。立规矩、粘贴、增删行会改变当前行数。CLI 覆盖描述、编译、指标检查、平行未来差异、换世和打包，另测了 8 种拒绝输入。

### 应用内模型成本

| 最终验收中的一次操作 | 输入 / 输出 Token | 模型时间 | 本地编译与验算 | 到预览总时间 |
| --- | ---: | ---: | ---: | ---: |
| 离线规则 | 0 / 0 | 无请求 | 3.19 ms | 3.21 ms |
| Apple 本机模型 | 530 / 69 | 3,524.47 ms | 4.48 ms | 3,529.05 ms |

两条通道都用 2,700、3,000、3,300 元独立核对严格大于的边界。上述是一次现场输入的计时，不含人工采纳。Apple 通道在这一轮发出 1 次本机请求，随后移出、放回相机均在本地运行。表内成本只计应用内的规则操作。制作贴图、整理素材、开发和跑回归所用算力另计。

## 视觉处理与制作边界

- 江南院落的曲面瓦垄、阶梯山墙、漏窗、竹丛和青石铺地是三维几何，现代画室有独立的玻璃廊、木格栅和庭院。每套院景各为一个静态批次。远处树冠和玻璃的环境色取自 [Epping Forest 01](../room-textures.md) 全景的一部分。
- 室内用同一个装配函数生成渲染网格和烘焙输入。第二套坐标为 glTF 的 `TEXCOORD_1`，在 Three.js 上绑定到 `uv1`。室内线性 RGB 储存天光与间接光，Alpha 储存 24 cm 范围内的接触遮蔽。铜秤底座、笔筒和唱机等固定物体参与烘焙，活动托盘、木牌、书册和人物保留实时阴影。院落另存天光、斜阳和接触三路数据，移动果实不进烘焙。
- 支持浮点颜色缓冲时，一次全屏绘制读取真实深度，合成近处物件遮蔽、远处景深和桌面雾气。该通道增加了每帧像素计算与缓冲区占用。没有浮点颜色缓冲时使用直接渲染。降低常驻重绘和限制绘制次数不能单独证明整机更省电。
- 纹理使用 [Poly Haven 的 CC0 扫描素材](https://polyhaven.com/license)，包括[黑胡桃木](https://polyhaven.com/a/black_walnut_veneer_02)、[旧桌面法线与粗糙度](https://polyhaven.com/a/wood_table_worn)、[粗麻布](https://polyhaven.com/a/rough_linen)和树皮。全部署名在播放器的 `credits`、SDK 的 `dist/NOTICES.txt` 和仓库的 `public/NOTICES.txt` 中。右墙确实使用画作，保留了 512 像素宽的缩小版。
- [录音溯源和制作步骤](audio.md)列出上海古钟公园雨声、杭州永福寺茶园鸟鸣和捷克林间风声。实测三段 Opus 完整解码为 16、15、14 秒，合计 334,945 字节。浏览器只在用户首次开启时创建音频上下文。自动筛查没有替代人工听审。

### 可选 Blender 子进程

普通构建、开发服务器、CLI 和离线播放器读取已提交的贴图，都无需安装 Blender。仅制作端通过独立进程启动 Blender。输入为静态三角形、颜色、UV 和房间尺寸，不包含用户账目或待办。运行时和 SDK 均不加载 `bpy`。Blender 侧脚本标注 GPL-3.0-or-later，许可证随脚本保存在 `tools/lightmap/COPYING`。

本次实际使用 Blender 4.5.9 LTS、Cycles Metal、Apple M4 10 核 GPU、4 次漫反射反弹和 [KTX-Software 4.4.2](https://github.com/KhronosGroup/KTX-Software/releases/tag/v4.4.2)。下表是各通道独立计时，不含启动 Blender、准备几何和压缩文件的时间。

| 资产 | 输出尺寸 | UV 岛数 | 天光 s | 单独日照 s | 接触 s |
| --- | ---: | ---: | ---: | ---: | ---: |
| 江南室内 | 2048 × 2048 | 1,799 | 16.463 | 实时 | 1.276 |
| 画室室内 | 2048 × 2048 | 263 | 18.762 | 实时 | 1.131 |
| 江南院落 | 2048 × 1600 | 2,826 | 5.341 | 7.346 | 1.267 |
| 画室院落 | 2048 × 512 | 241 | 2.439 | 2.672 | 0.881 |

室内天光为 384 采样，院落天光和日照各 160 采样，接触通道为 16 采样。四张图均先烘焙到 2048 × 2048，院落只裁掉未使用的底部空行。每个资源的同名 JSON 记录设备、版本、编码选项、实测时间与场景、脚本、输出的 SHA-256。可用 `npm run bake:habitat -- --check` 核对。实际重烘焙需要 Metal 设备，缺少设备时脚本报错，避免把 CPU 结果误记为 Metal。

## 单文件预算

以十进制 8,000,000 字节为上限。下表为浏览器导出包中各项占用，已计入 Base64 膨胀，未使用 HTTP 压缩大小。

| 内容 | 字节 |
| --- | ---: |
| 两套室内 KTX2 光照图 | 2,385,048 |
| 人物和花瓶的无损 meshopt + gzip 几何 | 1,184,720 |
| 院落光照图 | 475,460 |
| 三轨 Opus | 446,596 |
| 人物面部和服装 WebP | 352,240 |
| Basis 转码器 WASM | 326,072 |
| 花瓶颜色与法线 | 300,536 |
| 其余材质和画作 | 638,148 |
| 播放器、字体、声明、许可与 HTML 等 | 726,545 |
| **合计** | **6,835,365** |

室内纹理采用 UASTC + Zstd，保留 12 级 mip。设备默认选择 ASTC 4×4。在本机逐步隐藏更高优先级的扩展后，Chrome 也实际上传了 BC7 和 RGBA8 路径的全部层级。只隐藏已有能力，测试没有伪造扩展支持。每张图的上传数据量为 ASTC 或 BC7 的 5,592,432 字节，或 RGBA8 的 22,369,620 字节。该值不含驱动开销、渲染目标和其他纹理。

浏览器下载的带规则版为 6,835,365 字节。CLI 更换皮肤后打包的个人月账为 6,834,800 字节，工作室季账为 6,834,928 字节。从带规则文件再次导出的副本为 6,835,156 字节。原始个人月账默认书房版为 6,834,801 字节。带规则文件、个人月账 CLI 换肤版和再导出副本分别用新的断网 Chrome 上下文从 `file://` 打开，HTTP 和模型请求都为 0。大小会随用户数据变化。

另从解压后的 SDK 用 Node.js 22 打包两个原始示例。默认书房版与源码仓库的输出逐字节相同，原始工作室画室版为 6,834,927 字节。四份交付文件分别断网复测了操作、撤销、换世、录音启停和跨领域往返，都没有 HTTP 请求或页面错误。各文件的 SHA-256 见[交付文件记录](phase2/verified.json)。

## 在完整源码仓库复测

```sh
npm ci
npm run bake:habitat -- --check
npm run check
npm run build
npm run test:render
npm test
npm run test:habitat
node tools/habitat-audio-check.mjs
```

设备通道另运行 `npm run native` 和 `npm run test:habitat -- --device`。只在显式开启设备验证时发起本机模型请求。要包含默认关闭的 4 个浏览器用例，保持开发服务运行在端口 5527，然后执行以下命令。

```sh
FORMA_GPU_TEST=1 FORMA_PREVIEW_TEST=1 FORMA_FIELD_TOUCH_TEST=1 FORMA_URL=http://127.0.0.1:5527 npm test
```

实测 TypeScript 测试 630 项、Rust 渲染测试 46 项全部通过。生产版浏览器检查记录 20 项。另对首页、Studio、Field、Home、Objects、Places、Workshop、Lab 做了[页面加载和可见控件检查](phase2/legacy.json)，覆盖其中 5 个入口的一个视图切换。旧页面没有逐条重跑所有人工任务。

### 仅在重制资源时运行

```sh
node tools/habitat-geometry.mjs
node tools/habitat-textures.mjs
node tools/habitat-finishes.mjs
node tools/habitat-recordings.mjs
gzip -cn9 node_modules/three/examples/jsm/libs/basis/basis_transcoder.wasm > public/habitat/basis.wasm.gzip
BLENDER_BIN=/Applications/Blender.app/Contents/MacOS/Blender KTX_BIN=ktx npm run bake:habitat
```

制作工具另需 cwebp、ImageMagick、curl、FFmpeg 和 KTX CLI。材质与录音工具只在没有缓存时下载已登记的 CC0 源文件，并核对输入哈希。使用 `npm run bake:habitat -- --encode` 可以复用匹配的本地烘焙缓存。仓库不保存原始下载缓存或 Blender 安装包。
