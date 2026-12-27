//! Pages wait while the engine is behind (macOS). A page's process says things as fast as it can, and Chromium keeps them all until its
//! main thread gets to them. On a slow computer that went on for over a minute after the loud pages were told to stop, and no other page
//! answered in that time. A process that is held says nothing more, so what waits stays short.
//!
//! Which page is too loud stays `crowd`'s to say. A held process has to go on or end with the engine: `release` when the main thread is
//! there again and before the engine ends. When it ended another way the system ends them, as the app gives the engine a group of its own
//! (`ngtr-engine`).

use rustix::process::{Pid, Signal, kill_process};
use std::{ffi::CStr, sync::Mutex};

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
    let me = std::process::id().cast_signed();
    let mut all = [0; 1024];
    // SAFETY: it writes as many numbers as fit into the size given, which is that of `all`.
    let count = unsafe { libc::proc_listchildpids(me, all.as_mut_ptr().cast(), size_of_val(&all) as i32) };
    let count = usize::try_from(count).unwrap_or(0).min(all.len());
    all[..count]
        .iter()
        .filter(|pid| for_pages(**pid))
        .filter_map(|pid| Pid::from_raw(*pid))
        .collect()
}

fn for_pages(pid: i32) -> bool {
    let mut path = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    // SAFETY: it writes no more than the size given, which is that of `path`, and ends it with a zero that is looked for below.
    let length = unsafe { libc::proc_pidpath(pid, path.as_mut_ptr().cast(), path.len() as u32) };
    length > 0 && CStr::from_bytes_until_nul(&path).is_ok_and(|p| p.to_bytes().ends_with(b" Helper (Renderer)"))
}
