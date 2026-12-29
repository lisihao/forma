# 检索并装入 NVIDIA SimReady 物件

[公开数据集](https://huggingface.co/datasets/nvidia/simready-assets)列出 3,285 个 OpenUSD 资产，总计约 506 GB。Forma 随应用提供[目录索引](../../public/assets/hub/simready-index.json)，不内置 NVIDIA 模型、贴图或转换后的几何。搜索、复制 URI 和复制命令都不需要连接 Hugging Face。

## 找到想要的模型

在项目根目录运行 `npm ci` 和 `npm run dev`，打开启动地址下的 `/habitat.html#assets`。也可以从世界右上角打开**资产库**。

1. 将来源从「全部」切换为「NVIDIA SimReady」。列表每页最多 24 项，右上角显示当前范围和总数。切回「Forma 公共库」或「我的本地库」可使用原有的装入和改装功能。
2. 选择「厨房用品」，输入 `kettle` 可找到 27 项。改搜「电水壶」会定位到 `asset://nvidia-simready/appliance_kettle_electric_a01@1`。也可以搜多个词，如 `coffee cup`。
3. 点**联网预览**只读取该项的打包清单、根文件清单和一张预览图。点**在 Hugging Face 查看**打开原始目录。预览失败时仍可复制 URI 或拉取命令。

![Chrome 实拍，切换到 NVIDIA SimReady，在 3,285 条记录中选中眼镜并联网预览](simready-assets/browse.webp)

![Chrome 实拍，限定厨房用品，通过 kettle 找到 27 个候选，右侧显示电水壶的真实缩略图、许可和拉取命令](simready-assets/search.webp)

图中的预览来自 [NVIDIA SimReady Assets](https://huggingface.co/datasets/nvidia/simready-assets)，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 署名。截图仅缩放显示原始预览并编码为 WebP。两项预览都位于 `.thumbs/256x256/`，实际 PNG 均为 1024 × 1024。文件名保留 USD 扩展名，例如 `sm_appliance_kettle_electric_a01_01.usda.png`。

## 按需下载一个包

使用项目支持的 Node.js（至少 22.14）并安装项目依赖。以下命令无需先构建网页。前两条只检索本地目录，第三条会联网下载马克杯。单个资产大小差异很大，下载前可在来源页核对文件大小。电水壶目录的文件大小合计约 1.06 GB。

```sh
node tools/habitat.mjs assets search 电水壶 --source=nvidia-simready
node tools/habitat.mjs assets search "coffee cup"
node tools/habitat.mjs assets fetch asset://nvidia-simready/dishware_mug_a01@1
```

默认检索 Forma 公共库和 SimReady，返回命中总数和前 20 项。本机 CLI 不读取浏览器私有库。单独运行 `node tools/simready-fetch.mjs dishware_mug_a01` 与第三条命令使用同一个下载器。只接受索引中存在的 slug 或带 `@1` 的完整 URI。

每个包保存在 Git 已忽略的 `.local/simready-cache/<slug>/`。再次拉取同一项时优先使用本地缓存，按已保存的 HF 清单、打包元数据和 BOM 重新校验，不发网络请求。缓存一致只表示与下载时的清单相符，不能证明上游没有更新。内容不匹配会报错，不覆盖原包。

| 文件 | 用途 |
| --- | --- |
| `package/` | 原目录，包括根 USD、payload、纹理和 `.metadata/LICENSE.txt` |
| `manifest.json` | 该目录的 HF 文件大小和哈希 |
| `asset.json` | 符合 `forma.asset.v1` 的外部资产描述，含来源、许可、署名和根文件信息 |
| `metadata.json` | 包标识、校验计数、USD 尺寸和轴、物理与语义字段、转换结果 |
| `model.glb` | 仅在转换成功或已有可读 GLB 时存在 |

下载器逐文件核对 Git blob 或 LFS SHA-256，再校验打包清单列出的元数据和 BOM 中各文件的 SHA-256、大小及根路径。未重新计算 NVIDIA 自定义的 `content_hash` 与 `package_hash`。根层为二进制时尝试使用 `usdcat` 读取文本。没有该工具时会标明缺失。物理和语义摘录保留来源层，额外读取每个不超过 4 MB 的文本 payload，每层每类最多 100 行。该步骤没有运行仿真或验证物理精度。

### 转换和使用范围

下载器先查找 Blender（可通过 `BLENDER_BIN` 指定可执行文件），再查找 PATH 中的 [usd2gltf](https://github.com/mikelyndon/usd2gltf)。如果用 Python 虚拟环境安装了后者，先激活该环境。脚本只转换清单中的第一个根文件。

- `unavailable` 表示没有找到转换器。输出含可直接执行的 Blender 命令。安装转换器后也可重新运行原拉取命令。
- `failed` 表示已尝试转换但失败。CLI 保留诊断并以非零状态退出。这两种情况都保留完整的已校验 USD 包。
- `converted` 或 `cached` 表示已生成或复用 GLB。检查涵盖 GLB 2.0 文件头、网格顶点、外部文件引用和 SHA-256。转换保留可视几何，材质、碰撞体、关节和仿真行为的保真度需另行验证。

[usd2gltf 适配器](../../tools/simready-usd2gltf.py)在 OpenUSD 会话层展开嵌套实例，跳过没有渲染表面的纯物理材质，将源坐标换算为米和 Y 向上。原始 USD 不改写，物理数据仍可在包里读取。直接把这两个原包传给 usd2gltf 0.3.5 会在解析纯物理材质时失败。

### 从意图到渲染，统一描述能做什么

`forma.asset.v1` 是公共库、本地库和 SimReady 共用的描述格式。`entry` 携带 URI、双语名称、标签、尺寸（已知时）、许可、署名和能力。SimReady 的 `entry.simready` 补充原始 ID、分类、来源页、下载基址以及解析后的根 USD 路径。OpenUSD 是原始模型的场景描述，GLB 是供渲染器读取的转换产物。两者都不需要进提示词。

[World Compiler](../../tools/world-compiler.ts) 仅把分类和数量摘要附到规划提示词中。Q4C-2B 的 17 类摘要为 488 个字符。工具可调用 `searchSimready(query, { category, offset, limit })` 按需读取候选，每次最多 50 项。模型调用不会自动下载这些资产。

例如用户要「一只钢制马克杯」，可以先检索「马克杯」，在已下载包的语义层核对 `steel`。只凭目录名称无法确认材质。现有 World IR 的 `kind: "asset"` 通过 URI 复用已有控件，`kind: "sculta"` 可描述新造物。[装配器](../../src/world-ir/compiler.ts)在渲染前通过 [assetLoader](../../src/assets-hub/objects.ts) 按 URI 去重和装载可实例化资产。

## 把马克杯放进书房

1. 在仓库根目录执行 `node tools/habitat.mjs assets fetch asset://nvidia-simready/dishware_mug_a01@1`。确认 `conversion.status` 是 `converted` 或 `cached`。如只有 USD，按上面的转换说明安装转换器，再运行同一命令。
2. 运行 `npm run dev`，在本机打开 `/habitat.html#co-built-home`。在「资产库」选「NVIDIA SimReady」，搜索 `dishware_mug_a01`，点「从本机装入」。浏览和装入不会向 Hugging Face 拉取模型。没有本地副本时，详情给出该项的完整拉取命令。
3. 红色马克杯出现在原有绿茶杯旁。点杯身或署名区的「检视」近看，点「全景」返回。撤销移除物件和署名，重做会一起恢复。刷新后从本机存档和浏览器资产库恢复。
4. 点「导出」下载 HTML。换一个断网的 Chrome 上下文打开，仍能检视和改尺寸。点「改造世界」修改 `size` 后，选择「重编译并应用」，再导出即可分享修改后的版本。

[![在资产库按 slug 选择已下载的马克杯，查看本机装入入口](simready-assets/mug-picker.webp)](simready-assets/mug-picker.webp)

| 书房内装入的红色马克杯 | 断网重开后点击杯身检视 |
| --- | --- |
| [![红杯在绿茶杯旁，左下方显示署名](simready-assets/mug-mounted.webp)](simready-assets/mug-mounted.webp) | [![离线包中近看杯沿与把手](simready-assets/mug-offline-inspect.webp)](simready-assets/mug-offline-inspect.webp) |

[查看 390 × 844 触控模拟下的署名和检视控件](simready-assets/mug-mobile.webp)。图中红杯来自 [dishware_mug_a01](https://huggingface.co/datasets/nvidia/simready-assets/tree/main/dishware_mug_a01)，**NVIDIA SimReady Assets (CC BY 4.0)**。由 OpenUSD 转为 GLB，使用书房灯光渲染，截图编码为 WebP。

### World IR 和运行时

也可以在 `objects` 中添加下面这条声明，坐标相对桌面中心，单位为米。

```json
{
  "kind": "asset",
  "id": "red_mug",
  "asset": "asset://nvidia-simready/dishware_mug_a01@1",
  "position": [0.79, -0.15],
  "size": [0.11444472, 0.07999943, 0.0901998]
}
```

- [本地路由](../../tools/simready-local.mjs)只在 Vite 开发服务上开放同源环回 `GET /api/simready/<slug>/model.glb`。只接受索引里的小写 slug，检查规范目录、符号链接、来源、许可与转换回执，复核模型长度、网格数和 SHA-256。没有任意路径或下载代理。静态站没有这条路由。Node 的世界编译器和 `habitat.mjs pack` 直接读取同一份已验证缓存。
- [加载器](../../src/assets-hub/simready-glb.ts)从 IndexedDB 或本机路由取模型，核验后在浏览器保存副本。每次装配按 URI 去重，Workspace 保存来源、摘要、字节数和摆放参数。GLB 必须自包含，单件上限 256 MiB，JSON 块上限 4 MiB，访问器元素合计不超过 1,000,000。未验证目录中所有模型都能转换或适配这些限制。
- [S0 控件](../../src/assets-hub/simready-widget.ts)保留 GLB 节点变换，用变换后的顶点包围盒确定底部中心。按 `size` 的 X、Y、Z 分别缩放，Y 向上。省略时优先采用包中尺寸，再回退到 GLB 自身尺度。支持投影、接影和射线点选。这里装配静态可视几何，未移植 OpenUSD 的碰撞体、刚体、关节或仿真。

## 离线和来源

- `file://` 和带 `#portable` 的播放器内联索引，关闭联网预览。导出只附带当前声明引用的 GLB，每个来源和摘要组合在 `forma-world-resources` 中只有一份。离线重新打开时按摘要核验，缺失或损坏会报错，不向开发服务器或 Hugging Face 回退。原始 USD、整库缓存、转换命令、本机路径和远程预览图均不随作品导出。署名区保留可手动打开的来源与许可链接。
- 用 `node tools/sync-simready-index.mjs` 更新索引。脚本只跟随[公开根目录](https://huggingface.co/api/datasets/nvidia/simready-assets/tree/main)的同路径分页链接，跳过文件、拒绝重复 URI，并按区分大小写的目录名排序。URI 用小写 slug，实际 HF 地址保留原始大小写。`@1` 是 Forma 目录标识版本，远端文件仍从 `main` 解析。
- 17 个分类和中文关键词由 Forma 按目录名及词典推断，未经逐项人工翻译。包内原始语义单独保存。例如马克杯的目录名是 `dishware_mug_a01`，上游语义标签写的是 `bowl`。
- 署名为 **NVIDIA SimReady Assets (CC BY 4.0)**。再分发时保留来源和[许可链接](https://creativecommons.org/licenses/by/4.0/)，注明转换或编辑。另见 [NOTICES](../../public/NOTICES.txt)。

## Q4C-2B 运行时实测

2026-12-29，macOS arm64，Chrome 159.0.8154.113。指定 CLI 重新下载马克杯（`reused: false`），36 个文件共 4,823,060 B，通过 30 项 BOM 校验。用 usd2gltf 0.3.5、usd-core 26.11、NumPy 1.26.4 转换出 3,000,928 B 的 GLB，SHA-256 为 `39988ac3c013e49799a384433610d4f8cc1ec484a08a64cd1f0d3035d0ac75c9`。书房中实装 11,876 个三角形，底部中心位于 `[3.99, 0.82, 2.47]` 米。

| Chrome 实测 | 结果 |
| --- | --- |
| 真实装入、重做、刷新、导出 | 本机 GLB 路由合计 1 次，之后复用 IndexedDB，外部请求 0 次 |
| 预热空房 → 装入 → 撤销 | 纹理 27 → 30 → 27，缓冲区 535 → 539 → 535，VAO 337 → 339 → 337，程序 31 → 32 → 31。其余 6 类不变 |
| 检视时静止窗口 | 装入后 1,103.0 ms，断网重开后 1,102.3 ms，均为 0 rAF 请求、0 GL 绘制、0 新帧 |
| 作者导出 → 断网编辑 → 再导出 | 界面预估与下载均为 22,586,259 B → 将尺寸改为 `[0.16, 0.13, 0.12]` 米并撤销、重做 → 22,585,825 B |
| 两个独立的 `file://` 接收者 | 各自 0 HTTP、0 控制台或页面报错，模型字节与原始 GLB 的 SHA-256 相同 |
| 断网尝试装入未缓存的眼镜 | 显示完整的 `node tools/habitat.mjs assets fetch asset://nvidia-simready/accessory_eyeglasses_a01@1`，世界版本号不变，0 HTTP |

首次编辑会让空房间额外创建阴影 VAO，因此先在未装杯的书房切换到暮色再切回白天，再按同机位、同时段比较 10 类句柄。测量不代表显存占用。真实下载只验证了这只马克杯，合成夹具使用蓝色长方体。没有付费推理或真实 LLM 调用。

另用两个断网作品在 Apple M4、ANGLE Metal 上做同机位拖动对照。均为白天全景、赛璐璐、1440 × 748 画布、DPR 1。各先预热一次，再沿同一轨迹分轮计时。下表为一次配对取样，CPU、GPU 各 83 帧，帧间隔 82 个。结果受机器当时负载影响，不能推断每个模型的固定开销。

| 离线作品 | 场景绘制 / 三角形 | CPU 回调 p50 / p95 | GPU 绘制 p50 / p95 | 帧间隔 p50 / p95 |
| --- | ---: | ---: | ---: | ---: |
| 空挂钩 | 143 / 594,883 | 0.800 / 0.900 ms | 4.495 / 7.442 ms | 16.666 / 16.666 ms |
| 同一书房装入红杯 | 144 / 606,759 | 1.300 / 2.800 ms | 5.340 / 8.539 ms | 16.666 / 16.666 ms |

两份 HTML 的摘要、离线请求和计时查询见本机验收包的 `paired-drag.json`。此组取样与[共建家默认场景](co-built-home.md)的静态站验收分开。

复验时保留 Vite 服务，在另一终端运行以下命令，端口按本机启动地址调整。第二条需要先拉取并转换马克杯。

```sh
FORMA_URL=http://127.0.0.1:5173 node tools/simready-home-check.mjs
FORMA_URL=http://127.0.0.1:5173 node tools/simready-home-check.mjs --real
```

[运行时测试](../../tests/simready-runtime.test.ts)用[程序生成的 828 B GLB](../../tests/simready-fixture.ts)，覆盖外部引用拒绝、校验、去重、坐标、点选、离线重编译和过期回调释放。[本地路由测试](../../tests/simready-local.test.ts)使用临时目录。CI 和带 Chrome 的 `npm test` 用合成响应验证真实浏览器控件、撤销重做、IndexedDB 和断网文件重开，均无需 NVIDIA 下载。完整本机证据分别在 `deliverables/Habitat-Q4C2B-Polish/synthetic/` 与 `simready/`，其中 `measurements.json` 记录逐步读数。

## S8 索引与转换阶段的实测

2026-12-28，macOS arm64，Node.js 24.13.0，Google Chrome 159。根目录共 4 页，3,285 个资产目录加 2 个仓库文件。索引为 111,755 字节，gzip 级别 9 后为 19,051 字节。重新同步得到相同 SHA-256。逐页读取生产索引的 137 页，结果与全部 3,285 个 URI 一致。在已加载的 `dist/composer.mjs` 上首次调用 `simreadyStore().search('电水壶')` 用时 11.624 ms，随后 8 次不同中英文查询各用 0.117–0.335 ms，一次 URI 解析用时 0.064 ms。此处计时不含进程启动、页面渲染、网络或推理。

| 实际下载的单包 | 文件数 | 文件大小合计 | BOM 条目 | 根层原始尺寸 XYZ（米，Z 向上） | 刚体数 |
| --- | ---: | ---: | ---: | --- | ---: |
| [眼镜](https://huggingface.co/datasets/nvidia/simready-assets/tree/main/accessory_eyeglasses_a01) | 42 | 163,480,731 B | 36 | 0.14458 × 0.17432 × 0.05692 | 4 |
| [马克杯](https://huggingface.co/datasets/nvidia/simready-assets/tree/main/dishware_mug_a01) | 36 | 4,823,060 B | 30 | 0.11444 × 0.09020 × 0.08000 | 1 |

眼镜的二进制 `.usd` 经本机 `usdcat` 读取，马克杯直接读取 `.usda`。两者 `metersPerUnit` 均为 1。描述文件的 `size` 按 Forma 的 Y 向上坐标系排列，原始值保存在 `metadata.json`。

本机最初没有 Blender 或 usd2gltf，两个包都验证了无转换器时的保留路径。随后在工作树的隔离环境使用 usd2gltf 0.3.5、usd-core 26.11 和 NumPy 1.26.4 完成转换。用独立的 Three.js 检查页在真实 Chrome 中加载两个 GLB，结果如下。

| 对象 | GLB 字节 | 网格 | 三角形 | 嵌入贴图 |
| --- | ---: | ---: | ---: | ---: |
| 眼镜 | 85,818,992 | 4 | 42,168 | 6 |
| 马克杯 | 3,000,928 | 1 | 11,876 | 3 |

两者的世界包围盒与换轴后的尺寸差均小于 0.001 mm。9 张嵌入贴图的字节哈希均匹配原包。眼镜镜片在检查页中偏青，与 NVIDIA 预览的外观有差异。这里验证了独立渲染，未验证 Blender 分支或物理仿真。再次读取两个已缓存包，拦截到的网络调用为 0。

执行 `npm run build` 后运行 `node tools/simready-check.mjs` 可在本机 Chrome 上复核静态站点和断网单文件。加 `--online` 会额外读取图中两项的真实元数据和预览图。截图保存在 `.local/simready-check/`。本次导出后用 `file://` 打开，进入资产库、翻页、筛选和搜索共 0 次 HTTP 请求。通过本机 HTTP 打开同一个 portable 文件时，除初始 HTML 外也没有子请求。延迟错误响应测试中，切换物件会取消上一项的两个元数据请求。提示词测试使用本机回环夹具，未请求真实模型。
