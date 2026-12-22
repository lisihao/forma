# Place characters

Two CC0-1.0 rigged character models from Grab3D are distributed as compact GLB 2.0 files. Source pages identify them as free for personal and commercial use without attribution: [Woman in Knit Sweater and Jeans](https://grab3d.com/models/characters/woman-in-sweater/) and [Teacher](https://grab3d.com/models/characters/teacher/). Grab3D says its high-detail models begin with AI-generated base meshes and are reworked in Blender; these are realistic character assets, not established photographic scans of actual people.

| Asset | Input SHA-256 | Output SHA-256 | Triangles | Vertices | Vertex buffer |
| --- | --- | --- | --- | --- | --- |
| `public/places/potter.glb` (woman in sweater) | `6241e2c7e4cd75aa4f303919b1fe78407bb5d30baa2f6b874f6fb9054420dc83` | `5b0bebfe111ab1933976353f0fd4fb5d09ec81f8b50fb14d031db2e894187e32` | 299,999 → 39,999 | 211,556 → 38,472 | 11,000,912 → 2,000,544 bytes |
| `public/places/reader.glb` (teacher) | `c4af74d248629be783bd3a28500f4ac693cbfbe1e71934dbbb6805d564bf772a` | `31837debd233a4a4c1a0ebd4599c4e7b0a2491d98a15ea67a787c79f8593bd13` | 300,000 → 30,000 | 178,081 → 22,369 | 9,260,212 → 1,163,188 bytes |

Output sizes are 3,452,948 and 2,398,548 bytes respectively. Both retain one skinned mesh, one primitive, all 26 nodes, 24 skin joints, and the original `walk` and `run` animation data. Base-color JPEG bytes are retained without editing; normal and metallic/roughness image maps are removed. The material is made nonmetallic with roughness 1, so final surface appearance can differ from the source.

The build uses the local three.js `meshopt_simplifier.module.js` (meshoptimizer 1.1) and normal, UV and per-joint weight-aware simplification. It compacts the actual referenced vertex records and preserves each retained record's original position, normal, UV, joint indices and weights. The optional `--protect-front` locks borders and selected front face/neck vertices using proportions of the source bounds; it assumes an upright character facing +Z and requires visual verification for each model. It fails instead of exceeding the requested triangle target when protection prevents further reduction. The reader keeps the original unprotected 30,000-triangle build. Starting from the exact source files identified by the hashes above, and the repository's pinned dependencies, rebuild with:

```sh
node tools/places-lod.mjs .local/places/people/woman-in-sweater.glb public/places/potter.glb 40000 --protect-front
node tools/places-lod.mjs .local/places/people/teacher.glb public/places/reader.glb 30000
```

The script deliberately rejects unsupported layouts, multiple meshes, morph targets, non-embedded buffers and extensions rather than guessing. Without `--protect-front`, it may stop above the target when the error bound or topology prevents further simplification; its printed triangle count and error are the actual result.

On 2026-12-22 an independent binary check verified every accessor's bounds and declared min/max, valid indices and joint references, normalized skin weights, exact source-to-output retained vertex records, exact base-color JPEG and non-geometry accessor bytes, unchanged node/skin/animation definitions, and that every output vertex is referenced. The current potter candidate was independently rebuilt and matched the checked temporary GLB byte for byte; the reader remains the previously verified output. A headless three.js `GLTFLoader` check loaded both skinned meshes, found 24 bones and both animation clips, and advanced the walk animation to 0.2 seconds with finite bone matrices. It substituted an image bitmap stub, so this is a structural/animation check, not a visual render or a face/UV quality assessment. The female candidate was also compared against the source and former 30,000-triangle version in an isolated preview at close and wide views and with a raised-arm pose. The prominent brow and neck dark slits diminished; some small dark artefacts remain on the sweater. This is not an exhaustive animation or viewing-angle acceptance.

## meshoptimizer notice

Uses meshoptimizer. Copyright (c) 2016-2026, Arseny Kapoulkine. The bundled module identifies itself as meshoptimizer 1.1 and is under the MIT License; see the [upstream licence](https://github.com/zeux/meshoptimizer/blob/master/LICENSE.md).

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
