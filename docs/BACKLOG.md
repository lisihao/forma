# Forma 后续计划（S0–S9 Backlog）

> 本清单遵循项目基本铁则：**原型 Demo 定位，优先把能力做酷、吸引开发者共建，避免过度开发与过度工程。** 每一项在立项时再确定最小验证标准。

## Backlog #1 · S8 Forma 资产商城（Asset Hub）—【下一棒启动】

建立开放、免费、AI 友好的空间资产商城，让用户“缺什么搜什么一键放进世界”，让专业 3D 开发者快速贡献高质量免费资产，并让 AI 在生成 `World IR` 时优先查库复用。

- **核心架构（`AssetStoreProvider` 协议）**：抽象极简 `search` / `resolve` / `fetch` / 可选 `publish` 接口（类似 `npm registry` 切换机制）：
  - **默认资产源**：GitHub 仓库静态资产目录（随 GitHub Pages 免费分发）+ 用户本地注册库（`~/.forma/assets/` 或浏览器本地库）；
  - **无缝切换未来独立专业商城**：`World IR` 与空间文件只保存稳定逻辑 URI（如 `asset://forma/brass-moka@1`、`asset://local/...`），不绑死底层 URL；未来切换独立专业商城（CDN、鉴权、创作者分成）只需改源配置或挂载新 Store 插件，应用、World IR 与编译器零改动。
- **资产类型**：`object`（3D 交互物件）、`world`（空间皮肤）、`actor`（角色/VRM/转盘角色）、`material`（材质配方，预留 `matsynth` / `ktx2` / `s6k` 格式扩展口）。
- **直接吸收 3 套已验证范式**（借鉴 `sleepy-character-lab` 与 `figurecue-open-library`）：
  1. **纯目录 + `catalog.json` AI 友好型语义标签**：中英文描述、风格/用途/视角标签、物理尺寸、`ATTRIBUTION` 免费许可与逻辑 URI，零重型后端，人能逛、AI Agent 读一份索引就能精准选材；
  2. **本地优先 + 跨应用复用 + 部件化自由组合**：用户在 A 应用里用 AI 造出的物件/材质一键注册进本地库，在 B 应用或 `World IR` 里直接二次组装；
  3. **零安装单文件离线分享传播**：选完资产放入世界，走现有 `Workspace` 事务可撤销，并可直接导出单文件离线 HTML 分享。
- **AI 查库闭环**：`World IR` 扩展 `kind: "asset"`，AI 优先从商城挂载高质量现成资产，查不到再走原生 `Sculta` 现造并支持一键入库反哺。

## Backlog #2 · S4 × S8 `IanCadle/synth-6k`（MIT）与高写实 PBR 材质包体系

参考仓库：[`IanCadle/synth-6k`](https://github.com/IanCadle/synth-6k)（MIT 许可，零运行时 ML 依赖）

1. **立即可用 · 34 套 CC0-1.0 4K 真实扫描 PBR 材质清单（WebGL2 / 手机全兼容）**
   - 来源：`datasets/pbr-bench/manifest.json`（Poly Haven / AmbientCG 公开直链 + SHA-256 校验，CC0-1.0）。
   - 室内/建筑精选：`herringbone_wood`、`oak_planks`、`pier_wood`、`veined_marble`、`ornate_mosaic`、`terracotta_tiles`、`clay_roof_tiles`、`damaged_plaster`、`red_brick`、`brown_leather`、`denim_fabric`、`tartan_plaid`、`brushed_steel`、`coarse_rust`。
   - 自然/特效精选：`moss_rock`、`cobblestone`、`basalt_rock`、`sand_wet`、`reef_coral`、`molten_lava`（HDR 自发光）。
   - 落地方式：在 S8 资产商城首批挑 10–15 套压成 KTX2 上架为官方免费精选材质包，0 WebGPU 门槛、手机与 WebGL2 均 60fps 流畅运行。
2. **立即可用 · `antiRepeat`（4×4 去重复平铺 Shader）**
   - 在现有 WebGL2 材质管线中加入轻量随机采样去平铺重复，消除大面积桌面、地板、墙面的瓷砖重复感。
3. **WebGPU 进阶 · `.s6k` 神经材质插件（用户上传 + 开发者训练）**
   - 复用 MIT 仓库 50+ 现成 `.s6k` 预设（`classic` 34×5.2 KB / `blueprint` 11×74–150 KB / `ntc` 11 套）；
   - 支持**用户在资产商城上传与复用 `.s6k` 超小体积 12 通道神经材质资产**，以及**开发者用 `synth-6k` 训练新神经材质**并按规范上架商城；
   - 前置说明：依赖 WebGPU，上游当前仅在 Windows + RTX 3060 实测，Apple Silicon / 手机端尚未验证。

## Backlog #3 · S4 × S8 高颜值角色工坊封装（替代偏僵硬的默认 3D 角色）

参考仓库：[`sleepy-zone/sleepy-character-lab`](https://github.com/sleepy-zone/sleepy-character-lab)、[`pbvcity/figurecue-open-library`](https://github.com/pbvcity/figurecue-open-library)（CC BY 4.0）

- **目标**：把高颜值角色创作资产封装进 Forma 的 S0 `ActorExtension` 与 S8 资产商城 `actor` 分类，大幅提升画面第一眼美感。
- **两条落地路径**：
  1. **2.5D / 360° 多视角转盘角色插件（`actor-turntable`）**：封装 `sleepy-character-lab` 产出的高颜值角色卡、多角度 360° 序列图与表情/姿势图集（辅以 `figurecue` 姿势标签），在 3D 空间内自带地面接触阴影、随环视镜头自动切换对应角度画面、点击/业务触发切表情姿势，**仅 1 Draw Call、手机高帧率、高颜值**；
  2. **真 3D 升级口**：利用角色工坊的标准正/侧/背三视图外接开源多视图 3D 人物重建，或引入高质量免费 VRM 角色上架 S8 资产商城一键替换。

## Backlog #4 · S9 `ThreeRT`（MIT）原生 App 发布目标 + Three.js r188 Meshlet & 硬件 Ray Queries

参考仓库：[`meshy-dev/ThreeRT`](https://github.com/meshy-dev/ThreeRT)（MIT 许可）

- **定位**：Forma 的 **Native 原生发布出口（`forma build --target native`）**，与浏览器 WebGL2 零安装传播出口互补，共享同一份 `World IR`、Three.js 场景图与 DOM 叠加层。
- **核心能力**：
  1. **9.9 MB 原生跨端 App**（比 Electron 小约 45×）：一键打包 macOS / Windows / iOS / Android 原生应用，支持透明桌面挂件与被遮挡时 0% CPU 的动态壁纸；
  2. **Three.js r188 Meshlet 几何裁剪**（该部分在支持 WebGPU 的 Chrome 中也可独立启用）：GPU 按当前帧视野剔除几何微簇；
  3. **硬件光线查询（Ray Queries）**：在 Apple Silicon (M3/M4) / RTX 等光追硬件上实时计算软阴影、AO、漫反射反弹光与真实反射，**逐步摆脱对 Blender 离线烘焙的依赖**，让 AI 现生成的任意世界原生即电影画质；浏览器或无光追设备自动降级普通 WebGPU / WebGL2。

## Backlog #5 · S3 × S8 `Sculta + Physika` 编译期物理动效造物管线

参考仓库：[`voyager-so/physika`](https://github.com/voyager-so/physika)（核心引擎 MIT / Apache-2.0；以 `forma.capabilities.json` 外部按需工具 `uvx physika` 调用，0 字节入库与入播放器）

- **核心链路**：`Sculta --strict` 编译 100% 水密多部件 `.glb` → 无头 `Physika`（免 Blender）执行刚体碰撞 / 倒塌 / 破碎烘焙 → 直接导出带刚体动画轨迹的 `.glb` → Forma 运行期套 Matsynth PBR，由业务规则触发正放/倒放，**手机端 60fps 零物理算力消耗**。
- **聚焦范围**：首期仅覆盖直出刚体/破碎动画 `.glb`，服务 AI 动效造物与 S8 资产商城动态资产（暂不碰布料 `.vat` 与液体/烟火 VDB）。

## Backlog #6 · S5 宏观开放世界（`scale: 'world'`）

借鉴 [mote 的密度场、3DGS 与 WebGPU 思路](mote.md)，以世界插件 `scale: 'world'` 验证宏观开放世界（亦可先落地极轻量 WebGL2 山海/园区宏观沙盘插件，实现远景鸟瞰飞入桌面交互），并将自由走动与人物互动合入主舞台。Forma 继续持有对象身份、业务状态与事务语义。

## Backlog #7 · S6 / S7 全能力 90 秒王炸实录与实体手机实测

重录约 90 秒高清标杆成片，串联：实拍镜头 → 表格/截图赋形 → 一键换世 → 高颜值角色 / VRM → Matsynth 88 KB 微距 → Sculta 热造物 → AI 持续雕琢 → World IR 多物体一句话建世界 → 资产商城，并补齐实体 iOS Safari 与 Android Chrome 实测。

## Backlog #8 · S0 × S3（远期可选外部编译器）`rysana-os/ftlc`（MIT）

参考仓库：[`rysana-os/ftlc`](https://github.com/rysana-os/ftlc)（MIT + Runtime Exception，零依赖单二进制）

- **未来场景**：当 Forma 需要支持「AI 现场写 C/C++ 高性能算子（流体/粒子/音频合成/专用几何内核）→ 几十毫秒冷编译为 `.wasm` 沙箱（带 JSON 结构化诊断供 AI 自修复）→ 浏览器热运行」时，作为外部按需编译器接入，替代笨重的 Emscripten/LLVM。
