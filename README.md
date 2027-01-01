# Canopée

**A Stellar contract that looks at a forest before it pays. No oracle and no judge: it checks the signature of satellite images, reads the pixels itself, and pays a community for the part of its forest that still stands. When clouds hide the trees, it reads radar.**

![Two parcels in the rainy season. On the photo, clouds hide them both. On the radar, the contract sees that one still stands and that the other one changed](docs/clouds.jpg)

Two parcels of the Amazon, 3 km apart, in the rainy season. The photos show clouds. The radar passes through them: the contract finds that the first forest did not change and pays for it. It refuses to say so for the second one, which was cut a few months before.

## The problem, and who it is for

A small conservation fund promises money to a village if the forest is still there next year. The fund holds the money, and it also says whether the forest is there. The village has to trust it. So do the donors.

Canopée is for **small conservation funds, their donors, and the communities that wait for the money**. It does not try to detect deforestation better than others: free maps do that well. It removes the judge. The money is locked first, the images come from the European satellites, and neither side can change what the contract reads.

No fund has asked for this. It is a prototype, made to show that it can work.

## How to run

You need [Node](https://nodejs.org) 22.15 or newer. There is nothing else to install, and nothing to build.

```sh
git clone https://github.com/Ayoub-ouederni/canopee.git
cd canopee
npm start
```

Then open <http://localhost:4101>. No wallet and no account: the page makes its own test accounts. The images of the demo are in the repository, and the page only needs the Stellar test network.

What to try, in five minutes:

1. **Look.** Drag the square, change the day: the contract reads each place that you choose. On the pink parcel, the land map delivered with the photo says 100 % vegetation. That is true, and useless here: the trees became a pasture. The contract finds 1 % of forest.
2. **Clouds.** Photo and radar side by side, on the same two parcels.
3. **Play an agreement**, as the fund, the village and a neighbour. In the story of the rains, the radar answers for the village. In *Only the good photo*, the village shows a photo from before the cut, and the neighbour shows the next one. Each step is a real transaction with its public link.
4. **Try your own forest.** Give any coordinates: your browser finds a clear photo in the public archives, cuts out the land, and asks the same contract.
5. **Cheat.** Eight ways, eight named refusals. *Send mine anyway* makes your own refused transaction.
6. **Fund, village and donors.** The fund reads where the money is, what it is waiting for, and until when. The village reads on a phone whether its forest is seen standing, what to do, and before which date, in English, Portuguese or French. The donors get one page to print: before and after, dates, money, and the link of each transaction.

![The screen of the fund: 4,100 dollars are locked, they wait for an image that shows the forest standing, until 5 December 2027 at the latest](docs/fund.jpg)

## On the test network

| Contract | Address |
|---|---|
| Photo reader: opens signed images of Sentinel-2 | [`CDTIKO7B6BFV2OHOET67EBKEW555YM736WH7TAXPF4J3MDAJPN5AINFX`](https://stellar.expert/explorer/testnet/contract/CDTIKO7B6BFV2OHOET67EBKEW555YM736WH7TAXPF4J3MDAJPN5AINFX) |
| Radar reader: opens signed images of Sentinel-1 | [`CDVVTDDDKZE5327OHLHG63DH6XEPQ4KWA5CKTKPC3X6EJS6NFPJDBIRP`](https://stellar.expert/explorer/testnet/contract/CDVVTDDDKZE5327OHLHG63DH6XEPQ4KWA5CKTKPC3X6EJS6NFPJDBIRP) |
| Agreement: holds the money | [`CDRTQOSUQ73GLMLIXPB7BT2FTLIKHIY23D34F5763BHHEEVJL6WJGH3O`](https://stellar.expert/explorer/testnet/contract/CDRTQOSUQ73GLMLIXPB7BT2FTLIKHIY23D34F5763BHHEEVJL6WJGH3O) |
| Play-money dollar | [`CB4O5JUUK5BOJR23GTAZGWOFFHSABQTWIV4CN4QRYG6BDLJE2U4MOSTP`](https://stellar.expert/explorer/testnet/contract/CB4O5JUUK5BOJR23GTAZGWOFFHSABQTWIV4CN4QRYG6BDLJE2U4MOSTP) |
| Example for developers: is this forest standing? | [`CDYZLTFZM5REFIEYZUHUTVAF24FD75E4JVRXK4YUYRQFJOENRBJYUEND`](https://stellar.expert/explorer/testnet/contract/CDYZLTFZM5REFIEYZUHUTVAF24FD75E4JVRXK4YUYRQFJOENRBJYUEND) |

Each agreement is worth 1,000 play dollars, 200 of them in advance, and 50 for whoever proves a loss.

| Story | Lock the money → images → settle | Pixels paid | Village gets | Neighbour gets |
|---|---|---|---|---|
| The forest stands | [`2de3…cd43`](https://stellar.expert/explorer/testnet/tx/2de35409e73f2b518842f850f197c23d9a8313dc457788b3aa1e0c3a8bdccd43) → [`2d76…1635`](https://stellar.expert/explorer/testnet/tx/2d76e7643e185da7590ae6b940920d4a3bdd88653380cca0cfe7be6ea8cc1635) → [`757b…0b83`](https://stellar.expert/explorer/testnet/tx/757b1a89f9a3055cdfa586dac6a33b2903c27808a95365f47b8e7c3defc40b83) | 81 of 81 | 1000 | 0 |
| It is being cleared: 61 pixels are gone, 7 still stand | [`3fcd…9855`](https://stellar.expert/explorer/testnet/tx/3fcd39a5a966b33ca5d4e267d6437ee8f70f3a5804726622aaa0979edb489855) → [`b91c…1fcc`](https://stellar.expert/explorer/testnet/tx/b91ce9eef1d1ef1f1deed54fd30c6557e90aed98a3a0da02e47d889b8c6a1fcc) → [`9cef…5084`](https://stellar.expert/explorer/testnet/tx/9cefb0242b8e0c55d0decd4a2dc1ce38393e178e5bad0f223e975313df1c5084) | 7 of 81 | 200 | 37.65 |
| The village shows a good photo from before the cut, a neighbour shows the next one: 70 pixels are gone | [`a393…6f38`](https://stellar.expert/explorer/testnet/tx/a393097cf6f6f1d9e087ad44be0a0dce1b618c7de3f3067c0e21767ccaf36f38) → [`0428…8cb6`](https://stellar.expert/explorer/testnet/tx/0428bb7631edcdbf1ec0cefedcc597c728648d15f24752a342771153d9cd8cb6) → [`e5ab…3051`](https://stellar.expert/explorer/testnet/tx/e5abc2b48b5e9f34789a6a900343197843fb3a2d2546c246055f43ccf3923051) → [`0215…1bf6`](https://stellar.expert/explorer/testnet/tx/021529ab6bd837713b76341b4dd81c850545583eb67c4760d8b44be6d53b1bf6) | 2 of 78 | 200 | 44.87 |
| Haze hides the forest on the last day, the village answers with the next photo | [`c017…68c9`](https://stellar.expert/explorer/testnet/tx/c01752eb2c689036db5dd028dedc426b392f5344a748afad9cb055cdbb9a68c9) → [`4b75…d3ef`](https://stellar.expert/explorer/testnet/tx/4b752d9ece385737166ec19b683db9580157e2e8c9862ecc25c44dba4241d3ef) → [`7499…5948`](https://stellar.expert/explorer/testnet/tx/74997bc839a76c21c21923fcda37680c0e6ae957f152687a1180a34c14565948) → [`9a99…ab5a`](https://stellar.expert/explorer/testnet/tx/9a99dfde61616bf878bd63cef302f1608777cacb9e2e5f2edd79290db610ab5a) | 81 of 81 | 1000 | 0 |
| Rainy season, two parcels in one agreement: the radar proves that the first one stands, a photo from before the rains shows that the second one is cut | [`50a8…a4dd`](https://stellar.expert/explorer/testnet/tx/50a89fe6da93055e8b536c8a33a559b4a3dd390affdb05e43386926f72e1a4dd) → [`cf98…4b37`](https://stellar.expert/explorer/testnet/tx/cf983119a84777fc63b5811d35fcdb8ecf96d6004acceb318b36fc1adb324b37) → [`c76d…1ee8`](https://stellar.expert/explorer/testnet/tx/c76d130109c4c1025b9ddb4367b2b79b913f7b4984e5365d87f768beb5ba1ee8) → [`e2aa…c9bc`](https://stellar.expert/explorer/testnet/tx/e2aad13c88c7cdd95e8c595bbba89dda4cabaff0eb9f909c520015251481c9bc) | 81 of 162 | 600 | 16.67 |
| The same haze, but nobody answers in time. Later, the next photo corrects the record of the land | [`2662…35d9`](https://stellar.expert/explorer/testnet/tx/2662e8998c62f00c48986b3cf4ea24d877b7fbc0a5996f3136ed35692cbc35d9) → [`1a5f…fd55`](https://stellar.expert/explorer/testnet/tx/1a5f867ce7228a4c82eeee09cfc99af695e2f39b90537798a2943df57296fd55) → [`5777…7be1`](https://stellar.expert/explorer/testnet/tx/5777ccb1c19e2fe3afef9a01841772b611b69318c693820f9bec388f7baa7be1) → [`9a59…f9e3`](https://stellar.expert/explorer/testnet/tx/9a59d51eb0dc3529e23f8fe7cf98b832e3ad430a43a680aabb53b110ed84f9e3) | 7 of 81 | 200 | 11.73 |

| Attempt to cheat | Refusal | Failed transaction |
|---|---|---|
| Change one bit of the photo | `ImageModified` | [`fc0e…435b`](https://stellar.expert/explorer/testnet/tx/fc0ee29467425fdf0e3c95fa303c764e6739d3e76725fd56a7cd36b7f896435b) |
| Change one letter of the receipt | `ReceiptModified` | [`3d95…ce7f`](https://stellar.expert/explorer/testnet/tx/3d95c158dc31e6d406b40f8d7e84e8f145d2b2a9dbf9082762a3c73d9a30ce7f) |
| Show the photo of another place | `WrongImageTile` | [`bcd2…9453`](https://stellar.expert/explorer/testnet/tx/bcd2b5d32397d8fbada8ab587ed60921144c0d4b324dbd37a030d5b425e49453) |
| Change one bit of the radar image | `ImageModified` | [`f76a…fbd3`](https://stellar.expert/explorer/testnet/tx/f76a9ad8737a6edfeaa7b456e2b540ab1609f5c8a48576a3f5319e68f586fbd3) |
| Show the radar of another place | `MissingPiece` | [`be5a…f9ec`](https://stellar.expert/explorer/testnet/tx/be5aeaec808f548c75f833542caa989ab1ac7f2daafa86bb14d20e97b08cf9ec) |
| Show an old photo | `OutsidePeriod` | [`33a9…cf27`](https://stellar.expert/explorer/testnet/tx/33a9f91cdefe5766d88651d5c6b77b2593be75788de41553a04a29025f79cf27) |
| Show clouds | `NothingToSee` | [`5873…6e5f`](https://stellar.expert/explorer/testnet/tx/5873bbbd8604f784933a4d40fca5c553a265499d2ea2653c5b842ca2bf7c6e5f) |
| Call a field a forest | `NotAForest` | [`fbc8…bdd0`](https://stellar.expert/explorer/testnet/tx/fbc8d86bcc5d2fb6ba28fb15982635c69fd0337bc6f2acb6232c353d4fbebdd0) |

The explorer marks these eight as failed. That is the point: the network keeps the proof that the contract said no.

## How it works

1. **Copernicus signs a receipt** for each image of Sentinel-2 (photos) and Sentinel-1 (radar): the list of its files, with the BLAKE3 hash of each one, under an RSA signature.
2. **The contract checks the signature.** The certificate of the key comes with the receipt. When Copernicus changes its key, anyone can show the new certificate: the contract checks that it names the Copernicus service, and that one of three pinned public authorities issued it.
3. **You bring only the useful pieces.** A photo file weighs up to 4 MB, a radar file 870 MB, and a transaction holds 132 KB. The browser cuts out the few kilobytes that show the parcel, with the hashes that tie them to the whole file.
4. **The contracts open them.** For photos, that means decoding JPEG 2000: we get the same pixels as OpenJPEG. For the radar, it means placing each echo on the map and applying the calibration of the satellite.
5. **Each pixel is compared with its own past.** On the photo, with its mean on three older photos. On the radar, three passes with six older ones of the same season.
6. **The money follows the pixels.**

## The rules of the money

One agreement covers up to 50 parcels, about 10,000 hectares. Each pixel of 60 m (a third of a hectare) has its share.

- **Paid** if it was seen standing in the last 90 days of the period, or in the 30 days after, and never lost.
- **Lost** if a photo shows that it is gone. Its money goes back to the fund. Whoever brought the photo gets a part of the bounty, so a village gains nothing by showing only its best photo.
- **A loss can be answered** for 30 days. Haze can hide a forest for a day, but no forest grows back in a month: a photo of the next 30 days, pixel by pixel, cancels a false alarm. The radar can answer too, unless a second photo confirms the loss.
- **The radar defends the forest, and never takes money away.** We tried to let it accuse: more honest villages lost everything.
- **Clouds decide nothing.** Pixels that nobody saw at the end are not paid.
- **Part of the money comes first.** Up to half can be paid in advance, and is never taken back.
- **Bare trees are not a loss.** For a forest that loses its leaves, a loss only counts in the season of the older photos, and the period must end in it.
- **Lost land is remembered.** A new agreement cannot use photos from before the loss, unless its payer accepts it. So nobody can sell a cut forest twice, and nobody can block the forest of someone else.
- **If the files of Copernicus change**, the fund and the village can choose another reader together. One of them alone cannot.

There is no administrator in the agreement contract, and its code cannot be replaced. The reasons for each rule are in [docs/design.md](docs/design.md).

## Does it decide well?

We compared it with PRODES and DETER, the official maps of clearings of Brazil, on parcels of 29 hectares. We made the rule on some regions, froze it, then opened two regions that we had never looked at:

| | Acre | Eastern Pará |
|---|---|---|
| Standing forests, when clouds hide the photo: the radar decides | 63 % | 64 % |
| It is wrong | 0.1 % | 0.4 % |
| Cut parcels that it calls standing | 0 of 16 looks | 0 of 71 looks |
| Mean share paid to a standing forest, photos alone | 92 % | 69 % |
| **The same with the radar** | **98 %** | **91 %** |
| Standing forests that get nothing, photos alone → with the radar | 1.1 → 0.2 % | 4.2 → 1.2 % |

Our first rule failed on another region: a drought changed every forest at once. The radar now only compares images of the same season. These regions have few cuts (20 and 31 parcels), and the official maps are our only truth.

We also measured pixels of 20 m and the savanna, and kept neither: see [docs/measurements.md](docs/measurements.md#tried-and-not-kept).

## Use it for a real forest

These commands work for any place on Earth. They need `npm ci` once, and make their own test account.

```sh
# What does the contract see here? A month lists the photos, a day asks the contract.
npm run look -- --latitude 1.42 --longitude 28.58 --day 202612
npm run look -- --latitude 1.42 --longitude 28.58 --day 20261215

# Lock play money for 2027. It finds three clear photos, from three years, and leaves out the
# parcels that are not a forest. --side 40 covers about 580 hectares.
npm run agree -- --latitude 1.42 --longitude 28.58 --village G… --from 20270101 --to 20271231 \
  --amount 1000 --bounty 50 --side 40 --evergreen

# Then, every day: is there a new image that changes something? --send brings it, and moves the
# money when the time to answer is over.
npm run watch -- --agreement <identifier> --send
```

**The watcher is free and needs no server.** [A task of GitHub](.github/workflows/watch.yml) does the last step every day for the agreements of [`deployments/watched.json`](deployments/watched.json). It holds no secret: it makes a new test account, and the bounty goes back to the fund. It only accuses when no later photo disagrees: in five regions, this took false accusations from 0.3–1.0 % of the forest down to 0.01–0.4 %, and kept at least three quarters of the real cuts that it found.

**It warns the fund by email, also for free.** The same task opens an issue of the repository, and GitHub sends it by email to everyone who watches the repository (*Watch*, *Custom*, *Issues*). It writes as soon as trees look gone, and when no image has shown the whole forest 30 days and 7 days before the deadline. There is one issue for each trouble, and it closes by itself when the trouble is over. If you close it by hand, it stays closed unless things get worse. To check that the emails arrive, run the `watch` task by hand with *trial*. In a copy of this repository, switch the issues on first (*Settings*, *Features*). GitHub stops daily tasks after 60 days without any change, so the task writes a date in the repository once a month; we could not wait 60 days to see it work. The village gets no message: it has to open its screen, or someone has to tell it.

**One page for the donors.** *One page to print for your donors*, on the screen of the fund, prints on one sheet of A4 or saves as a PDF. The watcher writes down its transactions, so that the page can link to them. A page that is online shows the new ones after it is published again.

## What it would take for a real fund

Paying people to keep a forest is not a new idea, and it works. In a [trial in Uganda](https://www.povertyactionlab.org/evaluation/testing-effectiveness-payments-ecosystem-services-enhance-conservation-uganda), a local association offered owners 28 dollars per hectare and per year. Tree cover fell by 4.2 % in the villages of the programme, and by 9.1 % in the others. Its own employees checked the land. The [Tropical Forest Forever Facility](https://www.wri.org/insights/financing-nature-conservation-tropical-forest-forever-facility) wants to pay whole countries about 4 dollars per hectare, measured by satellite, with 20 % for Indigenous peoples and local communities. Canopée is for the small funds, who have no such machinery.

**The fees are small.** On the test network, the whole agreement with clouds of the table above cost 1.7 XLM: two parcels, a photo, the radar and the payments. Reading an image comes on top, once for everyone: 0.02 to 0.22 XLM for a photo, about 0.1 for each piece of a radar image.

What is missing: an audit, a check on the ground, and a fund and a village who try it.

## Check it without trusting us

```sh
npm run verify    # openssl and b3sum only: signatures, certificates and hashes of the images
npm ci            # needed by the command below
npm test          # the tools and the server, offline
```

`npm run build:contracts` rebuilds the contracts and asks the network for the hash of the deployed code: they are identical, and [the tests](.github/workflows/test.yml) check it at each change. All commands are in [AGENTS.md](AGENTS.md).

## What is real, and what is not

**Real:** the satellite images, their signatures, the contracts, the transactions, the refusals, the measurements.

**Invented or simplified for the demo:**

- The agreements are invented, about real places in Brazil. No fund and no village takes part.
- The money is a play dollar that anyone can mint. The contract accepts any Stellar token, and we only tried this one on the network.
- The periods are already over, and the time to answer is one minute, so that each story can be played at once. A real agreement should give at least 30 days.
- On the page, each visitor plays on a private copy of the agreement contract, because a loss is remembered: a second visitor could not replay it on the shared one. One test account sends the images for the village and for the neighbour.

**Not done:** no audit, no main network, and nobody checked the results on the ground.

## Limits

- **It knows dense forests in leaf, and no others.** It refuses open woodland and savanna: see [the table](docs/measurements.md#does-the-rule-work-elsewhere). A dense plantation looks like a forest.
- It sees cuts of a few hectares at 60 m per pixel, not a few trees taken away. One photo is not enough: on a single one, only 11 to 54 % of the cut land was called gone, because pastures turn green again. Someone has to look all year long.
- **The radar is for flat land.** On hills, it places the trees a little aside. It judges a whole parcel, so a small cut can hide in it. Trees that lie on the ground look like a forest to it until someone burns them. Some regions had no radar from 2022 to 2024.
- **A period that ends in the rainy season is hard to prove.** `npm run agree` warns about it and proposes a better month.
- **A loss that nobody shows is paid.** The bounty and the watcher are there for this.
- **Once less of the forest remains than the advance paid for, the village gains nothing by keeping the rest.** A small advance avoids this.
- Not every image has a detailed receipt or a file format that the contract knows. In the places that we tried, no photo from January to November 2022 can be used. The format changed in September 2026: the contract reads both.
- The three pinned authorities are two of GeoTrust (until November 2027 and until May 2032) and the root that Let's Encrypt uses today. Copernicus already changed authority once, in December 2026, and the contracts had to be deployed again. For any other one, the administrator of the reader can announce a key, with a public delay of 14 days, and an agreement only uses it if the fund and the village both sign.
- **The contract trusts the certificate of a website.** Someone who steals the key of `trace.dataspace.copernicus.eu`, or gets a certificate in its name, could sign false images: see [the design](docs/design.md#whose-key).
- **The bounty goes to whoever brings a photo first, not to whoever found it.** Images are public, and so are transactions that wait: someone can copy a proof and send it under their own name. The forest and the village get the same either way.
- It says nothing about who owns the land, or who should be paid.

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

## Reuse the readers

The two readers hold no money and make no decision, so any Stellar project can call them: drought insurance, burnt areas, flooded fields. [A small contract](contracts/example/src/lib.rs) shows how: it asks the reader whether a dense forest covered a place on a day, and answers yes or no. It is on the test network. `npm run example` asks it about two places on 22 August 2026: yes for the forest, no for the pasture.

For your own contract, add the small crate [`canopee-reader-interface`](crates/reader-interface/src/lib.rs):

```rust
let seen = ReaderClient::new(&env, &reader).read(&evidence, &parcel);
// seen.acquired_on, and seen.index: how green each pixel is. `pixels` returns the raw values.
let change = RadarClient::new(&env, &radar).change(&comparison);
// change.amount: how much the land moved between two seasons, even under clouds.
```

Scripts and agents can use `npm run look` and `npm run watch` with `--json`: see [AGENTS.md](AGENTS.md#answers-for-programs).

## Licence

Code: Apache-2.0, see [LICENSE](LICENSE). Images: contains modified Copernicus Sentinel data 2019–2026. The font of the page is [Archivo](https://github.com/Omnibus-Type/Archivo), under the SIL Open Font License.
