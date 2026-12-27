# Forma 插件与开源项目集成 / Plugins and open-source integrations

把一个能力装进一个目录。JSON 选择已注册的能力，`StudioSession` 持有预览和历史，`Workspace` 持有已提交的数据。点击、撤销、离线回放共用同一个表达式引擎。

Put each capability in one directory. JSON selects registered contributions. `StudioSession` owns previews and history, `Workspace` owns committed data, and the same expression engine serves clicks, undo and offline replay.

[插件契约 / API](../src/plugins/types.ts) · [注册表 / Registry](../src/plugins/registry.ts) · [S0](habitat/s0.md) · [A+B 实测 / Measurements](habitat/ab.md) · [预留试玩地址 / Planned site](https://lisihao.github.io/forma/) · [示例 / Example](../examples/habitat/focus-desk.json)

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
export default [
  matsynth, forge, focusDial, nightAtelier, coastalValley,
  openAICompat, screenshot, vrm, physicsDynamics, signalBlock,
]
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

## 七个扩展口 / Seven extension points

| 入口 / Port | 输入和职责 / Input and responsibility |
| --- | --- |
| [widgets](../plugins/widget-focus-dial/index.ts) | `schema` 解析配置，`mount` 挂载立体部件，`pick(ray)` 返回动作名，`render2d` 使用同一状态。Use pure `actions` and numeric `bindings` for host-owned edits and rules. |
| [worlds](../plugins/world-night-atelier/index.ts) | `scale` 可为 `desk`、`room` 或 `world`。复用 `ctx.furnish` 或向 `ctx.root` 自行添加内容。Configure light, reflection, ambience and optional full-scene submission. |
| [importers](../src/plugins/import.ts) | `accept` 识别文本、文件名、MIME 或字节，`infer` 生成纯数据，`shape` 返回候选声明。可选的 `review(ctx)` 支持文件和交互式核对。The host validates the draft, previews it and adopts it in one undoable revision. |
| [models](../src/plugins/plan.ts) | `plan(prompt, context)` 只返回结构化草案。The host checks schema, evidence in the request and three independent boundary cases before approval. |
| [lenses](../src/plugins/builtin-lenses.ts) | `mode` 为 0、1 或 2，分别选择标准、实拍和电影光学流程。The `barrel` coefficient controls both optical distortion and inverse picking. |
| [physics](../plugins/physics-dynamics/index.ts) | `host.physics.register({ id, title, tier, create })` 注册独立的 [PhysicsProvider](../src/physics/types.ts) 工厂。[活体工坊](habitat/physics-articulation.md)用同一快照切换驱动。Local drivers are synchronous. A simulation bridge requires an explicit transport. Check capabilities before using a solver. |
| [actors](../src/plugins/builtin-actors.ts) | `character.actor` 选择常驻角色，省略时使用 `lin`。Optional `file` support lets the host validate an asset before mounting it. Use the host clock for animation and speech. |

每种能力都能单独试用。下面是空桌的 `widgets` 数组示例。两个表盘共享一种实现，位置以桌心为原点，单位为米。规则引用 `实例名_数值名`，例如 `focus_minutes >= 45`。字段名最多 31 个字符。配置、实例键和表达式均在采用前校验。示例采用绝对截止时间，倒计时期间按秒刷新，暂停后不轮询。

This `widgets` array places two clocks on a clear desk. They reuse one implementation. Positions are in meters relative to the desk center. A rule reads a numeric binding as `instance_key`, for example `focus_minutes >= 45`. The combined name fits 31 characters. Configurations, identities and expressions are checked before adoption. The dial uses an absolute deadline and updates by the second while running. Pausing stops polling.

```json
[
  {"type":"focus-dial","id":"focus","config":{"minutes":25,"position":[-0.25,0.2]}},
  {"type":"focus-dial","id":"rest","config":{"minutes":15,"position":[0.45,0.2]}}
]
```

`meta.skin` 与 `meta.camera` 由注册表解析。换世只更改外壳。启用 `WorldInstance.render` 时，在宿主设置好的视口和渲染目标中提交完整场景，归还借用的 GL 状态。测光尾帧复用线性图像，不重复提交场景。[临海山谷](habitat/ecs-world.md)用 `scale: 'world'` 启用远景对焦，`navigation` 提供鸟瞰机位和可走范围，`activate(ray)` 处理地标点击。

The registry resolves `meta.skin` and `meta.camera`. Switching the shell leaves business state intact. If implementing `WorldInstance.render`, submit the complete scene in the host viewport and target and restore borrowed GL state. Exposure-only frames reuse the linear image. [Coastal Valley](../plugins/world-coastal-valley/) uses `scale: 'world'` for deep focus, `navigation` for the aerial pose and walkable bounds, and `activate(ray)` for landmark taps.

### 离线资源 / Offline resources

纯几何插件无需额外文件。声明 `resources: ['/plugins/my-plugin/mesh.bin']` 时把文件放在 `public/plugins/my-plugin/mesh.bin`。用 [readWorldResource](../src/composer/world-resources.ts) 读取，组件卸载后丢弃迟到的数据。打包会收集已注册资源，包括可在离线页重新启用的插件。缺少内嵌资源时会报错。不要把脚本、密钥或服务地址写入配置。

Procedural plugins need no additional files. Put declared bytes under `public/plugins/<name>/` and read them through `readWorldResource`. Ignore late reads after unmount. Packaging includes registered resources even when a plugin is hot-disabled. The portable player refuses missing embedded bytes and has no network fallback. Keep executable code, credentials and service settings out of declarations.

## 造物台 / Sculta forge

打开 `/habitat.html#forge` 进入[造物桌](../examples/habitat/forged-desk.json)，或在已打开的空间选「透视台 → 造物」。选壶或亭子，点开四视图，检查部件和材质，确认后才改变桌面。要写 [Sculta-Pipe](../examples/sculta/)，先按[装配手册](agent-setup.md)启用本机服务。网页、CLI 和导出文件共用同一套声明。

Open `/habitat.html#forge` or choose 透视台 → 造物 in an existing space. Inspect the four views and part list, then confirm placement. The [forge widget](../plugins/forge-sculta/) uses a separate native CLI for authoring. Static sites and exported files can preview and exchange the two supplied objects without running Sculta. [Measurements and screenshots](habitat/sculta-forge.md).

```json
{
  "widgets": [
    {"type":"forge","id":"forge","config":{"design":"espresso-pot","turn":0,"position":[-0.08,0.28]}}
  ],
  "envBindings": [
    {"id":"lamp","title":"转动亮灯","target":"lampGlow","when":"forge_turn >= 2","value":"1"}
  ]
}
```

将这两个字段放进已有声明。点两次物件，角度到 90° 时亮灯。`turn` 从 0 到 7 循环。`forge_custom` 在本机新作品上为 1，在预制样例上为 0。前缀取自实例 id。替换保留身份、位置和角度。规则仍引用物件时，先调整规则再移走。上例的绑定是可选的，随包造物桌允许直接移走。

Use these two properties in an existing app. Each click turns the object 45°. The rule lights the lamp on turns 2 through 7. The instance id prefixes the numeric fields. Replacement preserves that id, position and rotation. A dangling rule blocks removal. The supplied desk has no such rule.

### 一句话造新物 / Prompt to object

在个人月度账本打开「透视台 → 造物」。静态站和离线 HTML 可用「回放 Apple 实录」重看原始需求、生成的作品和逐轮账单。点「确认放上桌」，再办完最后一项待办，核对暖光和管家台词。点线轴旋转，点撤销回到上一个版本。随包的壶和亭子是人工编写的独立示例。

In the personal ledger, open the forge and replay the recorded Apple turn. Review it before placement. Finish the last task to see the warm glow and guide line, then try clicking and undoing. Pages and portable players do no inference. The pot and pavilion remain separately authored examples.

现场创作需完整源码、依赖和独立安装的 Sculta 0.5.1。用 `npm run dev`，或先 `npm run build` 再 `npm start`。推荐 Qwen4-35B 及以上的 OpenAI 兼容端点。造物通过同源回环服务 `POST /api/forma/sculta/generate` 按 S0 的 `mode` 与 `settings` 选择已注册的非离线模型。选[继续雕琢](habitat/ai-refine.md)会传入当前源码、导出部件、材质、发光绑定、规则与点击动作。省略的字段按原值保留。可重新选择本页最近验证通过的四个端点，切换时需重新输入密钥。仅在明确接受服务商的隐私与计费条件后发出请求。

Live authoring requires the full checkout, dependencies and the separate native compiler. The local route invokes the registered model on the server. The provider sees the request, schema, workspace labels and repair diagnostics. In `refine` mode it also sees the current source, part names, finishes, emitters, rule and click action. Omitted fields are preserved. Ledger rows and values are excluded unless you type them. The last four successful endpoint configurations stay in the running plugin without keys. Switching clears secret inputs. The accepted prompt, design, rule, diagnostics and usage do travel with the export. Review them before sharing.

1. [模型协议](../plugins/forge-sculta/prompt.ts)和 [Zod 草案](../plugins/forge-sculta/proposal.ts)限制源码、部件、27 种材质、色调、点击动作和一条条件规则。AI 作品逐件指定材质，优先于旧示例的名称前缀。可用 `emitter: true` 选中发光部件，未标注时作用于全部部件。
2. [本机编排器](../tools/sculta-ai.mjs)核对严格编译、装配、lint、四视图与 GLB。宿主只接收一个直接比较，由 `compileExpression` 执行。比较器检查阈值两侧、较远样本和合法域端点。明确条件和保留原规则的要求另按原话核对，冲突时只修复规则。自由表述留给人确认。
3. 初稿加最多两次修复。兼容端点单次输出上限 4,096 Token，每轮创作总预算 32,768。用量未知时显示未知并保守预留。网络结果不明时不自动重发。核对通过后，用户确认才会提交一笔可撤销的工作区事务。导出仍包含需求和诊断，分享前请检查。

The model authors each statement and chooses its finish and interaction. A valid proposal has one comparison over `spent`, `surplus`, `over`, `pending` or `completed`. Conditional actions are `lift`, `tilt`, `spin` and `glow`. Clicks can turn by 45° or toggle lift, tilt or glow. A spin uses a finite animation. The host checks the compiled formula at boundary and interior values and both domain ends. A separate deterministic check compares explicit numeric conditions and rule-preservation requests with the proposed rule. Conflicts trigger a rule-only repair. Check the original wording and silhouette yourself. At most two repairs can follow the initial draft. An unknown transport outcome ends the attempt.

S0 新增三个可选接口。`ModelContext.output` 传入结构化生成指令与输出上限。`editor(ctx)` 用 `ctx.measure?.()` 读取当前空间的单位和字段标签。`widget.guide?(config, facts)` 从当前投影返回管家台词，按实例顺序选首条有效文本，停用或撤销后重新计算。插件只读事实，不能通过这些接口改写账本。

The optional S0 hooks supply a JSON instruction and output limit, label-only editor context, and a read-only widget guide projection. The first active nonempty guide line of at most 120 characters wins. Undo and disablement re-evaluate the projection. See [measured results and limitations](habitat/ai-forge.md) and the [backlog](BACKLOG.md).

### S0 控件编辑器 / Widget editor

- 可选的 `editor(ctx)` 返回 `update(selection)` 与 `dispose()`。宿主传入同类首个实例的 id 和校验后的配置，尚未放置时传入 `undefined`。编辑器在自己的 `ctx.root` 内保存草案，检查 `ctx.signal` 和本次请求身份，忽略迟到的预览。
- `ctx.commit(config)` 提交或替换一件，`ctx.commit(null)` 移走它。宿主验证完整声明后写入一次会话历史。`ctx.frame()` 只取景。异步几何就绪或姿态改变时调用挂载上下文的 `ctx.geometryChanged?.()`，卸载时释放网格和全部 `bindFinish()` 返回的清理函数。
- 成品用 `espresso-pot` 或 `mini-pavilion` 引用。已批准的新作品以有界的 `v1.` 压缩数据随配置保存，含源码、GLB、四视图和自检结果。分享文件前检查源码中的注释。切勿写入密钥。

An optional `editor(ctx)` returns a synchronous instance with `update(selection)` and `dispose()`. Selection is the first matching instance or `undefined`. Keep drafts local. Only `ctx.commit(config)` or `ctx.commit(null)` changes the workspace. The host validates the entire revision and owns undo. Cancel stale work on disposal. Call `ctx.frame()` for a close-up and the mount's `ctx.geometryChanged?.()` when geometry or its pose changes. Release all finish bindings. An approved custom revision carries its source, GLB, quad and diagnostics, so review source comments before sharing.

部件名以 `brass_`、`walnut_`、`porcelain_`、`granite_` 开头，可选拉丝黄铜、胡桃木、瓷器和花岗岩。[材质映射](../plugins/forge-sculta/finish.ts)为缺少 UV 的面补投影，使用同一套 Matsynth 材质接口。桌面摆件最长边按 0.50 米展示，面板显示创作单位下的原始尺寸。

Prefix part names with `brass_`, `walnut_`, `porcelain_` or `granite_` to select finishes. Brass and walnut use tinted brushed-steel and oak recipes. The longest display dimension is 0.50 m. The inspector preserves author-space measurements.

## 程序材质 / Procedural materials

先试[夜间专注书桌](../examples/habitat/focus-desk.json)。在「透视台 → 插件 → Matsynth 程序材质」切换开关，输入整数种子后确认，选择「桌面特写」并在 512² 与 1024² 间切换。关闭透视台看全幅，按取景按钮复位。开关、种子和清晰度只作用于本页。重新打开导出文件从种子 7、512² 开始。可下载[同机位对照页](habitat/matsynth/Compare.html)在本地拖动查看。

Try [Focus Desk](../examples/habitat/focus-desk.json). Use the Matsynth switch, seed, quality and close-up controls in the plugin inspector. These are page-local tools. A new player starts at seed 7 and 512². The offline comparison includes the same macro shot baked at both resolutions.

[材质插件](../plugins/material-matsynth/index.ts)通过 Widget 口注册 `matsynth-swatch`，可把下例加入声明的 `widgets` 数组。点击样板会切换到下一种材质，这项操作可撤销。要给自己的世界或控件上材质，在同级插件的 `mount(ctx)` 中给带 UV 的 `THREE.MeshStandardMaterial` 绑定表面，保留材质插件的装配。

The material plugin registers a clickable sample through the Widget port. Append the following entry to a declaration’s `widgets` array to cycle through 27 solids. Changing a swatch is undoable. To finish your own mesh, use UVs and bind an existing `THREE.MeshStandardMaterial` in a sibling World or Widget plugin.

```json
{"id":"sample","type":"matsynth-swatch","config":{"material":"pine","position":[-0.61,0.12]}}
```

```ts
import { bindFinish } from '../material-matsynth/finish'

// Inside mount(ctx), after creating the mesh and its material
const release = bindFinish(ctx, material, 'floorboard', {
  color: 0xffffff,
  repeat: [1.77, 2.27],
  relief: 1.4,
})
// In dispose(), before disposing any material owned by this mount
release()
```

[绑定函数](../plugins/material-matsynth/finish.ts)在 `ctx.signal` 中止时也会释放。相同材质、种子和尺寸共享一次合成，相同 UV 重复数再共享三张纹理。最后一个使用者离开时还原借用的贴图、颜色和着色器，释放生成的纹理。重算期间可继续操作旧画面。失败后显示错误并还原基础材质，可点「重新合成」。新增的通用 `WidgetExtension.inspector({ root, signal, frame })` 同步返回 `{ dispose() }`，可在独立 DOM 根节点显示本页工具。`frame(yaw, elevation, zoom)` 接受弧度和缩放倍数。请用宿主的取景与按需重绘，不另开常驻帧循环。

Bindings also release on abort. One worker serializes a batch. Matching UV transforms share three GPU maps until the last release. Stale results are ignored. Failures restore the borrowed material and expose a retry. Optional widget inspector tools receive a dedicated root, abort signal and camera framing callback in radians and zoom. Return a synchronous disposer. Use host invalidation for display changes.

### 烘焙 PNG / Bake PNG maps

在源码仓库使用已校验的 WASM，选择[材质名](../plugins/material-matsynth/kernel.ts)、1 至 4096 的整数边长和 JS 安全整数种子。请使用新的输出目录，工具拒绝覆盖同名文件。

Run from a source checkout with dependencies installed. Use a [solid name](../plugins/material-matsynth/kernel.ts), an integer side length from 1 to 4096 and a safe integer seed. Choose a fresh directory. Existing maps are never overwritten.

```sh
node tools/matsynth-sidecar.mjs --material floorboard --size 1024 --seed 7 --out test-results/wood-7
```

[Sidecar](../tools/matsynth-sidecar.mjs)向 stdout 写入每张 PNG 的绝对路径、色彩空间和 SHA-256。`albedo.png` 使用 sRGB，`normal.png` 为切线空间 OpenGL +Y，和 `roughness.png`、`height.png` 一起按线性数据读取。高度按每张图的极值归一化，不能直接当作米制位移。也可用下文的 `runSidecar` 发送一次 v1 请求，输出目录只由启动参数指定。

The JSON result lists absolute paths, color spaces and SHA-256 digests. Read albedo as sRGB. For Blender set normal, roughness and height to Non-Color, and connect normal through a tangent-space Normal Map node. Heights are normalized per tile. Choose displacement scale independently. The subprocess accepts one v1 request with the output directory fixed by the caller.

```ts
import { runSidecar } from './tools/sidecar'

const receipt = await runSidecar(
  process.execPath,
  ['tools/matsynth-sidecar.mjs', '--stdio', '--out', 'test-results/metal-7'],
  {
    version: 1, id: 'metal-7', operation: 'synth-material',
    expiresAt: Date.now() + 90_000,
    payload: { material: 'brushed_steel', size: 1024, seed: 7 },
  },
)
```

独立的 [MPL-2.0 源码和构建说明](../third_party/matsynth/README.md)随 WASM 提供。普通构建只校验预编译文件。维护者可运行 `npm run wasm:matsynth` 离线重建。离线播放器内的「MPL 源码」按钮下载相应的源码 ZIP。[实拍、性能和验收边界](habitat/matsynth.md)。

The [MPL-2.0 crate](../third_party/matsynth/) and corresponding source ZIP travel with the compiled module. Normal builds verify checked-in bytes without Cargo. For a maintainer rebuild use `npm run wasm:matsynth` with the documented Rust target. The player’s MPL 源码 button downloads the source offline. See the [measurements and scope](habitat/matsynth.md).

## 截图赋形 / Screenshot import

打开 `habitat.html#shape`，选择「截图」。可直接点随包账单或看板，也可拖入 PNG、JPEG、WebP。示例的表格来自[作者编写的参考数据](../plugins/importer-screenshot/analysis.ts)，选择自己的文件会清空参考行。浏览器解码图片后，按比例采样到最长边 256 像素，统计可见像素的主色、红蓝差、平均亮度和暗中亮占比。它只推荐世界和镜头。自选图片默认没有识别出的文字，请填阈值和至少一条记录，或主动选择视觉服务。

Open `habitat.html#shape` and select 截图. Try the two bundled examples or drop a PNG, JPEG or WebP. The example rows are author-supplied. For a new image the browser recommends a World and Lens from actual pixels and starts with empty rows. No OCR runs locally. Add a positive threshold and at least one item, then review the preview before adopting it.

**使用视觉服务。** 在「配置视觉模型并提取文字」中填入兼容 Chat Completions 的 API 根地址、模型名和可选密钥。例如，本机服务已提供 `qwen2.5vl` 时，可填 `http://127.0.0.1:11434/v1` 和该服务实际加载的模型名。也可使用支持图像输入的 LM Studio 或 HTTPS 云端接口。浏览器需要服务端允许当前来源，连接回环服务还可能需要本地网络权限。`npm start` 的 SDK 使用同源连接策略，跨源服务请用 `npm run dev` 或静态站测试。

点击「发送图片并提取」会把**原图**以 `image_url` 的 data URL 发给所填服务。请先遮盖敏感信息并确认服务费用。只允许 HTTPS 或本机 HTTP，拒绝重定向。默认超时 30 秒。换图和关闭弹窗会取消本地等待，服务端可能已收到请求。没有自动重试。只有明确返回的 token 才显示用量。地址和密钥留在当前弹窗，单文件不保存自选截图或模型设置。离线回放禁用网络提取，仍可选图、编辑、确认和撤销。

**Optional Vision.** Configure an image-capable OpenAI-compatible endpoint, model and optional key. Only 发送图片并提取 sends the original file. Check origin permissions, privacy and cost first. A cancelled request may already have reached the provider. The browser never retries it automatically. Offline HTML retains the approved data and local editor. It excludes user screenshots, endpoint settings and keys. Verification used a separate loopback HTTP mock.

[截图插件](../plugins/importer-screenshot/index.ts) 的 `review(ctx)` 同步返回 `{ file, dispose }`，在 `ctx.root` 挂载表单。每次换图或开始提取都调用 `ctx.preview(undefined)` 撤回旧草案，异步结果要核对 `ctx.signal` 和请求代次。`ctx.offline` 为真时关闭网络能力。样式从 [plugins/index.css](../plugins/index.css) 装配。无交互的文本导入仍由 `accept → infer → shape` 处理。

The optional `review(ctx)` hook receives a private element, a lifetime signal and host callbacks. Withdraw the old preview before each asynchronous read. Publish plain data with `ctx.preview(draft)`. The [host](../src/habitat/shape-dialog.ts) calls [prepareImport](../src/plugins/import.ts), validates the resulting HabitatSpec with Zod, checks the active rules and tries it on a fork. Confirmation creates one undoable revision. Neither the plugin nor a model receives a session to mutate.

模型响应的 `choices[0].message.content` 应是下列结构的 JSON 字符串。看不到阈值时可返回 `budget: null`，用户补填之前无法确认。阈值须大于 0，数值上限为 9,999,999，最多两位小数。账目和任务合计 1 至 16 条，其中任务最多 12 条。模型只能提供数据，环境规则由插件生成。

A minimal example of the JSON text inside the response follows. A missing threshold may be represented by `null` and blocks adoption until a user supplies it. The [strict schema](../plugins/importer-screenshot/analysis.ts) rejects unknown fields and out-of-range numbers.

```json
{
  "title": "材料账单",
  "unit": "元",
  "budget": 900,
  "ledger": [{"name": "相纸", "amount": 346.25, "category": "材料", "included": true}],
  "tasks": [{"name": "整理凭证", "done": false, "urgency": 2, "tags": ["财务"]}],
  "atmosphere": "暖色室内光"
}
```

## 外部角色库实战 / A working three-vrm Actor

在 `habitat.html#plugins` 的「常驻角色」中选择「VRM 开源虚拟人」，或点「载入本地 .vrm」。切换的是表现模型，人物姓名、台词和工作区数据沿用应用声明。点人物可触发表情。选「林岚（GNM 内置）」切回原模型，也可以禁用和重新启用 VRM 插件。替换本地文件后可点「恢复随包模型」。想让应用默认使用 VRM，在已有 `character` 对象中增加 `"actor": "vrm"`，省略时使用 `lin`。

At `habitat.html#plugins`, select the VRM actor or load a local `.vrm`. The actor controls appearance. The name and dialogue belong to the application. Click the figure to see a speech gesture. Select the built-in actor to switch back or toggle the plugin off and on. A declaration selects `character.actor` by id and cannot specify executable code.

[注册模块](../plugins/actor-vrm/index.ts) 只声明一个资源键和一个可选文件入口。已注册的 Actor 可以实现 `file: { accept, resource, validate }`，`resource` 必须属于它声明的 `resources`。宿主先复制、校验文件并核对会话版本，才替换角色。挂载使用 `ctx.file` 或 `readWorldResource`。模型读取失败时原角色保留。导出使用当前模型的原始字节替换该资源键，文件体积随模型变化。**导出前请确认自己有权再分发该角色。**

The optional Actor file hook validates a local file before it replaces the active asset. Use a self-contained binary VRM 1.0 or supported legacy VRM with embedded buffers and textures. External references are refused. Export includes the selected model bytes. Check the model's redistribution terms before sharing. Self-contained VRM 1.0 files were exercised in Chrome. Third-party rigs, shaders and expressions may vary.

[骨架实现](../plugins/actor-vrm/rig.ts) 按需引入 [@pixiv/three-vrm](https://github.com/pixiv/three-vrm) 3.7.0 与宿主的 Three.js 0.187.0。通过 `GLTFLoader.register` 加载 `VRMLoaderPlugin`，用 [VRMUtils](https://pixiv.github.io/three-vrm/docs/classes/three-vrm.VRMUtils.html) 合并骨架、处理旧版朝向并清理资源。PBR 材质复用窗口天光参数，MToon 保留自身的场景灯光响应。挂载时请求 `ctx.request({ animate: 1.65, shadow: true })`，台词触发有限时长的呼吸、眨眼与口型。插件不自建常驻帧循环。卸载时回收网格、骨架、材质、纹理和位图，迟到的解析结果也会释放。

The live site loads the rig module on demand. The portable build includes it inline. The normalized skeleton drives the resting pose, and available expressions drive blink and mouth motion. The host schedules a finite burst of frames. Unmount detaches the scene and releases resources. The [procedural generator](../plugins/actor-vrm/generate.mjs) produces the original Atelier demo. The library's MIT notice is in [NOTICES.txt](../public/NOTICES.txt). Model permissions are separate.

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
| [Sculta 0.5.1](https://github.com/wrong-nebula/sculta/releases/tag/v0.5.1) | [本机编译器适配](../tools/sculta-forge.mjs)仅接收文本，核对原生 CLI 输出后交给控件预览。Only generated data travels with the player. |
| [Matsynth](https://github.com/xirtus/Matsynth) | [独立材质模块](../plugins/material-matsynth/)在浏览器和 Node 中共用一份 WASM。The S0 sidecar exports four PNGs per recipe. |
| [VRM / three-vrm](https://github.com/pixiv/three-vrm) | [已集成的 Actor](../plugins/actor-vrm/index.ts) 支持热切换、本地模型与离线导出。Shipped through the Actor port with an original VRM 1.0 sample. |
| [3DGS / Spark](https://sparkjs.dev/docs/) | 在 World 中挂载点云，按需请求帧，实测移动端拾取、显存和静止绘制。Mount splats under the world root. Validate picking, memory use and idle draws on the target device. |
| [Notion 数据源 / data source](https://developers.notion.com/reference/query-a-data-source) | 在授权的服务端读取数据，Importer 只接收清理过的行，映射后交给用户预览。Keep credentials on the authorized service and send sanitized rows through importer review. |
| [Blender 后台模式 / background mode](https://docs.blender.org/manual/en/5.0/advanced/command_line/arguments.html) | 用独立适配器转换网格和烘焙结果。沿用 [现有几何边界](../tools/lightmap/scene.ts)，只传三角形、材质与 UV。Wrap the existing geometry export in an adapter. Keep native programs and authoring dependencies outside the player. |
| [VGGT](https://github.com/facebookresearch/vggt) | 将授权图像交给独立本地任务，核对坐标、尺度和资源格式再引入。Run reconstruction separately. Verify coordinates, scale and asset formats before importing. |

Matsynth 与 VRM 已在浏览器与离线包中运行。Sculta 通过仓库外的独立进程创作。其余各行是扩展建议。现有 Blender 与 Apple 服务仍使用各自的报文。接入时由独立适配器完成协议转换。Forma 保留 [MITNC-1.0](../LICENSE)。单独检查外部代码、权重、素材和输出的许可。进程隔离本身不能证明许可兼容。

Matsynth and VRM ship with the app. Sculta runs as a separately installed authoring process. Other rows describe possible adapters. The existing Blender and Apple service formats remain intact and need adapters to use v1. Forma keeps its [MITNC-1.0 license](../LICENSE). Check external code, weights, assets and outputs separately. Process isolation alone cannot establish license compatibility.

## 交付前 / Before shipping

```sh
node tools/habitat.mjs check-plugin plugins/widget-focus-dial
node tools/habitat.mjs check-plugin plugins/world-night-atelier
node tools/habitat.mjs check-plugin plugins/model-openai-compat
node tools/habitat.mjs check-plugin plugins/importer-screenshot
node tools/habitat.mjs check-plugin plugins/actor-vrm
node tools/habitat.mjs check-plugin plugins/material-matsynth
node tools/habitat.mjs check-plugin plugins/forge-sculta
node tools/sculta-examples.mjs --check
npm run check
npm run build
npm test
npm run test:habitat:plugins
npm run test:habitat:matsynth
npm run test:habitat:sculta
npm run test:habitat:ai-forge -- --ci
node tools/pages-check.mjs
```

最后四项使用本机 Chrome，覆盖生产页面、静态子路径、断网文件、触屏模拟、热开关、GL 句柄与本机 mock HTTP。想替换样例的某个插件时，给自测添加自己的可观察断言，并照同一路径检查导出的文件。

The final four commands need local Chrome. They exercise the production page, disconnected files, touch emulation, hot switches, GL lifetimes and a loopback mock. For another plugin, add assertions for its visible behavior and replay the exported bytes.

### 证明无需修改核心 / Prove the core stays unchanged

在有 Git 历史的源码仓库运行 `node tools/habitat-author-check.mjs`。它从当前 **HEAD** 取一份临时副本，借用现有依赖，创建并自检六种插件，只改 `plugins/index.ts` 和样例数据来装配，随后构建和回放同一个断网文件。对比前后所有 `src/` 文件的哈希。结果写入 `test-results/habitat-s0/authoring.json`，临时副本会清理。

Run `node tools/habitat-author-check.mjs` in a Git checkout with local Chrome and tar. It builds six new plugins from a temporary archive of **HEAD**, using the existing dependencies. Uncommitted changes are excluded. It checks every file under `src/`, then exercises the controls, lens, actor, world, importer, model and hot switches in a disconnected player. The receipt stays in `test-results/habitat-s0/authoring.json`.
