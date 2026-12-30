use canopee_reader_interface::{Parcel, Picture};
use soroban_sdk::{contracterror, contracttype, Address, Bytes, BytesN, Vec};

/// What the payer and the community agree on. Nothing here can change afterwards.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Terms {
    /// Locks the money when the agreement is created.
    pub payer: Address,
    /// The community that keeps the forest.
    pub beneficiary: Address,
    pub token: Address,
    /// The forest, as 1 to 50 parcels of one satellite tile that do not overlap: up to 10,000
    /// hectares. Each parcel is watched and paid on its own, by its number in this list.
    pub land: Vec<Parcel>,
    /// At least three pictures of different years, older than the period. Only the pixels that are
    /// clear and forest on all of them count. Later pictures are compared with their mean.
    pub references: Vec<Picture>,
    /// First and last day (`yyyymmdd`) of the pictures that can show a loss.
    pub first_day: u32,
    pub last_day: u32,
    /// Whether these trees keep their leaves all year long. If not, a loss only counts at most 30
    /// days from the date of a reference, whatever the year, and the last day must be in such a
    /// season: nobody can cut the forest at a time when no loss counts.
    pub evergreen: bool,
    /// Money for the community if the whole forest stands, advance included. At least one unit of
    /// the token for each pixel of the land.
    pub amount: i128,
    /// Part of the amount paid at once and never taken back, in hundredths of a percent.
    pub advance_bps: u32,
    /// Extra money for whoever proves the loss of the whole forest. For a part of the forest, the
    /// same part of this money, and the rest goes back to the payer. It is smaller than what the
    /// community still expects: reporting its own loss never pays more than keeping the forest. If
    /// many people prove the losses of a parcel, the ten who prove the most share it.
    pub bounty: i128,
    /// Seconds to bring the last pictures of the period, then to answer those that show a loss.
    pub answer_time: u64,
    /// Whether the radar can prove that the forest stands, on days when clouds hide it from the photos.
    /// Only for flat land: the radar places the hills a little aside of where the photos see them.
    pub radar: bool,
    /// The payer knows that a part of this land was lost since the first reference, and accepts it.
    /// Otherwise the lost pixels do not count.
    pub despite_losses: bool,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Agreement {
    pub terms: Terms,
    pub created_at: u64,
    /// Days (`yyyymmdd`) of the references.
    pub seen_on: Vec<u32>,
    /// Pixels that count in each parcel.
    pub forest: Vec<u32>,
    /// Keys without certificate that both sides accepted.
    pub accepted_keys: Vec<BytesN<32>>,
    /// The contracts that say what the pictures show.
    pub readers: Readers,
    /// Whether both sides chose these contracts together, instead of the usual ones.
    pub own_readers: bool,
}

/// The contracts that open the files of the satellites.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Readers {
    pub photos: Address,
    pub radar: Address,
}

/// One parcel of an agreement.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Plot {
    /// Mean index of each pixel on the references, or 0 if this pixel does not count.
    pub usual: Bytes,
    /// Everything that pictures showed, one line per day, oldest day first.
    pub sights: Vec<Sight>,
    /// Days from which the radar saw the whole parcel standing, oldest first.
    pub stood: Vec<u32>,
    /// The money of this parcel has moved. No picture is accepted any more.
    pub settled: bool,
}

/// What the pictures of one day show of a parcel. One bit per pixel, row by row, highest bit first.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Sight {
    pub day: u32,
    /// Pixels that still stand.
    pub still: Bytes,
    /// Pixels that are gone.
    pub gone: Bytes,
    /// Pixels that are still gone after a loss shown by an older picture, on a picture that came too
    /// late to show a new loss. Often empty.
    pub again: Bytes,
    /// Who brought the first picture of this day.
    pub by: Address,
    /// Whether a certificate proved the keys of all these pictures, and the usual contract read
    /// them. Two people can accept something else for their own money, not for the land of everyone.
    pub certified: bool,
}

/// What became of the pixels that count: their sum is the forest of the parcel.
#[contracttype]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Outcome {
    /// Seen standing at the end of the period, and no loss: the community is paid for them.
    pub kept: u32,
    /// A picture showed them gone, and none of the next 30 days answered.
    pub lost: u32,
    /// No loss, but nobody showed them at the end of the period.
    pub unseen: u32,
}

/// What is known of a parcel today, pixel by pixel.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Report {
    pub outcome: Outcome,
    /// One bit per pixel, row by row, highest bit first.
    pub forest: Bytes,
    pub kept: Bytes,
    pub lost: Bytes,
    /// Until this moment, in Unix time, pictures that show a loss are welcome.
    pub losses_until: u64,
    /// Until this moment, pictures that show the forest are welcome.
    pub answers_until: u64,
    /// When the money can move, if nobody brings another picture. It is `losses_until` if the whole
    /// parcel was kept, and `answers_until` otherwise.
    pub settles_at: u64,
}

/// Pixels that were lost in a square of 64 x 64, and the day of the picture that proved it.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Loss {
    /// The same as `day`, unless the square had too many losses and the closest ones were put
    /// together.
    pub first_day: u32,
    pub day: u32,
    pub pixels: BytesN<512>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    pub readers: Readers,
    /// Smallest `answer_time` that this contract accepts, in seconds.
    pub shortest_answer_time: u64,
}

/// Why this contract refused. Codes below 100 come from the readers.
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum AgreementError {
    /// No such agreement.
    UnknownAgreement = 100,
    /// The amounts, dates or delays make no sense.
    InvalidTerms = 101,
    /// The parcels overlap, are not in the same tile, or are more than 50.
    InvalidLand = 102,
    /// The payer already created this agreement. Another nonce makes a new one.
    AlreadyExists = 103,
    /// The agreement has no parcel with this number.
    UnknownPlot = 104,

    /// Fewer than three reference pictures.
    TooFewReferences = 110,
    /// Two reference pictures are from the same year.
    SameYear = 111,
    /// A reference picture is not older than the period.
    ReferenceTooRecent = 112,
    /// The latest reference is more than 400 days older than the period: it does not show that the
    /// forest is still there.
    ReferencesTooOld = 113,
    /// Less than 90 % of a parcel is clear and forest on all references, or it was lost since.
    NotAForest = 114,
    /// The last day is more than 30 days from the date of every reference: a loss could not be shown
    /// any more at the end of the period.
    EndsOutOfSeason = 115,

    /// Nobody read this picture for this parcel in the last days. Bring it to the reader first.
    PictureNotRead = 120,
    /// The key has no certificate, and the two sides did not accept it together.
    KeyNotAccepted = 121,
    /// The picture is older than the period, or more than 30 days younger.
    OutsidePeriod = 122,
    /// This picture shows nothing that counts: clouds, or pixels in doubt.
    NothingToSee = 123,
    /// This picture only shows a loss, and trees may be bare at this time of the year.
    OutOfSeason = 124,
    /// This picture only shows a loss, and the time to show one is over.
    TooLateForLosses = 125,
    /// The time to bring pictures is over: the parcel can be settled.
    TooLate = 126,
    /// This parcel is already settled.
    AlreadySettled = 127,
    /// This picture answers no known loss.
    NotAnAnswer = 128,

    /// The time to bring pictures is not over.
    TooEarly = 130,
    /// Nothing to withdraw.
    NothingToWithdraw = 131,

    /// The two sides did not choose the radar for this agreement.
    NoRadar = 140,
    /// The forest changed on the radar, a little or a lot. This proves nothing: the radar can only
    /// say that a forest stands.
    ChangedOnRadar = 141,
}
