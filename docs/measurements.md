# Measurements

Made in December 2026. Each number has a command that finds it again.

## The decoder gives the pixels of OpenJPEG

`cargo test --release -p canopee-core --test openjpeg -- --nocapture`

| Images | Tiles | Random windows | Differences |
|---|---|---|---|
| The complete image of the repository: 3 files | 281 | 1,200 | 0 |
| 33 images of six places from 2019 to 2026, in both file formats: 99 files | 9,081 | 39,600 | 0 |

The second line needs the complete images: see `tools/python/openjpeg_digests.py`. One of them lies on the edge of what the satellite saw. There, OpenJPEG cuts values off at 0 and at the highest one, and so does the contract.

## The parcels of the demo

Tile 20LKP, Rondônia, Brazil. 9 × 9 pixels of 60 m: 29 hectares. Share of forest that the contract reads / share of vegetation on the land map that comes with the picture, in percent.

`npm test`, `cargo test --release -p canopee-reader --test reader`, or the page

| Parcel (column, row) | 7 Aug 2019 | 10 Oct 2020 | 17 July 2021 | 22 July 2023 | 16 July 2024 | 4 Sept 2025 | 16 July 2026 | 31 July 2026 | 22 Aug 2026 | 4 Sept 2026 |
|---|---|---|---|---|---|---|---|---|---|---|
| Standing (1647, 1224) | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 98 / 100 | 100 / 100 | 100 / 100 | 100 / 100 |
| Cleared (1644, 1245) | 100 / 100 | 100 / 100 | 100 / 100 | 20 / 99 | 0 / 70 | 0 / 84 | clouds | 1 / 100 | 1 / 100 | 0 / 100 |
| Cut in 2026 (1179, 1614) | 100 / 100 | clouds | 96 / 100 | 98 / 100 | 99 / 100 | 100 / 100 | 5 / 8 | 7 / 8 | 7 / 8 | 5 / 8 |
| Hazy (1612, 1174) | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 40 / 99 | 100 / 100 | 100 / 100 | 100 / 100 |
| Farm field (945, 1383) | 11 / 15 | 14 / 98 | 14 / 64 | 9 / 15 | 100 / 100 | 2 / 10 | 7 / 11 | 11 / 69 | 11 / 100 | 11 / 99 |

The eleventh picture, of 4 October 2026, has clouds over most of these parcels. The page uses it to show that clouds decide nothing.

The field shows why one reference picture is not enough. The cleared parcel shows why the vegetation class of that map cannot replace the infrared bands: a pasture is vegetation too. The hazy one shows why a loss can be answered.

## Does the rule work elsewhere?

`npm run look -- --latitude 1.42 --longitude 28.58 --day 20261215`, with the place and the day of the line

Parcels of 9 × 9 pixels, read by the deployed contract on the test network in December 2026.

| Place | Latitude, longitude | Day | Forest that the contract sees |
|---|---|---|---|
| Ituri, DR Congo | 1.42, 28.58 | 15 Dec 2026 | 100 % |
| Manu, Peru | −11.86, −71.72 | 4 Nov 2026 | 100 % |
| Danum, Borneo | 4.97, 117.8 | 9 Apr 2026 | 100 % |
| Black Forest, Germany | 48.6, 8.24 | 25 Sept 2026 | 100 % |
| Evo, Finland | 61.24, 25.06 | 27 Sept 2026 | 99 % |
| Vosges, France | 48.02, 6.98 | 23 Sept 2026 | 93 % |
| Fiby, Sweden | 59.88, 17.35 | 14 July 2026 | 93 % |
| Białowieża, Poland | 52.74, 23.87 | 27 Sept 2026 | 90 % |
| Tyresta, Sweden: open pine forest on rock | 59.178, 18.3 | 28 July 2026 | 56 %: refused as a reference |
| Languedoc, France: dry woods and scrub | 43.36, 2.18 | 19 Aug 2026 | 35 %: refused as a reference |
| Open woodland, Zambia, end of the dry season | −12.6, 28 | 18 Oct 2026 | 0 %: refused as a reference |

So the rule knows dense forests in leaf. Where trees are sparse or dry, the contract refuses to open an agreement (`NotAForest`): nobody loses money on such a forest, but nobody can use Canopée for it either. These are a few parcels, not a statistical test.

## How often is one picture wrong?

`npm run study` (downloads about 150 MB into `cache/`, needs [uv](https://docs.astral.sh/uv/))

We cut the tile into parcels of 29 hectares and kept the 22,763 that were forest on the pictures of 7 August 2019, 7 July 2021 and 22 July 2023. Then we applied the rules of the contract to twelve pictures from July to October 2026. Losses only count until 6 September, 30 days after the date of the first reference. There is no ground truth, so we call a loss *false* when a clear picture of the next 30 days shows the forest. This finds some false alarms, not all: when no clear picture follows, we cannot know, and in real life nobody could answer either.

| If the contract closed after | Parcels that lose their money | Of which standing |
|---|---|---|
| one bad picture | 431 | 354 |
| two bad pictures | 76 | 16 |

The worst day is 16 July 2026: under thin haze, 306 parcels look lost and 293 of them are not. This is why a loss can always be answered.

The same study fixed the cloud rule. A 60 m pixel is clear only if its nine 20 m pixels are. With five out of nine, 631 standing parcels were hit instead of 354 (`npm run study -- --parts 5`).

## Cost

`cargo test --release --test costs -- --nocapture`

A transaction may use 400 million instructions.

| Action, for 29 hectares | Million instructions |
|---|---|
| First use of an image signed with an RSA-2048 key: signature, hashes, pixels | 51 to 57 |
| The same with an RSA-4096 key (images of 2024 and 2026) | 95 to 108 |
| The same for images made since 21 September 2026, whose tiles are larger | 175 to 183 |
| Three references in one transaction, receipts already checked | 112 |
| Create an agreement | 1 |
| Bring a picture to an agreement | 98 |
| Settle | 1 |
| Add a certificate of Copernicus | 27 to 45, or 111 if another authority stands in between |

- The largest parcel, 24 × 24 pixels, takes 75 to 113 million once the receipt is checked, and up to 240 on the images made since 21 September 2026.
- Elsewhere on Earth, the most that we saw on the network for 9 × 9 pixels is 215 million, in Peru.
- The evidence for one picture of the demo weighs 41 to 71 KB, receipt included. A transaction may weigh 132 KB. When evidence is heavier than 80 KB, the tools send the receipt first, in a transaction of its own.
- On the test network, a picture costs about 0.1 XLM, and creating an agreement about 0.6 XLM.
- For the largest parcel (207 hectares), we paid 0.17 XLM for each reference, 0.56 to create the agreement and 0.22 for a picture: about 1.3 XLM for an agreement that ends well.

## The storage

`npm run extend` pays for the storage of the contracts and of the demo until about June 2027. After that, `npm run deploy` and `npm run stories` make everything again.
