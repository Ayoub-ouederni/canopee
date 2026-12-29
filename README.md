# Canopée

**A Stellar contract that opens a signed satellite image, looks at a parcel, and pays a community while its forest stands.**

![The page: on the left a satellite picture with two parcels, on the right what the official map and the contract see](docs/page.jpg)

On the parcel in pink, the official land map says 100 % vegetation. The contract reads the infrared bands of the same satellite file and finds 1 % of forest: the trees became a pasture. Its neighbour, 1.3 km away, still stands and gets paid.

## The problem, and who it is for

A small conservation fund promises money to a village if the forest is still there next year. The fund holds the money and also says whether the forest is there. The village has to trust it. So do the donors.

Canopée is for **small conservation funds, their donors, and the communities that wait for the money**. It does not try to detect deforestation better than others: free maps do that well. It removes the judge. The money is locked first, the picture comes from the European satellite, and neither side can change the answer.

No fund has asked for this. It is a prototype, made to show that it can work.

## How to run

You need [Node](https://nodejs.org) 22 or newer. There is nothing to install or to build.

```sh
git clone https://github.com/Ayoub-ouederni/canopee.git
cd canopee
npm start
```

Then open <http://localhost:4101>. No wallet and no account: the page makes its own test accounts. The images are in the repository, and the only outside service is the Stellar test network. If it is down, the page says so and still reads the images in your browser.

What to try, in five minutes:

1. **Look.** Compare the cleared forest and the standing one. Drag the square, change the day. The contract reads each place that you choose, in about a second.
2. **Play an agreement.** Choose *Only the good photo*: the village shows a picture from before the trees were cut, then you play the neighbour who shows the next one. Each step is a real transaction with its public link.
3. **Try to cheat.** Six ways, six named refusals. *Send mine anyway* makes your own refused transaction.
4. **Follow the money**, as a donor would.

## On the test network

| Contract | Address |
|---|---|
| Reader: opens signed satellite images | [`CAJHRDG4YZW2T663HCLFGM4NGKUYKNOHEPNVS2KGIFFFLQETFKWGFEJX`](https://stellar.expert/explorer/testnet/contract/CAJHRDG4YZW2T663HCLFGM4NGKUYKNOHEPNVS2KGIFFFLQETFKWGFEJX) |
| Agreement: holds the money | [`CBYXURQGPZY32FEQJ5ZC34ZMSFBFBGS7F5SR4KMPR6IHHJBR4Z4HECDC`](https://stellar.expert/explorer/testnet/contract/CBYXURQGPZY32FEQJ5ZC34ZMSFBFBGS7F5SR4KMPR6IHHJBR4Z4HECDC) |
| Play-money dollar | [`CCTQ2PRAL2LNUJ66E2VYX6QEBAKVKEBYVTVDBWTNOQISCZE2KCKRJG7F`](https://stellar.expert/explorer/testnet/contract/CCTQ2PRAL2LNUJ66E2VYX6QEBAKVKEBYVTVDBWTNOQISCZE2KCKRJG7F) |

| Story | Lock the money → pictures → settle | End |
|---|---|---|
| The forest stands: 81 of 81 pixels | [`7a5f…0e78`](https://stellar.expert/explorer/testnet/tx/7a5f2026030062a30e4d1a000ef3bfc28ca8cfad14dfda058d3b3cf0550f0e78) → [`d74f…9453`](https://stellar.expert/explorer/testnet/tx/d74f457d6210df7fe7dabc455ab1cf1db2100d243121ce9bcbee72c126ea9453) → [`1dea…357d`](https://stellar.expert/explorer/testnet/tx/1dea9fbc802c9cf65840e2c3f78fc598bffd52464477ca54b055e7071c46357d) | Paid |
| The forest is gone: 1 of 81 pixels | [`f8d9…7c98`](https://stellar.expert/explorer/testnet/tx/f8d9a4db02a76498ba4b8634438d21710bb7f770b1abdaba661db9e427bd7c98) → [`f8a6…09b5`](https://stellar.expert/explorer/testnet/tx/f8a645a2d26ed59af334c6cbdaf3e10256d9e511c7f926398cda4c5060d009b5) → [`e2df…5da4`](https://stellar.expert/explorer/testnet/tx/e2df1f5b3abb857cbd09ea870d0961a97f6fdfcc6050771b81c181a58edf5da4) | Lost |
| The village shows a good photo (78 of 78), a neighbour shows the next one (6 of 78) | [`802d…ac8d`](https://stellar.expert/explorer/testnet/tx/802de802f9f7388043756b48125299c732e3bd54ab6cf4e86f6d405efff5ac8d) → [`2574…3947`](https://stellar.expert/explorer/testnet/tx/2574a4e83b069a7c9973cee277be39d0442692fcbe651fc627ff8ca1b2823947) → [`f402…c800`](https://stellar.expert/explorer/testnet/tx/f402a267928071d778364ad5437887823a5586b5344f89457fd5d43b87aac800) → [`9e3a…07fd`](https://stellar.expert/explorer/testnet/tx/9e3aefeab792a81c72e76191772fdbf98c33bdcfa629023625a82dcfaf3207fd) | Lost |

| Attempt to cheat | Refusal | Failed transaction |
|---|---|---|
| Change one bit of the picture | `ImageModified` | [`17f5…cf3c`](https://stellar.expert/explorer/testnet/tx/17f5ddb1bcb8458bc2c6835e1c8381ddd8eaa43aeb5b8263bcd948f09c68cf3c) |
| Change one letter of the receipt | `ReceiptModified` | [`5ee3…6c79`](https://stellar.expert/explorer/testnet/tx/5ee3db7b4cb92e5b1241eddfab25440174bda4578f570b67f9dcd0d53a3a6c79) |
| Show another place | `WrongImageTile` | [`cc16…95af`](https://stellar.expert/explorer/testnet/tx/cc16ee39495b0f73e5325e5fc1a091cb506863c78d9fdd87ee38fae8ab3895af) |
| Show an old picture | `OutsidePeriod` | [`6086…b5ed`](https://stellar.expert/explorer/testnet/tx/6086b36c2ea8038bc4e1ecc2e0483266071791358219fb15c69c6856b2acb5ed) |
| Show clouds | `NoDecision` | [`345c…accc`](https://stellar.expert/explorer/testnet/tx/345cbc21cdb7e7789d56486220aa027c7e7038db7adc13b844d4451b39b4accc) |
| Call a field a forest | `NotAForest` | [`0c20…e684`](https://stellar.expert/explorer/testnet/tx/0c20cbe9e58e44686736967769a55b259833882876f61da5cdacf828270ce684) |

Bringing a picture costs about 0.1 XLM. Everything is in [`deployments/testnet.json`](deployments/testnet.json).

## How it works

1. **Copernicus signs a receipt** for each Sentinel-2 image: the list of its files, with the BLAKE3 hash of each one, under an RSA signature.
2. **The reader contract checks the signature**, RSA-2048 or RSA-4096. The key comes from the web certificate of Copernicus, which anyone can add: the contract checks that a pinned public authority issued it.
3. **You bring only the useful pieces.** A file weighs up to 4 MB and a transaction holds 132 KB. The browser cuts out the few kilobytes that show the parcel, with the hashes that tie them to the whole file.
4. **The contract decodes them**: it has its own JPEG 2000 decoder, and gets the same pixels as OpenJPEG.
5. **It counts.** A pixel is forest if `(B8A − B12) / (B8A + B12)` is above 0.45. The parcel stands if 70 % of its reference pixels are still forest.

The agreement contract then moves the money:

- **Three reference pictures from three different years.** On one day, a green crop looks like a forest. The farm field of the demo shows 100 % on one picture out of nine, and it is refused.
- **Clouds decide nothing.** If more than 10 % of the forest is hidden, or if the hidden part could change the answer, the contract refuses to decide.
- **Anyone can object.** A picture with the forest starts a delay. During it, anyone can bring a picture that shows a loss and earn the bounty. So a village gains nothing by showing only its best photo.
- **A loss can be answered.** Haze can hide a forest for a day, but no forest grows back in a month. A clear picture taken in the next 30 days cancels a false alarm. We measured why this matters: on 22,763 forest parcels, one picture alone would have wrongly refused 413.
- **A lost forest stays lost.** Its pixels can never be a reference again, because young regrowth looks like a forest.

There is no administrator in the agreement contract, and its code cannot be replaced. More in [docs/design.md](docs/design.md), and the numbers in [docs/measurements.md](docs/measurements.md).

## Check it without trusting us

```sh
npm run verify    # openssl and b3sum only: signatures, certificates and hashes of the images
npm ci            # needed by the commands below
npm run look -- --latitude 43.36 --longitude 2.18 --day 202608    # any place on Earth
npm test          # the tools and the server, offline
```

`npm run look` downloads an image that is not in this repository and asks the contract what it shows. With `--day 202608` it lists the pictures of the month; give one of these days to look at it. `scripts/build.sh` rebuilds the contracts and compares them with the code on the network: they are identical. All commands are in [AGENTS.md](AGENTS.md).

## What is real, and what is not

**Real:** the satellite images, their signatures, the contracts, the transactions, the refusals.

**Invented or simplified for the demo:**

- The agreements are invented, about real places in Rondônia, Brazil. No fund and no village takes part.
- The money is a play dollar that anyone can mint. The contract accepts any Stellar token, and we only tried this one on the network.
- The time to answer is 45 to 60 seconds. The contract accepts up to a year, and a real agreement should give at least 30 days.
- The periods are already over, so that each story can be played in two minutes.
- On the page, each visitor plays on a private copy of the agreement contract. A loss is remembered for ever, so a second visitor could not replay it on the shared one.

**Not done:** no audit, no main network, and nobody checked the results on the ground.

## Limits

- It sees clear-cuts of a few hectares at 60 m per pixel, not a few trees taken away.
- A dense plantation looks like a forest.
- Under months of cloud there may be no picture to decide with, or to answer a false alarm. The rule was measured on one tile, in one region.
- It says nothing about who owns the land, or who should be paid.
- A parcel is at most 24 × 24 pixels (207 hectares). Larger land needs several agreements.
- The pinned authority is valid until November 2027. If Copernicus moves to another one, the administrator of the reader can announce a key after a public delay of 14 days. An agreement only uses such a key if the fund and the village both sign.
- Buyers under the European deforestation regulation have other duties. Canopée does not cover them.

## Neighbours

The idea of paying for a standing forest from satellite data is not new. [An article of 2019](https://www.frontiersin.org/journals/blockchain/articles/10.3389/fbloc.2019.00021/text) describes it for wildlife corridors in Namibia. We looked for projects that do the same and found these:

| Project | What it does | What differs here |
|---|---|---|
| [HazeChain](https://github.com/ShermaineYap/hazechain-IEEEHack) | An escrow pays villages if satellites see no fire | An oracle reports the result; Canopée reads the image in the contract |
| [CanopyCheck](https://github.com/SavvySID/CanopyCheck) | Freezes carbon credits when two of three checkers see a loss | Checkers send numbers; there is no checker here |
| [AgentCarbon](https://github.com/luongnhan9999/AgentCarbon) | AI validators judge satellite data, then release an escrow | A fixed rule on signed bytes, no AI |
| [ZKanopy](https://github.com/MrPrinceAli/zkanopy) | Zero-knowledge proof that a farm did not deforest | The image source is an oracle there; no payment |
| [Stormchest](https://github.com/fatmanur38/stormchest) and [TillSeal](https://github.com/Kevincruz2005/tillseal), in this hackathon | Contracts that check the RSA signature of a public source | They read signed text; Canopée goes from the signature to the pixels |

We did not find another contract, on any chain, that decodes a signed satellite image itself. Our search was limited.

## Reuse the reader

The reader holds no money and makes no decision, so any Stellar project can call it: drought insurance, burnt areas, flooded fields. Add the small crate [`canopee-reader-interface`](crates/reader-interface/src/lib.rs):

```rust
let seen = ReaderClient::new(&env, &reader).observe(&evidence, &parcel);
// seen.acquired_on, seen.clear, seen.forest. `pixels` returns the raw values.
```

## Licence

Code: Apache-2.0, see [LICENSE](LICENSE). Images: contains modified Copernicus Sentinel data 2019–2026. The font of the page is [Archivo](https://github.com/Omnibus-Type/Archivo), under the SIL Open Font License.
