//! Calendar days, written as the number `yyyymmdd` as in the names of Sentinel-2 products.

/// Value of a run of ASCII digits.
pub(crate) fn number(digits: &[u8]) -> u32 {
    digits.iter().fold(0, |value, digit| value * 10 + (digit - b'0') as u32)
}

/// Days from 1 January 1970 to `day`, or nothing if this day does not exist.
pub fn days(day: u32) -> Option<u32> {
    let (year, month, day) = (day / 10_000, day / 100 % 100, day % 100);
    if !(1970..=9999).contains(&year) || !(1..=12).contains(&month) {
        return None;
    }
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let length = match month {
        2 => 28 + leap as u32,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    if !(1..=length).contains(&day) {
        return None;
    }
    // Years start in March, so that the leap day comes last.
    let (year, month) = if month > 2 { (year, month - 3) } else { (year - 1, month + 9) };
    let before_year = 365 * year + year / 4 - year / 100 + year / 400;
    // 719 468 days separate 1 March of year 0 and 1 January 1970.
    Some(before_year + (153 * month + 2) / 5 + day - 1 - 719_468)
}

/// Day that contains a Unix time, in seconds.
pub fn from_unix(seconds: u64) -> u32 {
    let days = (seconds / 86_400) as u32 + 719_468;
    let era = days / 146_097;
    let day = days % 146_097;
    let year = (day - day / 1_460 + day / 36_524 - day / 146_096) / 365;
    let day = day - (365 * year + year / 4 - year / 100);
    let month = (5 * day + 2) / 153;
    let day = day - (153 * month + 2) / 5 + 1;
    let (year, month) = if month < 10 { (year, month + 3) } else { (year + 1, month - 9) };
    (era * 400 + year) * 10_000 + month * 100 + day
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_every_day_until_2100() {
        assert_eq!(from_unix(0), 19_700_101);
        assert_eq!(days(20_240_716), Some(19_920));
        let mut previous = 0;
        for day in 0..48_000 {
            let date = from_unix(day as u64 * 86_400 + 86_399);
            assert!(date > previous);
            assert_eq!(days(date), Some(day));
            previous = date;
        }
        // 48 000 consecutive days, each with its own valid date: none was skipped.
        let valid = (19_700_101..=previous).filter(|day| days(*day).is_some()).count();
        assert_eq!(valid, 48_000);
    }

    #[test]
    fn refuses_days_that_do_not_exist() {
        for day in [0, 20_230_229, 21_000_229, 20_240_230, 20_241_301, 20_240_700, 20_240_431] {
            assert_eq!(days(day), None, "{day}");
        }
        assert!(days(20_240_229).is_some());
    }
}
