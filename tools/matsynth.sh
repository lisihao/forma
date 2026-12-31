#!/bin/sh
# Maintainer rebuild. The normal JS build consumes the checked binary.
set -eu
cd "$(dirname "$0")/.."
crate=third_party/matsynth
out=public/plugins/material-matsynth
cargo test --manifest-path "$crate/Cargo.toml" --offline --locked
cargo test --manifest-path "$crate/architecture/Cargo.toml" --offline --locked
sh "$crate/build.sh"
sh "$crate/architecture/build.sh"
mkdir -p "$out"
cp "$crate/target/wasm32-unknown-unknown/release/matsynth_tile.wasm" "$out/matsynth.wasm"
cp "$crate/architecture/target/wasm32-unknown-unknown/release/matsynth_architecture.wasm" "$out/architecture.wasm"
chmod 644 "$out/matsynth.wasm" "$out/architecture.wasm"
python3 - "$crate" "$out" <<'PY'
import hashlib, pathlib, sys, zipfile
root, out = map(pathlib.Path, sys.argv[1:])
files = sorted([*root.glob('src/**/*.*'), root/'Cargo.toml', root/'Cargo.lock',
                root/'LICENSE-MPL-2.0', root/'README.md', root/'build.sh',
                root/'architecture/Cargo.toml', root/'architecture/Cargo.lock',
                root/'architecture/build.sh', *root.glob('architecture/src/**/*.rs')])
with zipfile.ZipFile(out/'source.zip', 'w') as archive:
    for path in files:
        info = zipfile.ZipInfo(path.relative_to(root).as_posix())  # fixed epoch and permissions
        info.create_system = 3
        info.external_attr = 0o100644 << 16
        archive.writestr(info, path.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
with (root/'SHA256SUMS').open('w') as sums:
    for path in [*files, out/'matsynth.wasm', out/'architecture.wasm', out/'source.zip']:
        print(hashlib.sha256(path.read_bytes()).hexdigest(), path.as_posix(), sep='  ', file=sums)
PY
node tools/verify-matsynth.mjs
