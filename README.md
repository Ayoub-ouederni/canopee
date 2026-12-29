# Canopée

**A Stellar contract that opens a signed satellite image, looks at a parcel, and pays a community while its forest stands.**

![The page: on the left a satellite picture with three parcels, on the right what the map delivered with the picture says and what the contract sees](docs/page.jpg)

On the parcel in pink, the land map delivered with the picture says 100 % vegetation. That is true, and useless here: the trees became a green pasture. The contract reads the infrared bands of the same picture and finds 1 % of forest. The parcel 1.3 km away still stands, and gets paid.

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

Then open <http://localhost:4101>. No wallet and no account: the page makes its own test accounts. The images of the demo are in the repository, and it only needs the Stellar test network. If the network is down, the page says so and still reads the images in your browser.

What to try, in five minutes:

1. **Look.** Compare the cleared forest and the standing one. Drag the square, change the day. The contract reads each place that you choose, in about a second.
2. **Play an agreement.** Choose *Only the good photo*: the village shows a picture from before the trees were cut, then you play the neighbour who shows the next one. Each step is a real transaction with its public link.
3. **Try to cheat.** Six ways, six named refusals. *Send mine anyway* makes your own refused transaction.
4. **Follow the money**, as a donor would.
5. **Try your own forest.** Give any coordinates. Your browser finds a clear picture in the public archives, cuts out the land, and asks the same contract. It takes a few seconds.

## On the test network

| Contract | Address |
|---|---|
| Reader: opens signed satellite images | [`CCBHPJEW5FOEVY7KWQWCH5GWWDEKD5H7OPF2NM3LJAO6ZCYDCOELKR2U`](https://stellar.expert/explorer/testnet/contract/CCBHPJEW5FOEVY7KWQWCH5GWWDEKD5H7OPF2NM3LJAO6ZCYDCOELKR2U) |
| Agreement: holds the money | [`CBNSH6MWQCLEAAJXV2MW2VZNYRL4TSNG7MUNP6DLKA3IIYRJ4NYVLROD`](https://stellar.expert/explorer/testnet/contract/CBNSH6MWQCLEAAJXV2MW2VZNYRL4TSNG7MUNP6DLKA3IIYRJ4NYVLROD) |
| Play-money dollar | [`CDPC7QKN4AQWJDKHKZSPWTJYDP2AII2EJCGUC5RRURCYSW7WO73T3NB6`](https://stellar.expert/explorer/testnet/contract/CDPC7QKN4AQWJDKHKZSPWTJYDP2AII2EJCGUC5RRURCYSW7WO73T3NB6) |

| Story | Lock the money → pictures → settle | End |
|---|---|---|
| The forest stands: 81 of 81 pixels | [`d958…45c9`](https://stellar.expert/explorer/testnet/tx/d9585952f59f2d325b63bb8c922d1c73f6580c2af54217cd334d6a139c9e45c9) → [`1889…a3cb`](https://stellar.expert/explorer/testnet/tx/1889e75c7356a55310eff1a6ac251974d75338165345c116ecbaa6fb0656a3cb) → [`b98f…e19d`](https://stellar.expert/explorer/testnet/tx/b98f5697d9956f1d2fbc2ad03a3b35940247987af9a74a978add68273b42e19d) | Paid |
| The forest is gone: 1 of 81 pixels | [`8bb4…0324`](https://stellar.expert/explorer/testnet/tx/8bb403a1788e18bfc5c617b77cb0c19ba507a7e3b32b76ff5629e52c42290324) → [`69bb…64d3`](https://stellar.expert/explorer/testnet/tx/69bbfa850fc1830c5147286e2978b6b378a4a27e8d10d5892b7233b7783464d3) → [`b72b…531b`](https://stellar.expert/explorer/testnet/tx/b72b6cf3c5ada0a1b474a6456be6931798b3d764b8c02b8ced103eab818c531b) | Lost |
| The village shows a good photo (78 of 78), a neighbour shows the next one (6 of 78) | [`97d8…597a`](https://stellar.expert/explorer/testnet/tx/97d8c05126558348078456f0a472446421c113ff69d4acba390119a65766597a) → [`4909…d427`](https://stellar.expert/explorer/testnet/tx/490909752328aead851037d444251103819911c4e0084bf4929302b017add427) → [`fcf4…cf03`](https://stellar.expert/explorer/testnet/tx/fcf4af15ffdb38a4cd9f1731a8ce9fbfe7700ddd0b4fbe0aec0ccb6847e1cf03) → [`f7c2…37cf`](https://stellar.expert/explorer/testnet/tx/f7c22aed2292a312a1067d6d7438156c2c7a11c1c314692309766a81014437cf) | Lost |
| Haze hides the forest on the last day (32 of 81), the village answers with the next picture (81 of 81) | [`4a47…58f2`](https://stellar.expert/explorer/testnet/tx/4a47358a3037638c6a3c3adfb4b6062bad3daab26a0b3e84bcbc9074160158f2) → [`5359…0c94`](https://stellar.expert/explorer/testnet/tx/535954126d658c116ba3b2ae9a06d5eb3a0525ae47b5df4dfb7b4e09e8f60c94) → [`4da9…5cec`](https://stellar.expert/explorer/testnet/tx/4da9b5ba43f2b97743c3e82cf6dc91915706724df4cbf0b2074fd31037d85cec) → [`962b…af13`](https://stellar.expert/explorer/testnet/tx/962b9ce761fe0f5f8853cd2b90d4cef32fcee4952151a75a4408e02f4956af13) | Paid |
| The same haze, but nobody answers in time. Later, the next picture corrects the record of the land | [`03b4…a77e`](https://stellar.expert/explorer/testnet/tx/03b45e44aea228092d4942394f1c5153ce942bd25ebfceb3697fe35442f8a77e) → [`72e8…ef50`](https://stellar.expert/explorer/testnet/tx/72e816be7b94e4c6efadf1e9679963e8e2d6b664b23b2cd7cf81f39e57dcef50) → [`8956…2b16`](https://stellar.expert/explorer/testnet/tx/8956385ea059019c2f6f05b76470f8c6d92451addc34b56abb0c9df274652b16) → [`d9ea…4dee`](https://stellar.expert/explorer/testnet/tx/d9ea4cb6ef8ddee2d15296efc8eba4db7f95be205b3a2d30e8635f9677a94dee) | Lost, then corrected |

| Attempt to cheat | Refusal | Failed transaction |
|---|---|---|
| Change one bit of the picture | `ImageModified` | [`664c…e403`](https://stellar.expert/explorer/testnet/tx/664cb11fa63ed07fe08ef7ff5aaa1e5d8fc57632f70f6b4f472352e8c067e403) |
| Change one letter of the receipt | `ReceiptModified` | [`4b0e…c3cb`](https://stellar.expert/explorer/testnet/tx/4b0e86c7cfc4001cc3f51cbceeabe15e5574337010a4890dbe4baead4220c3cb) |
| Show another place | `WrongImageTile` | [`98ca…d2d7`](https://stellar.expert/explorer/testnet/tx/98ca7e701b4c51450d80e56f41315feeae5b460aeed288597cfe0b9a5c34d2d7) |
| Show an old picture | `OutsidePeriod` | [`0844…ea3e`](https://stellar.expert/explorer/testnet/tx/084432a6a3d119a2b8c443a924740ae2f5ceda50820af222fec729f833daea3e) |
| Show clouds | `NoDecision` | [`9043…f780`](https://stellar.expert/explorer/testnet/tx/9043fb3a15d0299a6def8f605d7e87ddaf67c848f0edb0db8694c964040cf780) |
| Call a field a forest | `NotAForest` | [`c88e…ad18`](https://stellar.expert/explorer/testnet/tx/c88eedaafcb2afd347a0906fb85a932b0414e832ceb0a03896658347c8c4ad18) |

The explorer marks these six as failed. That is the point: the network keeps the proof that the contract said no.

A last agreement is about a real forest that is not in the demo: 29 hectares in Ituri, DR Congo, for the year 2027 ([`5246…6ec4`](https://stellar.expert/explorer/testnet/tx/5246b823af80c8fd344a1f88087691ce9e5c305893b759ae4b1467e0479c6ec4)). One command made it, with pictures that it found by itself: see `npm run agree` below. The village is a test account.

Bringing a picture costs about 0.1 XLM. Everything is in [`deployments/testnet.json`](deployments/testnet.json).

## How it works

1. **Copernicus signs a receipt** for each Sentinel-2 image: the list of its files, with the BLAKE3 hash of each one, under an RSA signature.
2. **The reader contract checks the signature**, RSA-2048 or RSA-4096. The certificate of the key comes with the receipt. Anyone can show a new one: the contract checks that it names the Copernicus service, and that one of two pinned public authorities issued it.
3. **You bring only the useful pieces.** A file weighs up to 4 MB and a transaction holds 132 KB. The browser cuts out the few kilobytes that show the parcel, with the hashes that tie them to the whole file.
4. **The contract decodes them**: it has its own JPEG 2000 decoder, and gets the same pixels as OpenJPEG.
5. **It counts.** A pixel is forest if `(B8A − B12) / (B8A + B12)` is above 0.45. The parcel stands if 70 % of its reference pixels are still forest.

The agreement contract then moves the money:

- **Three reference pictures from three different years.** On one day, a green crop looks like a forest. The farm field of the demo shows 100 % on one picture out of eleven, and it is refused.
- **Clouds decide nothing.** If more than 10 % of the forest is hidden, or if the hidden part could change the answer, the contract refuses to decide.
- **Anyone can object.** A picture with the forest starts a delay. During it, anyone can bring a picture that shows a loss and earn the bounty. So a village gains nothing by showing only its best photo.
- **A loss can be answered.** Haze can hide a forest for a day, but no forest grows back in a month. A clear picture taken in the next 30 days cancels a false alarm, even after the period. We measured why this matters: on 22,763 forest parcels, one picture alone would have wrongly refused 413.
- **A lost forest stays lost.** Its pixels cannot be a reference again, because young regrowth looks like a forest. Only a picture of the 30 days after the loss can correct this record, and anyone can bring it.

There is no administrator in the agreement contract, and its code cannot be replaced. More in [docs/design.md](docs/design.md), and the numbers in [docs/measurements.md](docs/measurements.md).

## Use it for a real forest

These commands work for any place on Earth. They need `npm ci` once, and make their own test account.

```sh
# What does the contract see here? A month lists the pictures, a day asks the contract.
npm run look -- --latitude 1.42 --longitude 28.58 --day 202612
npm run look -- --latitude 1.42 --longitude 28.58 --day 20261215

# Lock play money for 2027. It finds three clear pictures of the forest, from three years.
npm run agree -- --latitude 1.42 --longitude 28.58 --village G… --from 20270101 --to 20271231 --amount 1000 --bounty 50

# Later: bring a picture, then move the money.
npm run look -- --agreement <identifier> --day <yyyymmdd> --send
npm run settle -- --agreement <identifier>
```

## Check it without trusting us

```sh
npm run verify    # openssl and b3sum only: signatures, certificates and hashes of the images
npm ci            # needed by the command below
npm test          # the tools and the server, offline
```

`scripts/build.sh` rebuilds the contracts and asks the network for the hash of the deployed code: they are identical. All commands are in [AGENTS.md](AGENTS.md).

## What is real, and what is not

**Real:** the satellite images, their signatures, the contracts, the transactions, the refusals.

**Invented or simplified for the demo:**

- The agreements are invented, about real places in Rondônia, Brazil. No fund and no village takes part.
- The money is a play dollar that anyone can mint. The contract accepts any Stellar token, and we only tried this one on the network.
- The time to answer is 45 to 60 seconds. The contract accepts up to a year, and a real agreement should give at least 30 days.
- The periods are already over, so that each story can be played in two minutes.
- On the page, each visitor plays on a private copy of the agreement contract, because a loss is remembered: a second visitor could not replay it on the shared one. One test account sends the pictures for the village and for the neighbour.

**Not done:** no audit, no main network, and nobody checked the results on the ground.

## Limits

- **It knows dense forests in leaf, and no others.** It recognised the ones that we tried in Congo, Peru, Borneo, Poland, Germany, France, Finland and Sweden. It refuses an open pine forest in Sweden and an open woodland in Zambia: see [the table](docs/measurements.md#does-the-rule-work-elsewhere).
- It sees clear-cuts of a few hectares at 60 m per pixel, not a few trees taken away. A dense plantation looks like a forest.
- **Clouds cost the village.** If they hide the land on every picture of the period, there is no answer: the village keeps its advance, and the rest goes back to the fund. The same can happen to a false alarm if no clear picture follows within 30 days. We measured false alarms on one image tile, in one region.
- A parcel is at most 24 × 24 pixels (207 hectares), and cannot lie across the edge of two blocks of the image files. The tools move it by a few pixels when needed.
- Not every picture has a detailed receipt or a file format that the contract knows. In the places that we tried, nothing taken from January to November 2022 can be used.
- If Copernicus changes the format of its files again, as it did in September 2026, the contract refuses the new ones, and running agreements end without an answer. Its code cannot be replaced.
- Copernicus changes its signing key every year. The contract accepts a new one if GeoTrust (until November 2027) or Let's Encrypt certifies it. For any other authority, the administrator of the reader can announce a key, with a public delay of 14 days. An agreement only uses such a key if the fund and the village both sign.
- It says nothing about who owns the land, or who should be paid.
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
