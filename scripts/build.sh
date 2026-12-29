#!/usr/bin/env bash
# Rebuilds every compiled file of the repository from its source, then compares the contracts with
# those on the network. Needs Rust (see rust-toolchain.toml) and stellar-cli 30.1.0.
set -euo pipefail
cd "$(dirname "$0")/.."

for name in reader agreement test-dollar; do
  stellar contract build --package "canopee-$name" --out-dir artifacts
done
cargo build --release --package canopee-prover-wasm --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/canopee_prover_wasm.wasm sdk/prover.wasm

for name in reader agreement test_dollar; do
  hash=$(openssl dgst -sha256 -r "artifacts/canopee_$name.wasm" | cut -d' ' -f1)
  if grep -q "$hash" deployments/testnet.json; then
    echo "  ok      canopee_$name.wasm is the code on the network"
  else
    echo "  --      canopee_$name.wasm differs from the code on the network"
  fi
done
