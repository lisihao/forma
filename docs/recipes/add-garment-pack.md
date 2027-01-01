# Give GNM Real a new dress

Start with a built-in dress or copy the [community example](../../public/plugins/garment-packs/garnet/garment.json).
You only need one folder. There is no host registry to edit.

1. Create `public/plugins/garment-packs/plum/garment.json`. The folder and
   lowercase `id` must match. Use a unique title so a person can ask for it.

```json
{
  "format": "forma.garment-pack/1",
  "id": "plum",
  "title": "梅雨",
  "author": "Studio guest",
  "description": "换上梅子色礼服，窄摆与轻褶",
  "color": "#753652",
  "cut": { "lengthMm": 630, "flareMm": 95, "folds": 9, "depthMm": 12, "trainMm": 50 }
}
```

2. Edit the pattern. Length is 490–850 mm from waist, flare 30–190 mm,
   fold count 6–20, depth 4–24 mm and back train 0–125 mm.
   Use a six-digit sRGB color. The file must be at most 4 KiB. Scripts,
   URLs and extra properties are rejected. L1 needs no baked files.
3. Run `node tools/ci/affected.mjs` before committing. Restart the dev
   server after adding or deleting a folder. In 山海谷 choose 写实伴侣（GNM）,
   then 房间应用 → 更衣镜 → 梅雨 → 采用造型. Try 海风, sit down, then undo.

The tool is `dress-plum.wear`. In the dusk showcase type “换上梅雨”.
The development Apple planner can discover it through the AI manifest.
The offline showcase matches the installed title locally. Select a dress
before exporting to give a recipient an editable, self-contained copy.

Disable the dress in the plugin panel for an immediate fallback. Remove the
folder and rebuild to remove it from new distributions. Already exported
HTML files retain their own wardrobes.
