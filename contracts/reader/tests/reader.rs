//! The contract on real images: what it reads, and everything that it must refuse.

use canopee_core::x509::{Certificate, AUTHORITIES};
use canopee_reader::ReaderContract;
use canopee_reader_interface::{Evidence, Origin, Parcel, ReaderClient, ReaderError, Receipt};
use canopee_testkit::{self as testkit, CUT, DAYS, FIELD, HAZE, LOST, STANDING};
use soroban_sdk::testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke};
use soroban_sdk::{Address, Bytes, BytesN, Env, IntoVal, String, Symbol};

const DAY: u64 = 86_400;
/// 29 December 2026.
const NOW: u64 = 1_798_502_400;
const KEY_DELAY: u64 = 30 * DAY;

struct World {
    env: Env,
    admin: Address,
    reader: ReaderClient<'static>,
}

fn world() -> World {
    let env = testkit::env();
    env.ledger().set_timestamp(NOW);
    let admin = Address::generate(&env);
    let id = env.register(ReaderContract, (&admin, KEY_DELAY));
    let reader = ReaderClient::new(&env, &id);
    World { env, admin, reader }
}

impl World {
    /// Adds the four certificates of Copernicus.
    fn with_keys() -> Self {
        let world = world();
        for day in [2023, 2024, 2025, 2026] {
            world.add_certificate(day * 10_000).unwrap();
        }
        world
    }

    fn add_certificate(&self, day: u32) -> Result<BytesN<32>, ReaderError> {
        self.add(&testkit::certificate(day), None)
    }

    fn add(&self, der: &[u8], intermediate: Option<&[u8]>) -> Result<BytesN<32>, ReaderError> {
        let der = Bytes::from_slice(&self.env, der);
        let intermediate = intermediate.map(|der| Bytes::from_slice(&self.env, der));
        let result = self.reader.try_add_certificate(&der, &intermediate);
        result.map(Result::unwrap).map_err(Result::unwrap)
    }

    fn parcel(&self, place: (u32, u32)) -> Parcel {
        testkit::parcel(&self.env, place)
    }

    fn evidence(&self, day: u32, place: (u32, u32)) -> Evidence {
        testkit::evidence(&self.env, day, &self.parcel(place))
    }

    /// Percentages of clear pixels and of forest pixels.
    fn observe(&self, day: u32, place: (u32, u32)) -> (u32, u32) {
        let seen = self.reader.observe(&self.evidence(day, place), &self.parcel(place));
        assert_eq!(seen.acquired_on, day);
        assert!(seen.certified);
        assert_eq!((seen.clear.len(), seen.forest.len()), (11, 11));
        let percent = |bits: &Bytes| {
            let count: u32 = bits.iter().map(u8::count_ones).sum();
            (count * 100 + 40) / 81
        };
        (percent(&seen.clear), percent(&seen.forest))
    }

    fn refuse(&self, evidence: &Evidence, parcel: &Parcel, error: ReaderError) {
        let result = self.reader.try_observe(evidence, parcel);
        assert_eq!(result.unwrap_err().unwrap(), error);
    }

    /// Lets the administrator sign one call.
    fn as_admin(&self, function: &str, args: soroban_sdk::Vec<soroban_sdk::Val>) {
        self.env.mock_auths(&[MockAuth {
            address: &self.admin,
            invoke: &MockAuthInvoke {
                contract: &self.reader.address,
                fn_name: function,
                args,
                sub_invokes: &[],
            },
        }]);
    }

    fn propose(&self, modulus: &Bytes, until: u32) -> Result<BytesN<32>, ReaderError> {
        self.as_admin("propose_key", (modulus, until).into_val(&self.env));
        self.reader.try_propose_key(modulus, &until).map(Result::unwrap).map_err(Result::unwrap)
    }

    fn cancel(&self, id: &BytesN<32>) -> Result<(), ReaderError> {
        self.as_admin("cancel_key", (id,).into_val(&self.env));
        self.reader.try_cancel_key(id).map(Result::unwrap).map_err(Result::unwrap)
    }
}

/// The same numbers as OpenJPEG gives on the complete images: see `docs/measurements.md`.
#[test]
fn reads_eight_years_of_images() {
    let world = World::with_keys();
    let expected = [
        (STANDING, [100, 100, 100, 100, 100, 100, 100, 100, 100, 100]),
        (LOST, [100, 100, 100, 20, 0, 0, 1, 1, 1, 0]),
        (CUT, [100, 15, 96, 98, 99, 100, 5, 7, 7, 5]),
        (HAZE, [100, 100, 100, 100, 100, 100, 40, 100, 100, 100]),
        (FIELD, [11, 14, 14, 9, 100, 2, 7, 11, 11, 11]),
    ];
    for (place, forest) in expected {
        for (day, forest) in DAYS.into_iter().zip(forest) {
            // These two days are cloudy over some parcels only.
            let clear = match (day, place) {
                (20201010, CUT) => 0,
                (20260716, STANDING) => 98,
                (20260716, LOST) => 2,
                (20260716, CUT | HAZE) => 96,
                _ => 100,
            };
            assert_eq!(world.observe(day, place), (clear, forest), "{place:?} {day}");
        }
    }
    // Clouds: half of a standing forest seems to be missing, and the contract sees why.
    assert_eq!(world.observe(20261004, STANDING), (1, 51));
}

#[test]
fn returns_raw_pixels() {
    let world = World::with_keys();
    let pixels = world.reader.pixels(&world.evidence(20260822, LOST), &world.parcel(LOST));
    assert_eq!((pixels.classes.len(), pixels.near.len(), pixels.short.len()), (729, 162, 162));
    // The official map says "vegetation" everywhere on this cleared land.
    assert!(pixels.classes.iter().all(|class| class == 4));
}

#[test]
fn remembers_receipts() {
    let world = World::with_keys();
    let mut evidence = world.evidence(20260822, LOST);
    let signed = core::mem::replace(&mut evidence.origin, Origin::Recorded);
    world.refuse(&evidence, &world.parcel(LOST), ReaderError::ReceiptNeeded);
    assert!(!world.reader.is_recorded(&evidence.product, &evidence.key));

    evidence.origin = signed;
    let first = world.reader.observe(&evidence, &world.parcel(LOST));
    assert!(world.reader.is_recorded(&evidence.product, &evidence.key));
    evidence.origin = Origin::Recorded;
    assert_eq!(world.reader.observe(&evidence, &world.parcel(LOST)), first);

    // A receipt that comes with a known image is still checked.
    let mut modified = world.evidence(20260822, LOST);
    if let Origin::Signed(receipt) = &mut modified.origin {
        receipt.message.set(500, receipt.message.get_unchecked(500) ^ 1);
    }
    world.refuse(&modified, &world.parcel(LOST), ReaderError::ReceiptModified);

    // Another parcel of the same image does not need the receipt either.
    let mut other = world.evidence(20260822, STANDING);
    other.origin = Origin::Recorded;
    assert!(world.reader.try_observe(&other, &world.parcel(STANDING)).is_ok());
}

#[test]
fn refuses_modified_evidence() {
    let world = World::with_keys();
    let parcel = world.parcel(LOST);
    let good = world.evidence(20260822, LOST);
    let refuse = |change: &dyn Fn(&mut Evidence), error| {
        let mut evidence = good.clone();
        change(&mut evidence);
        world.refuse(&evidence, &parcel, error);
    };
    let flip = |bytes: &mut Bytes, at: u32| bytes.set(at, bytes.get(at).unwrap() ^ 1);
    let receipt = |evidence: &mut Evidence, change: &dyn Fn(&mut Receipt)| {
        let Origin::Signed(receipt) = &mut evidence.origin else { unreachable!() };
        change(receipt);
    };

    // One bit of a pixel, of a hash, or of the receipt.
    for at in [0, 5000, good.near.data.len() - 1] {
        refuse(&|e| flip(&mut e.near.data, at), ReaderError::ImageModified);
    }
    refuse(&|e| flip(&mut e.classes.data, 3000), ReaderError::ImageModified);
    refuse(&|e| flip(&mut e.short.siblings, 40), ReaderError::ImageModified);
    refuse(&|e| receipt(e, &|r| flip(&mut r.message, 100)), ReaderError::ReceiptModified);
    refuse(&|e| receipt(e, &|r| flip(&mut r.signature, 100)), ReaderError::ReceiptModified);

    // Good files at the wrong place.
    refuse(&|e| core::mem::swap(&mut e.near, &mut e.short), ReaderError::ImageModified);
    refuse(&|e| e.near.tiles.set(0, e.near.tiles.get(0).unwrap() + 1), ReaderError::WrongImageTile);
    refuse(&|e| e.near.tiles.push_back(e.near.tiles.get(0).unwrap()), ReaderError::WrongImageTile);
    refuse(&|e| e.near.header = 0, ReaderError::MissingPiece);
    refuse(&|e| e.near.spans = Bytes::new(&world.env), ReaderError::MissingPiece);
    refuse(&|e| e.near.spans.push_back(0), ReaderError::MalformedProof);
    refuse(
        &|e| receipt(e, &|r| r.entries.set(1, r.entries.get(2).unwrap())),
        ReaderError::WrongFile,
    );

    // A good receipt under another name, another key, or another date.
    let older = world.evidence(20260904, LOST);
    refuse(&|e| e.product = older.product.clone(), ReaderError::WrongFile);
    refuse(&|e| e.product = String::from_str(&world.env, "S2A"), ReaderError::WrongFile);
    refuse(&|e| e.origin = older.origin.clone(), ReaderError::WrongFile);
    refuse(&|e| e.key = testkit::key(&world.env, 20240716), ReaderError::KeyExpired);
    refuse(&|e| e.key = BytesN::from_array(&world.env, &[7; 32]), ReaderError::UnknownKey);

    let mut other_key = world.evidence(20240716, LOST);
    other_key.key = testkit::key(&world.env, 20260822);
    world.refuse(&other_key, &parcel, ReaderError::ReceiptModified);

    // The untouched evidence still works, so each refusal was caused by its own change.
    assert!(world.reader.try_observe(&good, &parcel).is_ok());
}

#[test]
fn refuses_another_parcel() {
    let world = World::with_keys();
    let evidence = world.evidence(20260822, LOST);
    // The pieces for the lost forest also cover the standing one, 1.3 km away. Using them there
    // gives the true answer for that place: evidence cannot be bent, it can only be missing.
    let seen = world.reader.observe(&evidence, &world.parcel(STANDING));
    assert_eq!(
        seen,
        world.reader.observe(&world.evidence(20260822, STANDING), &world.parcel(STANDING))
    );
    world.refuse(&evidence, &world.parcel((1540, 1170)), ReaderError::MissingPiece);
    world.refuse(&evidence, &world.parcel(CUT), ReaderError::WrongImageTile);
    let other_tile = Parcel { tile: Symbol::new(&world.env, "20LLP"), ..world.parcel(LOST) };
    world.refuse(&evidence, &other_tile, ReaderError::ParcelElsewhere);
    for (column, row, width, height) in
        [(1644, 1245, 0, 9), (1644, 1245, 9, 33), (1825, 1245, 9, 9), (u32::MAX, 0, 9, 9)]
    {
        let parcel = Parcel { column, row, width, height, ..world.parcel(LOST) };
        world.refuse(&evidence, &parcel, ReaderError::InvalidParcel);
    }
    // Edges of the tiles of 192 and 256 pixels: 1728 and 1536.
    for (column, row) in [(1720, 1245), (1728 - 8, 1245), (1644, 1528), (1644, 1728 - 1)] {
        let parcel = Parcel { column, row, ..world.parcel(LOST) };
        world.refuse(&evidence, &parcel, ReaderError::ParcelOnEdge);
    }
}

#[test]
fn anyone_can_add_a_certified_key() {
    let world = world();
    let id = world.add_certificate(2026_0000).unwrap();
    assert_eq!(id, testkit::key(&world.env, 2026_0000));
    let key = world.reader.key(&id).unwrap();
    assert_eq!((key.certified, key.valid_until, key.modulus.len()), (true, 20261230, 512));
    assert_eq!(key.active_from, NOW);
    assert_eq!(world.add_certificate(2026_0000), Err(ReaderError::KeyExists));

    let add = |der: &[u8]| world.add(der, None).unwrap_err();
    // Changing the domain or the key breaks the signature of the authority.
    let mut der = testkit::certificate(20240000);
    let at = der.windows(5).position(|bytes| bytes == b"trace").unwrap();
    der[at] = b'T';
    assert_eq!(add(&der), ReaderError::InvalidCertificate);
    // The authority itself was signed by someone else.
    assert_eq!(add(AUTHORITIES[0]), ReaderError::UnknownAuthority);
    assert_eq!(add(b"not a certificate"), ReaderError::InvalidCertificate);

    // After its own end, the authority is not trusted for new keys. Known keys still work.
    world.env.ledger().set_timestamp(NOW + 310 * DAY);
    assert_eq!(world.add_certificate(20240000), Err(ReaderError::AuthorityExpired));
    world.observe(20260822, LOST);
}

/// Copernicus already uses Let's Encrypt for the website of the same service. If it signs receipts
/// with such a key one day, anyone can add it.
#[test]
fn a_key_can_come_through_an_intermediate() {
    let world = world();
    let website = testkit::read("certificates/lets-encrypt-2026-11-27.der");
    let intermediate = testkit::read("certificates/lets-encrypt-yr1.der");
    assert_eq!(world.add(&website, None), Err(ReaderError::UnknownAuthority));
    let own = Some(website.as_slice());
    assert_eq!(world.add(&website, own), Err(ReaderError::UnknownAuthority));
    // A pinned authority signed this one, but not for the domain of Copernicus.
    assert_eq!(world.add(&intermediate, None), Err(ReaderError::WrongDomain));
    // The intermediate did not sign the other certificates of Copernicus.
    let other = testkit::certificate(20260000);
    assert_eq!(world.add(&other, Some(&intermediate)), Err(ReaderError::UnknownAuthority));
    let mut changed = intermediate.clone();
    *changed.last_mut().unwrap() ^= 1;
    assert_eq!(world.add(&website, Some(&changed)), Err(ReaderError::InvalidCertificate));

    let id = world.add(&website, Some(&intermediate)).unwrap();
    let key = world.reader.key(&id).unwrap();
    assert_eq!((key.certified, key.valid_until, key.modulus.len()), (true, 20270225, 256));

    // The same key had another certificate before. The latest one counts, whatever the order.
    let older = testkit::read("certificates/lets-encrypt-2026-05-31.der");
    assert_eq!(world.add(&older, Some(&intermediate)), Err(ReaderError::KeyExists));
    let world = self::world();
    let id = world.add(&older, Some(&intermediate)).unwrap();
    assert_eq!(world.reader.key(&id).unwrap().valid_until, 20260829);
    assert_eq!(world.add(&website, Some(&intermediate)), Ok(id.clone()));
    assert_eq!(world.reader.key(&id).unwrap().valid_until, 20270225);

    // After its own end, the intermediate cannot vouch for anyone.
    let world = self::world();
    world.env.ledger().set_timestamp(NOW + 620 * DAY);
    let late = world.add(&website, Some(&intermediate));
    assert_eq!(late, Err(ReaderError::AuthorityExpired));
}

#[test]
fn announced_keys_wait_and_stay_marked() {
    let world = world();
    let der = testkit::certificate(20260000);
    let certificate = Certificate::parse(&der).unwrap();
    let modulus = Bytes::from_slice(&world.env, certificate.modulus);

    // Nobody else can announce a key.
    assert!(world.reader.try_propose_key(&modulus, &20261230).is_err());
    let id = world.propose(&modulus, 20260831).unwrap();
    assert_eq!(world.propose(&modulus, 20260831), Err(ReaderError::KeyExists));
    let (parcel, evidence) = (world.parcel(LOST), world.evidence(20260822, LOST));
    world.refuse(&evidence, &parcel, ReaderError::KeyNotActive);

    // During the delay, it can be withdrawn.
    world.cancel(&id).unwrap();
    assert_eq!(world.reader.key(&id), None);
    assert_eq!(world.cancel(&id), Err(ReaderError::UnknownKey));

    world.propose(&modulus, 20260831).unwrap();
    world.env.ledger().set_timestamp(NOW + KEY_DELAY - 1);
    world.refuse(&evidence, &parcel, ReaderError::KeyNotActive);
    world.env.ledger().set_timestamp(NOW + KEY_DELAY);
    assert!(!world.reader.observe(&evidence, &parcel).certified);
    assert_eq!(world.cancel(&id), Err(ReaderError::KeyActive));
    // An image taken after the end of the key is refused.
    world.refuse(&world.evidence(20260904, LOST), &parcel, ReaderError::KeyExpired);

    // A certificate then confirms the same key, and gives it its real end.
    assert_eq!(world.add_certificate(20260000), Ok(id.clone()));
    assert!(world.reader.observe(&evidence, &parcel).certified);
    assert!(world.reader.try_observe(&world.evidence(20260904, LOST), &parcel).is_ok());
    assert_eq!(world.cancel(&id), Err(ReaderError::KeyActive));
}

#[test]
fn weak_keys_are_refused() {
    let world = world();
    for (length, last) in [(128, 1), (256, 2), (0, 0)] {
        let mut modulus = std::vec![0xff; length];
        modulus.iter_mut().last().into_iter().for_each(|byte| *byte = last);
        let modulus = Bytes::from_slice(&world.env, &modulus);
        assert_eq!(world.propose(&modulus, 20300101), Err(ReaderError::UnsupportedKey));
    }
}
