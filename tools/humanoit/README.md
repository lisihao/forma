# Private rigged companions

## Bring a GLB

Export a clothed Rigged GLB with embedded textures from your editor. In the Forma companion library, choose the local rigged GLB picker. The existing S0 VRM actor slot validates the file, resolves the skeleton, fits the rig to the floor and keeps the original in this browser's IndexedDB. The skeleton needs hips, a head, a spine and both arm chains. Additional controls depend on the rig. Public and customer downloads replace the private model with the bundled actor.

## Optional Humanoit preview assets

Importing an existing file does not use the downloader. To prepare a private Humanoit preview, read the [upstream setup](https://github.com/azakhary/humanoit/blob/main/docs/local-setup.md), [asset terms](https://humanoit.dev/licenses/index.html) and [Unreal Engine EULA](https://www.unrealengine.com/eula/unrealengine). Review your permissions before downloading or sharing content.

Run `node tools/humanoit/setup-private.mjs` in an interactive terminal, or use **导出教程与本机资源** on the local development server. Only a personal affirmative confirmation starts the manifest request. A real download has no unattended mode. The destination defaults to `~/Forma-Private-Assets/Humanoit` and can be set with `HUMANOIT_PREVIEW_HOME` or the CLI option `--home`. Keep it outside repositories. The helper validates file lengths and SHA-256 against the upstream v1 manifest before replacing files. It does not install an editor or change its environment.

## Verification without third-party assets

```sh
node --import tsx --test tests/humanoit-setup.test.ts tests/rigged-private.test.ts
npm run build
node tools/gnm-real-check.mjs --only-private
```

The installer test uses a loopback manifest and a fixture-only challenge. The importer test removes the VRM extension from Forma's own clothed Atelier fixture and renames the joints. It covers import, local persistence, rig mapping, public export and disconnected reopening. It does not exercise the live download service, agree to third-party terms, or certify any particular external character export.

## Private workbench

The optional host uses the MIT editor and native MCP server from [Humanoit 1.7.0](https://github.com/azakhary/humanoit/tree/959065747c8c8a414a30b73dd648870ffa357086). Keep a separate reviewed checkout outside this repository, including its npm dependencies. The private preview assets must already be present. The editor build and export use loopback services and an origin-checked message port.

```sh
export HUMANOIT_EDITOR_ROOT="$HOME/Forma-Private-Assets/Forma-Studio-Phase1/humanoit"
export HUMANOIT_PREVIEW_HOME="$HOME/Forma-Private-Assets/Humanoit"
node tools/humanoit/workbench.mjs http://127.0.0.1:5567
```

Run Forma on that exact origin. Open the room's mirror. Pair only if you want native tool control. The editor offers the native controls, while the assistant has a smaller allowlist and no filesystem or capture permission. Synchronizing transfers the rigged GLB directly to the local private actor importer. The selected native clip accompanies the animation export. The importer briefly plays an embedded Idle take when available. Close the editor to end the connection. A missing optional library item stays unavailable until supplied separately by the user. No EULA acceptance is automated.
