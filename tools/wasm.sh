#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

# Inlined standard-library diagnostics can capture the builder's home path even
# with strip=true. Remap at the compiler, before the binary is distributed.
cargo rustc --manifest-path renderer/Cargo.toml --offline --target wasm32-unknown-unknown --release --lib -- \
  --remap-path-prefix="$HOME=/builder" \
  --remap-path-prefix="$(pwd -P)=/forma" \
  --remap-path-prefix="$(rustc --print sysroot)=/rust"

wasm=renderer/target/wasm32-unknown-unknown/release/forma_sdf.wasm
node tools/verify-wasm.mjs "$wasm"
cp "$wasm" public/forma.wasm
chmod 644 public/forma.wasm
