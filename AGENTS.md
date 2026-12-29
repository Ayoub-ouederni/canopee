# Canopée, for coding agents

A Stellar contract opens signed Sentinel-2 images, looks at a parcel, and pays a community while its forest stands. Start with [README.md](README.md). The rules and the reasons for them are in [docs/design.md](docs/design.md).

## Run the demo

```sh
npm start        # http://localhost:4101, or PORT=4200 npm start
```

It needs Node 22 or newer, and nothing else: no install, no build, no environment variable. The page is already built in `site/`. It talks to the contracts of the Stellar test network listed in `deployments/testnet.json`.

## Check it

| Command | What it does | Needs |
|---|---|---|
| `npm run verify` | Signatures, certificates and hashes, with standard tools only | openssl, and b3sum or uv |
| `npm test` | Proof maker and web server, offline, in a second | `npm ci` |
| `npm run test:contracts` | 45 tests of the contracts on real images: cheats, thresholds, random stories, costs | Rust |
| `npm run test:page` | Plays the whole page on the test network, in two minutes. `npm run test:page webkit` for the engine of Safari | `npm ci`, `npx playwright install chromium` |
| `npm run look -- --latitude 43.36 --longitude 2.18 --day 20260819` | Asks the contract about any place on Earth, with an image that it downloads | `npm ci` |
| `npm run study` | Measures false alarms on 22,763 parcels | `npm ci`, uv |

## Build and deploy

| Command | What it does | Needs |
|---|---|---|
| `npm run build` | Builds `site/` from `web/` | `npm ci` |
| `npm run build:contracts` | Builds `artifacts/*.wasm` and `sdk/prover.wasm`, and compares them with the network | Rust, stellar-cli 30.1.0 |
| `npm run deploy` | Deploys new contracts and writes `deployments/testnet.json` | `npm ci` |
| `npm run stories` | Plays the stories and the cheats. Run it after a new `deploy`: a lost forest stays lost | `npm ci` |
| `npm run extend` | Pays for the storage, so that the contracts stay readable for 180 days | `npm ci` |
| `npm run format` | Formats JavaScript, TypeScript and Rust | `npm ci`, Rust |

The commands that send transactions make their own test account, in `cache/account`. `--identity <name>` uses one of the Stellar command line.

To bring a picture to an agreement: `npm run look -- --agreement <identifier> --day 20260822 --send`.

## Where things are

```
crates/core              Checks and decoding, without any dependency: blake3, rsa, x509, receipt, jp2, rule
crates/prover            Cuts the useful pieces out of an image, with the same decoder
crates/prover-wasm       The same for JavaScript: becomes sdk/prover.wasm
crates/reader-interface  Types and client, for contracts that call the reader
crates/testkit           Builds evidence for the tests
contracts/reader         Says what a satellite saw. No money, no decision
contracts/agreement      Holds the money. land.rs: references and lost pixels. pixels.rs: thresholds. money.rs: payments
contracts/test-dollar    Play money
sdk/                     Evidence, network and coordinates, for Node and browsers
tools/                   Commands
web/                     Source of the page (React). web/src/lib has no React
data/                    Nine images: signed receipts and the pieces of the demo areas. One complete image in data/originals
```

## Rules of this code

- A parcel is `column` then `row`, never `x` and `y`: they were swapped once, and the result was wrong but looked right.
- Every refusal has a name in `ReaderError` or `AgreementError`. Never trap on bad evidence. A new name also goes in `web/src/lib/words.ts`.
- Do not use the official "vegetation" class to judge a forest: it stays green after the trees are cut. It only finds clouds.
- In the inner loops of `crates/core/src/jp2/block.rs`, do not merge the small functions into one `match`: the network charges every branch, and the cost grows ten times.
- Instruction costs are tests. Run `cargo test --release --test costs -- --nocapture` after a change in `crates/core`.
- After a change in `crates/core`, rebuild with `npm run build:contracts`, then `deploy`, `stories` and `extend`.
