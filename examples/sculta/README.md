# Sculta-Pipe study pieces

These original desk objects use named, individually watertight solids. They are visual assemblies with seated fittings and overlapping joints. They do not describe a working pressure vessel or a fabrication-ready building.

The [public examples](../../public/plugins/forge-sculta/) contain data exported by the separately installed [Sculta 0.5.1 CLI](https://github.com/wrong-nebula/sculta/releases/tag/v0.5.1). Each GLB is paired with an antialiased quad PNG and a receipt containing the input, SHA-256 digests, author-space bounds and measured strict export time. No Sculta implementation, program binary or WASM is distributed here. The scripts in this folder are authored inputs.

Run `node tools/sculta-examples.mjs --check` to verify the saved data without Sculta. After intentionally changing a design, use [agent setup](../../docs/agent-setup.md), run `node tools/sculta-examples.mjs --write` and inspect both quads before committing. The elapsed times are local observations and change on regeneration.

* [Espresso pot](espresso-pot.sculta) uses millimetres. Vary `knob_r` from 8 to 10 and inspect the lid.
* [Mini pavilion](mini-pavilion.sculta) uses metres. Try `lantern_radius = 0.20` and inspect all four elevations.
