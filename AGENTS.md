# Canopée, for coding agents

A Stellar contract opens signed Sentinel-2 images, looks at a parcel, and pays a community if its forest still stands. No oracle and no judge. Start with [README.md](README.md). The rules and the reasons for them are in [docs/design.md](docs/design.md).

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
| `npm run test:contracts` | 58 tests of the contracts on real images: cheats, thresholds, random stories, costs | Rust |
| `npm run test:page` | Plays the whole page on the test network, in about six minutes. `npm run test:page webkit` for the engine of Safari | `npm ci`, `npx playwright install chromium` |
| `npm run look -- --latitude 43.36 --longitude 2.18 --day 20260819` | Asks the contract about any place on Earth, with an image that it downloads | `npm ci` |
| `npm run study` | Measures false alarms on 22,763 parcels | `npm ci`, uv |

## Build and deploy

| Command | What it does | Needs |
|---|---|---|
| `npm run build` | Builds `site/` from `web/` | `npm ci` |
| `npm run build:contracts` | Builds `artifacts/*.wasm` and `sdk/prover.wasm`, and compares them with the network | Rust, stellar-cli 30.1.0 |
| `npm run deploy` | Deploys new contracts and writes `deployments/testnet.json` | `npm ci` |
| `npm run stories` | Plays the stories and the cheats. Run it after a new `deploy`: the contract remembers the lost forest, so the same story cannot start twice | `npm ci` |
| `npm run extend` | Pays for the storage, so that the contracts stay readable for 180 days | `npm ci` |
| `npx wrangler@4 deploy` | Puts the page online with `wrangler.jsonc`, on the free plan of Cloudflare | A Cloudflare account |
| `npm run format` | Formats JavaScript, TypeScript and Rust | `npm ci`, Rust |

`ADDRESS=https://… npm run test:page` plays a page that is already online.

The commands that send transactions make their own test account, in `cache/account`. `--identity <name>` uses one of the Stellar command line.

For an agreement about any forest: `npm run agree`, then `npm run watch -- --agreement <identifier> --send` to bring the pictures that matter, or `npm run look -- --agreement <identifier> --day 20260822 --send` for one picture, then `npm run settle -- --agreement <identifier>`. Without its options, each command says how to use it.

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
sdk/                     For Node and browsers. evidence.js: what a transaction carries. prover.js: the decoder.
                         copernicus.js: where images and receipts are. place.js: coordinates. relay.js: see below
tools/                   Commands
web/                     Source of the page (React). web/src/lib has no React
data/                    Eleven images: signed receipts and the pieces of the demo areas. One complete image in data/originals
```

`serve.mjs` serves `site/`, and two addresses for *Try your own forest*: `/receipt/<image>` and `/issuer/<image>`. They pass on what the servers of Copernicus do not give to web pages. The contract checks both, so nobody has to trust the relay.

## Rules of this code

- A parcel is `column` then `row`, never `x` and `y`: they were swapped once, and the result was wrong but looked right.
- Every refusal has a name in `ReaderError` or `AgreementError`. Never trap on bad evidence. A new name also goes in `web/src/lib/words.ts`.
- Do not use the "vegetation" class delivered with an image to judge a forest: a pasture is vegetation too. This map only finds clouds.
- In the inner loops of `crates/core/src/jp2/block.rs`, do not merge the small functions into one `match`: the network charges every branch, and the cost grows ten times.
- Instruction costs are tests. Run `cargo test --release --test costs -- --nocapture` after a change in `crates/core`.
- After a change in `crates/core`, rebuild with `npm run build:contracts`, then `deploy`, `stories` and `extend`.
