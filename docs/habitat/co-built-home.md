# 共建家与星灯渡口 · Q4C-2B

> 把刚才捡到的星星挂到窗边，以后天黑就亮。

运行 `npm run dev`，在本机首页点「共建家与星灯渡口」，或直接打开 `/habitat.html#co-built-home`。想从空挂钩开始，可在 Chrome 里打开本机验收包的 `Star-Cartridge.html`。要直接看效果，打开 `CoBuilt-Home.html`，把「夜晚」切到「白天」再切回来。

[![入夜的窗畔书房，桌灯和拾星灯同时照亮房间](co-built-home/night-room.webp)](co-built-home/night-room.webp)

## 从电视到窗边

1. 点电视、手柄或「星灯渡口」，选「开始夜航」。一局 16 秒，共八轮。每两秒一颗星，每轮只记第一次选择，接住六颗即可。按 **1 / 2 / 3**、方向键或点左中右三处接星。按 Esc 可退出，未胜利不会拿到奖励。
2. 选「请林岚指路」。她会举灯照亮本轮的方向，玩家仍需亲自接星。点「交还给我」关闭辅助。胜利后点「带回家」，本机收藏增加一盏拾星灯。再次赢得同一件物品不会重复累加。
3. 点「共建窗灯」，输入上面那句话或选「用示例」，再点「预览」。看窗边的实际摆放位置，核对物件 URI、挂钩和规则后点「采纳」。取消会丢弃预览，采纳前不会写入房间。
4. 切到「夜晚」验证亮灯。刚挂好后的连续时段切换并入这次布置，**撤销一次**即可同时移除物件和规则，保留已赢得的收藏。重做恢复二者和最后的时段。采纳完成后刷新本机示例，摆放、规则和收藏仍在。

| 伴侣举灯指路 | 过关带回拾星灯 | 本机收藏与共建入口 |
| --- | --- | --- |
| [![夜航中，光束指向左边](co-built-home/guide.webp)](co-built-home/guide.webp) | [![八颗星全部接住，选择带回家](co-built-home/win.webp)](co-built-home/win.webp) | [![回到房间，挂钩还空着](co-built-home/return.webp)](co-built-home/return.webp) |

| 空挂钩 | 空间预览和规则变更 | 采纳后的白天 |
| --- | --- | --- |
| [![窗边挂钩](co-built-home/hook.webp)](co-built-home/hook.webp) | [![林岚展示即将写入的挂件和规则](co-built-home/preview.webp)](co-built-home/preview.webp) | [![白天不发光的金属星灯](co-built-home/day.webp)](co-built-home/day.webp) |
| **切到夜晚** | **撤销** | **重做** |
| [![星灯的暖色内芯和窗外夜景](co-built-home/night.webp)](co-built-home/night.webp) | [![撤销后摘灯，收藏仍在](co-built-home/undo.webp)](co-built-home/undo.webp) | 原始截图与左侧夜景逐字节相同，可在验收页查看独立的重做截图。 |

## 窗边阅读椅

| 原版 · `b312521` | 胡桃木与亚麻 · Q4C-2B |
| --- | --- |
| [![原版方盒椅和椭圆软垫](co-built-home/chair-before.webp)](co-built-home/chair-before.webp) | [![弯木扶手、斜锥腿、圆角亚麻软垫与滚边](co-built-home/chair-after.webp)](co-built-home/chair-after.webp) |

两张图均为 Chrome 实拍。为了避开前景的电视，验收时调用现有 `frameAt([0.82, 0.57, 1.45], -0.145, 0.23, 1.38)` 固定特写机位。普通全景和书桌机位仍会遮住部分椅身。

[新椅](../../plugins/world-co-built-home/reading-chair.ts)保留原位置，略朝书桌。扶手和侧框用连续曲线成形，滚边沿圆角截面走线。两个 64 × 64 的程序化纹理表现木纹与织物，地毯上叠加柔和的接触阴影。共 20 个网格、6,478 个三角形，卸载释放 17 个几何体、5 个材质、3 张贴图。Chrome 独立测量以已有投影物体的场景为基线，装卸后 10 类 WebGL 句柄逐项回到原值。

## 三种影调，一个世界

同一白天、同一内置 [MIT anime-pilot](anime-pilot-actor.md)，每行只切换影调。点图可放大。

| 机位 | 赛璐璐 `anime` | 电影 `cinema` | 写真 `glamour` |
| --- | --- | --- | --- |
| 全景 | [![明亮的桌面和窗景](co-built-home/anime.webp)](co-built-home/anime.webp) | [![冷调低饱和窗景](co-built-home/cinema.webp)](co-built-home/cinema.webp) | [![暖调影棚全景](co-built-home/glamour.webp)](co-built-home/glamour.webp) |
| 近颜 | [![赛璐璐近颜](co-built-home/face-anime.webp)](co-built-home/face-anime.webp) | [![电影近颜](co-built-home/face-cinema.webp)](co-built-home/face-cinema.webp) | [![写真近颜发丝的玫瑰轮廓光](co-built-home/face-glamour.webp)](co-built-home/face-glamour.webp) |
| 背面 | [![赛璐璐背面](co-built-home/back-anime.webp)](co-built-home/back-anime.webp) | [![电影背面](co-built-home/back-cinema.webp)](co-built-home/back-cinema.webp) | [![写真背面的发丝和肩线](co-built-home/back-glamour.webp)](co-built-home/back-glamour.webp) |

[书房布光](../../plugins/world-co-built-home/room.ts)保留赛璐璐的明亮天光，电影使用偏冷的天光和低饱和镜头。写真将半球光强度降至同一时段的 26%，暖主光从斜前方照进来，肩后增加玫瑰色轮廓光。专用镜头 `home-glamour` 在已有光学合成阶段处理暖色、高光与暗角。切换写入 `home_console.config.style` 和镜头，支持撤销和重做，规则与领奖照旧。

同机位取 1920 × 1200、DPR 1 的原始 PNG，去掉界面控件区域，比较从 `(0, 161)` 开始的 1920 × 948 像素。赛璐璐与写真的 RGB 通道平均绝对差（0–255）从原版到本次分别为全景 **5.895 → 19.203**、近颜 **7.913 → 30.795**、背面 **7.133 → 19.158**。该指标描述像素色差，审美判断可直接对照上图。

现在也能把[本机已转换的 SimReady 马克杯](simready-assets.md)装进这间书房。点红杯近看，点「全景」回到房间。该物件与桌面原有的绿茶杯分开。

书房使用实时 WebGL 2、PBR 材质与程序化几何。窗外远景是[已有的 CC0 摄影素材](../../plugins/world-co-built-home/README.md)的裁切，暮色与星夜由着色器混合。室内灯、天光与纪念物的点光源独立变化。时段由用户选择，未接现实日落时间。近看可辨出简化的家居几何和固定远景，场景没有使用 4DGS 或 CUDA。

## 谁在行动，谁在写入

[World IR 示例](../../examples/habitat/co-built-home.world.json)在 `home_console.config` 中声明两套固定身份、场景投影、以米计的 `reach` 和技能。房间中的用户是第一人称化身，进入渡口后操作小舟。伴侣在房间使用当前形象，在游戏中以举灯人出现。指路属于本地确定性玩法，无需模型。

| 动作 | 判定和提交 |
| --- | --- |
| 启动、拾取、挂放 | `userAvatar` 要有相应技能，且从所在场景的声明原点能触及 `home_console`、`ferry_pickup` 或 `window_hook`。 |
| 接星与返程 | 时间戳与输入意图进入[纯游戏规则](../../src/habitat/ferry-logic.ts)。计时器推进轮次，动画仅绘制。只有当前旅程能结算一次，分数和卡带奖励都要匹配。 |
| 协助与交还 | 默认 `user`。需要 `guide` 才能进入 `companion-guided`。伴侣起草时短暂使用 `autonomous`，预览、失败或取消后交还，采纳权始终归用户。 |
| 夜灯 | S0 控件公开 `home_console_night`，只有夜晚为 1。提案新增 `window_hook` 资产引用和 `window-night` 规则。已有 World IR 编译器校验 `home_console_night == 1 → lampGlow = 1`，Workspace 在一次采纳中提交。挂件读取 `lampGlow` 更新灯芯和真实点光源。 |

[确定性回归](../../tests/co-built-home.test.ts)对 `anime-code`、`vrm`、`turntable`、`splat-gnm` 与三种影调的 12 种组合重放相同行动，并改变计时回调节奏。比较规则、物件、夜间状态、存档恢复后的业务字段和个人收藏。形象、风格与镜头本身允许不同。没有把骨骼序号、手型、渲染点数、LOD 或帧率用于判定。

### 提案来源与分享边界

- **本地离线提案器**只解析示例及少量同义表达。两次实拍均用此模式，0 次模型调用、0 token。
- 联网页面的「提案设置」复用 [model-openai-compat](../../plugins/model-openai-compat/index.ts)。填写服务和模型后，点预览才会发送这句话与已获得物件的名称、URI 和约束。界面优先显示服务返回的模型名及用量。未返回时标明请求名或用量缺失。失败不会静默改用本地结果。本次使用[协议测试夹具](../../tests/home-proposal.test.ts)，另用 Chrome 连接本机回环测试服务，核对取消、拒绝错误挂点及服务模型名回显，未调用真实 LLM。
- 本机示例将已提交的 Workspace 与蓝图保存到 localStorage。收藏、共同行程记忆按世界和双身份分开保存，衣橱属于本机工作区，导入的伴侣与选择记录使用 IndexedDB。刷新会重开已保存状态，撤销栈只在当前会话中保留。
- 分享 HTML 保留公开世界、卡带、已挂物件、规则与可编辑的 World IR，统一使用内置形象。个人物件获得记录、记忆、衣橱、个人绑定、外部伴侣文件与 URL、模型设置均不随文件转移。浏览器验收在启用测试配置及换入本地 VRM 后分别导出，检查最终 HTML 和内置 VRM 字节。另从「改造世界」下载 JSON，确认蓝图使用内置形象、不含本机衣橱。改卡带后，本机仍保留原服装。接收者可看见摆设，个人收藏从空白开始。离线编辑后需再导出才能把修改带入新文件。

## 只改一张卡带

在空挂钩版本里打开「改造世界」，找到 `objects` 中 `id` 为 `home_console` 的对象。只改 `config.cartridges[0].reward` 即可更换奖品。要同时改卡带名和标识，可用下面的数组替换 `config.cartridges`。

```json
[
  {
    "id": "moon-ferry",
    "title": "月铃渡口",
    "game": "star-ferry",
    "reward": "asset://forma/moon-chime@1"
  }
]
```

静态站和离线文件中点「重编译并应用」。本机开发模式下，先点「重编译世界」，检查结果后点「进入这座世界」，然后导出。保留原卡带并追加新卡带也可以，电视会改为先选卡带。这里验证了一种玩法、两件独立的 [S8 物件](../../public/assets/hub/catalog.json)，没有引入多应用系统。自有资产可复用 [S0 挂件插件](../../plugins/widget-keepsake/README.md)，声明吊环 `anchor: "loop"` 和 `glow` 能力。离线文件只能解析随播放器打包的目录和几何。

| 窄屏举灯指路 | 核对风铃提案 | 夜里挂好风铃 | 拾星灯离线回放 |
| --- | --- | --- | --- |
| ![触控接星](co-built-home/moon-guide.webp) | ![月光风铃预览](co-built-home/moon-preview.webp) | ![月光风铃夜景](co-built-home/moon-night.webp) | ![390 × 844 断网文件](co-built-home/offline-mobile.webp) |

[![接收者把改造后的房间再导出，在另一份断网上下文中重开](co-built-home/moon-offline.webp)](co-built-home/moon-offline.webp)

Chrome 自动化用隔离的浏览器上下文分别扮演作者和接收者。作者只改 World IR，接收者在断网文件中获胜、挂铃、切夜、撤销、重做、再导出。另一个上下文重开后再次验证日夜状态。窄屏采用 Chrome 触控模拟，外部陌生作者本人和实体手机仍需 Q5 验证。

## Q4C-2B 本机实测

2026-12-29，Apple M4，Chrome 159.0.8154.113，ANGLE Metal。生产构建，视口 1440 × 900，DPR 1，画布 1440 × 748。默认白天全景的一帧提交 143 次场景绘制、594,883 个三角形。下表来自[共建家验收脚本](../../tools/co-built-home-check.mjs)的拖动取样，不含额外装入的 SimReady 模型。GPU 时间在另一轮相同拖动中用计时查询采集。

| 项目 | 样本 | p50 | p95 |
| --- | ---: | ---: | ---: |
| CPU 绘制回调 | 83 | 1.100 ms | 1.900 ms |
| GPU 绘制 | 83 | 3.596 ms | 5.804 ms |
| 相邻绘制帧间隔 | 82 | 16.666 ms | 16.670 ms |

- 两张卡带各接星 8/8。桌面拾星灯和触控模拟风铃均完成挂放、撤销、重做，撤销后 10 类 WebGL 句柄全部回到各自预热基线。
- 空挂钩、挂灯、断网桌面、断网窄屏、再次导出的风铃共 5 个静止窗口（1,102.1–1,103.2 ms）。每个窗口均为 **0 rAF 请求、0 GL 绘制、0 新帧**。
- 播放器模板为 1,432,372 B。空挂钩 `Star-Cartridge.html` 为 18,584,385 B，挂星灯的 `CoBuilt-Home.html` 为 18,585,155 B，挂风铃的 `Moon-Chime-Home.html` 为 18,584,751 B。5 个独立断网文件上下文均为 **0 HTTP、0 报错、0 模型请求、0 token**。
- 运行 `node tools/co-built-home-check.mjs` 复验两张卡带。此次截图、离线作品和量测在 Git 忽略的 `deliverables/Habitat-Q4C2B-Polish/`，其中 `home-gate/verified.json` 记录生产构建验收，`style-difference.json` 记录色差，`chair-lifetime.json` 记录单椅装卸。触控仅在 Chrome 模拟，实体手机留待 Q5。

## Q4C-2 原始验收记录

2026-12-29，功能提交 `3699e7e`，Apple M4，Chrome 159.0.8154.113，ANGLE Metal。使用生产构建，桌面视口 1440 × 900、DPR 1，实际 3D 画布 1440 × 748。对默认全景拖动取样，GPU 使用 `EXT_disjoint_timer_query_webgl2` 在另一次相同拖动中独立计时。三行各自计量，不能相加。该视角的采样帧有 131 次场景绘制，提交 589,541 个三角形。

| 拖动量测 | 样本 | p50 | p95 |
| --- | ---: | ---: | ---: |
| CPU 绘制回调 | 83 | 2.500 ms | 2.900 ms |
| GPU 绘制 | 83 | 6.494 ms | 8.477 ms |
| 相邻绘制帧间隔 | 82 | 16.666 ms | 16.666 ms |

- 两局各接住 8/8 颗星。从开始到结算均为 16,000.3 ms（取到 0.1 ms）。两次都交还给 `user`，挂点均为 `[3.78, 2.04, 0.32]`。桌面拾星灯的夜间与重做截图 SHA-256 相同。
- 空挂钩、挂灯后、桌面和窄屏离线重开、风铃再导出重开，共 5 个静止窗口，每个 1,102.8–1,104.5 ms，均为 **0 rAF 请求、0 GL 绘制、0 新帧**。
- 先预热对应机位，再比较本场景的活动 WebGL 句柄。桌面 Buffer 为 502 → 713 → 502，VertexArray 为 315 → 368 → 315，Program 为 32 → 33 → 32。窄屏风铃的三组数值依次为 506 → 609 → 506、311 → 337 → 311、29 → 30 → 29。两次撤销后 **10 类句柄逐项回到各自基线**，完整计数见验收页。句柄计数不能直接换算显存。
- 实际浏览器下载的 `CoBuilt-Home.html` 为 **18,576,623 B**，风铃版为 **18,576,216 B**。两个空挂钩入口分别为 18,575,853 B 和 18,575,851 B。5 个断网 `file://` 上下文均为 **0 HTTP、0 模型请求、0 token、0 报错**。此结论只覆盖已内嵌的资源和本地规则。
- 验收包含 36 张原始 PNG 与一段 1440 × 900、30 fps、约 39.37 秒的无声 H.264 实录。文档图片由原始截图转为 WebP，方便在仓库中查看。

### 复验原有卡带和录屏流程

按仓库要求安装依赖和本机 Chrome，在仓库根目录运行下面两条命令。安装了 ffmpeg 时会同时录制无声 MP4。

```sh
npm run build
node tools/co-built-home-check.mjs --deliver
```

本机验收包位于 `deliverables/Habitat-Q4C2-CoBuiltHome/`，由 Git 忽略。用 Chrome 打开 `index.html` 看截图和量测。两个空挂钩入口是 `Star-Cartridge.html` 和 `Moon-Cartridge.html`，已布置好的版本是 `CoBuilt-Home.html` 和 `Moon-Chime-Home.html`。`verified.json` 保存运行时与输入摘要、逐页请求、两条控制与领奖记录、帧时和逐类句柄。CI 的 `--ci` 模式用 SwiftShader 检查行为，不采集硬件性能数据。
