//! Who may use a window station, in the bytes that Windows has for it (a self-relative `SECURITY_DESCRIPTOR` with its list of entries). Only
//! reads them and adds to them. Whatever isn't as Microsoft describes it is refused, never guessed.

use std::fmt;

/// Everything that may be done with a window station (`STANDARD_RIGHTS_REQUIRED | WINSTA_ALL_ACCESS`).
pub const ALL: u32 = 0x000F_037F;
/// `GENERIC_ALL`: everything, for what is made on it.
const ALL_OF_ANY: u32 = 0x1000_0000;
/// An entry that allows something (`ACCESS_ALLOWED_ACE_TYPE`).
const ALLOWS: u8 = 0;
/// `OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE | INHERIT_ONLY_ACE`: for the desktops that are made on the station, and not for itself.
const BELOW: u8 = 0b1011;
const ONLY_BELOW: u8 = 0b1000;
const HEAD: usize = 20;
const LIST: usize = 8;
/// `SE_DACL_PRESENT`, `SE_SELF_RELATIVE`, and what is kept: `SE_DACL_AUTO_INHERITED | SE_DACL_PROTECTED`.
const HAS_LIST: u16 = 0x0004;
const IN_ONE: u16 = 0x8000;
const KEPT: u16 = 0x1400;

#[derive(Debug, PartialEq, Eq)]
pub enum Wrong {
    /// It isn't what Windows is said to give.
    Strange,
    /// The list can't get longer.
    Full,
}

impl fmt::Display for Wrong {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str(match self {
            Wrong::Strange => "its rights aren't written as Windows does it",
            Wrong::Full => "its list of rights is full",
        })
    }
}

/// A name that Windows gives a container, a user or a group (`S-1-…`), in its bytes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Sid(Vec<u8>);

impl Sid {
    pub fn new(text: &str) -> Option<Sid> {
        let mut parts = text.strip_prefix("S-1-")?.split('-');
        let authority: u64 = parts.next()?.parse().ok().filter(|a| *a < 1 << 48)?;
        let rest: Vec<u32> = parts.map(|p| p.parse().ok()).collect::<Option<_>>()?;
        let count = u8::try_from(rest.len()).ok().filter(|n| (1..=15).contains(n))?;
        let mut all = vec![1, count];
        all.extend(&authority.to_be_bytes()[2..]);
        all.extend(rest.iter().flat_map(|r| r.to_le_bytes()));
        Some(Sid(all))
    }
}

/// The rights of a station.
#[derive(Debug, PartialEq, Eq)]
pub struct Rights {
    kept: u16,
    revision: u8,
    entries: Vec<Vec<u8>>,
}

fn two(all: &[u8], at: usize) -> Result<u16, Wrong> {
    let its = all.get(at..at + 2).ok_or(Wrong::Strange)?;
    Ok(u16::from_le_bytes([its[0], its[1]]))
}

fn four(all: &[u8], at: usize) -> Result<u32, Wrong> {
    let its = all.get(at..at + 4).ok_or(Wrong::Strange)?;
    Ok(u32::from_le_bytes([its[0], its[1], its[2], its[3]]))
}

impl Rights {
    /// One without a list lets everybody do everything. That is no station of Windows', so it is refused too.
    pub fn new(all: &[u8]) -> Result<Rights, Wrong> {
        let control = two(all, 2)?;
        let at = four(all, 16)? as usize;
        if all[0] != 1 || control & (HAS_LIST | IN_ONE) != HAS_LIST | IN_ONE || at < HEAD {
            return Err(Wrong::Strange);
        }
        let list = all.get(at..).ok_or(Wrong::Strange)?;
        let (size, count) = (usize::from(two(list, 2)?), two(list, 4)?);
        let list = list.get(..size).filter(|l| l.len() >= LIST).ok_or(Wrong::Strange)?;
        let revision = list[0];
        if ![2, 4].contains(&revision) {
            return Err(Wrong::Strange);
        }
        let (mut entries, mut next) = (Vec::new(), LIST);
        for _ in 0..count {
            let size = usize::from(two(list, next + 2)?);
            if size < 8 || size % 4 != 0 {
                return Err(Wrong::Strange);
            }
            entries.push(list.get(next..next + size).ok_or(Wrong::Strange)?.to_vec());
            next += size;
        }
        Ok(Rights {
            kept: control & KEPT,
            revision,
            entries,
        })
    }

    /// Whether `who` may do everything, with the station and with each desktop that is made on it.
    pub fn let_in(&self, who: &Sid) -> bool {
        let has = |what: u32, below: bool| {
            self.entries.iter().any(|e| {
                let mask = u32::from_le_bytes([e[4], e[5], e[6], e[7]]);
                let place = if below { e[1] & BELOW == BELOW } else { e[1] & ONLY_BELOW == 0 };
                e[0] == ALLOWS && place && mask & what == what && e[8..] == who.0[..]
            })
        };
        has(ALL, false) && has(ALL_OF_ANY, true)
    }

    /// Lets `who` in. All that is there stays, and in its order.
    pub fn let_also_in(&mut self, who: &Sid) {
        for (flags, mask) in [(0, ALL), (BELOW, ALL_OF_ANY)] {
            let size = u16::try_from(8 + who.0.len()).expect("a name is short");
            let mut entry = vec![ALLOWS, flags];
            entry.extend(size.to_le_bytes());
            entry.extend(mask.to_le_bytes());
            entry.extend(&who.0);
            self.entries.push(entry);
        }
    }

    /// As Windows takes them.
    pub fn bytes(&self) -> Result<Vec<u8>, Wrong> {
        let size = LIST + self.entries.iter().map(Vec::len).sum::<usize>();
        let size = u16::try_from(size).map_err(|_| Wrong::Full)?;
        let count = u16::try_from(self.entries.len()).map_err(|_| Wrong::Full)?;
        let mut all = vec![1, 0];
        all.extend((HAS_LIST | IN_ONE | self.kept).to_le_bytes());
        // No owner, no group and no list for the log: they stay as they are, or are those of whoever makes the station.
        all.extend([0; 12]);
        all.extend((HEAD as u32).to_le_bytes());
        all.extend([self.revision, 0]);
        all.extend(size.to_le_bytes());
        all.extend(count.to_le_bytes());
        all.extend([0, 0]);
        all.extend(self.entries.iter().flatten());
        Ok(all)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sid(text: &str) -> Sid {
        Sid::new(text).unwrap()
    }

    /// A station's with these entries: whether it allows, for what below, what, and whom.
    fn station(entries: &[(u8, u8, u32, &str)]) -> Vec<u8> {
        let mut rights = Rights {
            kept: 0,
            revision: 2,
            entries: vec![],
        };
        for (kind, flags, mask, who) in entries {
            let who = sid(who).0;
            let mut e = vec![*kind, *flags];
            e.extend((8 + who.len() as u16).to_le_bytes());
            e.extend(mask.to_le_bytes());
            e.extend(who);
            rights.entries.push(e);
        }
        rights.bytes().unwrap()
    }

    const USER: &str = "S-1-5-5-0-859474";
    const BOX: &str = "S-1-15-2-4151279844-1534842252-1124049213-1870853968-2958216856-1441086342-2606959526";

    #[test]
    fn a_name_has_the_bytes_that_windows_gives_it() {
        assert_eq!(sid("S-1-5-18").0, [1, 1, 0, 0, 0, 0, 0, 5, 18, 0, 0, 0]);
        assert_eq!(sid(BOX).0.len(), 8 + 8 * 4);
        for no in [
            "",
            "S-1",
            "S-1-5",
            "S-2-5-18",
            "S-1-5-x",
            "S-1-5-4294967296",
            "S-1-5-18 ",
            "S-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1",
        ] {
            assert_eq!(Sid::new(no), None, "{no:?}");
        }
    }

    #[test]
    fn the_container_is_added_and_nothing_else_changes() {
        let was = station(&[(0, 0, ALL, USER), (1, 0, 0x100, "S-1-1-0"), (0, BELOW, ALL_OF_ANY, USER)]);
        let mut rights = Rights::new(&was).unwrap();
        assert_eq!(rights.bytes().unwrap(), was);
        assert!(!rights.let_in(&sid(BOX)));
        rights.let_also_in(&sid(BOX));
        let now = rights.bytes().unwrap();
        // The old entries as they were, and two more behind them.
        assert_eq!(now[HEAD + LIST..was.len()], was[HEAD + LIST..]);
        let again = Rights::new(&now).unwrap();
        assert_eq!(again.entries.len(), 5);
        assert!(again.let_in(&sid(BOX)) && again.let_in(&sid(USER)));
    }

    #[test]
    fn a_part_of_the_rights_or_a_no_lets_nobody_in() {
        for entries in [
            vec![],
            vec![(0, 0, ALL, BOX)],
            vec![(0, BELOW, ALL_OF_ANY, BOX)],
            vec![(0, 0, ALL & !1, BOX), (0, BELOW, ALL_OF_ANY, BOX)],
            vec![(0, ONLY_BELOW, ALL, BOX), (0, BELOW, ALL_OF_ANY, BOX)],
            vec![(1, 0, ALL, BOX), (0, BELOW, ALL_OF_ANY, BOX)],
            vec![(0, 0, ALL, USER), (0, BELOW, ALL_OF_ANY, USER)],
        ] {
            assert!(!Rights::new(&station(&entries)).unwrap().let_in(&sid(BOX)), "{entries:?}");
        }
    }

    #[test]
    fn a_full_list_and_strange_bytes_are_refused() {
        let mut full = Rights::new(&station(&[(0, 0, ALL, USER)])).unwrap();
        while full.bytes().is_ok() {
            full.let_also_in(&sid(BOX));
        }
        assert_eq!(full.bytes(), Err(Wrong::Full));

        let good = station(&[(0, 0, ALL, USER), (0, BELOW, ALL_OF_ANY, USER)]);
        for short in 0..good.len() {
            assert_eq!(Rights::new(&good[..short]), Err(Wrong::Strange), "{short}");
        }
        // Another version, no list, not in one piece, a list within the head, a list's version, more entries, an entry without a size.
        for (at, to) in [(0, 2), (2, 0), (3, 0), (16, 4), (HEAD, 9), (HEAD + 4, 3), (HEAD + LIST + 2, 0)] {
            let mut bad = good.clone();
            bad[at] = to;
            assert_eq!(Rights::new(&bad), Err(Wrong::Strange), "{at}");
        }
        // Whatever comes, it is an answer and no crash.
        for at in 0..good.len() {
            for to in 0..=255 {
                let mut any = good.clone();
                any[at] = to;
                let _ = Rights::new(&any).map(|r| (r.let_in(&sid(BOX)), r.bytes()));
            }
        }
    }
}
