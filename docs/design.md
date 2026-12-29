# Design

Two contracts. The **reader** says what a satellite saw, holds no money and decides nothing. The **agreement** holds the money, asks the reader, and applies fixed rules. A third one is a play-money dollar for the demo.

## From a signature to a pixel

The caller sends an `Evidence`: the name of an image, the receipt that Copernicus signed, and some 1 KiB pieces of three files (land classes at 20 m, bands B8A and B12 at 60 m). The caller is never trusted. In this order, the reader checks:

| Check | Refusal |
|---|---|
| The parcel is 1 to 24 pixels wide and high, inside the image | `InvalidParcel` |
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

### Whose key?

Copernicus changes its key every year. There are two ways to add one:

1. `add_certificate`, open to anyone. The contract checks that the pinned authority (GeoTrust, already on every computer) signed the certificate, and that it names `trace.dataspace.copernicus.eu`. The key is *certified*.
2. `propose_key`, for the administrator only, after a public delay of 14 days. The key is marked *not certified*. This exists because Copernicus could change authority.

A key that is not certified can never serve for reference pictures. It only counts in an agreement if the payer **and** the community both sign `accept_key`.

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

**Time.** A standing forest is paid after the end of the period and after `answer_time`, never before: the forest has to stand until the end. An alert also lasts until 35 days after the loss: 30 days of pictures that can answer it, and 5 days for Copernicus to publish them.

**Money.** The payer locks the amount and a bounty. Up to half can be paid at once, and is never taken back. If the forest stands, the community gets the rest and the payer gets the bounty back. If it is lost, the payer gets the rest and the bounty goes to the person who opened the alert. If a receiver cannot take a payment, for example without a trustline, the money waits for it in the contract (`credit`, `withdraw`), so nobody can block an agreement.

**Lost pixels.** After `Lost`, the cleared pixels are stored in squares of 16 × 16. They can never be a reference again, even in a parcel that is shifted by one pixel.

### Choices that may surprise

- **Why not close after two bad pictures?** That was our first plan. On real data, 20 of the 142 parcels that had two of them were in fact standing: see [measurements.md](measurements.md). So a second bad picture changes nothing, and the community always has its full time to answer.
- **Why is the identifier a hash?** With a shared counter, two people who create an agreement in the same ledger make each other's transaction fail.
- **Why does the storage of the code need a separate command?** Extending 85 KB for months costs more than 100 XLM. No caller should pay that by surprise: `npm run extend` does it.

## What remains to trust

- Copernicus, for the images and for its private key.
- The pinned certificate authority, until November 2027.
- The rule. It is simple on purpose, and it can be wrong: a plantation passes, and a long cloudy season can leave a false alarm without an answer.
- Someone who watches. A loss that nobody shows is paid. The bounty is there for this, and pictures are free.

## Tricks for a small budget

A transaction may use 400 million instructions, and a naive decoder needs more. What helped, from most to least:

- The network charges a whole block of WebAssembly at its entry, even the branches that are not taken. The inner loops have one small function per case instead of one large `match`.
- The Montgomery constant of each RSA key is computed once, when the key is added.
- Only the BLAKE3 branches, wavelet lines and code blocks that touch the parcel are computed.
