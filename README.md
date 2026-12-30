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
6. **Fund and village.** One screen for the fund, and one for the village, made for a phone, in English, Portuguese and French.

## On the test network

| Contract | Address |
|---|---|
| Photo reader: opens signed images of Sentinel-2 | [`CAZP3CBKX7TSCPCYHA4M2JVLUNWUB6DWJCUX32DLCYQ62XFB3BMFLFWZ`](https://stellar.expert/explorer/testnet/contract/CAZP3CBKX7TSCPCYHA4M2JVLUNWUB6DWJCUX32DLCYQ62XFB3BMFLFWZ) |
| Radar reader: opens signed images of Sentinel-1 | [`CDK4RY2LLMUDTKRBVISRT2GEF7S4NSVJWXY6PCZQEMBFPLU4SP3PCWRK`](https://stellar.expert/explorer/testnet/contract/CDK4RY2LLMUDTKRBVISRT2GEF7S4NSVJWXY6PCZQEMBFPLU4SP3PCWRK) |
| Agreement: holds the money | [`CC7IZJ7I7JVCZWLCYKDEYXNS3HK7VWVLAU2MM4CJ7WGURWLZNE7ZFYZE`](https://stellar.expert/explorer/testnet/contract/CC7IZJ7I7JVCZWLCYKDEYXNS3HK7VWVLAU2MM4CJ7WGURWLZNE7ZFYZE) |
| Play-money dollar | [`CBISLRQUG35HCLQ7Z6Z74VJLSEFM7BS7FEI2Y6QMKRTIJWI3XP77ZAT5`](https://stellar.expert/explorer/testnet/contract/CBISLRQUG35HCLQ7Z6Z74VJLSEFM7BS7FEI2Y6QMKRTIJWI3XP77ZAT5) |

Each agreement is worth 1,000 play dollars, 200 of them in advance, and 50 for whoever proves a loss.

| Story | Lock the money → images → settle | Pixels paid | Village gets | Neighbour gets |
|---|---|---|---|---|
| The forest stands | [`bf44…2c60`](https://stellar.expert/explorer/testnet/tx/bf44bec85f9e2b18bc7f6e7f5757d3b038a19c560b1501660276adfe898d2c60) → [`137e…04c2`](https://stellar.expert/explorer/testnet/tx/137ef4ec3247723bccb5f2fa065dc7ff21ca279a5dec387b01d43a36982804c2) → [`f502…05ac`](https://stellar.expert/explorer/testnet/tx/f502439f5dc5d9b832a20ff685e7016d80965bf9d5caad81aae15107b5aa05ac) | 81 of 81 | 1000 | 0 |
| It is being cleared: 61 pixels are gone, 7 still stand | [`80de…ce18`](https://stellar.expert/explorer/testnet/tx/80de3cb24f94555213ee09d37776fa0ce1c3fd8daec9ff0242ba3adbd2c3ce18) → [`ca1e…af9a`](https://stellar.expert/explorer/testnet/tx/ca1e6c5030a14882a94da7d4db219c0e36654947b3148b6ce83b3c50b319af9a) → [`9c09…b928`](https://stellar.expert/explorer/testnet/tx/9c09efed0548051f16793838a3668a5c9dff12f0e76d960fd139d9c931aeb928) | 7 of 81 | 200 | 37.65 |
| The village shows a good photo from before the cut, a neighbour shows the next one: 70 pixels are gone | [`b79c…0f05`](https://stellar.expert/explorer/testnet/tx/b79c757f8509922571a6dc3acc566e32deffa3a93f73744914d22a185bf20f05) → [`0428…5ef1`](https://stellar.expert/explorer/testnet/tx/0428bdb58b9246f5d28faeaf4ed34403cd09ed910788fa4f62b51768eb845ef1) → [`3452…47dd`](https://stellar.expert/explorer/testnet/tx/34524d54d296c700507afbfd77f8774f4c5100d534aec828d8e8894c704147dd) → [`732d…6080`](https://stellar.expert/explorer/testnet/tx/732d0794bac682b3317e0d1ad5a3d4344d0a09578bba818e8536ea30d5386080) | 2 of 78 | 200 | 44.87 |
| Haze hides the forest on the last day, the village answers with the next photo | [`2793…ed2e`](https://stellar.expert/explorer/testnet/tx/279331ec2e16a5e81deab829459e03b8979affaf2e663664d4b3ffa0a66eed2e) → [`28c4…be43`](https://stellar.expert/explorer/testnet/tx/28c4a80eefb513fcd98e0a867dc5ced73862d48de1b9fd08f623a558b590be43) → [`4174…a5ca`](https://stellar.expert/explorer/testnet/tx/4174a77b389864361f0d00b7dbb0c16c4b4c374154be9a675e68e1c24783a5ca) → [`3890…9963`](https://stellar.expert/explorer/testnet/tx/38905d1db2c67de84e42b3850654549657d745981e0a911dc6eeed282d589963) | 81 of 81 | 1000 | 0 |
| Rainy season, two parcels in one agreement: the radar proves that the first one stands, a photo from before the rains shows that the second one is cut | [`2733…b90c`](https://stellar.expert/explorer/testnet/tx/2733a737af32b0865bd03affb6d15a8bf39704227aafb22a170b64410c20b90c) → [`1645…d7d6`](https://stellar.expert/explorer/testnet/tx/1645d09a7c3c80d46e8ebe6a021a70650fb546771182efa4623c490c1c8ed7d6) → [`e5ba…0e8f`](https://stellar.expert/explorer/testnet/tx/e5bafc3986d37de3d2103e8d7d3bf6438e5fab6ee58e3c6b9291351369930e8f) → [`8538…456d`](https://stellar.expert/explorer/testnet/tx/85382dd795855bf9b43e06de5ed24693562236b773a358af3a0c545dd321456d) | 81 of 162 | 600 | 16.67 |
| The same haze, but nobody answers in time. Later, the next photo corrects the record of the land | [`d148…1f35`](https://stellar.expert/explorer/testnet/tx/d148d7225d697a3bda926153cc9d5666881c5b8cdbb9a87add45dc0eb8b11f35) → [`5342…8ea2`](https://stellar.expert/explorer/testnet/tx/53428f0bbf593ce11a911bd01ea2438f225b72bbaf0ebbdd48eade397c668ea2) → [`841c…d252`](https://stellar.expert/explorer/testnet/tx/841c9817aeb2fd92bdec11bdcd1e766760c6751fa559fab09242f10efd51d252) → [`486f…27cf`](https://stellar.expert/explorer/testnet/tx/486f7abd35ea5f2d16a1da79bbf599990cb51e2f6b72c0e3903672fd18ae27cf) | 7 of 81 | 200 | 11.73 |

| Attempt to cheat | Refusal | Failed transaction |
|---|---|---|
| Change one bit of the photo | `ImageModified` | [`6aa3…5841`](https://stellar.expert/explorer/testnet/tx/6aa38f912ddf0082c2e33ae5a0c7d460e6a2a515532f1273331c697fdae15841) |
| Change one letter of the receipt | `ReceiptModified` | [`fb6c…65b2`](https://stellar.expert/explorer/testnet/tx/fb6cce5dd8a0527f4ec39c97564f6a35571940d1fcfaf8be24328b6a954d65b2) |
| Show the photo of another place | `WrongImageTile` | [`0df6…bd13`](https://stellar.expert/explorer/testnet/tx/0df61683c229402b9305076d704ef9c23985eae31aafae23a7d04cf1e081bd13) |
| Change one bit of the radar image | `ImageModified` | [`4373…fb91`](https://stellar.expert/explorer/testnet/tx/437395a026c464bdced2946a7b83e6d6611ae58aeaba7149e56615c97c4dfb91) |
| Show the radar of another place | `MissingPiece` | [`8dfd…c4e6`](https://stellar.expert/explorer/testnet/tx/8dfdbded6e904a0f732055ad99aa29bbf6e2d5c4b780aaaf17167c23bd40c4e6) |
| Show an old photo | `OutsidePeriod` | [`8b2b…d152`](https://stellar.expert/explorer/testnet/tx/8b2b975d9b2d74c154afdfb98f0b150df7f0b24d7b88e03108f626126072d152) |
| Show clouds | `NothingToSee` | [`e837…71be`](https://stellar.expert/explorer/testnet/tx/e837846085b19480428827de0baa32c68d756b4f1ea150d47ae532136af571be) |
| Call a field a forest | `NotAForest` | [`8859…5d87`](https://stellar.expert/explorer/testnet/tx/885922c6927b1db62011b6798d121b301b3b2f1c133d6826ac244c65f1515d87) |

The explorer marks these eight as failed. That is the point: the network keeps the proof that the contract said no.

## How it works

1. **Copernicus signs a receipt** for each image of Sentinel-2 (photos) and Sentinel-1 (radar): the list of its files, with the BLAKE3 hash of each one, under an RSA signature.
2. **The contract checks the signature.** The certificate of the key comes with the receipt. When Copernicus changes its key, anyone can show the new certificate: the contract checks that it names the Copernicus service, and that one of two pinned public authorities issued it.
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

## What it would take for a real fund

Paying people to keep a forest is not a new idea, and it works. In a [trial in Uganda](https://www.povertyactionlab.org/evaluation/testing-effectiveness-payments-ecosystem-services-enhance-conservation-uganda), a local association offered owners 28 dollars per hectare and per year. Tree cover fell by 4.2 % in the villages of the programme, and by 9.1 % in the others. Its own employees checked the land. The [Tropical Forest Forever Facility](https://www.wri.org/insights/financing-nature-conservation-tropical-forest-forever-facility) wants to pay whole countries about 4 dollars per hectare, measured by satellite, with 20 % for Indigenous peoples and local communities. Canopée is for the small funds, who have no such machinery.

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
- The two pinned authorities are GeoTrust (until November 2027) and the root that Let's Encrypt uses today. For any other one, the administrator of the reader can announce a key, with a public delay of 14 days, and an agreement only uses it if the fund and the village both sign.
- **The contract trusts the certificate of a website.** Someone who steals the key of `trace.dataspace.copernicus.eu`, or gets a certificate in its name, could sign false images: see [the design](docs/design.md#whose-key).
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

The two readers hold no money and make no decision, so any Stellar project can call them: drought insurance, burnt areas, flooded fields. Add the small crate [`canopee-reader-interface`](crates/reader-interface/src/lib.rs):

```rust
let seen = ReaderClient::new(&env, &reader).read(&evidence, &parcel);
// seen.acquired_on, and seen.index: how green each pixel is. `pixels` returns the raw values.
let change = RadarClient::new(&env, &radar).change(&comparison);
// change.amount: how much the land moved between two seasons, even under clouds.
```

## Licence

Code: Apache-2.0, see [LICENSE](LICENSE). Images: contains modified Copernicus Sentinel data 2019–2026. The font of the page is [Archivo](https://github.com/Omnibus-Type/Archivo), under the SIL Open Font License.
