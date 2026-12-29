# Canopée

**A Stellar contract that looks at a forest before it pays. No oracle and no judge: it checks the signature of a satellite image, decodes the pixels itself, and pays a community if its forest still stands at the end.**

![The page: on the left a satellite picture with three parcels, on the right what the map delivered with the picture says and what the contract sees](docs/page.jpg)

On the parcel in pink, the land map delivered with the picture says 100 % vegetation. That is true, and useless here: the trees became a green pasture. The contract reads the infrared bands of the same picture and finds 1 % of forest. The parcel 1.3 km away still stands, and gets paid.

## The problem, and who it is for

A small conservation fund promises money to a village if the forest is still there next year. The fund holds the money and also says whether the forest is there. The village has to trust it. So do the donors.

Canopée is for **small conservation funds, their donors, and the communities that wait for the money**. It does not try to detect deforestation better than others: free maps do that well. It removes the judge. The money is locked first, the picture comes from the European satellite, and neither side can change what the contract reads.

No fund has asked for this. It is a prototype, made to show that it can work.

## How to run

You need [Node](https://nodejs.org) 22 or newer. There is nothing else to install, and nothing to build.

```sh
git clone https://github.com/Ayoub-ouederni/canopee.git
cd canopee
npm start
```

Then open <http://localhost:4101>. No wallet and no account: the page makes its own test accounts. The images of the demo are in the repository, and it only needs the Stellar test network. If the network is down, the page says so and still reads the images in your browser.

What to try, in five minutes:

1. **Look.** Compare the cleared forest and the standing one. Drag the square, change the day. The contract reads each place that you choose, in about a second.
2. **Play an agreement.** Choose *Only the good photo*: the village shows a picture from before the trees were cut, then you play the neighbour who shows the next one. Each step is a real transaction with its public link.
3. **Try your own forest.** Give any coordinates. Your browser finds a clear picture in the public archives, cuts out the land, and asks the same contract. It takes a few seconds. Then lock play money for this land: your browser finds the older pictures that the contract asks for. *Cleared in 2026, Papua* shows a real loss that we did not prepare.
4. **Try to cheat.** Six ways, six named refusals. *Send mine anyway* makes your own refused transaction.
5. **Follow the money**, as a donor would.

## On the test network

| Contract | Address |
|---|---|
| Reader: opens signed satellite images | [`CA7PIRVBITPNJYSTI524WODPG6G2PTU4KS4TAVAIOWE4TXC7B7OLOJDE`](https://stellar.expert/explorer/testnet/contract/CA7PIRVBITPNJYSTI524WODPG6G2PTU4KS4TAVAIOWE4TXC7B7OLOJDE) |
| Agreement: holds the money | [`CCBW6AXYMKHE3OOHCSJPKGOG4JDVKSCWD25SNTCLMTPZL3J4O2U3QXGV`](https://stellar.expert/explorer/testnet/contract/CCBW6AXYMKHE3OOHCSJPKGOG4JDVKSCWD25SNTCLMTPZL3J4O2U3QXGV) |
| Play-money dollar | [`CC3KQ2A4I6LTOEQXCSOF4OXXGBGCTJ3PABFA4FXVOTL5PWWMXUYZQKU6`](https://stellar.expert/explorer/testnet/contract/CC3KQ2A4I6LTOEQXCSOF4OXXGBGCTJ3PABFA4FXVOTL5PWWMXUYZQKU6) |

| Story | Lock the money → pictures → settle | End |
|---|---|---|
| The forest stands: 81 of 81 pixels | [`f72e…60ff`](https://stellar.expert/explorer/testnet/tx/f72e75a8faa0d9ddcc9b1e7f3ba08ed4e088c382e24528fa06a1b420e8df60ff) → [`0d8c…8ca6`](https://stellar.expert/explorer/testnet/tx/0d8ce2ff393199a8469d8d912c7c98852129f36f748740d6c5eb44ba30a88ca6) → [`a542…7829`](https://stellar.expert/explorer/testnet/tx/a542cf1e109b4bef6bd3e9817b63a9a05dbf200bb1c91f8389887b5ede097829) | Paid |
| The forest is gone: 1 of 81 pixels | [`dce4…b833`](https://stellar.expert/explorer/testnet/tx/dce49db4e1a2145b2598dfcb2d58c3da12b7aff166458721baa0245543f6b833) → [`d42a…9239`](https://stellar.expert/explorer/testnet/tx/d42ab255d81e14ba85c77f355e92862afb787321091f971de4f5732de66e9239) → [`7fa9…1555`](https://stellar.expert/explorer/testnet/tx/7fa95eb2e64ed9afbb8a72e51afff18235f78f80238ec8b9ed61a05d7c2b1555) | Lost |
| The village shows a good photo (78 of 78), a neighbour shows the next one (6 of 78) | [`f1b7…6533`](https://stellar.expert/explorer/testnet/tx/f1b789b495f0478d9e1873b0fc2610020b9ace9943ba8d7ba3874eb570826533) → [`02ce…1245`](https://stellar.expert/explorer/testnet/tx/02ce7b4f668b7bd5e8d8eecae2dbccd92060028d7c2a448f2cbc774468461245) → [`aa15…52be`](https://stellar.expert/explorer/testnet/tx/aa15b7058c2047d5fa01bd82578d089543aae597f024b2c0688ddf4d9c5252be) → [`6775…8e92`](https://stellar.expert/explorer/testnet/tx/6775fd23e5be3a2b0ba48d41e5e6bddbf25267e95bc5ddc2624014e38f788e92) | Lost |
| Haze hides the forest on the last day (32 of 81), the village answers with the next picture (81 of 81) | [`ff3e…c33d`](https://stellar.expert/explorer/testnet/tx/ff3e33ceabe9f6d46e16746e51b62d7468082a45e28468979bced85bdf59c33d) → [`e6d4…a393`](https://stellar.expert/explorer/testnet/tx/e6d45a317511e2d70494f59b45549ee1f64d2c0a108873bf87712e29944ba393) → [`7052…8261`](https://stellar.expert/explorer/testnet/tx/70529691681e8a872384ccb53a24e0694edaefb2d288fcd1f36a3cd8e91f8261) → [`3a0a…fb50`](https://stellar.expert/explorer/testnet/tx/3a0a58ab6cb46872f3954df6d5e3b14eebd8d7e66745ac0446b72f0699ecfb50) | Paid |
| The same haze, but nobody answers in time. Later, the next picture corrects the record of the land | [`1086…3a38`](https://stellar.expert/explorer/testnet/tx/10861d4429ad0276860eb858efc377d9a04639fdaf50660675d7009c288d3a38) → [`7806…e2e9`](https://stellar.expert/explorer/testnet/tx/780612a72038e8d073d084d56e6b6e562883f2ed8afce3e24fe9500dc443e2e9) → [`89ba…9f5f`](https://stellar.expert/explorer/testnet/tx/89ba1cd130bc02937a5bc81cdd280c3978fd593bb5448c32c021da0c2b8b9f5f) → [`0b7b…c5cf`](https://stellar.expert/explorer/testnet/tx/0b7b1352b81d5df5eb2da36ae0345f1e5acf1766a58ec2ae5f0442fc6dcbc5cf) | Lost, then corrected |

| Attempt to cheat | Refusal | Failed transaction |
|---|---|---|
| Change one bit of the picture | `ImageModified` | [`3768…3d3b`](https://stellar.expert/explorer/testnet/tx/3768f4cb31dfd065679588fc9c710e07e7a31045c75cb26ab72d57ddefec3d3b) |
| Change one letter of the receipt | `ReceiptModified` | [`2225…43ba`](https://stellar.expert/explorer/testnet/tx/2225898857e4f832acf3ae51bf3de6d82ff9969ea29971e25f0a22af618a43ba) |
| Show another place | `WrongImageTile` | [`1387…f17b`](https://stellar.expert/explorer/testnet/tx/13875f3509c14115095105e214c56873542c298e569fbd9347c6bdc994a8f17b) |
| Show an old picture | `OutsidePeriod` | [`8701…87c2`](https://stellar.expert/explorer/testnet/tx/8701f4c80fb0882f63eff1aed81232afd8cde57c05390cb3a97b4cfecd0c87c2) |
| Show clouds | `NoDecision` | [`9932…2c51`](https://stellar.expert/explorer/testnet/tx/9932f4b3ccbfd312e16338f103ba64b01c674cf32724171aee2761ce1cac2c51) |
| Call a field a forest | `NotAForest` | [`f5cb…092d`](https://stellar.expert/explorer/testnet/tx/f5cb2fcb7f39d147c1dd439345d855cb4e951025b13cb844d003db699fe5092d) |
| Show bare trees in winter: a forest in Białowieża, Poland, on 14 March 2026, reads 0 of 81 pixels | `OutOfSeason` | [`9edc…d587`](https://stellar.expert/explorer/testnet/tx/9edc4eb38a3797117db12a755dcd09c34a176ddf990e1b6f4b7d4ccdefb7d587) |
| End an agreement about the same forest in December, to cut it after the summer | `EndsOutOfSeason` | [`2d8f…4030`](https://stellar.expert/explorer/testnet/tx/2d8f8241e34496699467fc289c76b7ee3dd6de7f8c16996f35558d2e96ab4030) |

The explorer marks all of them as failed. That is the point: the network keeps the proof that the contract said no.

A last agreement is about a real forest that is not in the demo: 29 hectares in Ituri, DR Congo, for the year 2027 ([`1ab7…7239`](https://stellar.expert/explorer/testnet/tx/1ab7d5d7fd32b286be630df434372a0e967af9aaf31a6a6a9ae4d5b205667239)). One command made it, with pictures that it found by itself: see `npm run agree` below. The village is a test account.

Bringing a picture costs about 0.1 XLM. Except for the two forests in Poland and in Congo, everything is in [`deployments/testnet.json`](deployments/testnet.json).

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
- **A loss can be answered.** Haze can hide a forest for a day, but no forest grows back in a month. A clear picture taken in the next 30 days cancels a false alarm, even after the period. We measured why this matters: on 22,763 forest parcels over four months, if one bad picture were enough, 354 standing ones would have lost their money.
- **Bare trees are not a loss.** In winter, a beech forest reads like bare land. So a loss only counts in the season of the references: at most 30 days from the date of one of them, in any year. Every period must end in that season, so nobody can cut the trees in winter and be paid.
- **A lost forest cannot be sold twice.** Pictures taken before the loss are not references any more. A picture of the 30 days after it can correct this record, and anyone can bring it. Otherwise, the land needs three later pictures of different years, like any other land.

There is no administrator in the agreement contract, and its code cannot be replaced. More in [docs/design.md](docs/design.md), and the numbers in [docs/measurements.md](docs/measurements.md).

## What it would take for a real fund

Paying people to keep a forest is not a new idea, and it works. In a [trial in Uganda](https://www.povertyactionlab.org/evaluation/testing-effectiveness-payments-ecosystem-services-enhance-conservation-uganda), a local association offered owners 28 dollars per hectare and per year. Tree cover fell by 4.2 % in the villages of the programme, and by 9.1 % in the others. Its own employees checked the land. The [Tropical Forest Forever Facility](https://www.wri.org/insights/financing-nature-conservation-tropical-forest-forever-facility) wants to pay whole countries about 4 dollars per hectare, measured by satellite, with 20 % for Indigenous peoples and local communities. Canopée is for the small funds, who have no such machinery.

- **Who watches?** The fund, a neighbour, or anyone who wants the bounty. `npm run watch` looks for new pictures of an agreement, asks the contract what each one would change, and brings the useful one. Run it every few days.
- **Who answers a false alarm?** The village, or anyone for it, with the same command. They have at least 35 days.
- **What does it cost?** On the test network, about 1.3 XLM for an agreement of 207 hectares that ends well: 0.5 to record the references, 0.6 to create it, 0.2 for the picture. A forest of 10,000 hectares takes 49 of them, about 64 XLM. The pictures are free.
- **What is missing?** An audit, a check on the ground, a way to group many parcels in one agreement, and a screen for people who do not use a command line.

## Use it for a real forest

These commands work for any place on Earth. They need `npm ci` once, and make their own test account.

```sh
# What does the contract see here? A month lists the pictures, a day asks the contract.
npm run look -- --latitude 1.42 --longitude 28.58 --day 202612
npm run look -- --latitude 1.42 --longitude 28.58 --day 20261215

# Lock play money for 2027. It finds three clear pictures of the forest, from three years.
npm run agree -- --latitude 1.42 --longitude 28.58 --village G… --from 20270101 --to 20271231 --amount 1000 --bounty 50

# Then, every few days: is there a new picture that changes something? --send brings it, and moves
# the money when the time to answer is over.
npm run watch -- --agreement <identifier> --send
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

- **It answers yes or no.** Up to 30 % of the trees can go, and the village is still paid in full.
- **It knows dense forests in leaf, and no others.** It recognised the ones that we tried in Congo, Peru, Borneo, Poland, Germany, France, Finland and Sweden. It refuses an open pine forest in Sweden and an open woodland in Zambia: see [the table](docs/measurements.md#does-the-rule-work-elsewhere).
- It sees clear-cuts of a few hectares at 60 m per pixel, not a few trees taken away. A dense plantation looks like a forest.
- **A loss has a season.** With references from July only, trees cut in October can be shown the next summer, not before. For a forest that is green all year, a fund can choose references from several seasons. For one that loses its leaves, the period has to end in summer.
- **A forest can be marked as lost by mistake, or on purpose.** Someone can make an agreement with an accomplice and show the bare trees of a late autumn. It costs them the fees and changes no running agreement, but new ones on this land then need three later pictures.
- **A loss that nobody shows is paid.** The bounty is there for this.
- **Clouds cost the village.** If they hide the land on every picture of the period, there is no answer: the village keeps its advance, and the rest goes back to the fund. The same can happen to a false alarm if no clear picture follows within 30 days. We measured false alarms on one image tile, in one region.
- A parcel is at most 24 × 24 pixels (207 hectares), and cannot lie across the edge of two blocks of the image files. The tools move it by a few pixels when needed.
- Not every picture has a detailed receipt or a file format that the contract knows. In the places that we tried, nothing taken from January to November 2022 can be used.
- If Copernicus changes the format of its files again, as it did in September 2026, the contract refuses the new ones, and running agreements end without an answer. Its code cannot be replaced.
- Copernicus changes its signing key every year. The contract accepts a new one if one of two roots certifies it: GeoTrust (until November 2027) or the one that Let's Encrypt uses today. For any other authority, the administrator of the reader can announce a key, with a public delay of 14 days. An agreement only uses such a key if the fund and the village both sign.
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
| [Stormchest](https://github.com/fatmanur38/stormchest) and [TillSeal](https://github.com/Kevincruz2005/tillseal), in this hackathon | Contracts that trust a signed source: disaster alerts, and shop receipts whose till certificate is checked in the contract | They read signed text; Canopée goes from the signature to the pixels |

We did not find another contract, on any chain, that decodes a signed satellite image itself. Our search was limited.

## Reuse the reader

The reader holds no money and makes no decision, so any Stellar project can call it: drought insurance, burnt areas, flooded fields. Add the small crate [`canopee-reader-interface`](crates/reader-interface/src/lib.rs):

```rust
let seen = ReaderClient::new(&env, &reader).observe(&evidence, &parcel);
// seen.acquired_on, seen.clear, seen.forest. `pixels` returns the raw values.
```

## Licence

Code: Apache-2.0, see [LICENSE](LICENSE). Images: contains modified Copernicus Sentinel data 2019–2026. The font of the page is [Archivo](https://github.com/Omnibus-Type/Archivo), under the SIL Open Font License.
