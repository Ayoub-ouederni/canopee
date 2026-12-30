# Measurements

Made in December 2026. Each number has a command that finds it again.

## The contracts read the same values as the usual software

`cargo test --release -p canopee-core --test openjpeg -- --nocapture`

| Photos | Tiles | Random windows | Differences with OpenJPEG |
|---|---|---|---|
| The complete image of the repository: 3 files | 281 | 1,200 | 0 |
| 33 images of six places from 2019 to 2026, in both file formats: 99 files | 9,081 | 39,600 | 0 |

The second line needs the complete images: see `tools/python/openjpeg_digests.py`.

For the radar, `tools/python/radar_check.py` reads the original files with GDAL and applies the usual formulas. On twelve readings of the network, the largest difference for a pixel is 0.005 dB, the rounding of the contract.

## Does the rule agree with the official maps?

`npm run study -- 22MDB` (about ten minutes the first time, then in seconds; needs [uv](https://docs.astral.sh/uv/))

**The truth.** Brazil publishes two maps of its clearings: PRODES, drawn by people once a year, and DETER, its daily alerts. We cut the land into parcels of 29 hectares that were forest on three photos from before 2022, and followed them from 2022 to 2026 with one photo and one radar image per month. A parcel is *standing* if no map ever marked a clearing on it or next to it, and *cut* if at least 40 % of it was.

**The protocol.** We chose the limits on half of the squares of Rondônia (20LKQ, 20MRT), wrote them down, then looked at the other half and at a new region, Pará (21MYS). There the radar failed: it called 19 % of the standing parcels lost in the drought of the end of the year, because we compared them with images of another season. We changed that one point, wrote the rule down again, and opened two more regions, once.

**The two last regions.** 19LFK is in Acre, 22MDB in the east of Pará.

| | 19LFK | 22MDB |
|---|---|---|
| Parcels: standing / cut | 567 / 20 | 464 / 31 |
| Looks | 13,693 | 17,124 |
| Standing: the photo alone decides | 23 % | 13 % |
| Standing: photo, or radar when it is blind | 72 % | 69 % |
| Standing, photo blind: the radar decides / is wrong | 63 % / 0.1 % | 64 % / 0.4 % |
| Cut, photo blind: the radar decides / calls it standing | 59 % / 0 of 16 | 97 % / 0 of 71 |

"Wrong" here means that the radar found a change above 2 dB² in a standing forest. The contract does not use this second limit: above 0.8, it says nothing.

**Whole agreements**, of one year each, played with the rules of the contract:

| Mean share of the money that is paid | 19LFK | 22MDB |
|---|---|---|
| Standing, photos alone → with the radar | 92.0 → 97.7 % | 68.5 → 90.9 % |
| Standing parcels that get nothing, photos alone → with the radar | 1.1 → 0.2 % | 4.2 → 1.2 % |
| Cut: what remains, on the maps | 27 % | 31 % |
| Cut, someone brings the losses | 42 % | 28 % |
| Cut, nobody watches | 53 % | 38 % |
| The same three lines for a radar that could also accuse: standing / cut and watched | 97.4 % / 27 % | 90.6 % / 6 % |

What to keep in mind: there are few cut parcels in these regions, the maps are our only truth, and the real satellites pass five times more often than in this study.

**One photo misses a lot.** On a single photo of the dry season, between 11 and 54 % of the land that was cut in patches of more than 6 hectares looks gone, and between 10 and 51 % still looks like forest, depending on the region and the year. Cuts of up to three years are counted here, and a pasture turns green again: the worst numbers are those of the oldest references. In the quiet forest around, less than 0.1 % looks gone. So the rule rarely accuses wrongly, but someone has to look several times a year, and references must be recent. (`npm run study -- 20LKQ --fine …`, column "60 m")

**Who chooses the images?** A village could try all the triplets of radar passes and keep the best one. On 268 cut parcels, this fools the radar for 4 of them, all in one region.

### The watcher

`npm run study -- 22MDB`, last table

`npm run watch` only brings a loss if no later photo disagrees. Share of the standing forest that is wrongly accused, and share of the real cuts that are found:

| | 20LKQ | 20MRT | 21MYS | 22MDB | 19LFK |
|---|---|---|---|---|---|
| Any loss at once | 0.93 / 61 % | 0.98 / 49 % | 0.34 / 19 % | 0.84 / 38 % | 0.93 / 37 % |
| The watcher | 0.01 / 59 % | 0.04 / 48 % | 0.23 / 19 % | 0.40 / 31 % | 0.10 / 28 % |

## Tried and not kept

**Pixels of 20 m.** `npm run study -- 20LKQ --fine 20190623 20210801 20230712 20240716 20250716 20260815`

Sentinel-2 also has its infrared bands at 20 m. They bring almost nothing here: 1 to 3 % more of the cut land is called gone, and the mean error on a cut parcel goes from 14.6 to 14.1 % in 2024, and from 23.9 to 23.2 % in 2025. And the pieces of one band for 29 hectares weigh 48 to 89 KB, instead of 13 or 14: two bands and the map of the clouds do not fit in a transaction of 132 KB.

**The savanna.** `npm run study -- 23MLN`

Photos cannot follow it: a standing savanna has a median index of 0.16, an old field 0.06, and between 28 and 45 % of the cut pixels go unnoticed. We hoped that the radar could do it alone. With the same limit as in the forests:

| Maranhão, 23MLN | Looks | Median change | Below the limit | Agreements paid |
|---|---|---|---|---|
| Standing savanna | 16,708 | 0.90 dB² | 38 % | 60 % |
| Old field (17 parcels) | 425 | 3.41 | 4 % | 12 % |
| Cut savanna | 909 | 5.83 | 3 % | 10 % |

Four honest villages out of ten would get nothing. A limit of 1.2 pays 85 % of the standing ones, but also 31 % of the cut ones. So the contract refuses the savanna: `NotAForest`.

## The parcels of the demo

Rondônia, Brazil, tile 20LKP. 9 × 9 pixels of 60 m: 29 hectares. Pixels above 0.45 in the contract / share of vegetation on the land map that comes with the photo, in percent.

`npm test`, `cargo test --release -p canopee-reader --test reader`, or the page

| Parcel (column, row) | 7 Aug 2019 | 10 Oct 2020 | 17 July 2021 | 22 July 2023 | 16 July 2024 | 4 Sept 2025 | 16 July 2026 | 31 July 2026 | 22 Aug 2026 | 4 Sept 2026 |
|---|---|---|---|---|---|---|---|---|---|---|
| Standing (1647, 1224) | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 98 / 100 | 100 / 100 | 100 / 100 | 100 / 100 |
| Cleared (1644, 1245) | 100 / 100 | 100 / 100 | 100 / 100 | 20 / 99 | 0 / 70 | 0 / 84 | clouds | 1 / 100 | 1 / 100 | 0 / 100 |
| Cut in 2026 (1179, 1614) | 100 / 100 | clouds | 96 / 100 | 98 / 100 | 99 / 100 | 100 / 100 | 5 / 8 | 7 / 8 | 7 / 8 | 5 / 8 |
| Hazy (1612, 1174) | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 40 / 99 | 100 / 100 | 100 / 100 | 100 / 100 |
| Farm field (945, 1383) | 11 / 15 | 14 / 98 | 14 / 64 | 9 / 15 | 100 / 100 | 2 / 10 | 7 / 11 | 11 / 69 | 11 / 100 | 11 / 99 |

The field shows why one reference is not enough. The cleared parcel shows why the vegetation class of that map cannot replace the infrared bands: a pasture is vegetation too. The hazy one shows why a loss can be answered.

The two parcels of the rainy season are in the east of Pará, tile 22MDB. From December 2025 to April 2026, the best of 37 passes shows 21 of the 81 pixels of the first one. On the radar, from January to March 2026, its change is 0.71 dB², and 13.13 for the second one, cut in 2025. The limit is 0.80.

## Does the rule work elsewhere?

`npm run look -- --latitude 1.42 --longitude 28.58 --day 20261215`, with the place and the day of the line

Parcels of 9 × 9 pixels, read by the deployed contract on the test network in December 2026.

| Place | Latitude, longitude | Day | Pixels that the contract takes for forest |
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

So the rule knows dense forests in leaf. Where trees are sparse or dry, the contract refuses to open an agreement: nobody loses money on such a forest, but nobody can use Canopée for it either. These are a few parcels, not a statistical test.

## What it costs

`cargo test --release -p canopee-reader -p canopee-radar -p canopee-agreement --test costs -- --nocapture`

Measured on the compiled contracts, with the limits of the network: 400 million instructions, 132,096 bytes for a transaction, 200 entries written, 132,096 bytes written.

| Call | Million instructions |
|---|---|
| Read a photo of 9 × 9 pixels, with its receipt | 51–57 for keys of 2,048 bits, 95–108 for keys of 4,096 bits, 175–183 for images since 21 September 2026 |
| The same, when the receipt is already known | 36–46, or 127 for images since 21 September 2026 |
| 16 × 16 pixels, receipt known | 49–72, or 148–167 |
| 24 × 24 pixels, receipt known | 75–113, or 226–240 |
| Read a radar image, one band, 60 to 70 lines | 39–69, and 78 to 88 KB sent. One step for a side of 9 pixels, two for 16, three for 24 |
| Accept a new certificate | 27–45, or 111 with an intermediate one |
| Open an agreement on 1 parcel / on 50 parcels of 24 × 24 | 3 / 139, and 50 KB written |
| Bring a photo, or the radar, once it was read | 1–3 |
| Settle 1 parcel of 9 × 9 | 1 |
| Settle 1 / 5 / 10 parcels of 24 × 24 | 6 / 14 / 26 |

**Nobody can block an agreement by filling it.** The worst that we found: a stranger brings a photo every day for 14 months, each with another account and another loss. Bringing one never costs more than 37 million instructions, and settling the parcel afterwards takes 104 million and 17 entries written. Opening an agreement on 45 parcels around this land then takes 233 million. Our first versions failed this test: one was full after 200 photos, and the next one needed 683 million to settle, more than the network allows.

On the test network, reading a radar image costs about 0.09 XLM (0.32 the first time), a photo 0.02 to 0.22, opening an agreement 0.9 to 1.2, and settling almost nothing, or 0.4 to 0.7 when a loss is written in the memory of the land.

## The storage

`npm run extend` pays for the storage of the contracts and of the demo until about June 2027. After that, `npm run deploy` and `npm run stories` make everything again.
