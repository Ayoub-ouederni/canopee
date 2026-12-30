#!/usr/bin/env bash
# Rebuilds every compiled file of the repository from its source, then compares the contracts with
# those on the network. Needs Rust (see rust-toolchain.toml) and stellar-cli 30.1.0.
set -euo pipefail
cd "$(dirname "$0")/.."

for name in reader radar agreement test-dollar example; do
  stellar contract build --package "canopee-$name" --out-dir artifacts
done
cargo build --release --package canopee-prover-wasm --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/canopee_prover_wasm.wasm sdk/prover.wasm

address() { # address of a contract in the deployment file
  node -p "JSON.parse(fs.readFileSync('deployments/testnet.json')).$1.address"
}
for name in reader radar agreement test_dollar example; do
  here=$(openssl dgst -sha256 -r "artifacts/canopee_$name.wasm" | cut -d' ' -f1)
  there=$(stellar contract info hash --quiet --network testnet --id "$(address "$name")") || there="?"
  if [ "$here" = "$there" ]; then
    echo "  ok      canopee_$name.wasm is the code on the network"
  else
    echo "  --      canopee_$name.wasm is $here, the network has $there"
  fi
done
