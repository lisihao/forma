# Q4C-1 · 让伴侣亲手操作物件

运行 `npm run dev`，进入「我的项目之岛」或「黄金草坡」。点茶壶，或选中一只项目杯再点「推进一项」。林岚会看向壶嘴和杯口，靠近壶把、握紧、提壶、转腕斟水，再轻放回原位。水流出现时点撤销，任务、液位、壶和手臂一起复位。

本页的操作截图和腕角对照记录了 Q4C-1 的旧版林岚与茶具。当前项目岛和草坡使用 [Anime Pilot](anime-pilot-actor.md) 和 `mist-teapot@2`。[右手骨骼](../../plugins/actor-anime-code/hand.ts)以腕到食指、中指和无名指指根中心的方向计算腕角。[操作测试](../../tests/hands-on.test.ts)覆盖五条斟茶路线、手指与壶柄的间隙、骨长、连续性和中途撤销。

![林岚右手握壶，水流从壶嘴落入核心引擎杯](splat-companion/tea-pour.webp)

[提壶](splat-companion/tea-lift.webp) · [握把特写](splat-companion/tea-grip-lift.webp) · [转腕特写](splat-companion/tea-grip-pour.webp) · [黄金草坡斟水](splat-companion/golden-pour.webp) · [390×844 触控模拟](splat-companion/phone-pour.webp)

「活体工坊」可直接点物件，也可用物理面板。先[握住把手开门至 105°](splat-companion/oven-open.webp)，再[端起白瓷杯](splat-companion/cup-carry.webp)，[落在烤盘上](splat-companion/cup-tray.webp)。关门点亮暖杯灯。开门可取回杯子。[铜拉手](splat-companion/drawer-pull.webp)沿滑轨移动 0.26 m，拉开后可放入墨瓷杯。切换 L1/L2 保留关节位置，撤销只回退操作。

[锚点](../../public/assets/hub/catalog.json)以模型底部为原点，单位为米。World IR 对象可写 `"operator": "actor"`（默认）或 `"operator": "auto"`（仅播放物件运动），也可在 `ecs.transfer` 或 `articulation` 设置。实例设置优先。[动作时钟](../../src/habitat/hands-on.ts)先让手到位，再推进 ECS 或物理驱动，停稳后松手。转盘角色、单独的 SPZ 和缺少有效右臂或掌心的骨骼包会自动播放物件动作。

## Q4C-1 旧版林岚的腕角对照

原先骨骼仍相连，问题出在握姿。手臂追到了壶把，手掌又被转到一个固定方向，最远的杯子会让手腕反折近 150°。Q4C-1 的修正先把手指沿弯把外侧送入，再让拇指和食指对握。提壶时按实际骨长从手腕反推肘和肩，林岚屈膝、移步，抬肘带动壶身倾斜。衣袖略微上收，腕部皮肤延伸到袖口内。

| 修复前 · 核心引擎 | 修复后 · 同一杯、同一默认跟拍镜头 |
| --- | --- |
| [![原先前臂向上而手掌突然向下折](splat-companion/wrist-before.webp)](splat-companion/wrist-before.webp) | [![调整后前臂顺着壶身倾斜](splat-companion/tea-pour.webp)](splat-companion/tea-pour.webp) |

[背侧原机位，修复前](splat-companion/wrist-rear-before.webp) · [背侧原机位，修复后](splat-companion/wrist-rear-after.webp) · [食指与拇指对握](splat-companion/wrist-opposition.webp)

[Chrome 对照记录](splat-companion/wrist-observations.json)使用提交 `9881205` 和 Q4C-1 修正后的旧骨架。分别在 1440×960 的项目岛按相同顺序推进五个项目，直接读取场景中 `RightElbow`、`RightWrist`、`RightHand` 的世界坐标。腕角取「肘到腕」与「腕到掌根」两条向量的夹角，伸直为 0°。握持包括提起、平移、出水和放稳。

| 项目杯 | 原握持峰值 | 现握持峰值 | 原出水峰值 | 现出水峰值 |
| --- | ---: | ---: | ---: | ---: |
| 核心引擎 | 84.79° | 20.55° | 82.06° | 18.09° |
| 资产商城 | 114.98° | 20.55° | 99.13° | 18.09° |
| 视觉标杆 | 124.84° | 20.55° | 105.91° | 18.09° |
| 移动适配 | 135.88° | 20.55° | 115.06° | 18.09° |
| 发布会成片 | 149.28° | 20.55° | 126.80° | 18.09° |

五条路线共 858 个握持帧，抓握中心偏差均小于 0.001 mm，手相对壶把的转角变化小于 0.001°。伸手和收手阶段最大 27.85°。前臂长 249.589 mm，腕到掌根 36.543 mm，两段骨长变化均小于 0.001 mm。各杯出水时使用相同的壶身倾角，换杯靠移动站位。

当时的蒙皮检查从内置茶壶网格读取弯把的九段中心线和管半径，检查手部三角面、桌沿和袖口。另在 Node 中对核心引擎路线按 2 ms 步长复算，抽取靠近、完整握持和松手的 501 个姿态。握紧时，掌面与五指各自距管壁最近的表面间隙为 0.21–0.53 mm。袖口局部坐标内的腕部上沿整圈深入袖口包围盒至少 1 cm。管壁是按中心线扫出的包络，未模拟软组织受力。离散采样也无法排除所有姿态、服装或自定义壶型的穿模。以上数值仅适用于 Q4C-1 旧骨架和旧茶壶。

## 导入 3DGS

在「伴侣 → 3DGS 真人」选择或拖入一个 `.spz`，可同时选择 `splat-rig.json` 或 `模型名.splat-rig.json`，文件名大小写不限。**仓库只带原创抽象自检体**，共 3,600 点、28,879 字节。它用于检查解码、显示、排序和卸载。真人效果需用获授权的照片和模型生成后再看。

面板和动画使用[同一套抓握判定](../../plugins/actor-splat-gnm/protocol.ts)。有掌心坐标、上臂和前臂长度有效，右上臂、前臂、手三个分区都有正权重时，才显示「支持亲手操作」。单文件显示「仅整体姿态」，分区不完整会提示缺少右臂或掌心数据。骨骼点序仍须与模型一致。

[首次切换](splat-companion/splat-check.webp) · [含右臂和掌心的自检包](splat-companion/grip-available.webp) · [导入自检包和署名](splat-companion/splat-import.webp) · [GPU 配置](splat-companion/splat-gpu.webp) · [窄屏试衣间](splat-companion/phone-splat.webp)

- [包协议](../../plugins/actor-splat-gnm/README.md)为 `forma.splat-companion.v1`。支持 gzip SPZ v1–3。单文件有呼吸和整体转向，分区权重驱动躯干、头及右臂。局部表情还需要模型提供相应点权重与位移。默认最多 25 万点，宽屏精细指针设备可明确放宽到 100 万点，加载和显存开销随之上升。
- [生成服务](../../tools/splat-companion/worker.md)仅在联网版启用。填 URL、令牌，选一张获授权的全身照，再点「上传照片并生成」。浏览器发送一次 `POST /api/generate-splat-companion`，成功后自动载入结果。取消等待不会自动重发，也不能保证服务端已停止。
- 当前激活的本地 3DGS（含用户调用工坊生成的形象）会随离线 HTML 嵌入模型和配套元数据，接收者能取得它们。远程链接只按下节的引用规则导出。照片、服务地址和令牌不打包。其他角色默认导出精简播放器，勾选「包含离线 3DGS 播放器」可让对方离线导入。
- 两份本机演示还勾选了「允许手动加载公开伴侣链接」。这个选项默认关闭。开启后，文件允许访问 HTTP(S)，打开时不主动请求外部模型。用户点击加载才会访问所填地址。生成服务仍只在网页版提供。

## 本机伴侣库与落地底座

在「伴侣 → 我的伴侣 → 添加」多选 SPZ、VRM 和配套骨骼文件。多个 SPZ 同时导入时用 `模型名.splat-rig.json` 逐个配对。骨骼匹配不唯一或校验失败时，整批不替换。选中列表条目即可切换，垃圾桶按钮删除本机副本。删除正在使用的条目会恢复该类型的内置形象。

- **刷新**　[伴侣库](../../src/habitat/companion-store.ts)在当前浏览器、当前站点的 IndexedDB 中保存本地文件、骨骼、选中项和单个模型的底座偏好。列表只读元数据。网页重开时重新校验选中项，在线时重新请求上次选中的远程链接。远程条目只存公开 URL 和列表信息。
- **离线与隐私**　每份便携文件按本机路径、内嵌世界和原始伴侣内容区分存储。同路径覆盖为另一份伴侣时，不会沿用旧文件的选中项。换浏览器、换站点端口、移动文件或清除浏览数据后，原列表可能不可用。浏览器拒绝访问或配额不足时面板会提示未保存的内容仅本次会话可用。分享 HTML 只附带正在使用的那一份本地伴侣。导出本地 VRM 时还会保留内置工坊形象，方便接收者换角后再导出，不会携带原先的私人 VRM。离线文件中的远程引用仍需主动点击加载。
- **底座**　Spark 解码后，若局部包围盒底部高于 0.18 米，自动添加从地面到该高度的哑光深木底座。可在「落地底座」关闭。这是几何高度判断，抬高的全身模型也会触发，不会补出缺失的腿脚。

[三条本地记录](splat-companion/library-three.webp) · [刷新恢复骨骼与选中项](splat-companion/library-reloaded.webp) · [390×844 混合多选](splat-companion/library-mobile.webp) · [禁用存储的提示](splat-companion/library-memory.webp) · [底座开关](splat-companion/pedestal-preview.webp)

![黄金草坡步行视角下，抬高的管线自检环由深木底座支撑](splat-companion/pedestal-walk.webp)

[Chrome 验收脚本](../../tools/companion-library-check.mjs)使用 `servePages()`、本机跨域服务和断网 `file://`。[伴侣库提交的原始记录](splat-companion/library-observations.json)覆盖本地三条记录的切换、删除、刷新、禁用存储和换角再分享。远程 SPZ 和骨骼首次载入、刷新各请求一次，库内只有一条元数据、零条二进制。截图使用 Forma 自有 VRM 和抽象自检体，未使用第三方人物。把自检体在内存中上移约 0.60 米后，实测底座高 1.0137 米，参与太阳阴影绘制。卸载时几何体和材质各释放一次，10 类 WebGL 句柄回到同机位基线。11 个约 1.1 秒的静止窗口均为 0 rAF、0 GL 绘制、0 新帧。

## 从公开链接载入伴侣

在「伴侣 → 远程链接 / 仓库 URL」粘贴 HTTP(S) 文件直链，点「加载」。也可粘贴 GitHub 仓库或分支目录、Hugging Face 仓库或文件页。浏览器匿名读取目录，点击结果后才下载所选模型。GitHub 结果用提交号固定版本。只使用有权访问的公开资产。

![从本机跨域服务载入原创建模管线自检体和骨骼文件](splat-companion/remote-full.webp)

[模拟仓库的候选文件](splat-companion/remote-discovery.webp) · [390×844 触控模拟](splat-companion/remote-mobile.webp) · [全景](splat-companion/portrait-full.webp) · [近颜](splat-companion/portrait-face.webp) · [背面](splat-companion/portrait-back.webp)

- **配套骨骼**　可同时填模型与骨骼直链。单独输入 `Hero.splat-rig.json` 会匹配同目录的 `Hero.spz`，通用名 `splat-rig.json` 优先配对当前同目录的远程 SPZ，否则查找 `companion.spz`。仓库目录按同名配对，遇到同名歧义时请显式填写两条链接。仅有一份 SPZ 和一份通用骨骼时可自动配对。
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

## 3DGS 光照与投影对照

以下为光照修复提交 `26c104b` 的历史对照，使用同一机位、同一份 3,600 点自检体。为复现高亮烘焙色，在内存中抬高自检体的底色，未更换几何体。下图是 1440×960 的 Chrome 截图，未做后期调色。[测量记录](splat-companion/lighting-observations.json)给出转 WebP 前原始 PNG 的取样范围、曝光和静止计数。没有使用第三方人物模型，真人肤色和发丝效果仍需用获授权的实际模型验证。

| 项目岛雨天 · 修复前实拍镜头 | 修复后实拍镜头 | 修复后标准 3D |
| --- | --- | --- |
| [![修复前高亮的自检环](splat-companion/rain-before.webp)](splat-companion/rain-before.webp) | [![实拍镜头补偿后的冷色自检环](splat-companion/rain-real.webp)](splat-companion/rain-real.webp) | [![标准 3D 下的自检环](splat-companion/rain-standard.webp)](splat-companion/rain-standard.webp) |
| 上缘平均亮度 211.6 | 144.4 | 140.6 |

上缘区域为左上角 `(500,346)` 到右下角 `(654,422)`，右下边界不计入。亮度按 8 位 RGB 加权，范围 0–255。修复后蓝灰和金色条纹仍清晰可辨，两种镜头的均值相差 3.8。这个区域在修复前后都没有通道达到 254 的像素。对照证明了亮度回落，无法证明已截白的原始纹理可以恢复。

[场景](../../src/habitat/stage.ts)提供太阳、半球光、补光、近灯、天气和[镜头增益](../../src/spatial/room-lens.ts)的只读快照。[Spark 运行时](../../plugins/actor-splat-gnm/runtime.ts)从当前快照重算 `mesh.recolor`，抵消全局提亮。按 `recolor^2.2 × gain × exposureFactor` 计算，雨天两种镜头的有效线性 RGB 增益均约 **0.495 / 0.541 / 0.588**。黄金草坡为 **0.986 / 0.888 / 0.790**，触发风险暴雨后转冷，清除风险后还原。试衣间保持 **1 / 1 / 1**。这些增益位于局部色调映射之前。

| 黄金草坡 · 关闭投影作对照 | 开启投影 |
| --- | --- |
| [![同一机位关闭投射](splat-companion/shadow-off.webp)](splat-companion/shadow-off.webp) | [![茶杯前和桌下甲板出现软阴影](splat-companion/shadow-on.webp)](splat-companion/shadow-on.webp) |

投影测试使用原色自检体，固定 19:32 和标准 3D。只切换代理的 `castShadow`，茶杯前桌面平均亮度从 130.4 降到 41.4，桌下甲板从 65.7 降到 22.9。重新打开投影后，与第一次开启的截图逐像素一致。代理根据局部包围盒生成椭球，在常规渲染时不写入颜色或深度，投影走场景的太阳阴影贴图。轮廓近似，不区分手指、发丝或空洞。在工坊默认机位未观察到清晰的独立投影。

[Chrome 资源测试](../../tests/companion-lifecycle.test.ts)分别检查 15 次预览切换和实际场景投影。先等场景材质和物件加载完成，再用同一角色、同一试衣机位比较切换前后的计数。代理进入了太阳阴影绘制，卸载时几何体和材质各释放一次，10 类 WebGL 句柄逐项回到基线。另测 16 个光照、试衣、天气与渲染模式静止窗口，均为 0 rAF、0 GL 绘制、0 新帧。

## 本次构建验收

Apple M4，Chrome 159，Node 22.23.2。运行 `npm run check && npm test && npm run build`，957 项测试通过，0 跳过。覆盖 15 次预览切换、实际场景的代理和底座投影、释放与停帧。

使用 Node 24 时，模拟 Codex CLI 的测试曾超过 3 秒限制，单独重跑通过。此前 Node 24 加 SwiftShader 还出现过一次 VRM 切换返回 WebGL `1282`。本次在 Node 22 下使用硬件 WebGL 的完整测试均通过。

[Chrome 动作测量](splat-companion/observations.json)覆盖 40 次动作，含林岚、VRM、经典 GNM 和装有五区测试骨骼的抽象 SPZ。误差为变换后的抓握中心和物件锚点之间的世界坐标距离。其中 9 次林岚斟茶（含黄金草坡和 390×844 触控模拟）共记录 1,516 个握持帧。腕角峰值和前面的五杯独立对照一致，两组样本分别统计。

| 测量对象 | 结果 |
| --- | --- |
| 伸手末段，权重 ≥ 0.9999 | 423 个样本，最大约 0.0256 mm |
| 握持、移动和落稳 | 5,019 个样本，最大值低于 0.001 mm |
| 林岚握持时锚点不动的相邻帧 | 936 对，站位最大位移 0 mm |
| 动画结束后立即观察约 1.1 秒 | 26 个窗口，均为 0 rAF、0 GL 绘制、0 新帧 |
| 首次加载卸载、预热后斟茶撤销再卸载 | 两轮各 10 类 WebGL 句柄逐项回到基线 |
| 两份断网 `file://` 演示 | 0 HTTP、0 模型调用、0 Token、0 报错。已验操作、撤销和本地导入。不带诊断参数打开后也能操作、撤销和停帧 |

- **手和物件**　[蒙皮测试](../../tests/arm-ik.test.ts)核对林岚的掌面和指尖与弯壶把、杯壁及两根拉手的距离。实际斟茶还检查了指节、腕角和手部三角面。[路径测试](../../tests/hands-on.test.ts)每 20 ms 检查五条斟茶路径与航标灯的间隔，另抽样检查身体和衣袖是否穿过杯子、门板或抽屉前板。离散采样无法排除所有视角、所有帧的穿模。
- **体积**　以光照修复版 `26c104b` 为基准，Habitat 入口从 271,768 增至 287,181 字节。两版均用 Node 24 逐文件 gzip -9 后，入口多 5,798 字节，入口和预加载 JS 合计多 8,330 字节。另在全新 Chrome 上下文冷开项目岛，按实际请求的 JS 文件逐个压缩，含启动时的伴侣库、远程引用校验和骨骼文件名识别，合计从 658,953 增至 672,570 字节（+13,617）。其中本次手腕修复相对伴侣库版多 2,176 字节，入口大小不变。Spark 独立包为 995,521 字节（gzip -9），首次选择前请求 0 次，选择后 1 次。项目岛演示含 3DGS 播放器和手动加载入口，比精简版多 1,394,451 字节。
- **工坊**　[初次交付记录](https://github.com/lisihao/forma/blob/7ffc35bd43eda9b681025df9fc0b5b58b4d0e89f/docs/habitat/splat-companion.md)包含 Notebook 校验、降采样和 Worker 测试。此次复测的生成接口使用本机 HTTP 测试服务，未运行 CUDA 推理。

构建后运行 [`node tools/hands-on-check.mjs --deliver`](../../tools/hands-on-check.mjs) 重新采集动作、试衣间和两份离线 HTML。另在同一份项目岛离线文件中转动相机，记录握壶近景。静态路径由 [`node tools/pages-check.mjs`](../../tools/pages-check.mjs) 在本地 `/forma/` 验收。桌面和 390×844 触控模拟共覆盖 195 个静态路径，404、脚本错误和控制台错误均为 0。

本机 `deliverables/Habitat-Q4C1-HandsOn/` 内有 `HandsOn-Island.html`、`HandsOn-Workshop.html` 和两段同名 MP4。两段视频均用 Chrome 从本次导出的文件断网重录，各 15 秒、H.264、1440×960、30 fps、450 帧、无声。项目岛实录包含提壶、斟水、放回、撤销和换杯再倒。工坊实录包含开门、端杯放盘和拉开抽屉。HTML 和 MP4 不入 Git。

**工坊仍有腕角问题。** 录像时用相同的肘、腕、掌根测量方法抽查，烤箱门打开到 105° 时，林岚的手仍贴住把手，但腕角约 117.5°。杯子落盘和抽屉拉到底时分别约 66.9° 与 73.3°。这些是三个时刻的读数，未统计全程峰值。本次只调整茶壶握姿。

## 远程加载与取景验收

本次运行 [`node tools/remote-companion-check.mjs --formats`](../../tools/remote-companion-check.mjs)，复测 7 种格式。需要 Chrome、ImageMagick 和 cwebp。[原验收数据](splat-companion/remote-observations.json)保留作历史对照。

- **实测范围**　两个 `127.0.0.1` 服务提供跨域下载及带临时签名的跳转。自检 SPZ 重新压缩以区别内置字节，配套一段躯干权重。其余样本为原创 256 点 PLY、SPLAT、SOG v2、单块 RAD 和重新封装的 Forma VRM、静态 GLB。未用第三方人物。无 CORS 头的负例在浏览器控制台产生两条预期错误，页面给出跨域提示，原角色保留。
- **公开服务**　上一次验收曾用 Chrome 实查 [Forma 功能分支目录](https://github.com/lisihao/forma/tree/feat/q4c1-splat-companion-hands-on/public/plugins/actor-splat-gnm)，[找到文件](splat-companion/github-directory.webp)后[点击载入](splat-companion/github-selfcheck.webp)。GitHub 返回的 SPZ 与提交 `c0b84a0` 的自检体逐字节一致。Hugging Face 的[公开子目录](https://huggingface.co/datasets/codepawl/kenney-glb/tree/main/objects/city-kit-suburban__planter)发现 1 个 GLB 并生成 `/resolve/main/` 链接，[另一目录](https://huggingface.co/openai/clip-vit-base-patch32/tree/main)返回未发现支持格式。两次只取目录，文件下载正例用模拟响应。
- **停帧与分享**　15 个约 1.1 秒的静止窗口均为 0 rAF、0 GL 绘制、0 新帧。相同机位下，从赛璐璐伴侣切换到远程 SPZ 后切回，10 类 WebGL 句柄逐项回到基线。断网打开与再次导出均为 0 HTTP。点击联网加载后再次导出，仍只有模型与骨骼的 URL 引用，未嵌入下载的二进制、署名正文或跳转签名。
- **本机演示**　分别打开两份交付 HTML，从本机跨域服务载入 `Hero.SPLaT-RiG.JsOn` 与同目录的 `Hero.spz`，核对「支持亲手操作」及三个快捷视角。再次导出后仅保留两条 URL，网络权限收窄到来源域名，断网重开没有发出请求。共 10 个约 1.1 秒的静止窗口，均为 0 rAF、0 GL 绘制、0 新帧。
