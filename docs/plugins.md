# Forma 插件与开源项目集成 / Plugins and open-source integrations

把一个能力装进一个目录。JSON 选择已注册的能力，`StudioSession` 持有预览和历史，`Workspace` 持有已提交的数据。点击、撤销、离线回放共用同一个表达式引擎。

Put each capability in one directory. JSON selects registered contributions. `StudioSession` owns previews and history, `Workspace` owns committed data, and the same expression engine serves clicks, undo and offline replay.

[插件契约 / API](../src/plugins/types.ts) · [注册表 / Registry](../src/plugins/registry.ts) · [实测 / Measurements](habitat/s0.md) · [示例 / Example](../examples/habitat/focus-desk.json)

## 五分钟做一个控件 / Five-minute widget walkthrough

从源码仓库根目录开始。使用 Node.js 22.14+，新检出先运行 `npm ci`。SDK 体验包附参考源码。开发和自检新插件请使用完整源码仓库及其依赖。打开已打包的 HTML 只需要支持 WebGL 2 的现代浏览器。

Start at the source checkout root with Node.js 22.14+. Run `npm ci` on a fresh checkout. The SDK handout includes reference sources. Use a full checkout and its dependencies for authoring and self-tests. A packaged player needs only a modern WebGL 2 browser.

**1. 创建并自检 / Create and check**

```sh
node tools/habitat.mjs create-plugin widget signal-block
node tools/habitat.mjs check-plugin plugins/signal-block
```

模板生成可点击变色的立方体。打开 `plugins/signal-block/index.ts`，改两个材质颜色即可试验。目录已存在时创建命令会停止。还可生成 `world`、`importer`、`model`、`lens`、`actor`。

The template builds a clickable cube. Edit the two material colors in `plugins/signal-block/index.ts`. Creation refuses to overwrite an existing directory. The five other kinds are `world`, `importer`, `model`, `lens` and `actor`.

**2. 选择要交付的代码 / Select the code to ship**

审阅源码后，在 [plugins/index.ts](../plugins/index.ts) 增加一条导入，并把变量追加到原有数组。只在这个装配入口选择代码。构建时把同一份清单送进网页、CLI 和离线播放器。空间声明不能指定脚本网址。

Review the code, then add the import and append the value to the existing array in [plugins/index.ts](../plugins/index.ts). This composition file lives outside the core. Browser, CLI and offline builds share it. A declaration cannot supply a script URL.

```ts
import signalBlock from './signal-block'
// Keep the existing imports. Replace the single default export.
export default [focusDial, nightAtelier, openAICompat, signalBlock]
```

**3. 放到桌上 / Put it on a desk**

```sh
node tools/habitat.mjs init my-space.json
```

在 `my-space.json` 中给顶层对象添加以下属性，保留其余字段。实例名 `signal` 在当前应用内唯一，`type` 对应注册项的 id。

Add this property to the root object of `my-space.json`, keeping the other fields. The instance name `signal` is unique within the app. Its `type` refers to the registered contribution.

```json
{"widgets": [{"type":"signal-block","id":"signal","config":{"on":false}}]}
```

```sh
npm run build
node tools/habitat.mjs describe
node tools/habitat.mjs pack my-space.json > Signal.html
```

双击 `Signal.html`，点立方体、撤销，再打开「透视台 → 插件」停用和启用。热开关作用于本次页面。加入新源码后要重新构建并导出。需要专注钟时，直接打包已有声明。

Open `Signal.html`, click the cube, undo, then toggle it in 透视台 → 插件. Hot switches last for the current page. Rebuild and export again after adding source code. To try the supplied clock, pack its existing declaration.

```sh
node tools/habitat.mjs pack examples/habitat/focus-desk.json > Focus-Atelier.html
```

### 看一个完整的注册函数 / A complete registration function

运行 `node tools/habitat.mjs create-plugin lens gentle-lens` 后，可将新目录的 `index.ts` 换为下面的内容。它只增加一套实拍镜头参数。更改 `barrel` 会同时改变成像和拾取坐标。这里由宿主自动清理注册项。

After `node tools/habitat.mjs create-plugin lens gentle-lens`, try this as the new directory’s `index.ts`. The host owns the registration. A single change to `barrel` affects both the image and the picking transform.

```ts
import type { FormaPlugin } from '../../src/plugins/types'
import manifest from './plugin.json'

const lens: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    host.lenses.register({
      id: manifest.id,
      title: '轻微广角',
      mode: 1,
      barrel: 0.018,
    })
  },
}
export default lens
```

运行 `node tools/habitat.mjs check-plugin plugins/gentle-lens`，通过后按第 2 步装配并重建。在透视台点该插件的「使用」，或把声明的 `meta.camera` 设为 `"gentle-lens"`。

Run `node tools/habitat.mjs check-plugin plugins/gentle-lens`, add the plugin as in step 2 and rebuild. Select 使用 for the new lens in the inspector or set `meta.camera` to `"gentle-lens"`.

## 清单、生命周期与信任 / Manifest, lifecycle and trust

每个目录至少放三个文件。Each directory needs at least three files.

| 文件 / File | 约定 / Contract |
| --- | --- |
| `plugin.json` | 仅含 `id`、`apiVersion: 1`、`version`、`title`、`description`。Use a stable lowercase id and a version such as `1.0.0`. |
| `index.ts` | 默认导出平铺的 `FormaPlugin`，含相同五个字段和 `register(host)`。Default-export the same five fields plus a synchronous registration function. |
| `selftest.test.ts` | 用实际注册项测试行为和清理。Exercise real behavior and cleanup with `node:test`. |

`host.<port>.register(definition)` 返回可重复调用的 `{ dispose() }`。宿主按逆序清理，撤销半途失败的注册，失效的挂载不能继续分发操作。插件可另返回一个同步清理函数。只在 `register` 期间贡献扩展。卸载时释放自有几何体、材质、纹理、实例缓冲、计时器与监听器。不要销毁借用的渲染器、相机或场景资源。

Each registration returns an idempotent `{ dispose() }`. The host unwinds registrations in reverse, rolls back partial installs and revokes detached instances. A plugin may return a synchronous cleanup function. Contribute only during `register`. Release owned geometry, materials, textures, instanced buffers, timers and listeners. Leave the borrowed renderer, camera and host assets intact.

`register`、`mount`、`update`、`pick`、`render`、`dispose` 都是同步边界。异步读取使用 `ctx.signal`，回调先核对挂载是否有效，数据改变后调用 `ctx.request()`。模型可异步返回。宿主在 `plugins.errors` 记录插件、阶段、扩展口、扩展项和错误信息。数据提供者出错时拒绝该草案，出错的显示实例会被分离。停用期间保留读档需要的纯配置校验和数值映射，彻底卸载后释放。

Lifecycle hooks are synchronous. For asynchronous reads, honor `ctx.signal`, check ownership before publishing and call `ctx.request()` after a visible change. Model planning may return a promise. Inspect `plugins.errors` for the plugin, phase, port, contribution and message. Failed data proposals are rejected. Failing view instances detach independently. Disable keeps pure codecs and numeric projections for editing saved documents. Uninstall drops them.

**信任边界。** 自检会执行插件和测试，网页里的 TypeScript 插件与应用同权。先审阅第三方代码。自检覆盖清单一致性、注册失败隔离、清理顺序、停启一致性、卸载残留与插件行为测试。自检子进程超时为 15 秒，至少要有一项通过的 `node:test` 测试。空文件和全部跳过都会失败。渲染资源还要用浏览器实测。

**Trust boundary.** Checks execute plugin code and tests. In-page plugins share application privileges. Review third-party code before running it. The checker validates manifest consistency, registration isolation, cleanup order, restart consistency and zero remaining registrations, then runs the supplied tests with a 15-second child timeout. At least one `node:test` case must pass. Empty and all-skipped files fail. Measure GPU resources separately in a browser.

## 六个扩展口 / Six extension points

| 入口 / Port | 输入和职责 / Input and responsibility |
| --- | --- |
| [widgets](../plugins/widget-focus-dial/index.ts) | `schema` 解析配置，`mount` 挂载立体部件，`pick(ray)` 返回动作名，`render2d` 使用同一状态。Use pure `actions` and numeric `bindings` for host-owned edits and rules. |
| [worlds](../plugins/world-night-atelier/index.ts) | `scale` 可为 `desk`、`room` 或 `world`。复用 `ctx.furnish` 或向 `ctx.root` 自行添加内容。Configure light, reflection, ambience and optional full-scene submission. |
| [importers](../src/plugins/import.ts) | `accept` 识别文本、文件名、MIME 或字节，`infer` 生成纯数据，`shape` 返回候选声明。The host validates the draft, previews it and adopts it in one undoable revision. |
| [models](../src/plugins/plan.ts) | `plan(prompt, context)` 只返回结构化草案。The host checks schema, evidence in the request and three independent boundary cases before approval. |
| [lenses](../src/plugins/builtin-lenses.ts) | `mode` 为 0、1 或 2，分别选择标准、实拍和电影光学流程。The `barrel` coefficient controls both optical distortion and inverse picking. |
| [actors](../src/plugins/builtin-actors.ts) | `character.actor` 选择常驻角色，省略时使用 `lin`。Mount under the supplied root, update from the view and implement optional interaction or speech hooks. |

每种能力都能单独试用。下面是空桌的 `widgets` 数组示例。两个表盘共享一种实现，位置以桌心为原点，单位为米。规则引用 `实例名_数值名`，例如 `focus_minutes >= 45`。字段名最多 31 个字符。配置、实例键和表达式均在采用前校验。示例采用绝对截止时间，倒计时期间按秒刷新，暂停后不轮询。

This `widgets` array places two clocks on a clear desk. They reuse one implementation. Positions are in meters relative to the desk center. A rule reads a numeric binding as `instance_key`, for example `focus_minutes >= 45`. The combined name fits 31 characters. Configurations, identities and expressions are checked before adoption. The dial uses an absolute deadline and updates by the second while running. Pausing stops polling.

```json
[
  {"type":"focus-dial","id":"focus","config":{"minutes":25,"position":[-0.25,0.2]}},
  {"type":"focus-dial","id":"rest","config":{"minutes":15,"position":[0.45,0.2]}}
]
```

`meta.skin` 与 `meta.camera` 由注册表解析。换世只更改外壳。启用 `WorldInstance.render` 时，在宿主设置好的视口和渲染目标中提交完整场景，归还借用的 GL 状态。测光尾帧复用线性图像，不重复提交场景。三档尺度是元数据，当前样例只演示桌面。

The registry resolves `meta.skin` and `meta.camera`. Switching the shell leaves business state intact. If implementing `WorldInstance.render`, submit the complete scene in the host viewport and target and restore borrowed GL state. Exposure-only frames reuse the linear image. The three scales are metadata. The bundled examples demonstrate desks.

### 离线资源 / Offline resources

纯几何插件无需额外文件。声明 `resources: ['/plugins/my-plugin/mesh.bin']` 时把文件放在 `public/plugins/my-plugin/mesh.bin`。用 [readWorldResource](../src/composer/world-resources.ts) 读取，组件卸载后丢弃迟到的数据。打包会收集已注册资源，包括可在离线页重新启用的插件。缺少内嵌资源时会报错。不要把脚本、密钥或服务地址写入配置。

Procedural plugins need no additional files. Put declared bytes under `public/plugins/<name>/` and read them through `readWorldResource`. Ignore late reads after unmount. Packaging includes registered resources even when a plugin is hot-disabled. The portable player refuses missing embedded bytes and has no network fallback. Keep executable code, credentials and service settings out of declarations.

## 模型与数据 / Models and data

用 `npm run dev` 打开本机开发页 `/habitat.html`，在「立规矩」选择「OpenAI 兼容模型」。输入服务的 API 根地址和模型名。以 [Ollama 的兼容接口](https://docs.ollama.com/api/openai-compatibility) 为例，可用 `http://127.0.0.1:11434/v1`，服务必须允许该网页来源。请求只在选择并提交后发出。真实云端调用可能计费。

On the development page, select the OpenAI-compatible provider in the rule dialog. Supply the API base and a model served by that endpoint. The [adapter](../plugins/model-openai-compat/index.ts) sends a non-streaming Chat Completions POST with a system instruction and the rule text. It accepts HTTPS or loopback HTTP and refuses redirects. The server must allow the browser origin. A cloud request may cost money.

兼容目标包括提供这一协议的 Ollama、MLX、LM Studio、vLLM 和 DeepSeek 服务。实测使用本机 mock。框架读取 `choices[0].message.content` 里的 JSON，缺少 token 用量时显示未知。普通网页的临时配置只用于当前对话框。离线包只提供离线规则。

Ollama, MLX, LM Studio, vLLM and DeepSeek deployments are candidates when configured to serve this protocol. Verification used loopback mocks. The adapter reads JSON from `choices[0].message.content`. Missing token usage stays unknown. Dialog settings are transient. Portable files expose only offline planning.

下面是「月结余超过 3000 时，窗外雨停天晴，院里柿子树多结一颗果子」的候选输出。

This draft asks for sun and one more fruit when the monthly surplus exceeds 3000.

```json
{"metric":"surplus","op":">","threshold":3000,"weather":"sunny","fruitDelta":1,"fog":false,"blockNewTasks":false}
```

[统一验算](../src/composer/environment-law.ts) 对照原文，在 2700、3000、3300 上分别验证不触发、不触发、触发，并检查效果。模型不能提供可执行代码、覆盖检查或直接写入工作区。超时、缺字段或方向错误都会保留旧数据。可改选离线规则重新预览。

The [verifier](../src/composer/environment-law.ts) checks the request and tests 2700, 3000 and 3300 against an independent comparator and effect expectations. Only the last case fires. A rejected, malformed or timed-out draft leaves the prior revision intact. Select offline rules to preview again.

## 重计算与外部项目 / Sidecars and external projects

[协议](../src/plugins/sidecar.ts) 只依赖 Zod。[Node 适配器](../tools/sidecar.ts) 提供 `runSidecar(program, args, request, options)` 和 `postSidecar(url, request, options)`。前者直接启动指定程序，标准输入和输出各一个 UTF-8 JSON 文档。日志写入 stderr。后者只访问字面地址 `127.0.0.1` 或 `[::1]` 的 HTTP 服务并拒绝重定向。

The wire contract is browser-safe. Only the Node adapter starts processes or contacts a local heavy-compute service. Send a single JSON document in each direction, log to stderr and choose the executable and arguments in trusted authoring code. The HTTP transport accepts literal loopback addresses only.

```ts
import { runSidecar } from './tools/sidecar'
import { parseSidecarRequest } from './src/plugins/sidecar'

const request = parseSidecarRequest({
  version: 1, id: 'atlas-42', operation: 'bake',
  expiresAt: Date.now() + 60_000, payload: { asset: 'desk', unit: 'm' },
})
// adapter.py is the author's protocol adapter for a separately installed tool.
const response = await runSidecar('python3', ['adapter.py'], request, { timeoutMs: 30_000 })
```

成功和失败回执共用请求的版本、id 与操作名。A helper returns exactly one of these receipts. The Node adapter throws a typed error for an error receipt.

```json
{"version":1,"id":"atlas-42","operation":"bake","status":"ok","result":{"asset":"desk.ktx2"}}
```

```json
{"version":1,"id":"atlas-42","operation":"bake","status":"error","error":{"code":"input","message":"Missing desk mesh"}}
```

`expiresAt` 使用 Unix 毫秒。默认超时 90 秒，和请求截止时间取较早者。默认消息上限 1 MiB，可用 `maxBytes` 调整。传入 `signal` 可取消。协议拒绝版本、操作、id 不符和过期回执。接入方仍需核对业务结果的格式、单位、来源和文件内容。取消只覆盖直接子进程。没有回执时先核对原任务，避免重复执行有副作用的操作。

`expiresAt` uses Unix milliseconds. The earlier of the request deadline and the timeout wins. Defaults are 90 seconds and 1 MiB per message. Set `signal`, `timeoutMs` or `maxBytes` as needed. Check the result schema, units, provenance and file contents after correlation. Cancellation covers the direct child only. Reconcile missing receipts before considering a retry.

| 项目 / Project | 接入做法 / Integration path |
| --- | --- |
| [VRM / three-vrm](https://github.com/pixiv/three-vrm) | 用 Actor 加载获准使用的本地模型，绑定 `character.actor`，卸载时清理骨骼、纹理和混合器。Load approved local assets in an Actor and release the rig, textures and mixer on disposal. |
| [3DGS / Spark](https://sparkjs.dev/docs/) | 在 World 中挂载点云，按需请求帧，实测移动端拾取、显存和静止绘制。Mount splats under the world root. Validate picking, memory use and idle draws on the target device. |
| [Notion 数据源 / data source](https://developers.notion.com/reference/query-a-data-source) | 在授权的服务端读取数据，Importer 只接收清理过的行，映射后交给用户预览。Keep credentials on the authorized service and send sanitized rows through importer review. |
| [Blender 后台模式 / background mode](https://docs.blender.org/manual/en/5.0/advanced/command_line/arguments.html) | 用独立适配器转换网格和烘焙结果。沿用 [现有几何边界](../tools/lightmap/scene.ts)，只传三角形、材质与 UV。Wrap the existing geometry export in an adapter. Keep native programs and authoring dependencies outside the player. |
| [VGGT](https://github.com/facebookresearch/vggt) | 将授权图像交给独立本地任务，核对坐标、尺度和资源格式再引入。Run reconstruction separately. Verify coordinates, scale and asset formats before importing. |

表中是接入建议。当前未捆绑这些外部项目，也未把已有 Blender 与 Apple 服务的专有报文改成 v1。接入时由独立适配器完成协议转换。Forma 保留 [MITNC-1.0](../LICENSE)。单独检查外部代码、权重、素材和输出的许可。进程隔离本身不能证明许可兼容。

These are integration recipes. The existing Blender and Apple service formats remain intact and need adapters to use v1. Forma keeps its [MITNC-1.0 license](../LICENSE). Check external code, weights, assets and outputs separately. Process isolation alone cannot establish license compatibility.

## 交付前 / Before shipping

```sh
node tools/habitat.mjs check-plugin plugins/widget-focus-dial
node tools/habitat.mjs check-plugin plugins/world-night-atelier
node tools/habitat.mjs check-plugin plugins/model-openai-compat
npm run check
npm run build
npm test
npm run test:habitat:plugins
```

最后一项使用本机 Chrome，覆盖生产页面、断网文件、触屏模拟、热开关、GL 句柄与本机 mock HTTP。想替换样例的某个插件时，给自测添加自己的可观察断言，并照同一路径检查导出的文件。

The last command needs local Chrome. It exercises the production page, disconnected files, touch emulation, hot switches, GL lifetimes and a loopback mock. For another plugin, add assertions for its visible behavior and replay the exported bytes.

### 证明无需修改核心 / Prove the core stays unchanged

在有 Git 历史的源码仓库运行 `node tools/habitat-author-check.mjs`。它从当前 **HEAD** 取一份临时副本，借用现有依赖，创建并自检六种插件，只改 `plugins/index.ts` 和样例数据来装配，随后构建和回放同一个断网文件。对比前后所有 `src/` 文件的哈希。结果写入 `test-results/habitat-s0/authoring.json`，临时副本会清理。

Run `node tools/habitat-author-check.mjs` in a Git checkout with local Chrome and tar. It builds six new plugins from a temporary archive of **HEAD**, using the existing dependencies. Uncommitted changes are excluded. It checks every file under `src/`, then exercises the controls, lens, actor, world, importer, model and hot switches in a disconnected player. The receipt stays in `test-results/habitat-s0/authoring.json`.
