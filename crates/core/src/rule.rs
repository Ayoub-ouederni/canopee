//! The rule that turns pixel values into an answer. It only uses whole numbers.

/// Added by Copernicus to every reflectance value since processing version 04.00.
const REFLECTANCE_OFFSET: i32 = 1000;

/// What [`index`] gives for a pixel that the picture does not show: no data.
pub const HIDDEN: u8 = u8::MAX;
/// On a reference picture, a pixel is forest from this index on.
pub const FOREST: u8 = 145;
/// A pixel still stands if its index fell by at most this much since the references...
pub const STILL: u32 = 10;
/// ... and it is gone if its index fell by at least this much. In between, nobody can say.
pub const GONE: u32 = 30;

/// How much a pixel looks like living forest, from its near (B8A) and short-wave (B12) infrared
/// values: 0 to 200, or [`HIDDEN`].
///
/// This is the normalized burn ratio `(B8A - B12) / (B8A + B12)`, from -1 to 1, in hundredths and
/// counted from 100. Leaves reflect near infrared and their water absorbs short-wave infrared; cut
/// ground does the opposite. The official "vegetation" class cannot be used here: it stays green
/// over cleared land.
pub fn index(near: i32, short: i32) -> u8 {
    if near <= 0 || short <= 0 {
        return HIDDEN;
    }
    let (near, short) = (near - REFLECTANCE_OFFSET, short - REFLECTANCE_OFFSET);
    let light = near + short;
    if light <= 0 {
        return 0;
    }
    (100 + (100 * (near - short)).div_euclid(light)).clamp(0, 200) as u8
}

/// Whether a 60 m pixel is clear: the nine 20 m pixels inside it all are.
///
/// Those pixels come from the official classification: vegetation (4), bare ground (5) and water (6)
/// are clear. Clouds, shadows, "no data" (0) and "unclassified" (7) are not.
///
/// `classes` holds the 20 m pixels of a parcel that is `width` pixels of 60 m wide. Asking for all
/// nine keeps the edges of clouds out, where haze makes standing forest look cleared.
pub fn is_clear_pixel(classes: &[i32], width: u32, column: u32, row: u32) -> bool {
    let line = 3 * width as usize;
    let first = 3 * (row as usize * line + column as usize);
    (0..3).all(|y| {
        let start = first + y * line;
        classes[start..start + 3].iter().all(|class| (4..=6).contains(class))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn index_is_the_burn_ratio_in_hundredths() {
        // (1450 - 550) / (1450 + 550) = 0.45 exactly, and the index rounds down.
        assert_eq!(index(2450, 1550), 145);
        assert_eq!(index(2450, 1551), 144);
        assert_eq!(index(1550, 2450), 55);
        assert_eq!(index(3000, 1000), 200);
        assert_eq!(index(1000, 3000), 0);
        // Values below the offset exist in deep shadow. They stay in the scale.
        assert_eq!(index(3000, 900), 200);
        assert_eq!(index(900, 3000), 0);
        // No light is not a forest, and no data says nothing.
        assert_eq!(index(1000, 1000), 0);
        assert_eq!(index(990, 900), 0);
        assert_eq!(index(0, 1500), HIDDEN);
        assert_eq!(index(1500, 0), HIDDEN);
        // The largest values of a file do not overflow.
        assert_eq!(index(32_767, 1), 200);
    }

    #[test]
    fn a_pixel_is_clear_when_its_nine_parts_are() {
        // Two pixels side by side: 6 x 3 parts.
        for class in 0..=255 {
            for part in 0..18 {
                let mut classes = [4; 18];
                classes[part] = class;
                let good = (4..=6).contains(&class);
                let (left, right) = (part % 6 < 3, part % 6 >= 3);
                assert_eq!(is_clear_pixel(&classes, 2, 0, 0), good || !left);
                assert_eq!(is_clear_pixel(&classes, 2, 1, 0), good || !right);
            }
        }
    }
}
