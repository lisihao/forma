# Assembly contact shading

See [the current studio lighting and Metal exporter](cinematic-render.md) for the multi-scale pass, cross-step overhead spans and the desktop comparison protocol. The measurements below cover the initial vertex-only implementation.

## Original vertex pass

The assembly widget adds a bounded, static per-vertex contact approximation to the existing 3D parts. It uses opaque pieces from the **same visible build step**, in local metres, and stores the result as vertex colors on the same merged geometry. Transparent glass, water and emissive objects neither receive nor cast this approximation. No textures, extra draw calls, animation loop or network resources are added. Geometry and step selection remain unchanged. A changed step is rebuilt with its own contact colors; other steps retain their existing meshes.

This is a small depth cue, not baked light transport or physically accurate ambient occlusion. In particular, contacts **between** different build steps are not evaluated, cylinders and rotated shapes use conservative bounding boxes, and coarse triangulation may blur or miss narrow contacts. This approach does not by itself deliver a photorealistic architectural render.

## Recorded comparison

On local Chrome with ANGLE Metal, 1440 × 900, DPR 1, the existing `#seaside-residence` world and identical camera were captured before and after. The initial comparisons showed a subtle visual change and did not prove an overall quality leap. The files in `.local/assembly-lighting/` were subsequently recaptured while a parallel worker was changing the shared world, so those files are not a controlled same-revision comparison. Repeat the visual comparison against the final integrated revision. Scene draw calls were **96 → 96**, total scene triangles **2,057,267 → 2,066,923**, assembly triangles **30,320 → 39,976**, and one observed total assembly construction measurement was **16.75 → 46.60 ms**. These are single local observations from the initial implementation before near-neighbor filtering, not measurements of the final integrated worktree, a mobile benchmark or a GPU-time comparison. In a separate 1.2 s idle sample after settling, `frames` and `shadowUpdates` both increased by 0. The `idleRedraws` counter decreased during that sample and is not treated as a valid delta; direct rAF / GL-call instrumentation remains an integration responsibility.

Run `npx tsx --test tests/assembly-lighting.test.ts tests/assembly-render.test.ts` for contact/transparent behavior and preservation of assembly lifecycle and incremental edits. Full-world and offline acceptance remain separate.

## Provisional interior layout

`src/world-ir/interior-layout.ts` emits ordinary editable assembly declarations for a design workspace: wood flooring, work desk and lamp, display, seating, shelves, design board and a ceiling light. It uses `width`, `height`, `depth` and an editable desk height; the optional `floorY` identifies the host floor top. A central approach remains clear. Furniture is a procedural design assumption, not an observation recovered from the reference image. The current template contributes 43 expanded pieces and two point lights.

A Chrome/ANGLE Metal replay of the recorded facade observation exercised the actual Forma design review and interior visit path without invoking a model. Local screenshots: `.local/design-workflow/0-inside.png` (earlier) and `interior-after-final.png`. The building shell changed concurrently, so these images are not a same-source controlled comparison. The later view recorded 91 draw calls / 2,320,753 scene triangles, but no GPU-time or mobile benchmark. The result is still schematic and is not evidence of photorealism.

`npx tsx --test tests/assembly-lighting-interior.test.ts tests/assembly-lighting-prism.test.ts tests/assembly-render.test.ts` exercises room sizes, contact positions, parameter edits and 3D prism geometry.
