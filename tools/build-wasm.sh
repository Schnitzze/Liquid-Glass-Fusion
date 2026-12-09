#!/usr/bin/env bash
# Rebuilds prebuilt/liquid_glass_core.wasm from rust/.
# Works with plain `rustup target add wasm32-unknown-unknown` + the normal build; the build-std fallback is for
# machines where that target cannot be downloaded (needs rust-src: `rustup component add rust-src`).
set -euo pipefail
cd "$(dirname "$0")/../rust"
if rustup target list --installed 2>/dev/null | grep -q wasm32-unknown-unknown; then
  cargo build --release --target wasm32-unknown-unknown --no-default-features
else
  RUSTC_BOOTSTRAP=1 cargo build --release --target wasm32-unknown-unknown --no-default-features -Zbuild-std=core,alloc,panic_abort
fi
mkdir -p ../prebuilt
cp target/wasm32-unknown-unknown/release/liquid_glass_core.wasm ../prebuilt/
command -v wasm-opt >/dev/null && wasm-opt -O3 -o ../prebuilt/liquid_glass_core.wasm ../prebuilt/liquid_glass_core.wasm || true
ls -l ../prebuilt/liquid_glass_core.wasm
