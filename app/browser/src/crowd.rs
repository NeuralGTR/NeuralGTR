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
/// That time counts as so many looks at least: a page says much once, when it opens. 100 frames are more than `MUCH`.
const OPENS: usize = 12;
/// So many looks in a row in which the answers came, but slowly, and a page that says more than `MUCH` in each is stopped too.
const TIRED: u32 = 16;
/// So many looks without slowness, and the engine is no longer behind, or as many as it was slow in. One that takes a little less than it
/// is told has quick answers in between: it was taken for one that keeps up again and again, and the others waited half a second for each answer.
const CALM: u32 = 4;
const LASTS: u32 = 2 * TIRED;
/// So many looks without an answer, and it may be stopped too. On a very slow computer nobody is heard to say more.
const LONG: u32 = 8;
/// While pages are held little waits, and an engine that takes little hears little of each, so nothing above may ever be reached. So
/// after so many answers in a row that came only once the pages were held, those that weren't stopped yet are looked at together: when
/// more than half of all came from them, more than `LITTLE` in a look and more than `MUCH` so many times over, the loudest of them go,
/// with all of which about as much came. Nobody is compared before more than `MUCH` came of it: an honest page may say half of that at once.
const ROUNDS: u32 = 3;
const TIMES: usize = 4;

/// Whether one that said so much in all is about as loud as one that said `loudest`.
fn as_loud(all: usize, loudest: usize) -> bool {
    all > MUCH && near(all, loudest)
}

fn near(all: usize, loudest: usize) -> bool {
    all > loudest * 3 / 4
}

/// The app's own pages say long texts, which are only carried on and count as little (`own.rs`). An engine that carries three of 4 MB in a
/// second, as in CI on a Mac with Intel, never heard enough of a page that said nothing else. So a page is also stopped that has said more than
/// this since the engine is behind, once that lasted `WHILE` looks: three of the longest texts.
const CARRIED: usize = 96 << 20;
const WHILE: u32 = 4;

/// A page that says less than this part of what all say isn't what holds the engine up.
const PART: usize = 20;

/// In how many looks more it was slow than not. At 0 it isn't behind.
pub fn tired(before: u32, slow: bool) -> u32 {
    if slow {
        (before + 1).clamp(CALM, LASTS)
    } else {
        before.saturating_sub(1)
    }
}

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
    /// It has come, and the next question isn't asked yet. What is heard now waited behind it.
    pub there: bool,
    /// So many answers in a row came only after the pages were held (`hold.rs`).
    pub rounds: u32,
    /// How long it has been slow (`tired`).
    pub tired: u32,
}

/// What a page has said since the question was asked, and since the engine is behind or the page was opened.
#[derive(Default)]
pub struct Talk {
    question: u32,
    waited: usize,
    since: u32,
    all: usize,
    /// Its long texts in that time, in bytes.
    carried: usize,
    /// The look in which it was last heard.
    heard: u32,
    /// The question and the look in which it was stopped.
    stopped: Option<(u32, u32)>,
    /// All it had said when it was stopped. What still comes says nothing about the others.
    till_then: usize,
    /// Its process is gone, and nothing of what it said still waits.
    ended: bool,
}

impl Talk {
    /// Of a page that opens now.
    pub fn new(look: u32) -> Talk {
        Talk {
            since: look,
            ..Talk::default()
        }
    }

    /// Its process is gone, as Chromium says behind all that the page said.
    pub fn ended(&mut self) {
        self.ended = true;
    }

    pub fn said(&mut self, now: Now, letters: usize) {
        // It was loaded again.
        if self.ended {
            *self = Talk::new(now.look);
        }
        if self.question != now.question {
            (self.question, self.waited) = (now.question, 0);
        }
        if self.since < now.since {
            (self.since, self.all, self.carried) = (now.since, 0, 0);
        }
        self.heard = now.look;
        if !now.there {
            self.waited += letters + EACH;
        }
        self.all += letters + EACH;
    }

    /// It said a long text, after `said`. Whether it is to be stopped for that.
    pub fn carried(&mut self, now: Now, bytes: usize) -> bool {
        self.carried += bytes;
        let much = self.carried > CARRIED && now.look.saturating_sub(self.since) >= WHILE;
        if much && self.stopped.is_none() {
            (self.stopped, self.till_then) = (Some((now.question, now.look)), self.all);
            return true;
        }
        false
    }

    /// It goes on, or was stopped in this look, in which the others are still compared with it.
    fn goes_on(&self, now: Now) -> bool {
        self.stopped.is_none_or(|(_, look)| look == now.look)
    }

    /// What it said before it was stopped still comes, until a question that was asked after that is answered.
    fn is_over(&self, now: Now) -> bool {
        self.stopped.is_some_and(|(at, _)| now.question <= at + 1)
    }
}

/// The page to stop: the one of which the most waits. To be asked again until there is none, as each second in which one goes on
/// fills the queue for several. All that are about as loud as the first go in the same look. Taking only so many that the rest isn't too
/// much left five of eight, and then the first ones had to end before the others were looked at, which takes as long as the computer is slow.
pub fn loudest<'a>(now: Now, pages: impl Iterator<Item = (i32, &'a mut Talk)>) -> Option<i32> {
    if now.there || !now.late && now.look.saturating_sub(now.since) < TIRED {
        return None;
    }
    let mut pages: Vec<_> = pages.filter(|(_, t)| t.since >= now.since || t.question == now.question).collect();
    let everything: usize = pages.iter().map(|(_, t)| t.all).sum();
    // While those that were stopped before end, they are why there is no answer. One question later it is what the others said meanwhile.
    // On a slow computer that takes half a minute. So once they have ended, the others are judged when more than half of all that was
    // taken came from them: they alone hold the engine up then. What honest ones said meanwhile is less.
    let others: usize = pages.iter().filter(|(_, t)| t.stopped.is_none()).map(|(_, t)| t.all).sum();
    let ending = pages.iter().any(|(_, t)| {
        let before = |(question, look)| now.question <= question + 2 && look < now.look;
        t.stopped.is_some_and(before) && !(t.ended && others > everything / 2)
    });
    // The first that was stopped in this look, and all it had said.
    let first = pages
        .iter()
        .filter(|(_, t)| t.stopped.is_some_and(|(_, look)| look == now.look))
        .max_by_key(|(_, t)| t.waited);
    let first = first.map(|(_, t)| (t.waited, t.till_then));
    // But one of which as much comes as of them is no better than they are, and would go on filling the queue until they have ended. That
    // is so only while theirs still comes: after it an honest page is heard with all it said in the meantime.
    let loud = pages
        .iter()
        .filter(|(_, t)| t.is_over(now) && !t.ended && now.look <= t.heard + 1)
        .map(|(_, t)| t.all)
        .max();
    let going: Vec<usize> = pages.iter().filter(|(_, t)| t.goes_on(now)).map(|(_, t)| t.all).collect();
    let (most, theirs) = (going.iter().copied().max().unwrap_or(0), going.iter().sum::<usize>());
    let before: usize = pages.iter().filter(|(_, t)| !t.goes_on(now)).map(|(_, t)| t.till_then).sum();
    pages.retain(|(_, t)| t.question == now.question && !t.is_over(now) && !t.ended);
    let looks = now.look.saturating_sub(now.since) as usize + 1;
    let much = theirs > (TIMES * MUCH).max(before).max(looks * LITTLE);
    let held_up = !ending && now.rounds >= ROUNDS && much;
    // One that hears little in the time in which it answers slowly is held up as well: how much that is depends on the computer. Then only
    // pages go of which much came the whole time. Several that say little each are no reason, however much that is together.
    let slowly = !ending && now.tired >= TIRED && much;
    if !held_up && !slowly && first.is_none() && pages.iter().map(|(_, t)| t.waited).sum::<usize>() <= MUCH {
        return None;
    }
    let long = !ending && now.look.saturating_sub(now.asked) >= LONG;
    let too_much = pages.iter().map(|(_, t)| t.waited).sum::<usize>() > MUCH;
    let honest = |t: &Talk| {
        if first.is_some_and(|(waited, all)| t.waited > waited / 2 && as_loud(t.all, all)) {
            return false;
        }
        if slowly && as_loud(t.all, most) && t.all / looks >= LITTLE {
            return false;
        }
        // The loudest went in this look. One of which far less came is looked at again once they are gone.
        if !held_up && !too_much || first.is_some_and(|(_, all)| !near(t.all, all)) {
            return true;
        }
        let looks = (now.look.saturating_sub(t.since) as usize + 1).max(OPENS);
        let little = if now.late { LITTLE } else { MUCH };
        let like_them = t.waited > MUCH && loud.is_some_and(|l| near(t.all, l)) || held_up && as_loud(t.all, most);
        t.all / looks < little && !long && !like_them || t.all < everything / PART
    };
    let (page, talk) = pages.into_iter().filter(|(_, t)| !honest(t)).max_by_key(|(_, t)| t.waited)?;
    (talk.stopped, talk.till_then) = (Some((now.question, now.look)), talk.all);
    Some(page)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    /// Pages that say so much in each look, on an engine that takes so much in one. Gives the look in which each was stopped.
    fn stopped(takes: usize, says: &[usize], looks: u32) -> BTreeMap<i32, u32> {
        run(|_| takes, says.len(), |page, _| says[page], looks)
    }

    /// The same, where both change from look to look.
    fn run(takes: impl Fn(u32) -> usize, count: usize, says: impl Fn(usize, u32) -> usize, looks: u32) -> BTreeMap<i32, u32> {
        with(false, takes, count, says, looks)
    }

    /// Where `holds`, the pages are held while the engine is behind, as it does it, and say nothing then.
    fn with(holds: bool, takes: impl Fn(u32) -> usize, count: usize, says: impl Fn(usize, u32) -> usize, looks: u32) -> BTreeMap<i32, u32> {
        let (mut now, mut slow, mut held) = (Now::default(), false, 0);
        let mut pages: BTreeMap<i32, Talk> = (0..count).map(|n| (n as i32, Talk::new(0))).collect();
        let mut waiting = std::collections::VecDeque::from([None]);
        let mut out = BTreeMap::new();
        for look in 1..=looks {
            now.look = look;
            // The next question is asked in the look after the answer, behind all that waits by then.
            if std::mem::take(&mut now.there) {
                (now.question, now.asked) = (now.question + 1, look);
                waiting.push_back(None);
            }
            // They speak in turns, 500 letters at a time.
            let mut left: Vec<usize> = (0..count).map(|page| if held > 0 { 0 } else { says(page, look) }).collect();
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
            now.tired = tired(now.tired, late || slow);
            if now.tired == 0 {
                now.since = look;
            }
            let mut room = takes(look);
            while room > 0 {
                match waiting.pop_front() {
                    None => break,
                    Some(None) => {
                        slow = look - now.asked > 1;
                        now.there = true;
                        now.rounds = if held > 0 { now.rounds + 1 } else { 0 };
                    }
                    // The end of its process, behind all that it said.
                    Some(Some((page, 0))) => pages.get_mut(&page).unwrap().ended(),
                    Some(Some((page, letters))) => {
                        room = room.saturating_sub(letters + EACH);
                        pages.get_mut(&page).unwrap().said(now, letters);
                        while let Some(page) = loudest(now, pages.iter_mut().map(|(n, t)| (*n, t))) {
                            assert!(out.insert(page, look).is_none(), "page {page} was stopped twice");
                            waiting.push_back(Some((page, 0)));
                        }
                    }
                }
            }
            held = if holds && !now.there && held < 8 { held + 1 } else { 0 };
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
            // Too much only together. What the others said still waits when they go, so on a slow computer the last one goes too.
            (SLOW, vec![30_000, 30_000, 30_000, 30_000], vec![0, 1, 2, 3], 40),
            (FAST, vec![600_000, 600_000, 600_000, 600_000], vec![0, 1, 2, 3], 40),
        ] {
            let got = stopped(takes, &says, 100);
            assert!(got.keys().copied().eq(want), "{takes} {says:?}: {got:?}");
            assert!(got.values().all(|look| *look <= within), "{takes} {says:?}: {got:?}");
        }
    }

    /// As eight pages that make frames did on a slow Mac in CI: some were never stopped, as the guard waited for the others to end.
    #[test]
    fn all_that_are_as_loud_are_stopped_while_the_first_ones_still_end() {
        for (takes, loud, within) in [
            (30_000, 8, 60),
            (50_000, 8, 40),
            (100_000, 8, 20),
            (100_000, 12, 30),
            (150_000, 8, 15),
        ] {
            let says: Vec<usize> = std::iter::once(13_000).chain(std::iter::repeat_n(195_000, loud)).collect();
            let got = stopped(takes, &says, 400);
            assert!(got.keys().copied().eq(1..=loud as i32), "{takes}, {loud}: {got:?}");
            assert!(got.values().all(|look| *look <= within), "{takes}, {loud}: {got:?}");
        }
    }

    /// As in CI on a Mac with Intel: a first page was stopped, and those that came after it only half a minute later or never.
    #[test]
    fn those_that_are_as_loud_after_the_first_has_ended_are_stopped_too() {
        for (takes, within) in [(40_000, 130), (60_000, 70), (100_000, 55)] {
            let says = |page, look| match page {
                0 => 3_000,
                1 => 195_000,
                _ => 195_000 * usize::from(look >= 12),
            };
            let got = run(|_| takes, 10, says, 600);
            assert!(got.keys().copied().eq(1..=9), "{takes}: {got:?}");
            assert!(got.values().all(|look| *look <= within), "{takes}: {got:?}");
        }
        // What honest ones said until then comes all at once, and is less than what was taken of the loud one.
        for (takes, honest) in [(40_000, 3), (60_000, 4), (100_000, 5)] {
            let says = |page, _| if page == 0 { 195_000 } else { takes / 10 };
            let got = run(|_| takes, honest + 1, says, 600);
            assert!(got.keys().copied().eq([0]), "{takes}, {honest} honest: {got:?}");
        }
    }

    /// As in CI on a Mac with Intel, where three of eight were stopped in half a minute: as the pages are held, there is an answer before
    /// much waits, again and again, and each page seems to say little.
    #[test]
    fn what_holds_the_engine_up_is_stopped_although_it_is_held_meanwhile() {
        for (takes, loud) in [(30_000, 25_000), (50_000, 40_000), (100_000, 75_000), (150_000, 100_000)] {
            // Two honest ones beside them: one says as much as came of one on a slowed Mac, and one makes 40 frames every two seconds.
            let says = |page, look| match page {
                0 => loud * 2 / 5,
                9 if look % 8 == 0 => 40 * 2600,
                9 => 0,
                _ => loud,
            };
            let got = with(true, |_| takes, 10, says, 400);
            assert!(got.keys().copied().eq(1..=8), "{takes}: {got:?}");
            assert!(got.values().all(|look| *look <= 100), "{takes}: {got:?}");
        }
    }

    /// As in CI on Linux with ARM: a page wrote lines for 25 seconds, and the others waited half a second for each answer. It was never
    /// too late nor heard to say much at once, and there were quick answers in between.
    #[test]
    fn one_that_only_makes_the_others_wait_is_stopped_too() {
        for (says, quick) in [(40_000, 6), (60_000, 4), (60_000, 5)] {
            let takes = |look| if look % 18 < quick { 6 * says } else { says / 3 };
            let got = with(true, takes, 2, |page, _| if page == 0 { says / 10 } else { says }, 100);
            assert!(got.keys().copied().eq([1]), "{says}, {quick}: {got:?}");
        }
        // Slow for a moment, as when something opens, and it is over as soon as before.
        assert_eq!((0..5).fold(tired(0, true), |t, _| tired(t, false)), 0);
        assert_eq!(tired(0, true), CALM);
        // However long it was slow, it is over after a while.
        assert_eq!((0..1000).fold(0, |t, _| tired(t, true)), LASTS);
    }

    /// As in CI on Windows (2026-12-28), in the numbers it had: an honest page with many frames went with eight that never stopped, as what it
    /// had said in seconds came at once.
    #[test]
    fn an_honest_page_that_is_heard_at_last_isnt_one_of_those_that_were_stopped() {
        /// All it said, what of it waited, and the look in which it was stopped.
        type Said = (usize, usize, Option<u32>);
        let stops = |now: Now, gone: &[Said], there: &[Said]| {
            let page = |&(all, waited, stopped): &Said, ended| Talk {
                question: now.question,
                waited,
                since: now.since,
                all,
                heard: now.look,
                stopped: stopped.map(|look| (now.question - u32::from(look < now.look), look)),
                till_then: if stopped.is_some() { all } else { 0 },
                ended,
                ..Talk::default()
            };
            let pages = there.iter().map(|p| page(p, false)).chain(gone.iter().map(|p| page(p, true)));
            let mut pages: Vec<_> = (0..).zip(pages).collect();
            loudest(now, pages.iter_mut().map(|(n, t)| (*n, t)))
        };
        let late = |look, question, asked, since, rounds, tired| Now {
            look,
            question,
            asked,
            since,
            late: true,
            there: false,
            rounds,
            tired,
        };
        // Seven were stopped, one of them hadn't ended, and it had said two thirds as much as that one.
        let now = late(92, 59, 84, 73, 2, 22);
        let gone = [301_489, 310_686, 327_144, 330_936, 323_433, 325_934].map(|all| (all, 108_000, Some(82)));
        let others = [(304_152, 115_368, None), (301_530, 102_258, Some(82))];
        let with = |all| stops(now, &gone, &[[(all, 201_997, None)].as_slice(), &others].concat());
        assert_eq!(with(201_997), None);
        // One that said as much as they did still goes with them.
        assert_eq!(with(301_997), Some(0));
        // All eight had ended, and only it was left.
        let now = late(106, 59, 100, 12, 3, 32);
        let gone = [399_037, 608_191, 402_264, 346_436, 338_570, 561_440, 304_484, 354_302].map(|all| (all, 50_000, Some(98)));
        assert_eq!(stops(now, &gone, &[(417_624, 201_997, None), (408_774, 0, None)]), None);
        // The last three went in this look, and it had said half as much as they did, but more than a twentieth of all.
        let now = late(117, 70, 109, 11, 2, 32);
        let gone = [2_103_320, 1_325_984, 421_304, 410_211, 527_918, 506_297, 474_228].map(|all| (all, 30_000, Some(89)));
        let last = [1_112_060, 1_206_452, 1_091_084].map(|all| (all, 230_000, Some(117)));
        assert_eq!(stops(now, &gone, &[[(519_985, 204_722, None)].as_slice(), &last].concat()), None);
    }

    /// As in CI on a Mac with Intel: three texts of 4 MB in a second, as the pages are held, and a queue that never grows.
    #[test]
    fn a_page_that_says_long_texts_without_end_is_stopped_however_few_the_engine_carries() {
        // `behind`: the engine is so from the first look on. Gives the look in which it is stopped.
        let stops = |behind: bool, says: &dyn Fn(u32) -> usize| {
            let mut page = Talk::new(0);
            (1..=240).find(|&look| {
                let since = if behind { 0 } else { look };
                let now = Now {
                    look,
                    since,
                    ..Now::default()
                };
                page.said(now, says(look) / 200);
                page.carried(now, says(look))
            })
        };
        assert!(stops(true, &|_| 3 << 20).is_some_and(|look| look <= 40));
        assert!(stops(true, &|_| 200 << 20).is_some_and(|look| look <= 5));
        // The longest two are no reason, nor is one after the other from an engine that keeps up.
        assert_eq!(stops(true, &|look| (32 << 20) * usize::from(look <= 2)), None);
        assert_eq!(stops(false, &|_| 32 << 20), None);
        // It is said once.
        let mut page = Talk::new(0);
        let now = Now { look: 9, ..Now::default() };
        assert_eq!([page.carried(now, 97 << 20), page.carried(now, 97 << 20)], [true, false]);
    }

    /// A page with 100 frames was stopped on slow computers while it opened, and one that writes 2000 lines a second beside it, which
    /// the engine had kept up with.
    #[test]
    fn what_a_page_says_once_and_what_was_always_taken_are_no_reason() {
        const TAKEN: usize = 100_000;
        for held_up in 3..=7 {
            // For so many looks the engine does something else, such as starting the processes of a page.
            let takes = |look| if (20..20 + held_up).contains(&look) { 0 } else { 1_000_000 };
            let busy = run(takes, 1, |_, _| TAKEN, 100);
            assert!(busy.is_empty(), "{held_up}, alone: {busy:?}");
            let both = run(
                takes,
                2,
                |page, look| if page == 0 { TAKEN } else { 262_000 * usize::from(look == 20) },
                100,
            );
            assert!(both.is_empty(), "{held_up}, with one that opens: {both:?}");
        }
        // One that was taken and then says much more is stopped as before.
        let more = run(|_| 1_000_000, 1, |_, look| if look < 20 { TAKEN } else { 9_000_000 }, 100);
        assert!(more.get(&0).is_some_and(|look| *look <= 25), "{more:?}");
    }
}
