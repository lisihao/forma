# Forma 后续计划（S0–S9 分级队列与远期 Backlog）

> 本清单遵循项目基本铁则：**原型 Demo 定位，优先把能力做酷、吸引开发者共建，避免过度开发与过度工程。** 每一项在立项时再确定最小验证标准。

---

## 一、近期可直接开工队列（零硬前置、纯 WebGL2/全端兼容、Demo 吸睛度最高）

### 队列 #1 · S8 Forma 活体资产商城（Asset Hub）+ S2/S7 关键收口—【下一棒启动】

建立开放、免费、AI 友好的空间资产商城，让用户“缺什么搜什么一键放进世界”，让专业 3D 开发者快速贡献高质量免费资产，并让 AI 在生成 `World IR` 时优先查库复用。

- **核心架构（`AssetStoreProvider` 协议）**：抽象极简 `search` / `resolve` / `fetch` / 可选 `publish` 接口（类似 `npm registry` 切换机制）：
  - **默认资产源**：GitHub 仓库静态资产目录（随 GitHub Pages 免费分发）+ 用户本地注册库（`~/.forma/assets/` 或浏览器本地库）；
  - **无缝切换未来独立专业商城**：`World IR` 与空间文件只保存稳定逻辑 URI（如 `asset://forma/brass-moka@1`、`asset://local/...`），不绑死底层 URL；未来切换独立专业商城（CDN、鉴权、创作者分成）只需改源配置或挂载新 Store 插件，应用、World IR 与编译器零改动。
- **从静态模型升维为「可跨世界复用的活体物件」**：每件资产除外观/材质外，还可声明参数、可读数据口、可执行动作与规则模板（同一盏灯/钟可跨书房专注计时、咖啡馆订单提醒、监控台异常告警复用）；并顺手放开 `World IR` 规则指标引用 ECS 实体状态（如 `cup5_level >= 1` 触发灯塔/环境法则），同时借助逻辑 URI 外部化几何让蓝图回归几十行清爽可读。
- **资产类型**：`object`（3D 交互物件）、`world`（空间皮肤）、`actor`（角色/VRM/转盘角色）、`material`（材质配方，预留 `matsynth` / `ktx2` / `s6k` 格式扩展口）。
- **直接吸收 3 套已验证范式**（借鉴 `sleepy-character-lab` 与 `figurecue-open-library`）：
  1. **纯目录 + `catalog.json` AI 友好型语义标签**：中英文描述、风格/用途/视角标签、物理尺寸、`ATTRIBUTION` 免费许可与逻辑 URI，零重型后端，人能逛、AI Agent 读一份索引就能精准选材；
  2. **本地优先 + 跨应用复用 + 部件化自由组合**：用户在 A 应用里用 AI 造出的物件/材质一键注册进本地库，在 B 应用或 `World IR` 里直接二次组装；
  3. **零安装单文件离线分享传播**：选完资产放入世界，走现有 `Workspace` 事务可撤销，并可直接导出单文件离线 HTML 分享。
- **联邦真实城市世界源（`OpenCities`）**：将 [`william-wei-zhu/opencities`](https://github.com/william-wei-zhu/opencities)（代码 MIT / 地图数据 ODbL，每座真实城市 ≤ 10 MB、手机 2 秒打开、免 Key，自带 `places/index.json` 与只读 MCP）作为 `AssetStoreProvider` 外部免费 `world` 联邦源，按需加载东京/纽约/巴黎等真实城市底图并叠加 Forma 业务与 Micro-ECS 交互（保留角落 ODbL 署名）。
- **AI 查库闭环**：`World IR` 扩展 `kind: "asset"`，AI 优先从商城挂载高质量现成资产，查不到再走原生 `Sculta` 现造并支持一键入库反哺。
- **顺手完成 S7 社区转化 3 件小事**：刷新线上试玩站“把账单搬上书桌”旧标题、离线导出 HTML 内嵌 `World IR` 源码供接收者二次改造、上线 **`public/llms.txt`**（借鉴 True Scale Earth，面向非排除主体的 Codex / Gemini / DeepSeek / Qwen 等 Agent，一键带开发者认领 10 分钟共建 PR）。

### 队列 #2 · S4 × S8 高颜值角色工坊封装（替代偏僵硬的默认 3D 角色）

参考仓库：[`sleepy-zone/sleepy-character-lab`](https://github.com/sleepy-zone/sleepy-character-lab)、[`pbvcity/figurecue-open-library`](https://github.com/pbvcity/figurecue-open-library)（CC BY 4.0）

- **目标**：把高颜值角色创作资产封装进 Forma 的 S0 `ActorExtension` 与 S8 资产商城 `actor` 分类，大幅提升画面第一眼美感。
- **两条落地路径**：
  1. **2.5D / 360° 多视角转盘角色插件（`actor-turntable`）**：封装 `sleepy-character-lab` 产出的高颜值角色卡、多角度 360° 序列图与表情/姿势图集（辅以 `figurecue` 姿势标签），在 3D 空间内自带地面接触阴影、随环视镜头自动切换对应角度画面、点击/业务触发切表情姿势，**仅 1 Draw Call、手机高帧率、高颜值**；
  2. **真 3D 升级口**：利用角色工坊的标准正/侧/背三视图外接开源多视图 3D 人物重建，或引入高质量免费 VRM 角色上架 S8 资产商城一键替换。

### 队列 #3 · S4 × S8 CC0 4K 真实扫描 PBR 材质包（KTX2）+ WebGL2 `antiRepeat` 去重复平铺

参考清单：[`IanCadle/synth-6k`](https://github.com/IanCadle/synth-6k) 整理的 `datasets/pbr-bench/manifest.json`（34 套 Poly Haven / AmbientCG 公开直链 + SHA-256 校验，**CC0-1.0 许可**）

1. **立即可用 · CC0 精选官方免费材质包（WebGL2 / 手机全兼容）**：
   - 室内/建筑精选：`herringbone_wood`、`oak_planks`、`pier_wood`、`veined_marble`、`ornate_mosaic`、`terracotta_tiles`、`clay_roof_tiles`、`damaged_plaster`、`red_brick`、`brown_leather`、`denim_fabric`、`tartan_plaid`、`brushed_steel`、`coarse_rust`；
   - 自然/特效精选：`moss_rock`、`cobblestone`、`basalt_rock`、`sand_wet`、`reef_coral`、`molten_lava`（HDR 自发光）；
   - 首批挑 10–15 套压成 KTX2 上架 S8 资产商城，0 WebGPU 门槛、全平台 60fps。
2. **立即可用 · `antiRepeat`（4×4 去重复平铺 Shader）**：
   - 在现有 WebGL2 材质管线中加入轻量随机采样去平铺重复，消除大面积桌面、地板、墙面的瓷砖感。

### 队列 #4 · S7 × S6 终极 90 秒全能力王炸发布片（联合 `Cinetic 3.1`）+ 实体手机实测

- **核心对外传播定位**：「同样用 AI 代码造景 + 程序化自然元素，传统 Blender/UE5 流程只出一段死视频，Forma 产出的是可走进去漫游、倒水、改规则、10 MB 离线永生的活体 3D 应用。」
- 集齐「Micro-ECS 倒水 + 临海山谷俯冲 + S8 活体资产商城跨世界复用 + 高颜值角色 + CC0 材质 + AI 持续雕琢 + 离线单文件」后，引入 [`Leonxlnx/cinetic`](https://github.com/Leonxlnx/cinetic)（**Cinetic 3.1 · MIT**，`cinetic-studio`）由 Codex 导演制作 Apple / Linear 级 1080p60 踩点发布大片，并探索 **AI 自动挑出片机位（每机位 3–4s 运镜）+ 实拍画面↔线框网格滑块对比 + 音效/BGM 混音**；同时将 `cinetic-studio` 列为外部可选技能，方便社区开发者给自己的 Forma 应用一键生成宣传短视频。
- 补齐实体 iOS Safari 与 Android Chrome 真机实测。

---

## 二、远期与社区悬赏 Backlog（依赖未成熟或作为 v2 进阶方向）

### 远期 #1 · S3 × S8 `Sculta + Physika` 编译期物理动效造物管线
参考仓库：[`voyager-so/physika`](https://github.com/voyager-so/physika)（核心引擎 MIT / Apache-2.0；以 `forma.capabilities.json` 外部按需工具 `uvx physika` 调用，0 字节入库与入播放器）
- `Sculta --strict` 编译 100% 水密多部件 `.glb` → 无头 `Physika`（免 Blender）执行刚体碰撞 / 倒塌 / 破碎烘焙 → 直接导出带刚体动画轨迹的 `.glb` → Forma 运行期套 Matsynth PBR，由业务规则触发正放/倒放（手机 60fps 零物理算力）；首期仅聚焦直出刚体/破碎动画 `.glb`。

### 远期 #2 · S4 × S8 `IanCadle/synth-6k`（MIT）`.s6k` 神经材质 WebGPU 插件
- 复用 MIT 仓库 50+ 现成 `.s6k` 预设（`classic` 34×5.2 KB / `blueprint` 11×74–150 KB / `ntc` 11 套）；
- 支持**用户在资产商城上传与复用 `.s6k` 超小体积 12 通道神经材质资产**，以及**开发者用 `synth-6k` 训练新神经材质**并按规范上架商城；
- 前置边界：依赖 WebGPU，上游当前仅在 Windows + RTX 3060 实测，Apple Silicon / 手机尚未验证。

### 远期 #3 · S9 `ThreeRT`（MIT）原生 App 发布目标 + Three.js r188 Meshlet & 硬件 Ray Queries
参考仓库：[`meshy-dev/ThreeRT`](https://github.com/meshy-dev/ThreeRT)（MIT 许可）
- 作为 Forma 的 **Native 原生发布出口（`forma build --target native`）**，与浏览器 WebGL2 零安装出口共享同一份 `World IR`、Three.js 场景图与 DOM 叠加层：
  1. **9.9 MB 原生跨端 App**（比 Electron 小约 45×）：打包 macOS / Windows / iOS / Android 原生应用，支持透明桌面挂件与被遮挡 0% CPU 动态壁纸；
  2. **Three.js r188 Meshlet 几何裁剪**（该部分在支持 WebGPU 的 Chrome 中也可独立使用）；
  3. **硬件光线查询（Ray Queries）**：在 Apple Silicon (M3/M4) / RTX 等光追硬件上实时计算软阴影、AO、漫反射反弹光与真实反射，逐步摆脱对 Blender 离线烘焙的依赖；无光追设备自动降级普通 WebGPU / WebGL2。

### 远期 #4 · S5 宏观开放世界进阶（`mote` + 程序化实例化植被）
- [临海山谷原型](habitat/ecs-world.md)已用轻量 WebGL2 验证了鸟瞰入席、自由漫游和跨物件交互。后续在同一插件接口下探索 [mote 的密度场、3DGS 与 WebGPU 思路](mote.md)，并结合「大件走资产/Sculta、植被（树叶/草/花/竹林）全走代码程序化 + GPU Instancing」手法，几 KB 代码铺满山谷且仅占 1–2 Draw Calls。

### 远期 #5 · S4 × S7 × S9 `Enderfga/PixRenderer`（Apache-2.0）云端/本地 GPU 神经渲染出口
参考仓库：[`Enderfga/PixRenderer`](https://github.com/Enderfga/PixRenderer)（Apache-2.0，代码/权重/数据全开源，去 VAE 流式神经渲染）
- **算力与首帧接入**：Forma 本地生成框架与精确结构后，支持连接**云端 GPU（如 Google Colab GPU / 任意 24GB+ CUDA 节点）**或**开发者自有本地 GPU**运行 `PixRenderer`；电影风格首帧 / 高颜值角色首帧由 **Seedance 或 Google Gemini 文生图**按 `World IR` 意图自动生成。
- **两大用法**：
  1. **4K 电影级宣传成片 & 简模驱动高颜值角色生产**：精确结构视频（灰盒/深度/骨架/交互录屏）+ Seedance/Gemini 首帧 → 云端/本地 GPU 跑 `PixRenderer`（`--variant offline --upscale`）输出 4K 成片或无变形角色转盘/动作序列资产反哺 S8 商城；
  2. **可选 `Neural Lens` 神经流渲染皮肤**：把 `World IR + Micro-ECS + Workspace` 确定性结构流实时送往云端/本地 GPU 渲染为电影/手绘/写实风格像素流，同时保持底层交互、账本与业务状态 100% 确定性可控。

### 远期 #6 · S0 × S3 `rysana-os/ftlc`（MIT）AI 即时编译 C/C++ → WASM 高性能算子
参考仓库：[`rysana-os/ftlc`](https://github.com/rysana-os/ftlc)（MIT + Runtime Exception，零依赖单二进制）
- 当 Forma 需要支持「AI 现场写 C23/C++23 高性能算子（流体/粒子/音频合成/专用几何内核）→ 几十毫秒冷编译为 `.wasm` 沙箱（带 JSON 诊断供自修复）→ 浏览器热运行」时作为外部按需编译器接入，替代笨重慢速的 Emscripten/LLVM。
