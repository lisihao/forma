#!/bin/sh
# SPDX-License-Identifier: MPL-2.0
set -eu
cd "$(dirname "$0")"
cargo rustc --locked --offline --target wasm32-unknown-unknown --release --lib -- \
  --remap-path-prefix="$HOME=/builder" \
  --remap-path-prefix="$(pwd -P)/..=/matsynth" \
  --remap-path-prefix="$(rustc --print sysroot)=/rust"
