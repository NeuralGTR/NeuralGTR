//! Which pages are stopped when pages say more than the engine takes.
//!
//! What a page says waits for Chromium's main thread, which does what all pages need. So the thread is asked again and again whether
//! it is there (`engine::watch`), and while it isn't, all pages are counted. Three things have to hold: the other pages and the app go on, a page
//! that never stops is stopped in the end, and whoever was stopped can be loaded again. A page that says much and isn't the reason can be stopped with
//! the others: on a slow computer, and while pages are held (`hold.rs`), hardly more is heard of one that never stops than of one that says something
//! now and then. How often that was is in docs/operations/security.md. Finer comparisons only moved it elsewhere.

/// More letters than honest pages have waiting, where each thing said counts as `EACH` more. One of them has to have said more, or nobody is stopped.
const MUCH: usize = 200_000;
const EACH: usize = 100;
/// A page that says less than this in a look, over the whole time it was counted, isn't stopped at once: what it said in that time may come
/// all at once.
const LITTLE: usize = MUCH / 8;
/// That time counts as so many looks at least: a page says much once, when it opens. 100 frames are more than `MUCH`.
const OPENS: usize = 12;
/// So many looks more in which the engine was slow than not, and pages go also when it is never late. A late answer now and then is no reason.
const TIRED: u32 = 16;
/// So many looks without slowness, and the engine is no longer behind, or as many as it was slow in. One that takes a little less than it
/// is told has quick answers in between: it was taken for one that keeps up again and again, and the others waited half a second for each answer.
const CALM: u32 = 4;
const LASTS: u32 = 2 * TIRED;
/// So many looks without an answer, or so many answers in a row that came only once the pages were held, and it no longer matters how much a page
/// says in a look: an engine that takes little hears little of each. In the second case more than `MUCH` so many times over has to come of all.
const LONG: u32 = 8;
const ROUNDS: u32 = 3;
const TIMES: usize = 4;
/// So many looks at most are waited for those that were stopped, before the others are judged all the same.
const PATIENCE: u32 = 40;

/// The app's own pages say long texts, which are only carried on and count as little (`own.rs`). An engine that carries three of 4 MB in a
/// second, as in CI on a Mac with Intel, never heard enough of a page that said nothing else. So a page is also stopped that has said more than
/// this since the engine is behind, once that lasted `WHILE` looks: three of the longest texts.
const CARRIED: usize = 96 << 20;
const WHILE: u32 = 4;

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
    /// It has come, and the next question isn't asked yet.
    pub there: bool,
    /// So many answers in a row came only after the pages were held (`hold.rs`).
    pub rounds: u32,
    /// How long it has been slow (`tired`).
    pub tired: u32,
}

/// What a page has said since the engine is behind, since the page was opened, or since others were stopped and gone.
#[derive(Default)]
pub struct Talk {
    since: u32,
    /// Nothing counts before `since`, which is ahead while the engine catches up after some were stopped.
    all: usize,
    /// Its long texts in that time, in bytes.
    carried: usize,
    /// The question at which it was last heard.
    question: u32,
    /// The look in which it was stopped, until the others are counted anew.
    stopped: Option<u32>,
    /// The question and the look at which its process was gone, and nothing of what it said still waited.
    ended: Option<(u32, u32)>,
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
    pub fn ended(&mut self, now: Now) {
        self.ended = Some((now.question, now.look));
    }

    pub fn said(&mut self, now: Now, letters: usize) {
        // It was loaded again.
        if self.ended.is_some() {
            *self = Talk::new(now.look);
        }
        if self.since < now.since {
            (self.since, self.all, self.carried) = (now.since, 0, 0);
        }
        self.question = now.question;
        if now.look >= self.since {
            self.all += letters + EACH;
        }
    }

    /// It said a long text, after `said`. Whether it is to be stopped for that.
    pub fn carried(&mut self, now: Now, bytes: usize) -> bool {
        self.carried += bytes;
        let much = self.carried > CARRIED && now.look.saturating_sub(self.since) >= WHILE;
        if much && self.stopped.is_none() {
            self.stopped = Some(now.look);
            return true;
        }
        false
    }

    /// It was stopped, and a question that was asked after its end isn't answered yet. Until then comes what it and the others had said before.
    fn still_ends(&self, now: Now) -> bool {
        let answered = |at: u32| now.question > at + 1 || now.question == at + 1 && now.there;
        self.stopped.is_some() && !self.ended.is_some_and(|(at, _)| answered(at))
    }
}

/// The pages to stop: all that said more than half as much as the loudest, at once, as each second in which one goes on fills the queue for several.
/// Then nobody is until those are gone, and all begin again at nothing: what honest pages had said meanwhile comes all at once then.
pub fn too_loud<'a>(now: Now, pages: impl Iterator<Item = (i32, &'a mut Talk)>) -> Vec<i32> {
    if now.there || !now.late && now.look.saturating_sub(now.since) < TIRED {
        return vec![];
    }
    let mut pages: Vec<_> = pages.collect();
    // The engine had caught up since.
    for (_, t) in pages.iter_mut().filter(|(_, t)| t.stopped.is_some_and(|look| look < now.since)) {
        t.stopped = None;
    }
    let ending = pages.iter().filter(|(_, t)| t.still_ends(now));
    let last = ending.filter_map(|(_, t)| t.ended.map(|(_, look)| look).or(t.stopped)).max();
    if last.is_some_and(|look| now.look.saturating_sub(look) < PATIENCE) {
        return vec![];
    }
    if last.is_none() && pages.iter().any(|(_, t)| t.stopped.is_some()) {
        for (_, t) in &mut pages {
            (t.stopped, t.since, t.all, t.carried) = (None, now.look + TIRED, 0, 0);
        }
        return vec![];
    }
    if pages.iter().any(|(_, t)| now.look < t.since) {
        return vec![];
    }
    // One that said much long ago and nothing since the last question isn't what holds the engine up now. Those that were stopped and haven't ended yet
    // stay in the comparison: what comes of them is why there is no answer, and only one that is about as loud goes too.
    pages.retain(|(_, t)| t.ended.is_none() && (t.stopped.is_some() || t.since >= now.since && t.question + 1 >= now.question));
    let looks = |since: u32| now.look.saturating_sub(since) as usize + 1;
    let most = pages.iter().map(|(_, t)| t.all).max().unwrap_or(0);
    let together: usize = pages.iter().map(|(_, t)| t.all).sum();
    let counted = pages.iter().map(|(_, t)| looks(t.since)).max().unwrap_or(0);
    let much = together > (TIMES * MUCH).max(counted * LITTLE);
    let slow = now.late || now.tired >= TIRED && much;
    let hears_little = now.look.saturating_sub(now.asked) >= LONG || now.rounds >= ROUNDS && together > TIMES * MUCH;
    let quickly = |t: &Talk| t.all / looks(t.since).max(OPENS) >= LITTLE;
    let too_much = most > MUCH && (hears_little || slow && pages.iter().any(|(_, t)| t.all == most && quickly(t)));
    let goes = |t: &Talk| too_much && t.stopped.is_none() && t.all > most / 2;
    let gone: Vec<i32> = pages.iter().filter(|(_, t)| goes(t)).map(|(page, _)| *page).collect();
    if !gone.is_empty() {
        for (page, t) in &mut pages {
            if gone.contains(page) {
                t.stopped = Some(now.look);
            }
            (t.since, t.all) = (now.look, 0);
        }
    }
    gone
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
                    Some(Some((page, 0))) => pages.get_mut(&page).unwrap().ended(now),
                    Some(Some((page, letters))) => {
                        room = room.saturating_sub(letters + EACH);
                        pages.get_mut(&page).unwrap().said(now, letters);
                        for page in too_loud(now, pages.iter_mut().map(|(n, t)| (*n, t))) {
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
            (100_000, 8, 30),
            (100_000, 12, 30),
            (150_000, 8, 30),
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
        for (takes, within) in [(40_000, 130), (60_000, 90), (100_000, 90)] {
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

    /// The one thing that has to hold on every computer: whoever says without end more than is taken is stopped, however many they are, and what little
    /// others say doesn't count. That an honest page goes with them can happen, and isn't asked here.
    #[test]
    fn a_flood_is_always_stopped() {
        for takes in [15_000, 30_000, 60_000, 120_000, 250_000, 500_000, 1_000_000] {
            for loud in 1..=12 {
                for (more, holds) in [(3, true), (6, true), (20, true), (20, false)] {
                    // All of them together say so many times as much as is taken, and one says a hundredth of it.
                    let says = |page, _| if page == 0 { takes / 100 } else { takes * more / loud };
                    let got = with(holds, |_| takes, loud + 1, says, 400);
                    let all = (1..=loud as i32).all(|page| got.contains_key(&page));
                    assert!(
                        all && !got.contains_key(&0),
                        "{takes}, {loud} that say {more} times as much, {holds}: {got:?}"
                    );
                }
            }
        }
    }

    /// One that was stopped long ago and never loaded again is no reason to wait with the next.
    #[test]
    fn a_later_flood_is_stopped_as_fast_as_the_first() {
        let says = |page, look| 9_000_000 * usize::from(if page == 0 { look < 20 } else { look >= 80 });
        let got = run(|_| 2_000_000, 2, says, 120);
        assert!(got[&0] <= 5 && got[&1] <= 85, "{got:?}");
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
