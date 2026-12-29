# Measurements

Made in December 2026. Each number has a command that finds it again.

## The decoder gives the pixels of OpenJPEG

`cargo test --release -p canopee-core --test openjpeg -- --nocapture`

| Images | Tiles | Random windows | Differences |
|---|---|---|---|
| The complete image of the repository: 3 files | 281 | 1,200 | 0 |
| 27 images from 2019 to 2026, in both file formats: 81 files | 7,459 | 32,400 | 0 |

The second line needs the complete images: see `tools/python/openjpeg_digests.py`.

## The parcels of the demo

Tile 20LKP, Rondônia, Brazil. 9 × 9 pixels of 60 m: 29 hectares. Share of forest that the contract reads / share of vegetation on the official land map, in percent.

`npm test`, `cargo test --release -p canopee-reader --test reader`, or the page

| Parcel (column, row) | 7 Aug 2019 | 10 Oct 2020 | 17 July 2021 | 22 July 2023 | 16 July 2024 | 4 Sept 2025 | 22 Aug 2026 | 4 Sept 2026 |
|---|---|---|---|---|---|---|---|---|
| Standing (1647, 1224) | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 |
| Cleared (1644, 1245) | 100 / 100 | 100 / 100 | 100 / 100 | 20 / 99 | 0 / 70 | 0 / 84 | 1 / 100 | 0 / 100 |
| Cut in 2026 (1179, 1614) | 100 / 100 | clouds | 96 / 100 | 98 / 100 | 99 / 100 | 100 / 100 | 7 / 8 | 5 / 8 |
| Farm field (945, 1383) | 11 / 15 | 14 / 98 | 14 / 64 | 9 / 15 | 100 / 100 | 2 / 10 | 11 / 100 | 11 / 99 |

The field shows why one reference picture is not enough. The cleared parcel shows why the official class cannot replace the infrared bands.

## How often is one picture wrong?

`npm run study` (downloads about 150 MB into `cache/`, needs [uv](https://docs.astral.sh/uv/))

We cut the tile into parcels of 29 hectares and kept the 22,763 that were forest in 2019, 2021 and 2023. Then we applied the rule of the contract to twelve pictures from July to October 2026. There is no ground truth, so we call a loss *false* when a clear picture of the next 30 days shows the forest. This finds some false alarms, not all: when no clear picture follows, we cannot know, and in real life nobody could answer either.

| If the contract closed after | Parcels that lose their money | Of which standing |
|---|---|---|
| one bad picture | 664 | 413 |
| two bad pictures | 142 | 20 |

The worst day is 16 July 2026: under thin haze, 306 parcels look lost and 293 of them are not. This is why a loss can always be answered.

The same study fixed the cloud rule. A 60 m pixel is clear only if its nine 20 m pixels are. With five out of nine, 771 standing parcels were hit instead of 413 (`npm run study -- --parts 5`).

## Cost

`cargo test --release --test costs -- --nocapture`

A transaction may use 400 million instructions.

| Action, for 29 hectares | Million instructions |
|---|---|
| First use of an image: signature, hashes, pixels | 52 to 57, or 100 with an RSA-4096 key |
| Three references in one transaction, receipts already checked | 112 |
| Create an agreement | 1 |
| Bring a picture to an agreement | 98 |
| Settle | 1 |
| Add a certificate of Copernicus | 27 to 45 |

- The largest parcel, 24 × 24 pixels, takes 83 to 93 million, and 238 on the images made since 21 September 2026, whose tiles are larger.
- The evidence for one picture weighs 42 to 71 KB, receipt included. A transaction may weigh 132 KB.
- On the test network, a picture costs about 0.1 XLM, and creating an agreement about 0.6 XLM.

## The storage

`npm run extend` pays for the storage of the contracts and of the demo until about June 2027. After that, `npm run deploy` and `npm run stories` make everything again.
