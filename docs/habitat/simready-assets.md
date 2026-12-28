# 在 Forma 资产库检索 NVIDIA SimReady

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

[World Compiler](../../tools/world-compiler.ts) 仅把分类和数量摘要附到规划提示词中。本次 17 类的摘要为 481 个字符。工具可调用 `searchSimready(query, { category, offset, limit })` 按需读取候选，每次最多 50 项。模型调用不会自动下载这些资产。

例如用户要「一只钢制马克杯」，可以先检索「马克杯」，在已下载包的语义层核对 `steel`。只凭目录名称无法确认材质。现有 World IR 的 `kind: "asset"` 通过 URI 复用已有控件，`kind: "sculta"` 可描述新造物。[装配器](../../src/world-ir/compiler.ts)在渲染前通过 [assetLoader](../../src/assets-hub/objects.ts) 按 URI 去重和装载可实例化资产。

SimReady 目前可查询、单独预取和转换。世界编译器尚不能直接把任意 GLB 装入场景，会给出拉取命令。若要自动装配，下一步是让编译结果列出已选 URI、所需格式和缺失资源，由预取步骤在渲染前先查已校验缓存，仅对获准联网的缺项下载，离线时报告缺项。候选命中本身不应触发下载。

## 离线和来源

- `file://` 或带 `#portable` 元素的播放器内联同一份索引。可翻页、搜索和复制命令，外部预览与跳转入口关闭。提供方在请求发出前拒绝 `fetch`。导出作品不携带外部模型或远程缩略图。
- 用 `node tools/sync-simready-index.mjs` 更新索引。脚本只跟随[公开根目录](https://huggingface.co/api/datasets/nvidia/simready-assets/tree/main)的同路径分页链接，跳过文件、拒绝重复 URI，并按区分大小写的目录名排序。URI 用小写 slug，实际 HF 地址保留原始大小写。`@1` 是 Forma 目录标识版本，远端文件仍从 `main` 解析。
- 17 个分类和中文关键词由 Forma 按目录名及词典推断，未经逐项人工翻译。包内原始语义单独保存。例如马克杯的目录名是 `dishware_mug_a01`，上游语义标签写的是 `bowl`。
- 署名为 **NVIDIA SimReady Assets (CC BY 4.0)**。再分发时保留来源和[许可链接](https://creativecommons.org/licenses/by/4.0/)，注明转换或编辑。另见 [NOTICES](../../public/NOTICES.txt)。

## 实测记录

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
