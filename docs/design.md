# Design

Two contracts. The **reader** says what a satellite saw, holds no money and decides nothing. The **agreement** holds the money, asks the reader, and applies fixed rules. A third one is a play-money dollar for the demo.

## From a signature to a pixel

The caller sends an `Evidence`: the name of an image, the receipt that Copernicus signed, and some 1 KiB pieces of three files (land classes at 20 m, bands B8A and B12 at 60 m). The caller is never trusted. In this order, the reader checks:

| Check | Refusal |
|---|---|
| The parcel is 1 to 24 pixels wide and high, inside the image | `InvalidParcel` |
| The parcel lies inside one tile of the infrared files, whether these are 192 or 256 pixels wide | `ParcelOnEdge` |
| The name has the exact shape of a level 2A product, processing version 05.xx | `WrongFile`, `UnsupportedProcessing` |
| The image shows the tile of the parcel | `ParcelElsewhere` |
| The signing key is known and active, and the image is not younger than the key allows | `UnknownKey`, `KeyNotActive`, `KeyExpired` |
| The RSA signature covers the receipt, byte for byte | `ReceiptModified` |
| The receipt lists the three files of that very image, at the given places | `WrongFile` |
| The pieces lead to the BLAKE3 hash in the receipt | `MalformedProof`, `ImageModified` |
| The image header is the one of Sentinel-2 files | `UnsupportedImage` |
| The given positions are the image tiles that contain the parcel | `WrongImageTile` |
| Every byte that the decoder reads is in the checked pieces | `MissingPiece` |

Then it decodes the pieces. The JPEG 2000 decoder only handles what Sentinel-2 uses (reversible 5/3 wavelet, one layer), and only the code blocks that the parcel needs.

A checked receipt is remembered by image *and* by key, so later calls can leave it out. If a caller does send a receipt, it is always checked again.

Why `ParcelOnEdge`? A parcel on the corner of four tiles needs four times the pieces, and did not fit in a transaction. Worse, an old picture could fit and a new one not, since the tiles grew from 192 to 256 pixels in September 2026: the money would have been locked for a parcel that nobody could show. So the contract refuses these places at once, in both formats.

### Whose key?

Copernicus changes its key every year. There are two ways to add one:

1. `add_certificate`, open to anyone. The certificate must name `trace.dataspace.copernicus.eu`, and one of the two pinned authorities must have issued it, directly or through one intermediate: GeoTrust, which certifies all the receipts so far, or the root that Let's Encrypt uses today (ISRG Root YR), which certifies the website of the same service. The key is *certified*. A newer certificate for a known key makes it valid for longer: the website of Copernicus kept one key through three certificates in 2026.
2. `propose_key`, for the administrator only, after a public delay of 14 days. The key is marked *not certified*. This exists because Copernicus could move to a third authority.

A key that is not certified can never serve for reference pictures. It only counts in an agreement if the payer **and** the community both sign `accept_key`, and it never writes in the memory of lost forests.

So the administrator cannot change the result of an agreement alone.

## What the agreement does

```
                 clear picture, forest                    time to answer is over
   Waiting ───────────────────────────────► Standing ───────────────────────────► Paid
      │  \                                   │     ▲
      │   \ clear picture, no forest         │     │ clear picture with the forest,
      │    \                                 ▼     │ taken at most 30 days after the loss
      │     └─────────────────────────────► Alert ─┘
      │                                      │
      │ nobody brought a clear picture       │ nobody answered in time
      ▼                                      ▼
   Refunded                                 Lost
```

`settle` is open to anyone, and so is `submit`: the picture speaks, not its sender.

**References.** `record` reads old pictures and stores what they show. `create` needs three of them, from three different years, all older than the period. A pixel counts only if it is clear and forest on all of them. If less than 90 % of the parcel remains, the land is `NotAForest`.

**Decision.** With `n` reference pixels in the parcel: at least 90 % of `n` must be clear, and the hidden ones must not be able to change the answer. Otherwise `NoDecision`. The forest stands if at least 70 % of `n` are still forest.

**Season.** Many forests lose their leaves, and then read like bare land. So the references also tell *when* to look: a picture without the forest only counts at most 30 days from the date of one of them, whatever the year. At another time it is refused, `OutOfSeason`. A picture with the forest counts all year long. So the fund chooses the seasons when it chooses the references: a forest that is green all year can have references from all seasons, and more than three of them. The last day of the period must be in such a season too, or `create` refuses, `EndsOutOfSeason`. So a forest that is cut in winter can still be shown before the end: nobody can wait for the leaves to fall, cut the trees, and be paid.

**Time.** A standing forest is paid after the end of the period and after `answer_time`, never before: the forest has to stand until the end. An alert also lasts until 35 days after the loss: 30 days of pictures that can answer it, and 5 days for Copernicus to publish them.

The answer to an alert may be younger than the period. Without this, haze on the last days of a period would decide alone.

**Money.** The payer locks the amount and a bounty. Up to half can be paid at once, and is never taken back. If the forest stands, the community gets the rest and the payer gets the bounty back. If it is lost, the payer gets the rest and the bounty goes to the person who opened the alert. If a receiver cannot take a payment, for example without a trustline, the money waits for it in the contract (`credit`, `withdraw`), so nobody can block an agreement. The bounty must be smaller than what the community would lose: nobody should earn more by proving a loss than by keeping the forest.

**Lost pixels.** After `Lost`, the cleared pixels are stored with the day of the loss, in squares of 16 × 16. Pictures older than the loss cannot be references for them any more, even in a parcel that is shifted by one pixel. Three pictures of different years that all come *after* the loss can: then the land passes the same test as any other land. The record itself can be wrong, for the same reason as any picture. So `restore` lets anyone show a certified picture taken 1 to 30 days after the loss: the pixels where it shows forest are cleared of the record, whoever made it and however long ago.

### Choices that may surprise

- **Why not close after two bad pictures?** That was our first plan. On real data, 16 of the 76 parcels that had two of them were in fact standing: see [measurements.md](measurements.md). So a second bad picture changes nothing, and the community always has its full time to answer.
- **Why does a loss have a season?** Without it, anyone could lock their own money for a week of March on a beech forest, show the bare trees, get the money back, and leave this forest marked as lost. A review of this project did exactly that on the test network. The season makes this much harder, but not impossible: see below.
- **Why is the identifier a hash?** With a shared counter, two people who create an agreement in the same ledger make each other's transaction fail.
- **Why does the storage of the code need a separate command?** Extending 85 KB for months costs more than 100 XLM. No caller should pay that by surprise: `npm run extend` does it.

## What remains to trust

- Copernicus, for the images and for its private key.
- The two pinned certificate authorities, as every browser does.
- The format of the files. It changed in September 2026, and the contract reads both versions. A third one would be refused, and the money of running agreements would go back to the payer.
- The rule. It is simple on purpose, and it can be wrong: a plantation passes, an open woodland does not, a long cloudy season can leave a false alarm without an answer, and so can an early autumn, if a reference is from the last green days of a year.
- The memory of lost forests can be fooled in one case. With a reference from the last green days of an autumn, someone can lock money with an accomplice, show the bare trees of another year up to 30 days later in the season, and mark a forest as lost. They pay the fees and gain nothing, and running agreements do not change. But a new agreement on this land then has to wait for three later pictures of different years.
- Someone who watches. A loss that nobody shows is paid. The bounty is there for this, pictures are free, and `npm run watch` finds them.

## Tricks for a small budget

A transaction may use 400 million instructions, and a naive decoder needs more. What helped, from most to least:

- The network charges a whole block of WebAssembly at its entry, even the branches that are not taken. The inner loops have one small function per case instead of one large `match`.
- The Montgomery constant of each RSA key is computed once, when the key is added.
- Only the BLAKE3 branches, wavelet lines and code blocks that touch the parcel are computed.
