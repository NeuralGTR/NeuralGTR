//! Pages wait while the engine is behind (macOS). A page's process says things as fast as it can, and Chromium keeps them all until its
//! main thread gets to them. On a slow computer that went on for over a minute after the loud pages were told to stop, and no other page
//! answered in that time. A process that is held says nothing more, so what waits stays short.
//!
//! Which page is too loud stays `crowd`'s to say. A held process has to go on or end with the engine: `release` when the main thread is
//! there again and before the engine ends. When it ended another way the system ends them, as the app gives the engine a group of its own
//! (`ngtr-engine`).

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

/// The engine's own children that Chromium started for pages. They are known by their program, which only pages have.
fn pages() -> Vec<Pid> {
    let me = sysinfo::Pid::from_u32(std::process::id());
    let Ok(mut all) = System::new() else { return vec![] };
    let what = ProcessRefreshKind::nothing().without_tasks().with_exe(UpdateKind::Always);
    all.refresh_processes_specifics(ProcessesToUpdate::All, true, what);
    let for_pages = |p: &&Process| p.parent() == Some(me) && p.exe().is_some_and(|e| e.to_string_lossy().ends_with(" Helper (Renderer)"));
    let number = |p: &Process| Pid::from_raw(p.pid().as_u32().cast_signed());
    all.processes().values().filter(for_pages).filter_map(number).collect()
}
