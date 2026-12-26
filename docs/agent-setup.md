# AI 一键装配 / Agent setup

把下一行交给在 Forma 仓库里工作的 AI 助手。需要 Node.js 22.14 或更高版本、npm、curl 和 tar。只有创作新几何时需要安装 Sculta。

> 请读取 forma.capabilities.json，缺依赖时运行 npm ci，执行 node tools/habitat.mjs capabilities --json，缺少 Sculta 0.5.1 时用 node tools/habitat.mjs install sculta 在用户目录校验并安装，再次诊断并确认版本正确后运行 npm run dev，打开本机 /habitat.html#forge，修改 knob_r 后编译并检查四视图，等我确认再放上桌。失败时保留错误并停止，不覆盖旧文件，不安装其他工具，不调用模型。

Give the following line to an agent working at the root of a Forma checkout. It needs Node.js 22.14 or later, npm, curl and tar. Playing a saved object requires no Sculta installation.

> Read forma.capabilities.json, run npm ci if dependencies are missing, and run node tools/habitat.mjs capabilities --json. If Sculta 0.5.1 is missing, install it in my home directory with node tools/habitat.mjs install sculta. Recheck the version, start npm run dev, open /habitat.html#forge on its loopback URL, edit knob_r and compile for four-view review. Wait for my confirmation before placing the object. Stop on errors without overwriting files, installing other tools or calling a model.

## 检查与安装 / Verification and installation

1. 在仓库根目录运行 `node tools/habitat.mjs capabilities` 查看人类可读的结果。加 `--json` 可读取五项能力各自的状态、实际版本、路径、许可证和下一步。诊断不访问模型或安装工具。Blender 仅探测版本，Cycles Metal 能力需要在目标机器另验。Matsynth 核对 WASM 长度、摘要和 Sidecar 路径。OpenAI 兼容适配器可用只说明本地文件存在，端点与视觉支持未测试。Mote 是预留项。
2. 从 [清单](../forma.capabilities.json) 选择当前平台的 [Sculta v0.5.1 官方归档](https://github.com/wrong-nebula/sculta/releases/tag/v0.5.1) 和配套 `.sha256`。安装命令把二者下载到独立临时目录，分别与清单中的 SHA-256 比对，并核对校验表中**文件名完全相同**的一行。任何一步不匹配都停止。
3. 只提取 `sculta`（Windows 为 `sculta.exe`），核对版本后写入 `~/.forma/bin/`，再次检查版本。已有文件一律保留。可用绝对路径 `FORMA_SCULTA` 指定已安装版本，其次查用户目录，最后查 PATH。版本必须为 0.5.1。不把归档、工具代码、可执行文件或其 WASM 放入项目、Pages 或离线 HTML。
4. 再运行诊断，应看到 `sculta` 的 `status` 为 `available`，`version` 为 `0.5.1`。一行指令中的页面自检还会实际运行严格编译、几何 lint 和四视图渲染。下载时间取决于网络。

1. Run `node tools/habitat.mjs capabilities` for a readable inventory, or add `--json` for five entries with status, detected version, path, license and next step. This makes no model calls. Blender discovery does not test Cycles Metal. Matsynth verifies the WASM length and digest plus the sidecar path. OpenAI compatibility describes installed adapters. Connectivity and vision support remain untested. Mote is a roadmap entry.
2. The installer selects the platform archive and its checksum file from the manifest, downloads them to a temporary directory, verifies both pinned SHA-256 digests, then checks the exact archive entry in the checksum file. Any mismatch stops installation.
3. Only the CLI is extracted. Its version is checked before and after installation in `~/.forma/bin/`. Existing files are preserved. An absolute `FORMA_SCULTA` override takes priority over the user bin directory and PATH. Keep the GPL-3.0 tool, its source, archives and WASM outside the project and every player.
4. Verify `status: available` and `version: 0.5.1` in the inventory. The browser self-check in the prompt exercises strict export, geometric lint and four-view rendering. Network and setup time vary.

## 终端自检 / Terminal smoke test

在 macOS 或 Linux 的源码目录里，先做不需要 Sculta 的成品审计。装配完成后，再把摩卡壶导出到新的临时目录。原生命令会写入指定文件，请选用独立的输出路径。

From a macOS or Linux source checkout, first check the shipped assets without Sculta. Once the CLI is installed, use a fresh output path to compile the pot. The native command writes to the path you specify.

```sh
node tools/sculta-examples.mjs --check
out="$(mktemp -d)" &&
  node tools/sculta-forge.mjs examples/sculta/espresso-pot.sculta "$out/pot.glb" > "$out/receipt.json"
```

确认命令退出码为 0，`receipt.json` 中有 14 个部件、1,252 个三角面、`watertight: true` 和 `lint.clean: true`。检查 `pot.glb.png` 的四视图。失败时查看标准错误，保留原工作区。终端命令不向网页提交作品，热替换由造物抽屉确认。[实拍与完整复现](habitat/sculta-forge.md)

Check for exit code 0, 14 parts, 1,252 triangles, `watertight: true` and `lint.clean: true` in `receipt.json`. Inspect the four views in `pot.glb.png`. On failure, report stderr and keep the current workspace. The CLI only writes local files. Confirm a live replacement inside the forge drawer.
