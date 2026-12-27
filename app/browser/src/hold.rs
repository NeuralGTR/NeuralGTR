//! Pages wait while the engine is behind (macOS and Linux). A page's process says things as fast as it can, and Chromium keeps them all until its
//! main thread gets to them. On a slow computer that went on for over a minute after the loud pages were told to stop, and no other page
//! answered in that time. A process that is held says nothing more, so what waits stays short.
//!
//! Which page is too loud stays `crowd`'s to say. A held process has to go on or end with the engine: `release` when the main thread is
//! there again and before the engine ends. When it ended another way the system ends them: on macOS as the app
//! gives the engine a group of its own (`ngtr-engine`), on Linux with Chromium's own room for processes.

use rustix::process::{Pid, Signal, kill_process};
use std::sync::Mutex;
use sysinfo::{Process, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

static HELD: Mutex<Held> = Mutex::new(Held {
    all: Vec::new(),
    over: false,
});

struct Held {
    all: Vec<Pid>,
    /// The engine ends, and none is held any more.
    over: bool,
}

/// Holds all processes that have pages in them, also those that came since the last time.
pub fn hold() {
    let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
    if held.over {
        return;
    }
    for pid in pages() {
        if !held.all.contains(&pid) && kill_process(pid, Signal::STOP).is_ok() {
            held.all.push(pid);
        }
    }
}

/// Lets them go on. Chromium may have ended one meanwhile, but its number belongs to nobody else yet unless Chromium asked after it.
pub fn release() {
    let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
    let there = if held.all.is_empty() { vec![] } else { pages() };
    for pid in std::mem::take(&mut held.all) {
        if there.contains(&pid) {
            let _ = kill_process(pid, Signal::CONT);
        }
    }
}

/// Lets them go on for good, as the engine ends.
pub fn over() {
    HELD.lock().unwrap_or_else(|e| e.into_inner()).over = true;
    release();
}

/// Those that Chromium started for pages, and that belong to this engine.
fn pages() -> Vec<Pid> {
    let Ok(mut all) = System::new() else { return vec![] };
    let what = ProcessRefreshKind::nothing().without_tasks();
    let what = if cfg!(target_os = "macos") {
        what.with_exe(UpdateKind::Always)
    } else {
        what.with_cmd(UpdateKind::Always)
    };
    all.refresh_processes_specifics(ProcessesToUpdate::All, true, what);
    let all: Vec<One> = all.processes().values().map(One::of).collect();
    let engine = std::process::id();
    let pages = if cfg!(target_os = "macos") {
        by_program(engine, &all)
    } else {
        by_ancestors(engine, &all)
    };
    pages.into_iter().filter_map(|pid| Pid::from_raw(pid.cast_signed())).collect()
}

struct One {
    pid: u32,
    parent: u32,
    /// Its program on macOS, and its whole command line on Linux.
    what: String,
}

impl One {
    fn of(p: &Process) -> One {
        let line = p.cmd().iter().map(|part| part.to_string_lossy()).collect::<Vec<_>>().join(" ");
        One {
            pid: p.pid().as_u32(),
            parent: p.parent().map_or(0, |p| p.as_u32()),
            what: p.exe().map_or(line, |e| e.to_string_lossy().into_owned()),
        }
    }
}

/// On macOS they are the engine's children with a program that only pages have.
fn by_program(engine: u32, all: &[One]) -> Vec<u32> {
    let theirs = |o: &&One| o.parent == engine && o.what.ends_with(" Helper (Renderer)");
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
    use super::{One, by_ancestors, by_program};

    fn all(these: &[(u32, u32, &str)]) -> Vec<One> {
        let one = |&(pid, parent, what): &(u32, u32, &str)| One {
            pid,
            parent,
            what: what.into(),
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
}
