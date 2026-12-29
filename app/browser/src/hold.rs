//! Pages wait while the engine is behind. A page's process says things as fast as it can, and Chromium keeps them all until its main
//! thread gets to them. On a slow computer that went on for over a minute after the loud pages were told to stop, and no other page
//! answered in that time. A process that is held says nothing more, so what waits stays short.
//!
//! Which page is too loud stays `crowd`'s to say. A held process has to go on or end with the engine: `release` when the main thread is
//! there again and before the engine ends. When it ended another way the app ends them, as
//! the engine has a group of its own (`ngtr-engine`). When the app is gone too, only the system can. On Windows it always does, as Chromium
//! puts each in a job that ends with the engine.

use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
use sysinfo::{Process, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

static HELD: Mutex<Held> = Mutex::new(Held {
    all: Vec::new(),
    over: false,
});

struct Held {
    all: Vec<system::Page>,
    /// The engine ends, and none is held any more.
    over: bool,
}

/// Holds all processes that have pages in them, also those that came since the last time.
pub fn hold() {
    let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
    if held.over {
        return;
    }
    let new = system::pages(&held.all);
    // Each is held once, however often this is asked, as Windows counts and wants as many words to go on.
    held.all.extend(new.into_iter().filter(system::Page::hold));
}

/// Whether they are held now.
pub fn holds() -> bool {
    !HELD.lock().unwrap_or_else(|e| e.into_inner()).all.is_empty()
}

/// Lets them go on.
pub fn release() {
    let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
    if !held.all.is_empty() {
        system::go_on(std::mem::take(&mut held.all));
    }
}

/// Lets them go on for good, as the engine ends.
pub fn over() {
    HELD.lock().unwrap_or_else(|e| e.into_inner()).over = true;
    release();
}

#[cfg(unix)]
mod system {
    use super::{listed, page_ids};
    use rustix::process::{Pid, Signal, kill_process};
    use sysinfo::ProcessesToUpdate;

    #[derive(PartialEq)]
    pub struct Page(Pid);

    impl Page {
        pub fn hold(&self) -> bool {
            kill_process(self.0, Signal::STOP).is_ok()
        }
    }

    fn all() -> Vec<Page> {
        let ids = page_ids(&listed(ProcessesToUpdate::All, true));
        ids.into_iter()
            .filter_map(|pid| Pid::from_raw(pid.cast_signed()).map(Page))
            .collect()
    }

    /// Those that aren't held yet.
    pub fn pages(held: &[Page]) -> Vec<Page> {
        all().into_iter().filter(|p| !held.contains(p)).collect()
    }

    /// Chromium may have ended one meanwhile, but its number belongs to nobody else yet unless Chromium asked after it.
    pub fn go_on(held: Vec<Page>) {
        let there = all();
        for page in held.into_iter().filter(|p| there.contains(p)) {
            let _ = kill_process(page.0, Signal::CONT);
        }
    }
}

#[cfg(windows)]
mod system {
    use super::{listed, page_ids};
    use std::ffi::c_void;
    use sysinfo::{Pid, ProcessesToUpdate};
    use winsafe::{HPROCESS, co, guard::CloseHandleGuard};

    // Windows has no other call that holds a whole process. Its own Resource Monitor uses these. No others may be added here without the
    // owner's yes (app/AGENTS.md).
    #[link(name = "ntdll", kind = "raw-dylib")]
    unsafe extern "system" {
        fn NtSuspendProcess(process: *mut c_void) -> i32;
        fn NtResumeProcess(process: *mut c_void) -> i32;
    }

    /// Its handle is open from before it is held until it goes on. As long as that is so, its number is no other process's.
    pub struct Page(u32, CloseHandleGuard<HPROCESS>);

    impl Page {
        pub fn hold(&self) -> bool {
            // SAFETY: the call takes nothing but a handle, and reads and writes no memory of ours. This one is open for as long as `self` is
            // there, and was opened with the right to suspend and resume.
            unsafe { NtSuspendProcess(self.1.ptr()) >= 0 }
        }
    }

    /// Those that aren't held yet. Which are the engine's is known without their command lines: to read those of all the computer's processes took
    /// 3.6 seconds once in CI, in which a loud page went on. What a number belongs to is asked once it is open, so that it can't become
    /// another's in between.
    pub fn pages(held: &[Page]) -> Vec<Page> {
        let engine = std::process::id();
        let new = listed(ProcessesToUpdate::All, false)
            .into_iter()
            .filter(|o| o.parent == engine)
            .map(|o| o.pid)
            .filter(|id| !held.iter().any(|p| p.0 == *id));
        let open: Vec<Page> = new
            .filter_map(|id| Some(Page(id, HPROCESS::OpenProcess(co::PROCESS::SUSPEND_RESUME, false, id).ok()?)))
            .collect();
        let numbers: Vec<Pid> = open
            .iter()
            .map(|p| Pid::from_u32(p.0))
            .chain([Pid::from_u32(std::process::id())])
            .collect();
        let still = page_ids(&listed(ProcessesToUpdate::Some(&numbers), true));
        open.into_iter().filter(|p| still.contains(&p.0)).collect()
    }

    /// One that has ended meanwhile takes no harm.
    pub fn go_on(held: Vec<Page>) {
        for page in held {
            // SAFETY: as in `hold`. The page is in the list because it was held, once, and it leaves the list here, so it goes on once.
            unsafe { NtResumeProcess(page.1.ptr()) };
        }
    }
}

/// Says that a look at the computer's processes took long: in that time nothing is held, and no background that takes too much is ended.
pub fn slow(whose: &str, began: Instant) {
    let took = began.elapsed();
    if took > Duration::from_secs(1) {
        eprintln!("A look at the processes for {whose} took {} ms.", took.as_millis());
    }
}

/// `what_they_are`: with their programs or command lines, which takes far longer.
fn listed(which: ProcessesToUpdate, what_they_are: bool) -> Vec<One> {
    let Ok(mut all) = System::new() else { return vec![] };
    let what = ProcessRefreshKind::nothing().without_tasks();
    let what = if !what_they_are {
        what
    } else if cfg!(target_os = "macos") {
        what.with_exe(UpdateKind::Always)
    } else {
        what.with_cmd(UpdateKind::Always)
    };
    let began = Instant::now();
    all.refresh_processes_specifics(which, true, what);
    slow("pages", began);
    all.processes().values().map(One::of).collect()
}

/// Those that Chromium started for pages, and that belong to this engine.
fn page_ids(all: &[One]) -> Vec<u32> {
    let engine = std::process::id();
    if cfg!(target_os = "macos") {
        by_program(engine, all)
    } else if cfg!(windows) {
        by_type(engine, all)
    } else {
        by_ancestors(engine, all)
    }
}

struct One {
    pid: u32,
    parent: u32,
    /// Its program on macOS, and its whole command line elsewhere.
    what: String,
    /// When it was started, in seconds.
    since: u64,
}

impl One {
    fn of(p: &Process) -> One {
        let line = p.cmd().iter().map(|part| part.to_string_lossy()).collect::<Vec<_>>().join(" ");
        One {
            pid: p.pid().as_u32(),
            parent: p.parent().map_or(0, |p| p.as_u32()),
            what: p.exe().map_or(line, |e| e.to_string_lossy().into_owned()),
            since: p.start_time(),
        }
    }
}

/// On macOS they are the engine's children with a program that only pages have.
fn by_program(engine: u32, all: &[One]) -> Vec<u32> {
    let theirs = |o: &&One| o.parent == engine && o.what.ends_with(" Helper (Renderer)");
    all.iter().filter(theirs).map(|o| o.pid).collect()
}

/// On Windows they are the engine's children, and their command line says what they are. Windows doesn't forget the number of a parent
/// that is gone, which may be the engine's now: such a child is older than the engine.
fn by_type(engine: u32, all: &[One]) -> Vec<u32> {
    let Some(since) = all.iter().find(|o| o.pid == engine).map(|o| o.since) else {
        return vec![];
    };
    let theirs = |o: &&One| o.parent == engine && o.since >= since && o.what.split(' ').any(|part| part == "--type=renderer");
    all.iter().filter(theirs).map(|o| o.pid).collect()
}

/// On Linux all are made from one that Chromium keeps ready, and have its command line. The engine starts one, that makes a second in a
/// room of its own, and this one makes those with pages. Chromium's store for websites may be among them. The two themselves are never
/// held: Chromium's main thread asks them, and would wait.
fn by_ancestors(engine: u32, all: &[One]) -> Vec<u32> {
    let kept = |o: &&One| o.what.contains("--type=zygote") && !o.what.contains("--no-zygote-sandbox");
    let below = |parent: u32| all.iter().filter(kept).filter(move |o| o.parent == parent).map(|o| o.pid);
    below(engine).flat_map(below).flat_map(below).collect()
}

#[cfg(test)]
mod tests {
    use super::{One, by_ancestors, by_program, by_type};

    fn all(these: &[(u32, u32, &str)]) -> Vec<One> {
        let one = |&(pid, parent, what): &(u32, u32, &str)| One {
            pid,
            parent,
            what: what.into(),
            since: 0,
        };
        these.iter().map(one).collect()
    }

    #[test]
    fn on_macos_only_what_has_pages_is_held() {
        let all = all(&[
            (10, 1, "/x/ngtr-browser"),
            (11, 10, "/x/ngtr-browser Helper (GPU)"),
            (12, 10, "/x/ngtr-browser Helper"),
            (13, 10, "/x/ngtr-browser Helper (Renderer)"),
            (21, 20, "/x/ngtr-browser Helper (Renderer)"),
        ]);
        assert_eq!(by_program(10, &all), [13]);
    }

    #[test]
    fn on_linux_only_what_has_pages_is_held() {
        // As on Ubuntu in CI, with another engine beside it.
        let all = all(&[
            (7626, 7618, "ngtr-browser"),
            (7629, 7626, "helper --type=zygote --no-zygote-sandbox"),
            (7630, 7626, "helper --type=zygote"),
            (7666, 7626, "helper --type=utility --utility-sub-type=network"),
            (7727, 7629, "helper --type=zygote --no-zygote-sandbox"),
            (7733, 7727, "helper --type=zygote --no-zygote-sandbox"),
            (7632, 7630, "helper --type=zygote"),
            (7730, 7632, "helper --type=zygote"),
            (7782, 7632, "helper --type=zygote"),
            (7794, 7618, "ngtr-browser"),
            (7798, 7794, "helper --type=zygote"),
            (7800, 7798, "helper --type=zygote"),
            (7889, 7800, "helper --type=zygote"),
        ]);
        assert_eq!(by_ancestors(7626, &all), [7730, 7782]);
    }

    #[test]
    fn on_windows_only_what_has_pages_is_held() {
        let mut all = all(&[
            (10, 1, "x.exe"),
            (11, 10, "x.exe --type=gpu-process"),
            (12, 10, "x.exe --type=utility --utility-sub-type=network"),
            (13, 10, "x.exe --type=renderer --lang=en-US"),
            (14, 10, "x.exe --type=renderer"),
            (15, 10, "x.exe --type=renderer-like"),
            (21, 20, "x.exe --type=renderer"),
        ]);
        all[0].since = 5;
        all[3].since = 5;
        assert_eq!(by_type(10, &all), [13], "14 is older than the engine");
        assert!(by_type(9, &all).is_empty());
    }

    /// With the two real calls, on processes that are no pages but say so.
    #[cfg(windows)]
    #[test]
    fn on_windows_a_page_is_held_until_it_is_let_go_and_goes_on_at_one_word() {
        use std::{
            io::{BufRead, BufReader, Write},
            process::{Child, Command, Stdio},
            sync::mpsc::{Receiver, channel},
            time::Duration,
        };
        let start = |what: &str| {
            let how = ["/Q", "/K", "rem", what];
            let mut child = Command::new("cmd.exe")
                .args(how)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()
                .unwrap();
            let (heard, all) = channel();
            let out = BufReader::new(child.stdout.take().unwrap());
            std::thread::spawn(move || out.lines().map_while(Result::ok).for_each(|l| heard.send(l).unwrap_or(())));
            (child, all)
        };
        // Whether it says a word of its own within that time.
        let answers = |(child, all): &mut (Child, Receiver<String>), word: &str, within: u64| {
            child
                .stdin
                .as_mut()
                .unwrap()
                .write_all(format!("echo {word}\r\n").as_bytes())
                .unwrap();
            std::iter::from_fn(|| all.recv_timeout(Duration::from_millis(within)).ok()).any(|line| line.contains(word))
        };
        let (mut other, mut page, mut ends) = (start("--type=utility"), start("--type=renderer"), start("--type=renderer"));
        assert!(answers(&mut page, "first", 10_000));
        for round in ["one", "two"] {
            // Again and again, as in the engine.
            (0..3).for_each(|_| super::hold());
            assert!(!answers(&mut page, round, 1000), "it wasn't held");
            assert!(answers(&mut other, round, 10_000), "what has no pages was held");
            // One of them ends while it is held.
            let _ = ends.0.kill();
            ends.0.wait().unwrap();
            super::release();
            let said = std::iter::from_fn(|| page.1.recv_timeout(Duration::from_secs(10)).ok()).any(|l| l.contains(round));
            assert!(said, "it didn't go on");
        }
        super::over();
        super::hold();
        assert!(answers(&mut page, "last", 10_000), "it was held although the engine ends");
        for (mut child, _) in [other, page] {
            child.kill().unwrap();
            child.wait().unwrap();
        }
    }
}
