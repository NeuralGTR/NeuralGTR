//! Which page is stopped when pages say more than the engine takes.
//!
//! What a page says waits for Chromium's main thread, which does what all pages need. So the thread is asked again and again whether
//! it is there (`engine::watch`). What it hears before it answers is what waited in front of the question. That grows without end
//! when a page says more than is taken, on a fast computer and on a slow one, so it passes any limit in the end. How much is heard
//! in a second says nothing: a slow computer never hears much.

/// More letters than honest pages have waiting, where each thing said counts as `EACH` more.
const MUCH: usize = 200_000;
const EACH: usize = 100;
/// A page that says less than this in a look, over the whole time the engine has been behind, isn't stopped at once: what it said in
/// that time may come all at once.
const LITTLE: usize = MUCH / 8;
/// So many looks in a row in which the answers came, but slowly, and a page that says more than `MUCH` in each is stopped too.
const TIRED: u32 = 16;
/// So many looks without an answer, and it may be stopped too. On a very slow computer nobody is heard to say more.
const LONG: u32 = 12;
/// A page that says less than this part of what all say isn't what holds the engine up.
const PART: usize = 20;

/// How the engine is.
#[derive(Clone, Copy, Default)]
pub struct Now {
    pub look: u32,
    /// The question that waits for its answer, by its number, and the look in which it was asked.
    pub question: u32,
    pub asked: u32,
    /// The look since which the engine is behind, or the last one.
    pub since: u32,
    /// The answer is overdue, or there is too much to keep.
    pub late: bool,
}

/// What a page has said since the question was asked, and since the engine is behind or the page was opened.
#[derive(Default)]
pub struct Talk {
    question: u32,
    waited: usize,
    since: u32,
    all: usize,
    /// The question and the look in which it was stopped.
    stopped: Option<(u32, u32)>,
}

impl Talk {
    /// Of a page that opens now.
    pub fn new(look: u32) -> Talk {
        Talk {
            since: look,
            ..Talk::default()
        }
    }

    pub fn said(&mut self, now: Now, letters: usize) {
        if self.question != now.question {
            (self.question, self.waited) = (now.question, 0);
        }
        if self.since < now.since {
            (self.since, self.all) = (now.since, 0);
        }
        self.waited += letters + EACH;
        self.all += letters + EACH;
    }

    /// What it said before it was stopped still comes, until a question that was asked after that is answered.
    fn is_over(&self, now: Now) -> bool {
        self.stopped.is_some_and(|(at, _)| now.question <= at + 1)
    }
}

/// The page to stop: the one of which the most waits. To be asked again until there is none, as each second in which one goes on
/// fills the queue for several.
pub fn loudest<'a>(now: Now, pages: impl Iterator<Item = (i32, &'a mut Talk)>) -> Option<i32> {
    if !now.late && now.look.saturating_sub(now.since) < TIRED {
        return None;
    }
    let mut pages: Vec<_> = pages.filter(|(_, t)| t.since >= now.since || t.question == now.question).collect();
    let everything: usize = pages.iter().map(|(_, t)| t.all).sum();
    // While those that were stopped before end, they are why there is no answer.
    let ending = pages
        .iter()
        .any(|(_, t)| t.is_over(now) && t.stopped.is_some_and(|(_, at)| at < now.look));
    pages.retain(|(_, t)| t.question == now.question && !t.is_over(now));
    if pages.iter().map(|(_, t)| t.waited).sum::<usize>() <= MUCH {
        return None;
    }
    let long = !ending && now.look.saturating_sub(now.asked) >= LONG;
    let honest = |t: &Talk| {
        let looks = now.look.saturating_sub(t.since) as usize + 1;
        let little = if now.late { LITTLE } else { MUCH };
        t.all / looks < little && !long || t.all < everything / PART
    };
    let (page, talk) = pages.into_iter().filter(|(_, t)| !honest(t)).max_by_key(|(_, t)| t.waited)?;
    talk.stopped = Some((now.question, now.look));
    Some(page)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    /// Pages that say so much in each look, on an engine that takes so much in one. Gives the look in which each was stopped.
    fn stopped(takes: usize, says: &[usize], looks: u32) -> BTreeMap<i32, u32> {
        let (mut now, mut calm, mut slow) = (Now::default(), 0, false);
        let mut pages: BTreeMap<i32, Talk> = (0..says.len()).map(|n| (n as i32, Talk::new(0))).collect();
        let mut waiting = std::collections::VecDeque::from([None]);
        let mut out = BTreeMap::new();
        for look in 1..=looks {
            now.look = look;
            // They speak in turns, 500 letters at a time.
            let mut left = says.to_vec();
            while left.iter().any(|l| *l > 0) {
                for (page, left) in left
                    .iter_mut()
                    .enumerate()
                    .filter(|(p, l)| **l > 0 && !out.contains_key(&(*p as i32)))
                {
                    waiting.push_back(Some((page as i32, 500.min(*left))));
                    *left = left.saturating_sub(500);
                }
                left.iter_mut()
                    .enumerate()
                    .filter(|(p, _)| out.contains_key(&(*p as i32)))
                    .for_each(|(_, l)| *l = 0);
            }
            let late = look - now.asked > 2;
            now.late = late;
            calm = if late || slow { 0 } else { calm + 1 };
            if calm >= 4 {
                now.since = look;
            }
            let mut room = takes;
            while room > 0 {
                match waiting.pop_front() {
                    None => break,
                    // The question is answered, and the next one is asked in the look after.
                    Some(None) => {
                        slow = look - now.asked > 1;
                        (now.question, now.asked, now.late) = (now.question + 1, look, false);
                        waiting.push_back(None);
                        if waiting.len() == 1 {
                            break;
                        }
                    }
                    Some(Some((page, letters))) => {
                        room = room.saturating_sub(letters + EACH);
                        pages.get_mut(&page).unwrap().said(now, letters);
                        while let Some(page) = loudest(now, pages.iter_mut().map(|(n, t)| (*n, t))) {
                            assert!(out.insert(page, look).is_none(), "page {page} was stopped twice");
                        }
                    }
                }
            }
        }
        out
    }

    #[test]
    fn what_is_too_much_is_stopped_on_a_slow_computer_too_and_nothing_else() {
        const FAST: usize = 2_000_000;
        const SLOW: usize = 100_000;
        // Slower than any computer that shows a page at all.
        const SLOWEST: usize = 15_000;
        for (takes, says, want, within) in [
            // Taken as fast as it is said.
            (FAST, vec![1_000_000], vec![], 100),
            (SLOW, vec![50_000], vec![], 100),
            (FAST, vec![9_000_000], vec![0], 5),
            (SLOW, vec![9_000_000], vec![0], 6),
            (SLOW, vec![200_000], vec![0], 12),
            (SLOWEST, vec![9_000_000], vec![0], 20),
            // An honest page beside it stays, also with what it said in the meantime.
            (FAST, vec![10_000, 9_000_000], vec![1], 5),
            (SLOW, vec![3_000, 9_000_000], vec![1], 6),
            (SLOWEST, vec![300, 9_000_000], vec![1], 20),
            // Too much only together. What the others said still waits when one goes, so it may be one more than needed.
            (SLOW, vec![30_000, 30_000, 30_000, 30_000], vec![0, 1, 2], 40),
        ] {
            let got = stopped(takes, &says, 100);
            assert!(got.keys().copied().eq(want), "{takes} {says:?}: {got:?}");
            assert!(got.values().all(|look| *look <= within), "{takes} {says:?}: {got:?}");
        }
    }
}
