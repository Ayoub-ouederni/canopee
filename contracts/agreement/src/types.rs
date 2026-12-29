use canopee_reader_interface::Parcel;
use soroban_sdk::{contracterror, contracttype, Address, Bytes, BytesN, String, Vec};

/// What the payer and the community agree on. Nothing here can change afterwards.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Terms {
    /// Locks the money when the agreement is created.
    pub payer: Address,
    /// The community that keeps the forest.
    pub beneficiary: Address,
    pub token: Address,
    pub parcel: Parcel,
    /// At least three pictures of different years, older than the period. Only the pixels that are
    /// clear and forest on all of them count. They also tell when the trees have leaves: a loss only
    /// counts at most 30 days from the date of one of them, whatever the year.
    pub references: Vec<Picture>,
    /// First and last day (`yyyymmdd`) of the pictures that decide. The last one must be in the
    /// season of a reference, so that nobody can cut the forest at a time when no loss counts.
    pub first_day: u32,
    pub last_day: u32,
    /// Money for the community, advance included.
    pub amount: i128,
    /// Part of the amount paid at once and never taken back, in hundredths of a percent.
    pub advance_bps: u32,
    /// Extra money for whoever proves a loss. Goes back to the payer if the forest stands. It is
    /// smaller than what the community still expects: reporting its own loss never pays more than
    /// keeping the forest.
    pub bounty: i128,
    /// Seconds that everyone has to answer a picture before it takes effect. An alert lasts longer
    /// if some of the pictures that could answer it are not published yet.
    pub answer_time: u64,
    /// Seconds after the period to bring a clear picture. Without any, the payer is refunded.
    pub search_time: u64,
}

/// A satellite picture, by its name and by the key that signed it.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Picture {
    pub product: String,
    pub key: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Status {
    /// Waiting for a clear picture of the period.
    Waiting = 0,
    /// A picture shows the forest. The money goes to the community unless someone objects.
    Standing = 1,
    /// A picture shows a loss. The money is frozen and the community can answer.
    Alert = 2,
    /// Final: the community was paid.
    Paid = 3,
    /// Final: the forest was lost. The rest of the money went back to the payer.
    Lost = 4,
    /// Final: no clear picture was brought in time. The rest went back to the payer.
    Refunded = 5,
}

impl Status {
    pub fn is_final(self) -> bool {
        matches!(self, Self::Paid | Self::Lost | Self::Refunded)
    }
}

/// What a picture of the period showed.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Verdict {
    pub acquired_on: u32,
    /// Forest pixels of the references, how many are clear in this picture, and still forest.
    pub expected: u32,
    pub clear: u32,
    pub forest: u32,
    pub is_standing: bool,
    /// Who brought the picture.
    pub reporter: Address,
}

/// Pixels that were lost in a square of 16 x 16, and the day of the picture that proved it.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Loss {
    pub day: u32,
    pub pixels: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Agreement {
    pub terms: Terms,
    pub created_at: u64,
    pub status: Status,
    /// When the current status takes effect, in Unix time. Zero while waiting.
    pub deadline: u64,
    /// One bit per pixel of the parcel, row by row, highest bit first: forest on all references.
    pub forest: Bytes,
    /// Days (`yyyymmdd`) of the reference pictures.
    pub seen_on: Vec<u32>,
    /// Every picture that was accepted, in the order in which they came.
    pub verdicts: Vec<Verdict>,
    /// Pixels lost on the picture that opened the last alert. Empty if its key has no certificate:
    /// two people can accept such a key for their own money, not for the land of everyone.
    pub lost: Bytes,
    /// Keys without certificate that both sides accepted.
    pub accepted_keys: Vec<BytesN<32>>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    /// Contract that reads the pictures.
    pub reader: Address,
    /// Smallest `answer_time` that this contract accepts, in seconds.
    pub shortest_answer_time: u64,
}

/// Why this contract refused. Codes below 50 come from the reader.
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum AgreementError {
    /// No such agreement.
    UnknownAgreement = 100,
    /// The amounts, dates or delays make no sense.
    InvalidTerms = 101,
    /// The reader stopped before the end, for lack of resources.
    ReaderFailed = 102,
    /// The payer already created this agreement. Another nonce makes a new one.
    AlreadyExists = 103,

    /// Fewer than three reference pictures.
    TooFewReferences = 110,
    /// Two reference pictures are from the same year.
    SameYear = 111,
    /// A reference picture is not older than the period.
    ReferenceTooRecent = 112,
    /// This reference picture was never recorded for this parcel.
    UnknownReference = 113,
    /// Less than 90 % of the parcel is clear and forest on all references, or it was lost since.
    NotAForest = 114,
    /// The last day is more than 30 days from the date of every reference: a loss could not be shown
    /// any more at the end of the period.
    EndsOutOfSeason = 115,

    /// The key has no certificate, and the two sides did not accept it together.
    KeyNotAccepted = 120,
    /// The picture was not taken during the period, and there is no alert that it could answer.
    OutsidePeriod = 121,
    /// This day was already used.
    AlreadyUsed = 122,
    /// Clouds hide too much to decide.
    NoDecision = 123,
    /// The time to bring pictures is over: the agreement can be settled.
    TooLate = 124,
    /// The agreement is already settled.
    AlreadySettled = 125,
    /// To answer a loss, a picture must show the forest in the 30 days that follow it.
    NotAnAnswer = 126,
    /// A later picture already showed that the forest was still there.
    AlreadyAnswered = 127,
    /// This loss is already reported. Only a picture of the forest can answer it.
    AlreadyReported = 128,
    /// Trees may be bare at this time of the year: no reference picture shows their leaves within 30
    /// days of this date.
    OutOfSeason = 129,

    /// The time to answer is not over.
    TooEarly = 130,
    /// Nothing to withdraw.
    NothingToWithdraw = 131,
}
