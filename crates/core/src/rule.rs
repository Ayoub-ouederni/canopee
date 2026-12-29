//! The rule that turns pixel values into an answer. It only uses whole numbers.

/// Added by Copernicus to every reflectance value since processing version 04.00.
const REFLECTANCE_OFFSET: i32 = 1000;

/// Whether a pixel is forest, from its near (B8A) and short-wave (B12) infrared values.
///
/// This is the normalized burn ratio `(B8A - B12) / (B8A + B12)` compared with 0.45. Leaves reflect
/// near infrared and their water absorbs short-wave infrared; cut ground does the opposite. The
/// official "vegetation" class cannot be used here: it stays green over cleared land.
///
/// A pixel without light, or without data (0), has no ratio and is not forest.
pub fn is_forest(near: i32, short: i32) -> bool {
    let (near, short) = (near - REFLECTANCE_OFFSET, short - REFLECTANCE_OFFSET);
    let light = near + short;
    light > 0 && 100 * (near - short) > 45 * light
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
    fn forest_is_strictly_above_the_threshold() {
        // (1450 - 550) / (1450 + 550) = 0.45 exactly
        assert!(!is_forest(2450, 1550));
        assert!(is_forest(2451, 1550));
        assert!(!is_forest(2450, 1551));
        // No light, no data, or values below the offset.
        assert!(!is_forest(1000, 1000));
        assert!(!is_forest(0, 0));
        assert!(!is_forest(990, 900));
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
