# 给房间里的物件安装本地计算能力

在[共建家](../../habitat.html#co-built-home)打开「实体与查询」。选书本，点「翻开书」「用作桌灯遥控器」，再用它关掉桌灯。现在打开「本地计算」，分别安装排程本和书架选位。书仍翻开，灯仍熄灭，原来的遥控动作也保留。两项能力各有「计算」和「卸载」，底部的撤销、重做使用房间的同一份历史。

| 排程本选 8 卡，四项任务的加权等待为 5 | 书架预留第 3、7 格，四本书的加权移动为 10 |
| --- | --- |
| [![排程本与原来的书，8 卡起始时段为 1、1、3、4](capability-compute/schedule-eight.webp)](capability-compute/schedule-eight.webp) | [![书架使用第 2、4、5、6 格。排程本独立报告缺少数据](capability-compute/shelf-result.webp)](capability-compute/shelf-result.webp) |

## 发现能力和导入第三方程序

在「房间指令」说“用这本书帮我排程”。未安装时会看到“缺少能力”。安装排程本后，同一句话、“用这本书调度”和 `schedule with this book` 都能预演。预览使用本机最后确认的数据，首次使用则取首个公开样例。采纳后仍可看摘要，单独的计算预览不会新建物件、重复安装或增加历史步骤。取消预览不保存结果。

要给别的物件增加用途，在「实体与查询 → 本地计算 → 导入能力包」选择 `forma.capability-package/1` JSON 文件。

1. 宿主核对格式、摘要与资源预算，使用隔离 Worker 跑算例。复验失败时显示原因，原房间保持不变。验证中可以取消或关闭面板。
2. 查看程序名、版本、用途和触发方式，选择绑定对象。对象种类须符合 `entityKinds`，指定了 `entityIds` 时还要匹配 ID，并满足全部 `requiredTags`。点击「安装并绑定」时再次核对当前房间。
3. 选择公开样例或「本地数据」，按输入说明填写 JSON 整数数组，点击「计算」。卸载只影响选中的能力。撤销和重做沿用当前房间的历史，重新打开后从已提交状态开始。
4. 分享 HTML 后，接收者可以断网打开、输入自己的数据、修改房间并再次导出。只在本机使用的内容不要放进能力包的声明、样例、验证用例或来源说明。

可在仓库根目录生成[独立测试程序](../../tests/world-capabilities-fixture.test.ts)的导入文件。生成器和测试向量只在测试端，运行时没有这个程序的专用入口。

```sh
mkdir -p test-results
node --import tsx --input-type=module -e 'import {buildThirdPackage} from "./tests/world-capabilities-fixture.test.ts"; console.log(JSON.stringify(buildThirdPackage()))' > test-results/example-capability.json
```

## 换数据再翻书

选择 6 卡后点「计算」，加权等待变为 7。选 1 卡会得到「无解」。选择「本地数据」，粘贴下面的测试向量。它只在验证工具里提供，分享包的样例中没有这组数据。

```json
[2, 4, 1, 0, 2, 1, 137, 0, 2, 1, 211]
```

两个任务各用一张卡、持续两个时段。先跑权重 211 的任务，另一项等两格，加权等待为 137 × 2 = 274。返回查询，合书再翻开，排程本会按本机已确认的队列重新计算。刷新本地书房可恢复这组输入。打开分享文件时从公开样例开始。

- **排程**使用非抢占式分支限界。向量前三个整数是任务数、时段数和卡数，随后每项给出最早时段、时长、所需卡数、权重。支持 1–5 项任务、1–10 个时段和 1–64 张卡。单项需要的卡多于现有容量时返回无解。
- **书架**使用动态规划。前三个整数是书本数、格数和预留位掩码，随后每本给出原位置、权重。支持 1–16 本书和 1–24 格，最低位代表第一格。保持原书序，跳过预留格，最小化加权移动距离。全部占用时返回无解。

两种输入的权重范围是 1–10,000，位置和时段从 0 开始，界面结果从 1 开始。只展示计算建议，不提交集群作业或实际搬动书本。

## 哪些信息会带到另一个家

[存档契约](../../src/world-capabilities/schema.ts)把可分享内容放进 `home_console.config.capabilities`，把本机内容放进 Habitat 声明顶层的 `capabilityState`。没有安装能力时两者都省略。原有 `forma.habitat/1`、`skills.version = 1` 继续按原格式读取。P1-A 的旧定义按原字段和值核对，再从内置目录补齐发现信息。单个房间共用 16 个安装位置，同一 ID 只能安装一次。多个程序可共用同一实例与世代。

| 部分 | 保存内容 | 公开分享 |
| --- | --- | --- |
| `definition` | 固定 ID、版本、SHA-256、输入输出、运行方式、适用条件、预算和样例 | 内置定义与宿主目录精确匹配。动态定义来自复验过的程序包 |
| `artifact`、`verification` | 仅动态能力携带 Base64 程序和验证回执，包括公开用例、反例、来源和实测限制 | 随 World IR 和 HTML 保存。可选 `source` 只供审阅，不执行、不写入房间 |
| `binding` | 绑定 ID、能力、目标 ID 和世代、数据源、触发条件、允许效果、展示锚点 | 保留绑定和目标的当前世代。目标不存在或已换代时暂停 |
| `instanceState` | 已确认的样例或本地整数行、输入版本、最近确认的状态和成本摘要 | 剥离。接收者从自己的初始参数开始 |
| `evidence` | 测试版本、制品摘要、无解反例、宿主版本、内存和输出记录 | 剥离。新环境在首次执行外置程序前独立复验 |

[宿主](../../src/world-capabilities/runtime.ts)在后台等 Worker 返回，不占用 Studio 预览。确认输入和结果摘要只提交一次。更新请求、卸载、撤销或换代后，旧结果不能落回当前世界。输入格式错误会取消旧请求并清除旧队列，拒绝内容不入档。可撤销这次修改。翻书由已提交的动作边沿触发，覆盖原生动作、房间指令和技能。自动重算只展示当次结果，保留原动作的一步撤销。安装和导入期间运行的复验与业务事件分开。历史恢复、重开和镜头变化不触发业务计算。

私有行不进入实体状态、默认规划切片或 World IR。完整区间向量只供当次展示，不进私有存档。浏览器检查同时核对蓝图编辑框、复制、JSON 下载和两代公开 HTML，使用可辨认的测试行、私人记忆和仅配置但未提交的模拟凭据。房间分叉、独立卸载、停用后休眠以及同名目标换代由[会话测试](../../tests/world-capabilities.test.ts)覆盖。换代用可移除的桌面资产验证，包含同次编辑内替换和删除后跨重开重建。内置书本与矮柜沿用共建家的固定物件。

## 共享契约与信任边界

[共享入口](../../src/world-capabilities/package-contract.ts)导出 `capabilityPackageSchema`、`verificationReceiptSchema`、`worldProjectionSchema` 和对应类型。[纯数据校验](../../src/world-capabilities/package-schema.ts)与宿主分开，编解码器不启动 Worker。

- `buildWorldProjection(view, request, options?)` 只选择公开实体、关系、可用动作、绑定摘要和显式提供的请求。状态采用白名单。不会复制业务输入、完整结果、Wasm、凭据、私人记忆、收藏或衣橱。调用方可传入 `worldRevision`、`capturedAt` 和 `budget`。缺省版本沿用实体版本，缺省时间用 UTC 纪元表示未提供，默认禁止真实推理。
- [房间动作](../../src/world-capabilities/registry.ts)按声明的标题和触发词发现，只投影到仍存在且世代匹配的目标。规划切片提供适用条件、输入输出和授权效果。同步动作不执行 Wasm。异步预演和计算面板共用同一执行器。绑定取声明中的首个触发方式，支持手动、翻书和绑定实体状态改变。已有技能的同步动作执行器不接受异步计算步骤。
- [宿主复验](../../src/world-capabilities/verification.ts)匹配 `forma.capability-verification/1` 的 ID、版本、摘要、宿主版本与测试版本。它独立测量当前制品，逐项检查成功例、预期拒绝和公开样例。未列为拒绝例的公开样例须成功。空输入或非法整型向量由适配器在启动 Worker 前拒绝。只有完整声明、字节、回执和活动计算插件均一致时才复用内存中的复验记录。来源与用量由制作者声明，宿主复验不能证明作者身份、模型调用或所有未测输入的业务正确性。
- 原版 [AI Forge 审计](../../tools/ai-forge-audit.mjs)使用固定二进制清单。默认和内置能力导出必须通过。外置程序以真实字节随作品分享，同一份程序会同时出现在公开蓝图和运行存档中，因此审计对未登记的摘要报告 `Unrecognized wasm payload` 并以非零状态退出。浏览器验收保留原始发现，只接受能精确对应到测试制品 SHA-256 和偏移的项目。若要让该审计认可外置制品，需由主线单独决定清单与审查方式。宿主复验不授予分发许可。

## S0 执行契约

[计算端口](../../src/plugins/runtime.ts)在应用中提供 `host.compute` 注册和 `plugins.compute.run('wasm-local', request, signal)` 调用。独立的 API v1 插件检查器使用原始注册表，插件通过 `computeRegistration(host).register(...)` 兼容两种宿主。生命周期借用 `affordances` 的独立 `capability-compute` 命名空间，所以旧检查器将它列在 `affordances` 下。停用会终止在途作业，已保存的绑定可以留在房间。重新启用后可手动重算。

[适配器](../../plugins/compute-wasm-local/worker.ts)只接收程序字节、独立给定的摘要、预算、整数向量和效果许可。浏览器使用 Blob Web Worker，Node 使用 `worker_threads`。每次都在隔离线程内先验 SHA-256，再编译并实例化。拒绝导入、非空表、共享或可增长内存和多余导出。程序只导出 `memory` 与 `run(p,n,o)`。输入从字节 4096 开始，输出从 8192 开始，长度以 i32 计。

- 正返回值是输出字数。首字 0 表示无效果，1 请求 `show-summary`。宿主核对授权及长度，随后读取有类型的结果。当前能力面板只接受请求展示摘要的成功结果。`cost-triples` 要求成本后跟输入 `countIndex` 指定数量的三元组。`cost-scalars` 按含成本、不含效果字的向量长度检查上下限。
- 返回值 0、−1、−2 分别表示 `infeasible`、`invalid_input`、`missing_data`。超时由宿主终止 Worker 并报告 `timeout`。只有 `ok` 带结果。摘要、权限或 ABI 违反会抛出明确错误。
- 制品上限 48 KiB，固定一个 65,536 B 的 Wasm 线性内存页。两个内置模块的超时均为 1,500 ms，输出上限分别为 68 B、200 B，包含效果字。线性内存限制不代表整个浏览器进程的内存上限。

| 制品 | 字节 | SHA-256 |
| --- | ---: | --- |
| `scheduler.wasm` | 980 | `08351f3292044c35a66c00470f5946522d08a70e650b2473ccdaee86aaeb44d4` |
| `shelf-fit.wasm` | 921 | `29f2af313ccc2056c1fa151114669c311d8f103739a34add9768d8eee6932c5b` |

[构建校验](../../plugins/compute-wasm-local/solvers/build.mjs)从[结构化指令](../../plugins/compute-wasm-local/solvers/programs.ts)组装两个独立的 wasm32 文件，校验固定摘要、导入导出和内存上限。构建输出在 `test-results/world-capabilities-solvers/`。Node 和离线播放器使用相同的[无依赖编码器](../../plugins/compute-wasm-local/solvers/encoder.ts)。仓库和播放器均以可审阅源码分发，CI 不需要 Rust wasm32 target 或外部编译器。浏览器检查另对每次编译的真实字节取 SHA-256，与存档核对，并用原有 AI Forge 审计检查两次导出。

## P1-B 冻结宿主验收

本轮在 macOS arm64、Node 24.13.0、Chrome 159.0.8154.113 的生产构建中运行[浏览器检查](../../tools/world-capabilities-check.mjs)。脚本先读取播放器，再由测试侧的 TypeScript 编码器生成 88 B 的第三程序。播放器中没有第三程序 ID 或制品，运行前后播放器摘要相同。以下为一次本机记录，重新打包时验证时间、压缩结果和总字节数可能变化。

| 验收项 | 实测 |
| --- | --- |
| 指令发现 | 未安装时返回 `missing_capability`，启动 0 个 Worker。安装后三条中英文指令各运行一次，均得到加权等待 274。物件、绑定、私有输入和房间版本不变 |
| 包复验与采纳 | 错误摘要和伪造的反例均被拒绝。合法包的成功例及反例各启动 1 个 Worker，绑定原茶杯。三项可分别计算，卸载第三项后另两项仍算出 274 和 10。撤销、重做、再撤销恢复第三项 |
| 换输入 | 公开样例 3 得到 6，负数返回输入无效，改为 7 得到 14。房间指令“把茶杯的数量加倍”也得到 14。第一代离线接收者输入 11 得到 22，改为暮色并导出后，第二代输入 13 得到 26 |
| 离线与隐私 | 两个新 `file://` 环境均为 0 HTTP、0 模型调用、0 token。首个输入触发两次复验和一次计算，再换输入只计算一次。私有输入、结果、记忆、凭据、衣橱和可选源码未进入公开快照 |
| 静止与释放 | 两项安装、三项安装、离线接收、二次改作四个窗口各超过 1,100 ms，均新增 0 rAF、0 GL 绘制和 0 渲染帧。切回个人书房后 10/10 类 WebGL 句柄回到基线 |
| 触控模拟 | 390×844 下，样例态 14 个、导入态 17 个、本地输入态 16 个控件，最小 44×44 CSS px，全部中心命中，横向溢出 0 |
| 导出与清单 | 默认 14,950,352 B、内置双能力 14,956,016 B，均通过原审计。动态第一代 14,960,380 B、第二代 14,959,982 B，各有 2 处外置 Wasm 报告，均匹配程序摘要 `954b6cf3fecff56be827ddc5abfc661c5e3775f021ecdf7051ab2237363f946b` |

第三程序是独立测试夹具，来源为 `local_rule`。未做外部作者盲题、真实模型开发或实体手机试验。站点初次加载与下载导出模板的请求不计入离线重开数据。

## P1-A 基线记录

2026-12-29 在 macOS arm64、Node 24.13.0、Chrome 159.0.8154.113 上运行。下图为桌面 Chrome 触控模拟。

[![390×844 离线接收者用 6 卡重算得到 7](capability-compute/capabilities-mobile.webp)](capability-compute/capabilities-mobile.webp)

| 项目 | 观测 |
| --- | --- |
| 求解对照 | 固定种子 41017，256 个不同排程向量与独立穷举一致，55 个可行、201 个无解。书架覆盖 1–7 格的全部预留掩码与多种书本数 |
| 超时与扩展 | Node 运行真实死循环 Wasm，350 ms 预算触发终止，期间原生翻书仍成功。冻结公开计算端口后，用测试内第三个 Wasm 将 21 加倍为 42 |
| 浏览器 | 观察到 Worker 内真实编译和实例化。断网计算、两次 `file://` 重开均为 0 HTTP、0 模型调用、0 token。站点首载和取导出模板单列 |
| 静止与释放 | 站点 1,103 ms、离线 1,104 ms，均为 0 rAF、0 GL 绘制、0 新帧。切回个人书房后 10/10 类 WebGL 句柄回到基线 |
| 触控 | 390×844 样例态 10 个、本地输入态 11 个可见控件，最小 44×44 CSS px，中心点命中、横向溢出 0 |
| 两代下载 | 白天的 `Capability-Home.html` 为 14,945,010 B，暮色的 `Capability-Remix.html` 为 14,944,612 B。World IR 分别为 3,373 B、3,374 B，其中公开能力字段均为 1,770 B |

接收者先算 6 卡，再换本地数据，撤销、重做、卸载书架后重算排程，再恢复书架。合书再翻开触发一次本地重算，切到暮色后二次导出。新的断网浏览器保留暮色和两个绑定，可以分别重算。第三个程序是仓库内独立测试夹具，未做外部人员盲题、真实手机、付费推理或现场代码生成。重新打开只恢复已提交状态，撤销栈限当前会话。

```sh
npm run check
npm run build
for manifest in plugins/*/plugin.json; do node tools/habitat.mjs check-plugin "${manifest%/*}"; done
node plugins/compute-wasm-local/solvers/build.mjs
node --import tsx --test tests/world-capabilities*.test.ts
node tools/world-capabilities-check.mjs
FORMA_CI_SWIFTSHADER=1 node tools/world-capabilities-check.mjs
node tools/world-planner-check.mjs
npm run test:habitat:ai-forge -- --ci
node tools/world-companion-check.mjs
node tools/world-skills-check.mjs
node tools/mobile-probe-check.mjs
```

完整 `npm test` 另需在 127.0.0.1:5527 启动当前工作树的 Vite 服务，设置 `FORMA_URL=http://127.0.0.1:5527`、`FORMA_GPU_TEST=1`、`FORMA_PREVIEW_TEST=1`、`FORMA_FIELD_TOUCH_TEST=1` 并提供 Chrome。上述单独的能力浏览器检查会把内置和两代动态 HTML 写进忽略目录 `deliverables/Habitat-P1-CapabilityCompute/`，本地报告和原始截图在 `test-results/world-capabilities-*/`。本分支不修改共享 CI 工作流。
