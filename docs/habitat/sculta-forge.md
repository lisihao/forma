# 造物台 · 在桌上改一把摩卡壶

把 `knob_r` 从 8 改成 11，先看四视图，再确认替换。原来那把壶一直留在桌上，直到新几何通过检查。点一下壶，壶转 45°。撤销一次退回旧角度，再撤销一次取回上一版几何。全过程不用刷新页面。

[中英装配手册](../agent-setup.md) · [五项能力清单](../../forma.capabilities.json) · [两份 Sculta-Pipe](../../examples/sculta/) · [S0 接口和规则](../plugins.md#造物台--sculta-forge) · [浏览器原始记录](sculta/verified.json)

![壶钮半径改为 11 毫米后，夜间工坊里的黄铜壶身、木把和安全阀](sculta/forged-closeup.webp)

*生产构建中的 WebGL 画布。镜头推近后直接读取当前帧。页面控件、原生预览与手机画面见下文。四图均来自同一次验收，未另做离线渲染。*

## 先试成品，再写自己的物件

从带有清单的 Forma 源码目录开始，使用 Node.js 22.14+。新检出先执行 `npm ci`。运行 `npm run dev`，打开终端显示的本机地址下的 `/habitat.html#forge`，或在已有空间选择「透视台 → 造物」。静态页面、断网文件和未装 Sculta 的本机都能选两件成品、看源码、放大四视图、旋转、替换和撤销。

要现场编译，将[一行指令](../agent-setup.md)交给本机 AI，或按以下顺序执行。仅当未安装兼容版本、用户目录没有同名文件时执行安装命令。已在运行的页面重新打开造物抽屉即可探测新安装。

```sh
node tools/habitat.mjs capabilities --json
node tools/habitat.mjs install sculta
node tools/habitat.mjs capabilities
npm run dev
```

当抽屉标出「本机 0.5.1」，修改源码，停笔 180 ms 后自动编译。也可按 Ctrl / ⌘ + Enter。检查正面、右侧、俯视和轴测，再按「确认替换」。如果源码或预览失效，确认按钮会停用。展开「部件与材质」可看原始尺寸、装配接触和每个部件的材质。

![造物抽屉选中了 knob_r = 11，几何 lint 已通过，桌上还保留上一版，等待确认](sculta/sculta-pipe-live.webp)

**试一件没有收进示例库的东西。** 把下列四行粘到造物台，就能检查并放置一盏桌灯。测试也走了这条路径，四个网格都绑定了颜色、法线与粗糙度贴图，撤销后恢复原壶。

```text
granite_plinth = cyl(0.14,0.06,z0=0)
walnut_stem = cyl(0.028,0.18,z0=0.06)
brass_rim = cyl(0.105,0.02,z0=0.24)
porcelain_lamp = sphere(0.1,at=(0,0,0.36))
```

## 实测一次替换要多久

2026 年 12 月 26 日 16:53（Asia/Shanghai），[源码 871ad51](https://github.com/lisihao/forma/commit/871ad510df318d658525af28d7e258ed28496bcd)，macOS arm64，Apple M4，Node 24.13.0，Chrome 159.0.8154.113。使用 `tools/serve.mjs` 提供的生产构建、本机原生 Sculta 0.5.1 和已有的 Matsynth 材质。计时在同一页面连续进行，三个 GLB 摘要各不相同。

| 壶钮半径 | 严格导出 | 输入到可核对 | 确认到新画面 | 两段合计 |
| ---: | ---: | ---: | ---: | ---: |
| 10 mm | 13.1 ms | 264.0 ms | 74.9 ms | 338.9 ms |
| 12 mm | 12.5 ms | 279.3 ms | 72.6 ms | 352.0 ms |
| 11 mm | 20.7 ms | 281.9 ms | 54.9 ms | 336.8 ms |

**中位数 338.9 ms。** 严格导出是第一段的子项。第一段含 180 ms 等待、版本探测、导出、lint、四视图渲染、传输、校验和图片解码。第二段从发起确认到浏览器观测到新版次、不同的 GLB 摘要、全部材质就绪且画面已更新。合计按原始读数计算，排除了人工核对和截图时间。这个结果适用于本机小幅改壶、材质已预热的场景。首次安装、冷启动、换成全新材质或复杂布尔计算不受 0.5 秒保证。

## 两件示例如何验收

| 原创输入 | 脚本字节 | 具名水密部件 | 三角面 | 反向配对边 | GLB 字节 | 严格导出 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [黄铜摩卡壶](../../examples/sculta/espresso-pot.sculta) | 2,876 | 14 | 1,252 | 1,878 | [112,076](../../public/plugins/forge-sculta/espresso-pot.glb) | 14.673 ms |
| [江南小亭](../../examples/sculta/mini-pavilion.sculta) | 9,470 | 89 | 5,414 | 8,121 | [164,324](../../public/plugins/forge-sculta/mini-pavilion.glb) | 9.059 ms |

两件成品均通过 `--strict` 和 `visual` 几何 lint，近似布尔为 false，警告与诊断均为 0。壶有 15 对装配接触，亭有 124 对。水密按独立实体逐件检查。装配处保留接触和局部搭接，模型用途是陈列，未经压力容器或建筑制造验证。

- [摩卡壶回执](../../public/plugins/forge-sculta/espresso-pot.json)与[四视图](../../public/plugins/forge-sculta/espresso-pot.quad.png)记录毫米尺度下的壶身、阀、把手、铰链和壶盖。核对壶嘴方向与盖钮轮廓。
- [小亭回执](../../public/plugins/forge-sculta/mini-pavilion.json)与[四视图](../../public/plugins/forge-sculta/mini-pavilion.quad.png)记录米制柱廊、踏步、檐脊、灯与攒尖顶。核对入口朝向、台阶和屋脊。两张原生 PNG 都是 896 × 896。
- 无需安装建模器即可执行 `node tools/sculta-examples.mjs --check`。它比对输入、GLB 和 PNG 的 SHA-256，解析具名部件和三角面，按每个部件内精确相同的 XYZ 合并法线接缝处的顶点，检查每条边恰好正向、反向各出现一次。修改示例后用 `--write` 重新锻造并人工核对两张图。

![静态子路径中打开小亭的原生四视图，确认前工作区仍保留摩卡壶](sculta/quad-verify.webp)

## 框架负责什么

1. [本机服务](../../tools/sculta-forge.mjs)只在回环地址接受同源 JSON 编译请求，浏览器提交 `{source}`。每次使用独立临时目录，源码从标准输入进入原生 CLI。先用 `eval --strict --no-fs --scene` 检查水密、绕序、边界、退化、体积、有限坐标和布尔结果，再核对 GLB 的部件与三角面。随后运行 `lint` 与 `render --view quad`。非法函数、开放薄片、严重穿插与外部文件读取都被真实 CLI 或门禁拒绝。
2. [造物插件](../../plugins/forge-sculta/)核对四视图解码、摘要、单位、包围盒和具名几何。页面只允许采用当前草案。迟到的旧请求、撤销后返回的模型和已卸载的实例不能再发布结果。审批前不写 `Workspace`。编辑器只管理当前空间里首个同类实例，替换沿用 id、位置和角度。示例用 `forge_turn` 和 `forge_custom` 绑定规则，引用仍在时移走会被拒绝。
3. [材质映射](../../plugins/forge-sculta/finish.ts)按部件名选择 `bindFinish()`。拉丝黄铜基于 `brushed_steel` 调色，胡桃木基于 `oak` 调色，瓷釉和石基使用 `porcelain`、`granite`。为缺 UV 的面补投影，最长边等比缩放到桌面上的 0.50 米。替换先取得新材质，再释放旧资源。场景输入只有脚本和[桌面声明](../../examples/habitat/forged-desk.json)。
4. [会话事务](../../src/composer/habitat-session.ts)管理放置、转动、热替换、移走、撤销和重做。自创作品把原始脚本、GLB、PNG、诊断压缩进已确认的版本。分享前检查源码注释中是否含有私有信息。旧版本仍由原会话负责，新导出页可继续编辑成品。
5. [S0 归档验收](sculta/authoring.json)在独立副本中生成、装配并自检六类新插件。装配前后 273 个 `src/` 文件的摘要相同。此项检验的是扩展方无需修改核心。本次框架开发本身增加了可复用的控件编辑、取景与几何失效通知接口。

单次输入上限 64 KiB，最多 220 个部件和 500,000 个三角面。原生任务最长 15 秒，同一服务进程一次只编译一件。GLB 上限 16 MiB，PNG 上限 4 MiB。网页中自创作品经 gzip 和 Base64 编码后单项最多 1,500,000 个字符，复杂作品可能先碰到这个限制。POSIX 进程另有限制和内存采样。临时目录和 `--no-fs` 不能替代操作系统级隔离，勿将服务暴露给公网。

## 回放与 GPU

| 场景 | HTTP | 原生端点请求 | 模型请求 | 404 / 脚本或控制台错误 | 静置 rAF / 绘制 | 环视帧数 / 阴影更新 |
| --- | ---: | ---: | ---: | --- | --- | --- |
| 本机生产服务 | 100 | 5 | 0 | 0 / 0 | 0 / 0 | 10 / 0 |
| 静态 `/forma/` | 175 | 0 | 0 | 0 / 0 | 0 / 0 | 10 / 0 |
| 断网文件，桌面 | 0 | 0 | 0 | 0 / 0 | 0 / 0 | 10 / 0 |
| 断网文件，手机模拟 | 0 | 0 | 0 | 0 / 0 | 0 / 0 | 34 / 0 |

HTTP 为各自整条测试路径的计数，含页面资源和反复切换。原生端点 5 次是一次版本探测、一次台灯和三次改壶。每个场景静置约 1.1 秒，统计实际 `requestAnimationFrame`、WebGL 提交和引擎帧。环视通过拖动画布实测。造物与回放没有推理调用，运行态模型 token 为 0。开发会话的 AI 用量没有独立计量。

静态页执行 10 轮「换亭 → 移走 → 放壶 → 停用 → 启用」，其中首轮用于预热。下面为全场景活动句柄数。每列的 10 份记录完全相同。原生三次改壶也单独记录了句柄数。这里测量的是 WebGL 2 对象数量，未测驱动内部显存字节。

| 句柄 | 摩卡壶 | 小亭 | 移走 | 停用 |
| --- | ---: | ---: | ---: | ---: |
| Texture | 49 | 46 | 42 | 42 |
| Buffer | 264 | 489 | 218 | 218 |
| Framebuffer | 44 | 44 | 44 | 44 |
| Renderbuffer | 2 | 2 | 2 | 2 |
| VertexArray | 122 | 269 | 90 | 90 |
| Program | 30 | 29 | 27 | 27 |
| Shader | 0 | 0 | 0 | 0 |
| Sampler | 0 | 0 | 0 | 0 |
| Query | 0 | 0 | 0 | 0 |
| TransformFeedback | 0 | 0 | 0 | 0 |

<a href="sculta/phone-forged.webp"><img width="390" src="sculta/phone-forged.webp" alt="断网打开导出文件后换成小亭，石阶、木柱、灯笼和黛色檐瓦均使用程序材质"></a>

*Chrome 触屏模拟，390 × 844 CSS 像素，DPR 3。初始载入的是现场改过的壶，截图时已切换小亭，随后撤销恢复改过的壶。未使用实体手机。*

## 安装与分发边界

[Sculta 0.5.1 官方发布](https://github.com/wrong-nebula/sculta/releases/tag/v0.5.1)采用 GPL-3.0。清单固定五个平台的归档和校验文件。本次实际安装 macOS arm64 包到 `~/.forma/bin/sculta`。官方 `.sha256` 与归档都通过清单校验，包内 CLI 与安装文件逐字节相同。下载耗时受网络影响，不能保证首次装配在 10 秒内结束。其他平台的原生二进制未在本机执行。

| 文件 | SHA-256 |
| --- | --- |
| `sculta-macos-aarch64.tar.gz` | `2b716db7aa8a5c8d9ea62dedef3061edc72f3fa901c6db7712acef8a886c61db` |
| `sculta-macos-aarch64.sha256` | `db5294325b31faeca204c43708a5a0f985f2d54270fd405c9365443a432681bc` |
| 已安装 CLI | `9484e666d458ed818d4321fc40791a1c0df8aac7cd284b370ff2d98e394c341a` |
| 离线 HTML | `b80ab5b997032c282f2b8d7a61406cb9d2511fc39a1ca58f5f3c35415865f9f7` |

`.sculta` 是本项目编写的输入。外部 Sculta 只生成纯数据 GLB、PNG 和诊断。核对相对 `8b39713` 的新增文件、播放器资源清单、压缩脚本与成品摘要，仓库和 HTML 未携带 Sculta 源码、可执行文件、归档或 WASM。播放器继续使用既有 Basis 解码器及 [Matsynth](../../third_party/matsynth/) 的 88,577 字节 WASM 与 MPL-2.0 对应源码包。

交付文件 `deliverables/Habitat-Sculta/With-Forged-Object.html` 共 **9,782,087 字节**，保存的是 `knob_r = 11`。同一份已确认快照经浏览器导出和 CLI 打包完全一致。随附 `verified.json` 与 `SHA256SUMS`。按仓库约定，大文件留在本机 `deliverables/`，本页和[机器记录](sculta/verified.json)随分支提交。重新运行会记录新耗时，生成的文件摘要也会改变。

## 复现

```sh
npm run build
node tools/habitat.mjs check-plugin plugins/forge-sculta
node tools/sculta-examples.mjs --check
npm run test:habitat:sculta
npm run test:habitat:sculta -- --native
npm run test:habitat:sculta -- --deliver
```

前三项只需要仓库和依赖。浏览器验收需要 Chrome。默认运行静态子路径和断网回放，`--native` 加入真实本机编译和计时。`--deliver` 还需要 `cwebp`，验收通过后更新四张图、回执及本机交付目录。[Linux CI](../../.github/workflows/ci.yml) 不下载 Sculta，用进程替身覆盖超时、取消、缺失工具、近似布尔、无效产物等失败路径，并用 SwiftShader 运行缩短到四轮的静态与断网浏览器检查。

### 本轮回归记录

- `npm run check`、`npm run build`、`node tools/habitat.mjs check-plugin plugins/forge-sculta`、`npm run test:render` 与 `npm test` 通过。Chrome 可选项全开，TypeScript 752 项通过、0 跳过，Rust 渲染器 46 项通过。Matsynth 单独的 Rust 边界测试 1 项通过。[对应的 Linux CI](https://github.com/lisihao/forma/actions/runs/51924216154)同样跑完这些检查与无原生工具的浏览器回放。
- `npm run test:habitat`、`npm run test:habitat:audio`、`node tools/pages-check.mjs` 和 `node tools/habitat-author-check.mjs` 通过。`/forma/` 由本机静态服务器模拟，桌面与触屏路径均为 0 个 404。未将分支部署到线上 Pages。`npm run bake:habitat -- --check` 核对了四组既有烘焙输入与成品，本轮没有启动 Blender 重新烘焙。
- 在有四笔账目的「个人月账」中另做放置和转动，逐次撤销后工作区与放置前完全相同。独立 SDK 副本在没有项目依赖时仍能打包预制桌，输出与网页导出的内置版本一致。
- 检查 31 个内嵌资源与 `public/` 对应文件的摘要，解压播放器脚本和保存在工作区的自创作品，复核壶钮改动、14 个部件、GLB 摘要与 PNG。把安装的 CLI 及原始发行归档与 Git 跟踪文件和离线包比对，未命中原始字节或完整 Base64 内容。
