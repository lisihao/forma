# Q4C-1 · 让伴侣亲手操作物件

运行 `npm run dev`，进入「我的项目之岛」或「黄金草坡」。点茶壶，或选中一只项目杯再点「推进一项」。林岚会看向壶嘴和杯口，靠近壶把、握紧、提壶、转腕斟水，再轻放回原位。水流出现时点撤销，任务、液位、壶和手臂一起复位。

![林岚右手握壶，水流从壶嘴落入核心引擎杯](splat-companion/tea-pour.webp)

[提壶](splat-companion/tea-lift.webp) · [握把特写](splat-companion/tea-grip-lift.webp) · [转腕特写](splat-companion/tea-grip-pour.webp) · [黄金草坡斟水](splat-companion/golden-pour.webp) · [390×844 触控模拟](splat-companion/phone-pour.webp)

「活体工坊」可直接点物件，也可用物理面板。先[握住把手开门至 105°](splat-companion/oven-open.webp)，再[端起白瓷杯](splat-companion/cup-carry.webp)，[落在烤盘上](splat-companion/cup-tray.webp)。关门点亮暖杯灯。开门可取回杯子。[铜拉手](splat-companion/drawer-pull.webp)沿滑轨移动 0.26 m，拉开后可放入墨瓷杯。切换 L1/L2 保留关节位置，撤销只回退操作。

[锚点](../../public/assets/hub/catalog.json)以模型底部为原点，单位为米。World IR 对象可写 `"operator": "actor"`（默认）或 `"operator": "auto"`（仅播放物件运动），也可在 `ecs.transfer` 或 `articulation` 设置。实例设置优先。[动作时钟](../../src/habitat/hands-on.ts)先让手到位，再推进 ECS 或物理驱动，停稳后松手。转盘角色、单独的 SPZ 和缺少有效右臂或掌心的骨骼包会自动播放物件动作。

## 导入 3DGS

在「伴侣 → 3DGS 真人」选择或拖入一个 `.spz`，可同时选择 `splat-rig.json`。**仓库只带原创抽象自检体**，共 3,600 点、28,879 字节。它用于检查解码、显示、排序和卸载。真人效果需用获授权的照片和模型生成后再看。

[首次切换](splat-companion/splat-check.webp) · [导入自检包和署名](splat-companion/splat-import.webp) · [GPU 配置](splat-companion/splat-gpu.webp) · [窄屏试衣间](splat-companion/phone-splat.webp)

- [包协议](../../plugins/actor-splat-gnm/README.md)为 `forma.splat-companion.v1`。支持 gzip SPZ v1–3。单文件有呼吸和整体转向，分区权重驱动躯干、头及右臂。局部表情还需要模型提供相应点权重与位移。默认最多 25 万点，宽屏精细指针设备可明确放宽到 100 万点，加载和显存开销随之上升。
- [生成服务](../../tools/splat-companion/worker.md)仅在联网版启用。填 URL、令牌，选一张获授权的全身照，再点「上传照片并生成」。浏览器发送一次 `POST /api/generate-splat-companion`，成功后自动载入结果。取消等待不会自动重发，也不能保证服务端已停止。
- 当前会话保留导入的模型。本地导入或由用户调用工坊生成的 3DGS 会随离线 HTML 嵌入模型和配套元数据，接收者能取得它们。远程链接只按下节的引用规则导出。照片、服务地址和令牌不打包。其他角色默认导出精简播放器，勾选「包含离线 3DGS 播放器」可让对方离线导入，本次岛屿导出实测多 1,378,700 字节。两份本机演示均已勾选。

## 从公开链接载入伴侣

在「伴侣 → 远程链接 / 仓库 URL」粘贴 HTTP(S) 文件直链，点「加载」。也可粘贴 GitHub 仓库或分支目录、Hugging Face 仓库或文件页。浏览器匿名读取目录，点击结果后才下载所选模型。GitHub 结果用提交号固定版本。只使用有权访问的公开资产。

![从本机跨域服务载入原创建模管线自检体和骨骼文件](splat-companion/remote-full.webp)

[模拟仓库的候选文件](splat-companion/remote-discovery.webp) · [390×844 触控模拟](splat-companion/remote-mobile.webp) · [全景](splat-companion/portrait-full.webp) · [近颜](splat-companion/portrait-face.webp) · [背面](splat-companion/portrait-back.webp)

- **配套骨骼**　填入 `.spz` 后可另填 `splat-rig.json`。只填骨骼链接时，优先配对当前同目录的远程 SPZ，否则按工坊约定查找同目录的 `companion.spz`。仓库目录只有一份 SPZ 时可自动配对。骨骼点序和模型须一致。
- **支持范围**　除 SPZ 外，可用单顶点元素的二进制小端 Gaussian PLY、32 字节每点的 SPLAT、内含 WebP 的 SOG v1/v2 ZIP、Spark 2.5 可解码的单文件 RAD，以及自包含的 VRM 和静态 GLB 2.0。静态 GLB 不做抓握。不会处理私有容器、外部分片、普通多边形 PLY 或 SOG v3。每个模型最多 128 MB，GLB 和骨骼文件各限 32 MiB，点数预算不变。
- **取景**　全景与背面根据伴侣的世界位置、朝向和可用包围盒构图。近颜优先对准头部，无头骨的点云取上部区域。三张人物对照图使用 Forma 的赛璐璐伴侣。图中的彩色环结只用于检查渲染管线。
- **无法下载时**　检查服务器是否允许浏览器跨域请求（CORS），或改用其他公开直链、本地拖入 SPZ。公开链接不接受账户、令牌或临时签名。仓库扫描最多 2 万条目录项，单次目录响应最多 12 MiB。仓库限流、目录截断、未发现支持格式或下载失败会给出提示，不替换成示例角色。

**离线分享**　浏览器只在会话内保留下载的模型。分享文件里的 `forma-remote-companion` 仅记公开模型链接和可选骨骼链接。下载内容、骨骼正文和临时签名不进入 HTML。重新打开时伴侣待载入，点击「联网加载」才会请求原地址。连接策略只额外允许引用来源和实际下载时到达的最终来源。跨域重定向链或交付域名变化可能需要回到网页版重新导出。切换为内置角色再导出会清掉外链及其连接权限。

[分享提示](splat-companion/remote-share.webp) · [断网重开](splat-companion/remote-pending.webp) · [加载及导出实现](../../src/habitat/remote-companion.ts)

## 用 Colab 生成并导入

1. 先看[工坊的许可和资产清单](../../tools/splat-companion/README.md)。准备一张有权处理的全身照，以及单独取得的 LHM 辅助资产目录或 ZIP，包括 SMPL-X、FLAME。不同组件各有条款，LHM 权重的公开许可说明也有差异。
2. 把 [Notebook](../../tools/splat-companion/colab-lhm-companion.ipynb) 上传到 Colab，选 NVIDIA GPU，点「全部运行」。按提示确认权限、填写署名、上传照片并提供辅助资产。安装和推理成功后会下载 `companion.spz` 与 `splat-rig.json`。
3. 在试衣间同时选中两个文件，检查点数和署名，转到侧面确认朝向，再进工坊试握把手。[本地 NVIDIA 单命令](../../tools/splat-companion/README.md#local-entry-point)使用同一套转换器。另有 [OpenPersonGS 静态转换说明](../../tools/splat-companion/README.md#static-alternative-openpersongs)。

**实测边界**　本机为 Apple M4，未在 T4、L4、A100、3090 或 4090 上安装、编译或运行 LHM。真人重建质量、显存占用、OpenPersonGS 和公网隧道仍待实测。转换器仅保留直流颜色，将 SMPL-X 权重归为五区，从关节估算掌心，未生成独立手指或面部表情权重。

项目代码沿用 MITNC-1.0，依赖 [Spark 2.5.0 和 Three.js 的 MIT 许可](../../public/NOTICES.txt)。本次未引入 AGPL 示例或第三方人物素材。工坊用 rembg，依赖清单排除了 Ultralytics。外部模型、资产与工具的授权仍须逐项核对。

## 初次交付验收记录

对应源码 [`e9c9372`](https://github.com/lisihao/forma/commit/e9c9372c7a8669dbf7c661a4bff4948c9cc90b58)。本机 `npm run check && npm test && npm run build` 通过，测试共 898 项、0 跳过。在 Chrome 159 中实跑[动作、导入与卸载](../../tools/hands-on-check.mjs)，并[检查本地生产构建](../../tools/pages-check.mjs)的 `/forma/` 路径。桌面和 390×844 触控模拟覆盖 192 个不同的静态路径，404、脚本错误和控制台错误均为 0。

[原始测量记录](splat-companion/observations.json)覆盖 40 次动作，含林岚、VRM、经典 GNM 和装有五区测试骨骼的抽象 SPZ。误差为变换后的抓握中心到物件锚点的世界坐标距离。

| 测量对象 | 结果 |
| --- | --- |
| 伸手末段，权重 ≥ 0.9999 | 430 个样本，最大 0.0181 mm |
| 握持、移动和落稳 | 5,042 个样本，最大 < 0.001 mm |
| 林岚握持时锚点不动的相邻帧 | 950 对，站位最大位移 0 mm |
| 动画结束后立即观察约 1.1 秒 | 26 个窗口，均为 0 rAF、0 GL 绘制、0 新帧 |
| 首次加载卸载、预热后斟茶撤销再卸载 | 两轮各 10 类 WebGL 句柄逐项回到基线 |
| 两份断网 `file://` 演示 | 0 HTTP、0 模型调用、0 Token、0 报错。不带诊断参数再打开，操作和撤销均通过 |

- **手和物件**　[蒙皮测试](../../tests/arm-ik.test.ts)核对林岚的掌面和指尖与弯壶把、杯壁及两根拉手的距离。握壶时各组最近顶点距管壁约 0.4–1.1 mm。[路径测试](../../tests/hands-on.test.ts)每 20 ms 检查五条斟茶路径与航标灯的间隔，另抽样检查身体和衣袖是否穿过杯子、门板或抽屉前板。离散采样无法排除所有视角、所有帧的穿模。
- **体积**　与 `949e2c6` 同配置构建对比，Habitat 入口 254,640 → 264,334 字节，增加 9,694 字节。逐文件 gzip -9 后，入口增加 3,768 字节，入口和预加载 JS 合计增加 9,243 字节。Spark 独立包为 995,521 字节（gzip -9），首次选择前请求 0 次，选择后 1 次。
- **工坊**　Notebook 通过 nbformat 校验。Python 10 项测试通过，另用 250,001 组数值数据降采样，前端实际读入了 250,000 点和配套权重。Chrome 向 [Python Worker](../../tools/splat-companion/worker-server.py) 发送一次带认证的单像素 PNG，收到 200 后自动载入自检包。该项以测试生成器替代推理，macOS 临时目录代替 Linux 的 `/dev/shm`。

构建后运行 `node tools/hands-on-check.mjs` 和 `node tools/pages-check.mjs` 可复核网页。前者加 `--deliver` 会更新 12 张 WebP 实拍图、测量记录和两份离线 HTML，另两张握把特写用离线环视放大拍摄。

本机 `deliverables/Habitat-Q4C1-HandsOn/` 内有 `HandsOn-Island.html`、`HandsOn-Workshop.html` 及两段同名 MP4。视频是断网 Chrome 实录，各 15 秒、H.264、1440×960、30 fps。HTML 和 MP4 不入 Git。

## 远程加载与取景验收

本机 Chrome 159 在生产构建的 `/forma/` 路径运行。[实测数据](splat-companion/remote-observations.json)来自[浏览器验收脚本](../../tools/remote-companion-check.mjs)。构建后运行 `node tools/remote-companion-check.mjs --formats`，需安装 Chrome、ImageMagick 和 cwebp。去掉 `--formats` 可跳过四种额外点云样本。

- **实测范围**　两个 `127.0.0.1` 服务提供跨域下载及带临时签名的跳转。自检 SPZ 重新压缩以区别内置字节，配套一段躯干权重。其余样本为原创 256 点 PLY、SPLAT、SOG v2、单块 RAD 和重新封装的 Forma VRM、静态 GLB。未用第三方人物。无 CORS 头的负例触发浏览器拦截，提示可见，原角色保留。
- **公开服务**　另用 Chrome 实查 [Forma 功能分支目录](https://github.com/lisihao/forma/tree/feat/q4c1-splat-companion-hands-on/public/plugins/actor-splat-gnm)，[找到文件](splat-companion/github-directory.webp)后[点击载入](splat-companion/github-selfcheck.webp)。GitHub 返回的 SPZ 与提交 `c0b84a0` 的自检体逐字节一致。Hugging Face 的[公开子目录](https://huggingface.co/datasets/codepawl/kenney-glb/tree/main/objects/city-kit-suburban__planter)发现 1 个 GLB 并生成 `/resolve/main/` 链接，[另一目录](https://huggingface.co/openai/clip-vit-base-patch32/tree/main)返回未发现支持格式。两次只取目录，文件下载正例用模拟响应。
- **停帧与分享**　15 个约 1.1 秒的静止窗口均为 0 rAF、0 GL 绘制、0 新帧。相同机位下，从赛璐璐伴侣切换到远程 SPZ 后切回，10 类 WebGL 句柄逐项回到基线。断网打开与再次导出均为 0 HTTP。点击联网加载后再次导出，仍只有模型与骨骼的 URL 引用，未嵌入下载的二进制、署名正文或跳转签名。
- **本地门禁**　`npm run check && npm test && npm run build` 通过，925 项、0 跳过。与 `c0b84a0` 同配置对比，Habitat 入口增加 5,822 字节，gzip -9 增加 2,248 字节。入口及预加载 JS 逐文件 gzip 合计增加 2,550 字节。首次载入 3DGS 前未请求 Spark。
- **原功能回归**　本次重新采样 40 次操作。伸手末段 422 个样本中，抓握中心与锚点的最大距离约 0.00524 mm。握持期间 5,050 个样本的最大距离低于 0.001 mm。数值衡量两点在世界坐标中的距离，无法证明整只手没有穿模。原动作另有 26 个静止窗口，均无新增帧请求或绘制。静态站覆盖 192 个资源路径，桌面与触控模拟均为 0 个 404、0 个控制台或脚本错误，断网重放无 HTTP 请求。
