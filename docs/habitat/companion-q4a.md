# 林岚在桌边 · Q4A 验收

> 本页保留 Q4A 原版角色的验收记录。当前赛璐璐伴侣的来源、许可和复现步骤见 [Anime Pilot 移植说明](anime-pilot-actor.md)。

运行 `npm run dev`，打开 `/habitat.html#project-island` 或 `/habitat.html#living-mechanics`。两处默认使用赛璐璐 3D 林岚。点底栏「伴侣」能在同一个 WebGL 画布上环视、切换景别和换装。按 Esc 返回桌边。

| [正面 · 星海蓝](companion-q4a/portrait-front.png) | [同机位 · 暮紫](companion-q4a/iris-violet.png) |
| --- | --- |
| ![蓝瞳、细睫和角膜反光](companion-q4a/portrait-front.png) | ![只改瞳色为 #9b6be8](companion-q4a/iris-violet.png) |
| [![三分之四侧脸](companion-q4a/portrait-three-quarter.png)](companion-q4a/portrait-three-quarter.png) | [![纯侧脸的鼻尖、嘴角与下颌](companion-q4a/portrait-profile.png)](companion-q4a/portrait-profile.png) |

[潮汐长裙全身](companion-q4a/full-length.png) · [琥珀暖秋](companion-q4a/amber.png) · [薄荷清风半身](companion-q4a/mint-half.png) · [390 × 844 外观面板](companion-q4a/mobile-studio.png)

## 两段 15 秒实拍

1. **[我的项目之岛](../../examples/habitat/project-island.world.json)**。点桌上红灯，林岚先低眼，再[抬手指向视觉标杆杯](companion-q4a/island-point.png)，提示「岛屿布光」延期。点「推进一项」，完成数从 5/12 到 6/12。她[追随斟水的壶](companion-q4a/island-pour.png)，再[指向移动适配杯](companion-q4a/island-next.png)，说明「窄屏布局」阻塞。撤销后回到 5/12，重新指向视觉标杆杯。另在水流出现时撤销，旧水流及后续指令立即取消。[窄屏实拍](companion-q4a/mobile-island.png)
2. **[活体工坊](../../examples/habitat/living-mechanics.world.json)**。关门时点白瓷杯，物理层拒绝放入，林岚[指向箱门把手](companion-q4a/workshop-handle.png)并提示「请先打开箱门」。开门、点杯、关门，`oven_slot_closed` 变为 1，箱内灯亮为 `#ffa126`，她[微笑点头](companion-q4a/workshop-warm.png)。两次采样的头部俯仰从 0.10 到 0.24 rad。

本机 `deliverables/Habitat-Q4A-Companion/` 保留 `Companion-Island.html`、`Island-15s.mp4` 和 `Workshop-15s.mp4`。前一段从断网文件录制，后一段从本地静态站录制。两段均为 Chrome 实时画面，1440 × 900、30 fps、450 帧，无配音。静止时录像沿用浏览器最后提交的帧。17 张 PNG 均为实际界面截图，逐张检查过。侧面遮颊、特写糊眼、转盘偏灰和手输色号重复记录撤销均已修正。

## 可编辑与可替换的部分

- `world.character.actor` 可用 `anime-code`、`turntable`、`vrm`、`linlan`（运行时 `lin`）。例如给 `world.character.appearance` 写入 `{"preset":"mint","iris":"#9b6be8","hair":"#674479","outfit":"maple"}`。三套预设为 `ocean / amber / mint`，服装为 `tide / maple / breeze`。独立色号接受 `#RRGGBB`。一次改动对应一步撤销，导出时保留源蓝图即可继续编辑。
- [3D 插件](../../plugins/actor-anime-code/)用 TS 曲面、蒙皮和 GLSL 绘制眼睑、虹膜、视角相关反光、脸颊与双色阴影，发梢、衣摆带阻尼。参考 [anime-pilot](https://github.com/andrewtdiz/anime-pilot) 的方法独立实现。示例图集来自同一原创模型。未引入其参考图、外部人物、AGPL 代码或模型依赖，沿用 [MITNC-1.0](../../LICENSE)。
- [转盘全身](companion-q4a/turntable.png) · [近景](companion-q4a/turntable-detail.png) · [担忧指点](companion-q4a/turntable-point.png)。内置 16 个常态角度、16 张专用近景和各 8 个担忧、微笑视角。按角度选最近帧，动作由姿势帧和方向提示表达。导入采用[自包含 JSON 清单](../../plugins/actor-turntable/README.md)，支持 Sleepy 多视图裁片与 FigureCue 标签映射，需声明图像位置和署名。不会猜测缺失视角或直接拆 ZIP。
- [可选表演接口](../../src/plugins/types.ts)接收 `look / point / speak / react`，宿主在当前场景解析物体或部件，传入单调时钟和实时坐标，`perform(null)` 取消。五种情绪驱动眉眼，`jawOpen` 和 `mouthSmile` 分开控制。采用 [ARKit 核心语义](https://developer.apple.com/documentation/arkit/arfaceanchor/blendshapelocation) 的子集，口型按台词音节与停顿计时。无语音合成、录音分析或人脸采集。VRM 和经典 GNM 按各自骨骼和表情能力响应。

## 本机实测与复验

2026-12-28（上海时间），Apple M4、Chrome 159.0.8154.113、WebGL 2 / ANGLE Metal、Three.js 0.187。窄屏使用 Chrome 触控模拟，未测实体手机。单角色的绘制数取自外观预览，不含整个世界、阴影贴图或后处理。

| 项目 | 结果 |
| --- | --- |
| 3D 造型 | 27 根骨骼，星海与琥珀各 19,284 面，薄荷 19,324 面。含描边分别提交 29,656 / 29,736 面，2 次绘制 |
| 360° 转盘 | 人像和柔影共 4 面、1 次绘制。当前纹理 704 × 832，按 RGBA8 含 mip 估算 2.98 MiB。完整位图解码约 63.94 MiB，另计浏览器开销 |
| 文件体积 | 同项目岛、同打包流程，`0eccdad` 的 11,179,572 B 到本版 12,921,066 B，含图集增加 1,741,494 B。3D 插件单独打包、外置 Three.js 后 34,901 B，gzip 15,663 B |
| 动作帧时 | 断网点击红灯，画布 1440 × 745、DPR 1。258 个绘制帧间隔中位数 / P95 为 16.7 / 16.7 ms。259 次绘制回调 CPU 耗时为 0.5 / 3.4 ms，未计异步 GPU 完成时间 |
| 指向误差 | 从手腕到指尖的射线与目标中心方向夹角，延期杯 0.603°、阻塞杯 0.597°、把手 0.602° |
| 资源与静止 | 四角色轮换三轮，任务、事实和 Workspace 不变。预热后同角色 GL 句柄计数一致，无上下文丢失。工坊、转盘、窄屏、断网、斟水中撤销、再导出重开各静置至少 1.1 s，均为 0 rAF 请求、0 GL 绘制、0 新帧 |
| 分发 | 本地模拟 Pages 子路径 `/forma/` 覆盖 83 个静态路径，0 个 404。断网 `file://` 改瞳色、发色、服装、撤销重做、再导出重开和切转盘均通过。0 HTTP、0 模型调用、0 Token、0 浏览器报错 |

启用仓库 [CI 的 Chrome 测试环境](../../.github/workflows/ci.yml)并让 Vite 监听 5527，`npm run check && npm test && npm run build` 通过，848 项测试、0 跳过。两个新插件均通过 `check-plugin`。构建后运行 `node tools/companion-check.mjs` 可复验，附加 `--deliver` 会更新本地 HTML 和本文截图。仅在功能分支交付，未发布 Pages。
