# Matsynth tile module (MPL-2.0)

The separate crate in this directory and its compiled module are governed by the
[Mozilla Public License 2.0](LICENSE-MPL-2.0). Forma's MITNC-1.0 restrictions do
not apply to them. The upstream source is [Matsynth by Andreas Xirtus and
contributors](https://github.com/xirtus/Matsynth/tree/43de6b6ff9ce85756360b4a750c2d28e41ec39f0)
(commit `43de6b6ff9ce85756360b4a750c2d28e41ec39f0`, 2026-12-25).

* `src/solid.rs` has one visibility change, `fn raw` to `pub(crate) fn raw`.
  This exposes the linear colour, roughness and unquantized height used by
  `look` before differentiation. The original matter order is the ABI order.
* `src/solid/{fittings,worn}.rs` and `src/shaders/{tools,solid}.wgsl` are
  unmodified. The shader sources satisfy upstream include directives. Only
  the Rust CPU path executes. No scans or upstream build scripts are used.
* `src/lib.rs`, the dependency-free manifest and build wrapper are Forma
  contributions under MPL-2.0. The adapter cuts a finished +Z face, blends
  translated samples in an overlap and differentiates the wrapped field.
  It outputs top-down rows. Its height channel is normalized per tile, not
  a calibrated displacement amplitude. Polished or uniform finishes can
  have flat normals, constant height or constant roughness.
* `synthesize(id, side, seed)` takes three u32 values, returns zero on
  invalid ID or size, otherwise a borrowed byte offset in exported memory.
  Read side² pixels each of RGBA8 sRGB albedo, RGBA8 OpenGL (+Y) tangent
  normal and linear RG8 height/roughness, in sequence, before the next call.
  Side is any integer from 1 to 4096, including non-powers of two.

## Rebuild with no network

Use rustc 1.99.1 (58cf8f9c3) with its wasm32-unknown-unknown target, Cargo
and Python 3. In the Forma checkout run `sh tools/matsynth.sh`. With only the
source archive, unpack, enter the directory containing Cargo.toml and run
`sh build.sh`. The latter writes
`target/wasm32-unknown-unknown/release/matsynth_tile.wasm`. No crates are
downloaded. `cargo test --locked --offline` checks opposing boundaries for
all solids. In Forma, `node tools/verify-matsynth.mjs` checks the committed
source and artifact digests without Rust. Compiler changes may change bytes.

## Optional architectural tile subset

`architecture/` is a separate MPL-2.0 crate used only to prewarm the five
common architectural finishes: oak (1), drywall (6), brick (7), brushed steel
(19) and stone (25). The IDs and 10-byte-per-pixel output match the full module.
Other IDs return zero; callers must use `matsynth.wasm` for all other solids.
The standalone crate retains a copy of the upstream solid implementation with
only its dispatch narrowed; it imports the same fittings, worn and WGSL sources.
For baking, the adapter constructs `At` with zero burn and wetness, so its
restricted tile path skips the identity weather operation. It is not a replacement
for the original `look` API or the full module. The full crate, its output and its
MPL terms remain available.

From the source bundle run `sh architecture/build.sh` to rebuild the subset;
`sh build.sh` still builds the full module. `sh tools/matsynth.sh` in Forma builds
and tests both, updates the source archive and hashes, and compares actual pixel
bytes against the full module using `node tools/verify-matsynth.mjs`.
