/// Why a check failed. Each reason has its own name so that a refusal can be explained to a person.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    /// The receipt is not the text that the key signed.
    ReceiptModified,
    /// The key is not an RSA key of 2048 or 4096 bits.
    UnsupportedKey,
    /// The receipt does not list the expected file at the given position.
    WrongFile,
    /// The product was not made by a processing version whose pixel values we understand.
    UnsupportedProcessing,
    /// The pieces of the image do not match the hash written in the receipt.
    ImageModified,
    /// The list of pieces is inconsistent (order, sizes or number of hashes).
    MalformedProof,
    /// A piece of the image that covers the parcel was left out.
    MissingPiece,
    /// The image is not compressed the way Sentinel-2 files are.
    UnsupportedImage,
    /// The given position is not the start of the image tile that contains the parcel.
    WrongImageTile,
    /// The parcel is empty, too large, or outside the image.
    InvalidParcel,
    /// The parcel crosses the edge of a tile of the infrared images.
    ParcelOnEdge,
    /// The radar image does not show the parcel entirely.
    ParcelElsewhere,
    /// The certificate cannot be read, or it was modified.
    InvalidCertificate,
    /// The certificate was not issued by the authority that it names, or nobody knows this one.
    UnknownAuthority,
    /// The certificate belongs to another web domain.
    WrongDomain,
}
