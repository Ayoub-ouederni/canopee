# Canopée, for coding agents

A Stellar contract reads signed images of Sentinel-2 (photos) and Sentinel-1 (radar), and pays a community for the part of its forest that still stands. No oracle and no judge. Start with [README.md](README.md). The rules and the reasons for them are in [docs/design.md](docs/design.md), the numbers in [docs/measurements.md](docs/measurements.md).

## Run the demo

```sh
npm start        # http://localhost:4101, or PORT=4200 npm start
```

It needs Node 22.15 or newer, and nothing else: no install, no build, no environment variable. The page is already built in `site/`. It talks to the contracts of the Stellar test network listed in `deployments/testnet.json`.

## Check it

| Command | What it does | Needs |
|---|---|---|
| `npm run verify` | Signatures, certificates and hashes, with standard tools only | openssl, and b3sum or uv |
| `npm test` | Rules, warnings, words of the screens, proof maker and web server, offline, in a few seconds | `npm ci` |
| `npm run test:contracts` | The contracts on real images: cheats, limits, random stories, floods, costs. `CANOPEE_STORIES=5000` plays more stories | Rust |
| `npm run test:page` | Plays the page on the test network: eleven journeys side by side, in about four minutes. `npm run test:page webkit cheats rain` chooses the engine and the journeys | `npm ci`, `npx playwright install chromium` |
| `npm run look -- --latitude 43.36 --longitude 2.18 --day 20260819` | Asks the contract about any place on Earth, with an image that it downloads. `--radar` for the radar | `npm ci` |
| `npm run example` | Asks the example contract whether a forest stands, in two places | `npm ci` |
| `npm run study -- 22MDB` | Compares the rule with the official maps of Brazil | `npm ci`, uv |

## Build and deploy

| Command | What it does | Needs |
|---|---|---|
| `npm run build` | Builds `site/` from `web/` | `npm ci` |
| `npm run build:contracts` | Builds `artifacts/*.wasm` and `sdk/prover.wasm`, and compares them with the network | Rust, stellar-cli 30.1.0 |
| `npm run deploy` | Deploys new contracts and writes `deployments/testnet.json`. `--only agreement` keeps the readers, `--only example` only makes a new example | `npm ci` |
| `npm run stories` | Plays the stories and the cheats. Run it after a new `deploy`: the contract remembers the lost forest, so the same story cannot start twice | `npm ci` |
| `npm run extend` | Pays for the storage, so that the contracts stay readable for 180 days | `npm ci` |
| `npx wrangler@4 deploy` | Puts the page online with `wrangler.jsonc`, on the free plan of Cloudflare | A Cloudflare account |
| `npm run format` | Formats JavaScript, TypeScript and Rust | `npm ci`, Rust |

`ADDRESS=https://… npm run test:page` plays a page that is already online.

The commands that send transactions make their own test account, in `cache/account`. `--identity <name>` uses one of the Stellar command line.

For an agreement about any forest: `npm run agree`, then `npm run watch -- --agreement <identifier> --send` every day. It brings the images that matter and moves the money. `npm run look -- --agreement <identifier> --day 20260822 --send` brings one image, `npm run settle -- --agreement <identifier>` only moves the money. Without its options, each command says how to use it.

`npm run agree -- … --watch <place>` also adds the agreement to `deployments/watched.json`, which the daily task reads. This file keeps the transactions of the watcher: the page for the donors links to them.

## Answers for programs

With `--json`, `look` and `watch` write one JSON document on the standard output, and everything else on the standard error. Use `npm run --silent`, or npm adds its own lines.

```sh
npm run --silent look -- --latitude 1.42 --longitude 28.58 --day 20261215 --json
# { "parcel": {…}, "product": "S2B_…", "day": "20261215", "contract": "C…",
#   "clear_percent": 100, "forest_percent": 100, "map": ["####…", …] }
npm run --silent watch -- --json
# [{ "place": "Pará", "agreement": "c6d1…", "last_day": "20270831", "proof_days": [first, last],
#    "money": {…}, "hectares": 449, "standing": 0, "gone": 0, "unseen": 1247,
#    "parcels": [{ …, "settled": false, "settles_at": "2027-12-05T00:00:00.000Z" }],
#    "looked": […], "suspected": 0, "suspects": [], "unread": [], "found": […], "sent": […] }]
```

- `standing`, `gone` and `unseen` count pixels of 60 m, as the contract sees them now. `suspected` counts those that the latest photos call gone and that the contract does not know yet, and `suspects` gives the days of these photos. `unread` gives those that did not open today: they say nothing, neither good nor bad.
- `alarm` is only there when the contract knows of a loss that no photo has answered: `day` is the first photo that accuses, `days` all of them, and `answer` the first and last day of a photo that could cancel them all. Without `answer`, one photo is not enough.
- `found` is what would change something. Nothing is sent without `--send`; `sent` then gives the transactions.
- If a command fails, the document is `{ "error": "…" }` and the exit code is not 0. When the contract refuses, `refusal` gives the name of the refusal. In the list of `watch`, an agreement that could not be read has its own `error`, and the others are still there.

`npm run alert -- watch.json` turns the answer of `watch` into warnings for the fund. It only prints them: `--send` opens, updates and closes issues on GitHub, and needs `GITHUB_TOKEN` and `GITHUB_REPOSITORY`. When to warn is decided in `sdk/alerts.js`.

## Where things are

```
crates/core              Checks and decoding, without any dependency: blake3, rsa, x509, receipt, jp2, rule.
                         radar/: file format, position on the map, calibration, comparison of images
crates/prover            Cuts the useful pieces out of an image, with the same decoder
crates/prover-wasm       The same for JavaScript: becomes sdk/prover.wasm
crates/reader-interface  Types and clients, for contracts that call the readers
crates/testkit           Builds evidence for the tests, and radar images that do not exist
contracts/reader         What a photo shows. Also knows the keys of Copernicus
contracts/radar          How strong the echo of a parcel is, and how much it changed
contracts/agreement      Holds the money. judge.rs: the decision. land.rs: memory of the lost pixels.
                         pixels.rs: comparison with the past. money.rs: payments
contracts/test-dollar    Play money
contracts/example        A contract to copy: it asks the reader whether a forest stands
sdk/                     For Node and browsers. evidence.js: what a transaction carries. prover.js: the decoder.
                         copernicus.js and radar.js: where images and receipts are. place.js: coordinates.
                         rule.js, plan.js, money.js: the same rules as the contracts. alarm.js: which photos accuse, and
                         which can answer. alerts.js: when to warn the fund. relay.js: see below
tools/                   Commands. tools/python: the studies
web/                     Source of the page (React). In web/src/lib, facts.ts: the answers for the fund.
                         scout.ts: looks for a new photo. languages.ts: the words of the village
data/                    Photos and radar images: signed receipts and the pieces of the demo areas.
                         One complete photo in data/originals
.github/workflows        test.yml: everything above. watch.yml: the daily watcher and its warnings
```

`serve.mjs` serves `site/`, and two addresses for *Try your own forest*: `/receipt/<image>` and `/issuer/<image>`. They pass on what the servers of Copernicus do not give to web pages. The contract checks both, so nobody has to trust the relay.

## Rules of this code

- A parcel is `column` then `row`, never `x` and `y`: they were swapped once, and the result was wrong but looked right.
- Every refusal has a name in `ReaderError` or `AgreementError`. Never trap on bad evidence. A new name also goes in `web/src/lib/words.ts`.
- Do not use the "vegetation" class delivered with a photo to judge a forest: a pasture is vegetation too. This map only finds clouds.
- The radar can only defend a forest. It never takes money away.
- What a stranger can add to an entry has a limit, and `nobody_can_flood_an_agreement` checks that the money still moves.
- In the inner loops of `crates/core/src/jp2/block.rs`, do not merge the small functions into one `match`: the network charges every branch, and the cost grows ten times.
- Instruction costs are tests. Run `cargo test --release --test costs -- --nocapture` after a change in `crates/core`.
- The money that the page shows must be the money that the contract sends: `sdk/money.js` and `contracts/agreement/src/money.rs` change together. So do `sdk/alarm.js` and `contracts/agreement/src/judge.rs`.
- After a change in `crates` or `contracts`, rebuild with `npm run build:contracts`, then `deploy`, `stories` and `extend`.
