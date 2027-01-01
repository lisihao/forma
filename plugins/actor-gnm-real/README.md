# GNM Real

Select 写实伴侣（GNM） in the companion editor. The default anime actor keeps its own appearance and loads no GNM pack. Use the four starting looks, recolor the skin, hair, eyes and lips, and switch between an evening dress and day clothes. The regular fitting room owns preview, cancel, apply, undo and redo.

This is an S0 actor. The runtime projects 21 paired identity fields into the mesh and 64 control pivots, adds 24 twist followers, and evaluates 21 sparse expression channels. The evening pose shifts weight onto one foot. Its hand frame follows the knuckles of the current identity. The editor and world use the same skin, cornea, eyelid, hair and garment geometry. Skin uses a real-time approximation of scattering. The actor can look and point, but does not claim a physical grasp or free cloth and hair simulation.

## Rebuild the clothed pack

Use a local copy of [Google GNM Body 4.0](https://huggingface.co/google/gnm-v4) and an environment with NumPy, SciPy and Numba. Keep the source archive out of Git. The compiler verifies its digest and enforces the raw and compressed budgets. The checked-in GNR1 runtime pack is sufficient to build Forma. See [NOTICE](NOTICE).

```sh
python3 tools/gnm/compile-bg3-pack.py /path/to/gnm_body.npz --report .local/gnm-real-pack.json
node tools/habitat.mjs check-plugin plugins/actor-gnm-real
npm run build
node tools/gnm-real-check.mjs --photos
```

The last command uses Chrome and the actual Forma player. It captures the four looks from multiple angles, compares two shading modes, checks the privacy of the rigged import, and exercises offline editing across two generations. Local evidence is written to `deliverables/Companion-Real/`. The mobile viewport is an emulation. The [private rig test](../../tools/humanoit/README.md) uses a synthetic fixture.

## Flowing dresses

Choose **写实伴侣（GNM）**, open **更衣镜**, preview a dress, then adopt it.
Use **海风** for a gust, and turn wind off to let the hem and hair settle.
Undo, redo and portable HTML use the same appearance record. In the dusk
showcase you can type a dress title. Development planning can use the
local Apple model. The built title matcher runs without inference.

The L1 solver samples the fitted rig in metres. It follows live shoulder
triangles, projects the skirt against tapered body capsules and a finite
seat with a rounded front edge, and integrates a damped response on the
stage clock. The GNR1 pack intentionally omits skin under clothing. Those
sections use the fitted cut and joint envelopes as proxies. Measured
clearance is relative to this representation at sampled poses. It does
not guarantee continuous collision detection or cloth self-contact.
Changing cut or tint reuses the skeleton, fitted sections and material
programs. The +10 mm fitting control expands the fitted radial profile
without scaling the skeleton or changing the source pack.

Each installed folder under `public/plugins/garment-packs/` contains a
strict `forma.garment-pack/1` declaration. Optional `bakedMotion` identifies
a future L2 cache by asset ID and digest. This implementation runs only L1.
It never loads an external cache or invokes Blender or Physika.

Run `node --import tsx --test tests/garment.test.ts` for fitting probes.
After building, `node --import tsx tools/garment/check.mjs --deliver`
records the room and disconnected recipient. On a Mac with an enabled local
Apple planner and a running Forma dev server, opt in to
`node --import tsx tools/garment/apple.mjs --apple`. Set
`FORMA_DEV_ORIGIN` for a different loopback port. CI uses no model.
