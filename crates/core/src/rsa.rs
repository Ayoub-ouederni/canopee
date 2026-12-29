//! RSA signature check (PKCS#1 v1.5, SHA-256, exponent 65537) for 2048 and 4096-bit keys.
//!
//! Soroban has no host function for RSA, so the arithmetic is done here with Montgomery
//! multiplication on 32-bit limbs, least significant limb first.

use crate::{Error, Result};

/// DER prefix of a SHA-256 `DigestInfo` (RFC 8017, section 9.2).
const SHA256_PREFIX: [u8; 19] = [
    0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05,
    0x00, 0x04, 0x20,
];

/// Limbs of a 2048-bit number.
const LIMBS_2048: usize = 64;
/// Limbs of a 4096-bit number.
const LIMBS_4096: usize = 128;

/// Checks `signature` over a message whose SHA-256 is `digest`.
///
/// `r_squared` is the value returned by [`r_squared`] for the same modulus. Callers keep it next to
/// the key because it costs about a third of a signature check to compute.
pub fn verify(modulus: &[u8], r_squared: &[u8], signature: &[u8], digest: &[u8; 32]) -> Result<()> {
    let valid = match modulus.len() {
        256 => check::<LIMBS_2048>(modulus, r_squared, signature, digest),
        512 => check::<LIMBS_4096>(modulus, r_squared, signature, digest),
        _ => None,
    };
    match valid {
        Some(true) => Ok(()),
        _ => Err(Error::ReceiptModified),
    }
}

/// Montgomery constant `2^(2 * bits) mod modulus`, written to `out` as a big-endian number.
///
/// Fails if the modulus cannot be an RSA modulus of a supported size.
pub fn r_squared(modulus: &[u8], out: &mut [u8]) -> Result<()> {
    let done = match modulus.len() {
        256 => compute_r_squared::<LIMBS_2048>(modulus, out),
        512 => compute_r_squared::<LIMBS_4096>(modulus, out),
        _ => None,
    };
    done.ok_or(Error::UnsupportedKey)
}

fn check<const L: usize>(
    modulus: &[u8],
    r_squared: &[u8],
    signature: &[u8],
    digest: &[u8; 32],
) -> Option<bool> {
    let field = Field::<L>::new(modulus)?;
    let r_squared = from_bytes::<L>(r_squared)?;
    let signature = from_bytes::<L>(signature)?;
    if !less_than(&signature, &field.modulus) || !less_than(&r_squared, &field.modulus) {
        return Some(false);
    }
    // signature^65537 = signature^(2^16) * signature. The last factor is left outside of
    // Montgomery form, which brings the product back to an ordinary number.
    let mut power = field.multiply(&signature, &r_squared);
    for _ in 0..16 {
        power = field.multiply(&power, &power);
    }
    let message = field.multiply(&power, &signature);
    Some(is_padded_digest(&message, digest))
}

fn compute_r_squared<const L: usize>(modulus: &[u8], out: &mut [u8]) -> Option<()> {
    let field = Field::<L>::new(modulus)?;
    if out.len() != modulus.len() {
        return None;
    }
    // The top bit of the modulus is set, so R mod n = R - n, which is the two's complement of n.
    let mut value = subtract(&[0; L], &field.modulus);
    // Double L times: 2^L * R. Then five squarings: (2^L)^32 * R = 2^bits * R = R^2.
    for _ in 0..L {
        value = field.double(&value);
    }
    for _ in 0..5 {
        value = field.multiply(&value, &value);
    }
    for (bytes, limb) in out.rchunks_exact_mut(4).zip(value) {
        bytes.copy_from_slice(&limb.to_be_bytes());
    }
    Some(())
}

/// Compares a decrypted signature with `00 01 FF .. FF 00 || DigestInfo || digest`.
fn is_padded_digest<const L: usize>(message: &[u32; L], digest: &[u8; 32]) -> bool {
    let size = 4 * L;
    let digest_at = size - 32;
    let prefix_at = digest_at - SHA256_PREFIX.len();
    let mut same = true;
    for (position, byte) in message.iter().rev().flat_map(|limb| limb.to_be_bytes()).enumerate() {
        let expected = if position >= digest_at {
            digest[position - digest_at]
        } else if position >= prefix_at {
            SHA256_PREFIX[position - prefix_at]
        } else if position == 0 || position == prefix_at - 1 {
            0
        } else if position == 1 {
            1
        } else {
            0xff
        };
        same &= byte == expected;
    }
    same
}

/// Numbers modulo an odd modulus whose top bit is set.
struct Field<const L: usize> {
    modulus: [u32; L],
    /// `-modulus^-1 mod 2^32`
    inverse: u32,
}

impl<const L: usize> Field<L> {
    fn new(modulus: &[u8]) -> Option<Self> {
        let modulus = from_bytes::<L>(modulus)?;
        if modulus[0] & 1 == 0 || modulus[L - 1] >> 31 == 0 {
            return None;
        }
        // Newton iteration: each step doubles the number of correct bits.
        let mut inverse = 1u32;
        for _ in 0..5 {
            inverse = inverse.wrapping_mul(2u32.wrapping_sub(modulus[0].wrapping_mul(inverse)));
        }
        Some(Self { modulus, inverse: inverse.wrapping_neg() })
    }

    /// Montgomery product `a * b / 2^bits mod n`, for `a` and `b` below `n`.
    fn multiply(&self, a: &[u32; L], b: &[u32; L]) -> [u32; L] {
        let n = &self.modulus;
        let mut sum = [0u32; L];
        let mut top = 0u64;
        for &factor in b {
            let factor = factor as u64;
            // One pass adds a * factor and the multiple of n that clears the lowest limb.
            let low = (a[0] as u64).wrapping_mul(factor).wrapping_add(sum[0] as u64);
            let reduce = (low as u32).wrapping_mul(self.inverse) as u64;
            let cleared = reduce.wrapping_mul(n[0] as u64).wrapping_add(low as u32 as u64);
            let mut carry_a = low >> 32;
            let mut carry_n = cleared >> 32;
            for j in 1..L {
                let x = (a[j] as u64)
                    .wrapping_mul(factor)
                    .wrapping_add(sum[j] as u64)
                    .wrapping_add(carry_a);
                carry_a = x >> 32;
                let y = (n[j] as u64)
                    .wrapping_mul(reduce)
                    .wrapping_add(x as u32 as u64)
                    .wrapping_add(carry_n);
                carry_n = y >> 32;
                sum[j - 1] = y as u32;
            }
            top = top.wrapping_add(carry_a).wrapping_add(carry_n);
            sum[L - 1] = top as u32;
            top >>= 32;
        }
        self.reduce(sum, top != 0)
    }

    fn double(&self, value: &[u32; L]) -> [u32; L] {
        let mut doubled = [0u32; L];
        let mut carry = 0;
        for (out, limb) in doubled.iter_mut().zip(value) {
            *out = limb << 1 | carry;
            carry = limb >> 31;
        }
        self.reduce(doubled, carry != 0)
    }

    fn reduce(&self, value: [u32; L], overflow: bool) -> [u32; L] {
        if overflow || !less_than(&value, &self.modulus) {
            subtract(&value, &self.modulus)
        } else {
            value
        }
    }
}

fn from_bytes<const L: usize>(bytes: &[u8]) -> Option<[u32; L]> {
    if bytes.len() != 4 * L {
        return None;
    }
    let mut limbs = [0u32; L];
    for (limb, chunk) in limbs.iter_mut().zip(bytes.rchunks_exact(4)) {
        *limb = u32::from_be_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
    }
    Some(limbs)
}

fn less_than<const L: usize>(a: &[u32; L], b: &[u32; L]) -> bool {
    for (x, y) in a.iter().rev().zip(b.iter().rev()) {
        if x != y {
            return x < y;
        }
    }
    false
}

/// `a - b mod 2^bits`
fn subtract<const L: usize>(a: &[u32; L], b: &[u32; L]) -> [u32; L] {
    let mut out = [0u32; L];
    let mut borrow = false;
    for ((out, x), y) in out.iter_mut().zip(a).zip(b) {
        let (difference, first) = x.overflowing_sub(*y);
        let (difference, second) = difference.overflowing_sub(borrow as u32);
        *out = difference;
        borrow = first | second;
    }
    out
}
