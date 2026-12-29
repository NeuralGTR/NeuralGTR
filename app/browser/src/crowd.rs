//! Which pages are stopped when pages say more than the engine takes.
//!
//! What a page says waits for Chromium's main thread, which does what all pages need. So the thread is asked again and again whether
//! it is there (`engine::watch`), and while it isn't, all pages are counted. Three things have to hold: the other pages and the app go on, a page
//! that never stops is stopped in the end, and whoever was stopped can be loaded again. A page that says much and isn't the reason can be stopped with
//! the others: on a slow computer, and while pages are held (`hold.rs`), hardly more is heard of one that never stops than of one that says something
//! now and then. How often that was is in docs/operations/security.md. Finer comparisons only moved it elsewhere.

/// So much all pages have to have said together since the engine is behind, or nobody is stopped: letters, where each thing said counts as `EACH` more.
/// A page that opens with 100 frames says less. One with hundreds says more, and is only spared as long as nobody else is loud (`Talk::framed`).
const MUCH: usize = 400_000;
const EACH: usize = 100;
/// A frame that goes somewhere is far more work than its address: with 80 waiting there are too many.
const FRAME: usize = 2500;
/// So many of a page's frames may count as opened. Chromium gives a page a thousand at once, and a flood of them is to be stopped before that many
/// were made.
const OPENS: usize = 300;
/// An answer may take so long, in ms: what is done in a page takes about three. What each takes longer is added up, and what one takes less is taken
/// off again. Counting slow answers didn't do: with one of 400 ms and one of none in turn an engine never was slow for long.
const MAY: u32 = 75;
/// One answer doesn't count for more, as a page that starts is work too.
const MOST: u32 = 250;
/// So much, and the engine has been slow for long enough: 12 looks if it never answers, and many more when it is only a little slow. With 1500 a page
/// with 100 frames was stopped while it opened, in 3 of 28 tries in CI on Macs with Intel.
const LONG: u32 = 2000;
/// It never adds up to more than this, so that it is over after a while.
const LASTS: u32 = 3000;
/// Whoever says more than this part of what the loudest said goes with it. The engine hears one page after the other: of eight that are equally
/// loud it may have heard a lot of two and little of the others, which go as soon as more is heard of them.
const PART: usize = 4;
/// But no page goes for less than this.
const FLOODED: usize = 50_000;

/// The app's own pages say long texts, which are only carried on and count as little (`own.rs`). An engine that carries three of 4 MB in a
/// second, as in CI on a Mac with Intel, never heard enough of a page that said nothing else. So a page is also stopped that has said more than
/// this since the engine is behind, once that lasted `WHILE` looks: three of the longest texts.
const CARRIED: usize = 96 << 20;
const WHILE: u32 = 4;

/// How much time the others have lost, in ms, after another look at an engine whose answer took `waited`. At 0 it isn't behind.
pub fn tired(before: u32, waited: u32) -> u32 {
    (before + waited.min(MOST)).saturating_sub(MAY).min(LASTS)
}

/// How the engine is.
#[derive(Clone, Copy, Default)]
pub struct Now {
    pub look: u32,
    /// The question that waits for its answer, by its number.
    pub question: u32,
    /// The look since which the engine is behind, or the last one.
    pub since: u32,
    /// What waits takes too much memory, so there is no time left.
    pub full: bool,
    /// It has come, and the next question isn't asked yet.
    pub there: bool,
    /// How much time the others have lost (`tired`).
    pub tired: u32,
}

/// What a page has said since the engine is behind, or since the page was opened.
#[derive(Default)]
pub struct Talk {
    since: u32,
    all: usize,
    /// What of it were frames that are still there.
    opened: usize,
    /// How often one of its frames went somewhere in that time, but for those in `opened`.
    moved: usize,
    /// How many frames it had at most, ever, and for how many of them none has been put into `opened` yet.
    most: usize,
    new: usize,
    /// The page it belongs to: itself, or the one that opened it.
    with: i32,
    /// Its long texts in that time, in bytes.
    carried: usize,
    /// The question at which it was last heard.
    question: u32,
    /// The look in which it was stopped.
    stopped: Option<u32>,
    /// Its process is gone, and nothing of what it said still waits.
    ended: bool,
}

impl Talk {
    /// Of a page that opens now.
    pub fn new(look: u32, with: i32) -> Talk {
        Talk {
            since: look,
            with,
            ..Talk::default()
        }
    }

    pub fn with(&self) -> i32 {
        self.with
    }

    /// The user went elsewhere with it, so what it has there is new.
    pub fn goes(&mut self) {
        (self.most, self.new) = (0, 0);
    }

    /// Its process is gone, as Chromium says behind all that the page said.
    pub fn ended(&mut self, now: Now) {
        (self.ended, self.question) = (true, now.question);
    }

    pub fn said(&mut self, now: Now, letters: usize) {
        // It was loaded again.
        if self.ended {
            *self = Talk::new(now.look, self.with);
        }
        if self.since < now.since {
            (self.since, self.all, self.carried, self.opened, self.moved) = (now.since, 0, 0, 0, 0);
        }
        // What still waits of one that was stopped is no measure for the others.
        if self.stopped.is_none() {
            self.question = now.question;
            self.all += letters + EACH;
        }
    }

    /// One of its frames goes somewhere, and it has `there` of them. A page that opens has them all still there, and a flood puts new ones in their
    /// place. So each counts as opened once, up to `OPENS`, and everything after that as what a flood does.
    pub fn framed(&mut self, now: Now, letters: usize, there: usize) {
        self.said(now, letters + FRAME);
        if self.stopped.is_none() {
            let there = there.min(OPENS);
            self.new += there.saturating_sub(self.most);
            self.most = self.most.max(there);
            self.moved += 1;
            let stay = self.moved.min(self.new);
            (self.moved, self.new) = (self.moved - stay, self.new - stay);
            self.opened += stay * FRAME;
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
}

/// The pages to stop. Once the engine has been slow for long enough the loudest goes, however little is heard of it at a time, and until the
/// engine has caught up all go that say more than a `PART` of it, each as soon as that was heard: a second in which one goes on fills the queue
/// for several.
pub fn too_loud<'a>(now: Now, pages: impl Iterator<Item = (i32, &'a mut Talk)>) -> Vec<i32> {
    if now.there || !now.full && now.tired < LONG {
        return vec![];
    }
    let mut pages: Vec<_> = pages.filter(|(_, t)| t.since >= now.since).collect();
    // What the others said in the meantime comes once the loud ones are gone. It has to be too much by itself, and is still measured by theirs.
    let there = || pages.iter().filter(|(_, t)| !t.ended);
    let flooded = there().any(|(_, t)| t.stopped.is_some());
    // All that were stopped are gone, and a question asked after that was answered, so nothing from before waits any more: the count begins
    // anew. An engine that never catches up in between would measure all that come later by the loudest there ever was.
    let gone = |t: &Talk| t.ended && t.all > 0;
    if !flooded && pages.iter().any(|(_, t)| gone(t)) && pages.iter().all(|(_, t)| !gone(t) || now.question > t.question + 1) {
        pages.iter_mut().for_each(|(_, t)| (t.all, t.opened) = (0, 0));
        return vec![];
    }
    // A page alone, with the windows it opened, isn't stopped for opening. Beside another loud one nobody can tell in time which of them only opens.
    let mut loud = there().filter(|(_, t)| t.all > FLOODED).map(|(_, t)| t.with);
    let first = loud.next();
    let alone = loud.all(|with| Some(with) == first);
    let together: usize = there().map(|(_, t)| t.all - if alone { t.opened } else { 0 }).sum();
    if !flooded && together < MUCH {
        return vec![];
    }
    let most = pages.iter().map(|(_, t)| t.all).max().unwrap_or(0);
    // One that said much long ago and nothing since the last question isn't what holds the engine up now.
    pages.retain(|(_, t)| !t.ended && t.stopped.is_none() && t.question + 1 >= now.question && t.all > (most / PART).max(FLOODED));
    for (_, t) in &mut pages {
        t.stopped = Some(now.look);
    }
    pages.into_iter().map(|(page, _)| page).collect()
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
        let (mut now, mut slow, mut held, mut asked) = (Now::default(), 0, 0, 0);
        let mut answered = 0;
        let mut pages: BTreeMap<i32, Talk> = (0..count).map(|n| (n as i32, Talk::new(0, n as i32))).collect();
        let mut waiting = std::collections::VecDeque::from([None]);
        let mut out = BTreeMap::new();
        for look in 1..=looks {
            now.look = look;
            // The next question is asked in the look after the answer, behind all that waits by then.
            if std::mem::take(&mut now.there) {
                (now.question, asked) = (now.question + 1, look);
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
            // The question is out, or the last answer took so long.
            now.tired = tired(now.tired, if now.question > answered { (look - asked) * 250 } else { slow });
            if now.tired == 0 {
                now.since = look;
            }
            let mut room = takes(look);
            while room > 0 {
                match waiting.pop_front() {
                    None => break,
                    Some(None) => {
                        (slow, answered) = ((look - asked) * 250, now.question);
                        now.there = true;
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
            (FAST, vec![9_000_000], vec![0], 15),
            (SLOW, vec![9_000_000], vec![0], 15),
            (SLOW, vec![200_000], vec![0], 20),
            (SLOWEST, vec![9_000_000], vec![0], 40),
            // An honest page beside it stays, also with what it said in the meantime.
            (FAST, vec![10_000, 9_000_000], vec![1], 15),
            (SLOW, vec![3_000, 9_000_000], vec![1], 15),
            (SLOWEST, vec![300, 9_000_000], vec![1], 40),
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
            let says: Vec<usize> = std::iter::once(takes / 25).chain(std::iter::repeat_n(195_000, loud)).collect();
            let got = with(true, |_| takes, loud + 1, |page, _| says[page], 400);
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
            let says = |page, _| if page == 0 { 195_000 } else { takes / 50 };
            let got = run(|_| takes, honest + 1, says, 600);
            assert!(got.keys().copied().eq([0]), "{takes}, {honest} honest: {got:?}");
        }
    }

    /// As in CI on a Mac with Intel, where three of eight were stopped in half a minute: as the pages are held, there is an answer before
    /// much waits, again and again, and each page seems to say little.
    #[test]
    fn what_holds_the_engine_up_is_stopped_although_it_is_held_meanwhile() {
        for (takes, loud) in [(30_000, 25_000), (50_000, 40_000), (100_000, 75_000), (150_000, 100_000)] {
            // One beside them that says little, and one that makes 40 frames every two seconds, which may go with them.
            let says = |page, look| match page {
                0 => loud / 20,
                9 if look % 8 == 0 => 40 * 2600,
                9 => 0,
                _ => loud,
            };
            let got = with(true, |_| takes, 10, says, 400);
            assert!(
                !got.contains_key(&0) && (1..=8).all(|page| got.get(&page).is_some_and(|look| *look <= 100)),
                "{takes}: {got:?}"
            );
        }
    }

    /// The one thing that has to hold on every computer: whoever says without end more than is taken is stopped, however many they are, and what little
    /// others say doesn't count while the pages are held, as they are. That an honest page which says more goes with them can happen, and isn't asked here.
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
                        all && !(holds && got.contains_key(&0)),
                        "{takes}, {loud} that say {more} times as much, {holds}: {got:?}"
                    );
                }
            }
        }
    }

    /// As in CI on a Mac with Intel, which never caught up between two floods: one said far more than all that came after it, and was still what
    /// those were measured by when it was long gone.
    #[test]
    fn those_that_come_after_a_far_louder_one_are_stopped_too() {
        for takes in [30_000, 60_000, 120_000] {
            let says = |page, look| match page {
                0 => takes / 100,
                // It says less than is taken, and the engine is behind all the same, by what waits.
                1 => 9_000_000 * usize::from(look < 60),
                _ => takes * usize::from(look >= 60),
            };
            let got = with(true, |look| if look < 60 { 20 * takes } else { takes }, 10, says, 400);
            assert!(
                (1..=9).all(|page| got.contains_key(&page)) && !got.contains_key(&0),
                "{takes}: {got:?}"
            );
        }
    }

    /// One that was stopped long ago and never loaded again is no reason to wait with the next.
    #[test]
    fn a_later_flood_is_stopped_as_fast_as_the_first() {
        let says = |page, look| 9_000_000 * usize::from(if page == 0 { look < 20 } else { look >= 80 });
        let got = run(|_| 2_000_000, 2, says, 120);
        assert!(got[&0] <= 15 && got[&1] <= 95, "{got:?}");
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
        let after = |all: &[u32]| all.iter().fold(0, |t, waited| tired(t, *waited));
        // One that takes long is soon forgotten.
        assert_eq!(after(&[5000, 0, 0, 0]), 0);
        // Slow and quick ones in turn, as measured on a slow Mac whose other pages waited more than half a second for each thing.
        let measured = [398, 515, 355, 281, 367, 441, 306, 430, 0, 104, 110, 198, 267, 261, 278, 283, 283];
        assert!(after(&measured) >= LONG);
        assert!(after(&[170].repeat(30)) >= LONG);
        assert_eq!(after(&[MAY].repeat(1000)), 0);
        // However long it was slow, it is over after a while.
        assert_eq!(after(&[1000].repeat(1000)), LASTS);
    }

    /// As in CI on a Mac with Intel: three texts of 4 MB in a second, as the pages are held, and a queue that never grows.
    #[test]
    fn a_page_that_says_long_texts_without_end_is_stopped_however_few_the_engine_carries() {
        // `behind`: the engine is so from the first look on. Gives the look in which it is stopped.
        let stops = |behind: bool, says: &dyn Fn(u32) -> usize| {
            let mut page = Talk::new(0, 0);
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
        let mut page = Talk::new(0, 0);
        let now = Now { look: 9, ..Now::default() };
        assert_eq!([page.carried(now, 97 << 20), page.carried(now, 97 << 20)], [true, false]);
    }

    /// As in CI on a Mac with Intel: a page opened with 170 frames, and a window of its own with as many more, and both were stopped.
    #[test]
    fn a_page_alone_may_open_with_hundreds_of_frames() {
        let now = Now {
            tired: LASTS,
            question: 1,
            ..Now::default()
        };
        // Each page: whose it is, how many frames go somewhere, and how many of them it has at most.
        let stopped = |pages: &[(i32, usize, usize)]| {
            let mut all: Vec<_> = pages.iter().map(|(with, ..)| Talk::new(0, *with)).collect();
            let mut out = vec![];
            for n in 0..pages.iter().map(|p| p.1).max().unwrap() {
                for (page, (_, _, there)) in pages.iter().enumerate().filter(|(_, p)| n < p.1) {
                    all[page].framed(now, 30, (n + 1).min(*there));
                    out.extend(too_loud(now, all.iter_mut().enumerate().map(|(n, t)| (n as i32, t))));
                }
            }
            out
        };
        const NOBODY: [i32; 0] = [];
        assert_eq!(stopped(&[(0, 430, 430)]), NOBODY);
        assert_eq!(stopped(&[(0, 340, 340), (0, 340, 340)]), NOBODY);
        // One that says little beside it, or opens with a few, changes nothing.
        assert_eq!(stopped(&[(0, 400, 400), (1, 15, 15)]), NOBODY);
        // One that puts new ones in their place is stopped, also when it had many at first, and so are two that are loud.
        assert_eq!(stopped(&[(0, 1000, 60)]), [0]);
        assert_eq!(stopped(&[(0, 500, 500)]), [0]);
        assert_eq!(stopped(&[(0, 1000, 60), (1, 1000, 60)]), [0, 1]);
        // Nor does it help to spread them over windows that each have fewer: what is spared is spared once, not at every moment.
        let windows = stopped(&[(0, 5000, 290); 8]);
        assert_eq!(windows.len(), 8, "{windows:?}");
        // One was stopped and is gone, and the count begins anew while another one opens.
        let mut all = [Talk::new(0, 0), Talk::new(0, 1)];
        all[0].said(now, 9_000_000);
        all[0].stopped = Some(0);
        all[0].ended(now);
        (1..=100).for_each(|n| all[1].framed(now, 30, n));
        let later = Now { question: 3, ..now };
        for n in 101..=200 {
            all[1].framed(later, 30, n);
            assert_eq!(too_loud(later, all.iter_mut().enumerate().map(|(n, t)| (n as i32, t))), NOBODY);
        }
        // It opens once: what it has after it was gone counts, until the user goes elsewhere with it.
        let mut page = Talk::new(0, 0);
        let mut open = |again: bool| {
            if again {
                page.goes();
            }
            let before = page.all - page.opened;
            (1..=100).for_each(|n| page.framed(now, 0, n));
            page.all - page.opened - before
        };
        assert_eq!(
            [open(false), open(false), open(true)],
            [100 * EACH, 100 * (FRAME + EACH), 100 * EACH]
        );
    }

    /// A page with 100 frames was stopped on slow computers while it opened, and one that writes 2000 lines a second beside it, which
    /// the engine had kept up with.
    #[test]
    fn what_a_page_says_once_and_what_was_always_taken_are_no_reason() {
        const TAKEN: usize = 100_000;
        for held_up in 3..=10 {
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
        assert!(more.get(&0).is_some_and(|look| *look <= 35), "{more:?}");
    }
}
