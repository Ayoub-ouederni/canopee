# Design

Three contracts. Two **readers** say what the satellites saw, one for photos and one for radar. They hold no money and decide nothing. The **agreement** holds the money, asks the readers, and applies fixed rules. A fourth one is a play-money dollar for the demo.

People first bring an image to a reader, which remembers what it shows of a parcel for some weeks. Then they give its name to the agreement. So nobody has to put the proof of several images in one transaction, and anyone can do the reading for someone else.

## From a signature to a pixel

The caller sends some 1 KiB pieces of the files of an image, and the receipt that Copernicus signed. The caller is never trusted. In this order, the photo reader checks:

| Check | Refusal |
|---|---|
| The parcel is 1 to 24 pixels wide and high, inside the image | `InvalidParcel` |
| The parcel lies inside one tile of the infrared files, whether these are 192 or 256 pixels wide | `ParcelOnEdge` |
| The name has the exact shape of a level 2A product, processing version 05.xx | `WrongFile`, `UnsupportedProcessing` |
| The image shows the tile of the parcel | `ParcelElsewhere` |
| The signing key is known and active, and the image is not younger than the key allows | `UnknownKey`, `KeyNotActive`, `KeyExpired` |
| The RSA signature covers the receipt, byte for byte | `ReceiptModified` |
| The receipt lists the files of that very image, at the given places | `WrongFile` |
| The pieces lead to the BLAKE3 hash in the receipt | `MalformedProof`, `ImageModified` |
| The image header is the one of Sentinel-2 files | `UnsupportedImage` |
| The given positions are the image tiles that contain the parcel | `WrongImageTile` |
| Every byte that the decoder reads is in the checked pieces | `MissingPiece` |

Then it decodes them. The JPEG 2000 decoder only handles what Sentinel-2 uses (reversible 5/3 wavelet, one layer), and only the code blocks that the parcel needs. A checked receipt is remembered, so later calls can leave it out. If a caller does send one, it is always checked again.

Why `ParcelOnEdge`? A parcel on the corner of four tiles needs four times the pieces. Worse, an old photo could fit in a transaction and a new one not, since the tiles grew from 192 to 256 pixels in September 2026: the money would have been locked for a parcel that nobody could show.

### The radar

A radar image is an uncompressed TIFF file of 870 MB, along the orbit of the satellite. The radar reader makes the same checks, and then more work than the photo reader:

- **Where is the parcel?** The file only gives the latitude and longitude of one point every 10 to 20 km. The contract computes the position of each echo on the grid of the photos, right to about 20 m on flat land, with whole numbers only: a contract has no floating point.
- **How strong is the echo?** The setting of each satellite is in another signed file. Without it, two satellites differ by up to 1 dB, more than the change that we look for. On twelve readings, the levels are those that GDAL and the usual formulas give, to 0.005 dB.
- **Many lines, one result.** The lines that show a large parcel do not fit in one transaction. The contract adds them up over several ones, from the top to the bottom. What they give in the end only depends on the image, not on who brings the lines.

`change` then compares three passes with six references. It refuses images that are too close to each other, from another season, from another orbit, or from fewer than three years.

Copernicus only gives this file to people who have an account. But the public copy of Microsoft holds the same values, packed in another way: the tools put the original file together again, byte for byte. We know that it is right because its BLAKE3 hash is the signed one.

### Whose key?

Copernicus changes its key every year. There are two ways to add one:

1. `add_certificate`, open to anyone. The certificate must name `trace.dataspace.copernicus.eu`, and one of the three pinned authorities must have issued it, directly or through one intermediate: GeoTrust TLS RSA CA G1, which certified the keys of the receipts from 2023 to 2025; GeoTrust G5 TLS RSA4096 SHA384 2022 CA1, which certifies the key in use since December 2026; or the root that Let's Encrypt uses today (ISRG Root YR), which certifies the website of the same service. The key is *certified*.
2. `propose_key`, for the administrator only, after a public delay of 14 days. The key is marked *not certified*. This exists because Copernicus could move to another authority, as it did in December 2026: the reader then had to be deployed again.

**A certificate proves more than we need.** It belongs to a website, and the contract accepts it for receipts. For the years so far, both used the same kind of certificate. Since 27 November 2026 the website has one of Let's Encrypt, while the receipts still carry the one of GeoTrust. So whoever holds the private key of that website, or gets a certificate in its name from one of these authorities, could sign false images, and no key can be withdrawn. We accept this because the next key of the receipts may well come from Let's Encrypt, and nobody should have to ask us to add it. Before real money, a fund should ask Copernicus which keys will sign.

A key that is not certified never serves for reference photos. It only counts in an agreement if the payer **and** the community both sign `accept_key`, and it never writes in the memory of lost forests. So the administrator cannot change the result of an agreement alone.

## The rule for a pixel

**On a photo.** The index of a pixel is `(B8A − B12) / (B8A + B12)`, from −1 to 1. A 60 m pixel is clear only if its nine 20 m pixels are. The references are at least three photos of different years. A pixel counts if it is clear and above 0.45 on all of them, and its usual index is their mean. Later:

- its index fell by at most 0.10: it still stands;
- it fell by at least 0.30: it is gone;
- in between, or under a cloud: nobody can say.

Our first version used one limit for all the forests. Comparing each pixel with its own past misses fewer cuts, and does not take a naturally pale forest for a lost one.

**On the radar.** The mean of three passes is compared with the mean of six references of the same season. If the mean square of the change of the forest pixels, both polarisations added, is at most 0.8 dB², the whole parcel stands. Above it, the radar says nothing.

**At the start**, 90 % of each parcel must be forest on the references, or `create` refuses: `NotAForest`. The latest reference is at most 400 days older than the period, so nobody can lock money for a forest that is already cut.

## The rule for the money

Each parcel has its own state, and each pixel its own share.

1. **A loss** is a pixel that is gone on a photo of the period. It is forgotten if a photo of the next 30 days shows it standing. If the radar shows the parcel standing in these 30 days, it is forgotten too, unless another photo of the next 60 days shows it gone again. The radar judges the whole parcel, so a second photo has the last word on one pixel.
2. **A pixel is kept** if it is not lost, and if a photo or the radar showed it standing in the last 90 days of the period or in the 30 days after.
3. **The others are unseen.** They are not paid, and nobody gets a bounty for them.

The community gets the share of the kept pixels, the reporters the share of the bounty for the pixels that they proved first, and the payer all the rest.

```
 first day              last day    + 35 days     + answer time
     │   the period        │            │               │
     ├─────────────────────┤            │               │
     │   photos can show a loss         │               │
     ├──────────────────────────────────┤               │
     │   photos and radar can show that the forest stands
     ├──────────────────────────────────────────────────┤
                                        │               │
                     a parcel entirely kept is paid     the others are paid
```

The days are known from the start. The 35 days are the 30 days of photos that can answer a loss, and 5 days for Copernicus to publish them. With radar, the last delay is at least 95 days, because three passes take two months. `settle` is open to anyone, and so are `submit` and `submit_radar`: the image speaks, not its sender. The order in which people bring the images changes nothing.

**Season.** Many forests lose their leaves, and then look like bare land. Unless the agreement says `evergreen`, a loss only counts at most 30 days from the date of a reference, whatever the year. The period must end in such a season too, or `create` refuses: nobody can wait for the leaves to fall, cut the trees, and be paid.

**Payments.** The payer locks the amount and the bounty. Up to half of the amount can be paid at once, and is never taken back. If a receiver cannot take a payment, for example without a trustline, the money waits for it in the contract (`credit`, `withdraw`), so nobody can block an agreement. The bounty must be smaller than what the community still expects: nobody should earn more by proving a loss than by keeping the forest.

**Memory of the land.** Lost pixels are stored with the day of the loss, in squares of 64 × 64 pixels, for everyone. The tiles of the satellite overlap by about 10 km, so the squares follow the ground and not the tile: a cut forest cannot be sold again under the name of the next tile. Between two zones of the globe (every 6 degrees of longitude) the pixels are not the same ones, and there the memory does not cross. References older than the loss do not count for them any more. Three photos of different years that all come after it do: then the land passes the same test as any other land.

Someone could mark the forest of someone else on purpose, by locking their own money for a single day of haze. So a mark warns but never forbids. A certified photo taken 1 to 30 days after the loss erases it (`restore`, open to anyone, however long ago). And the payer of a new agreement can accept the marks with `despite_losses`: it is their money.

**Another reader.** If Copernicus changes its files in the middle of an agreement, both sides can sign `accept_readers` and name other contracts. What was already shown stays. Such an agreement does not write in the memory of the land any more: two people can accept anything for their own money, not for everyone.

### Choices that may surprise

- **Why does the radar never take money away?** We measured it. When it could accuse, more standing parcels lost everything (1.7 % instead of 1.2 %), and cut ones were paid less than what really remained (6 % instead of 31 %).
- **Why not close after two bad photos?** On real data, 16 of the 76 parcels that had two of them were in fact standing. So a second bad photo changes nothing, and the community always has its full time to answer.
- **Why is the identifier a hash?** With a shared counter, two people who create an agreement in the same ledger make each other's transaction fail.
- **Why ten reporters?** Someone could prove one more pixel every day under a new name, until the payments do not fit in a transaction any more. So the ten who proved the most in a parcel share its bounty. For the same reason, a square of the memory keeps twenty losses apart, and beyond that puts together the two whose days are the closest. A test plays this attack, with one photo every day: the money still moves.
- **Why are the photos of a parcel in several entries?** An entry holds 64 KB, about 200 photos of a large parcel. Whoever filled it could stop all the others from being shown. So each one holds 100 days of the period, and there is room for a photo every day.
- **Why does the storage of the code need a separate command?** Extending it for months costs more than 100 XLM. No caller should pay that by surprise: `npm run extend` does it.

## What remains to trust

- Copernicus, for the images and for its private key.
- The three pinned certificate authorities, as every browser does, and whoever holds the key of the Copernicus website: see [Whose key?](#whose-key)
- The format of the files. It changed in September 2026, and the contract reads both versions. For a third one, the fund and the village have to agree on another reader.
- The rule. It is simple on purpose, and it can be wrong: a plantation passes, an open woodland does not, a small cut hides in a parcel that only the radar sees.
- Someone who watches. A loss that nobody shows is paid. The bounty is there for this, images are free, and `npm run watch` finds them.
- The terms. With a large advance, a village that already lost more than the rest was worth gains nothing by keeping what remains, and could even earn the bounty on it. `npm run agree` proposes 20 %.

## Tricks for a small budget

A transaction may use 400 million instructions, and a naive decoder needs more. What helped, from most to least:

- The network charges a whole block of WebAssembly at its entry, even the branches that are not taken. The inner loops have one small function per case instead of one large `match`.
- The Montgomery constant of each RSA key is computed once, when the key is added.
- Only the BLAKE3 branches, wavelet lines and code blocks that touch the parcel are computed.
- On the radar, only the known points of the file go through the full formula of the map projection. The echoes between them are placed in proportion.
