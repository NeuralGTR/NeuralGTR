//! What pages play, on Linux. There the engine reaches no sound service (`apart.rs`): one that somebody took over could hear the
//! microphone and other programs through it. So Chromium gives the sound to the engine, which hands it to the app, and the app plays it.
use crate::engine::{OUT, number};
use cef::*;
use std::{
    collections::BTreeMap,
    os::raw::c_int,
    sync::{Mutex, MutexGuard, PoisonError},
};

/// What Chromium is asked for: left and right, in pieces of 20 ms.
const RATE: c_int = 48_000;
const PIECE: c_int = RATE / 50;

#[derive(Clone, Copy, Default)]
struct Page {
    /// So many moments a second, and samples in each. None while nothing plays.
    plays: Option<(u32, usize)>,
    muted: bool,
}
static PAGES: Mutex<BTreeMap<i32, Page>> = Mutex::new(BTreeMap::new());

/// Chromium says most of this on threads of its own.
fn pages() -> MutexGuard<'static, BTreeMap<i32, Page>> {
    PAGES.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Chromium mutes only what it plays itself, and goes on giving away the rest.
pub fn mute(page: i32, on: bool) {
    pages().entry(page).or_default().muted = on;
    if on {
        OUT.silence(page);
    }
}

pub fn forget(page: i32) {
    pages().remove(&page);
    OUT.silence(page);
}

/// Chromium's lists, one for each side, as one: left, right, left, right.
fn joined(sides: &[&[f32]]) -> Vec<f32> {
    let long = sides.iter().map(|s| s.len()).min().unwrap_or(0);
    (0..long).flat_map(|at| sides.iter().map(move |s| s[at])).collect()
}

fn stopped(page: i32) {
    if let Some(p) = pages().get_mut(&page) {
        p.plays = None;
    }
    OUT.silence(page);
}

wrap_audio_handler! {
    pub struct Sounds;
    impl AudioHandler {
        fn audio_parameters(&self, _browser: Option<&mut Browser>, params: Option<&mut AudioParameters>) -> c_int {
            let Some(p) = params else { return 0 };
            (p.channel_layout, p.sample_rate, p.frames_per_buffer) = (ChannelLayout::LAYOUT_STEREO, RATE, PIECE);
            1
        }
        fn on_audio_stream_started(&self, browser: Option<&mut Browser>, params: Option<&AudioParameters>, channels: c_int) {
            let rate = params.and_then(|p| u32::try_from(p.sample_rate).ok());
            let sides = usize::try_from(channels).ok().filter(|c| *c > 0);
            pages().entry(number(browser)).or_default().plays = rate.zip(sides);
        }
        fn on_audio_stream_packet(&self, browser: Option<&mut Browser>, data: *mut *const f32, frames: c_int, _pts: i64) {
            let page = number(browser);
            let Some(Page { plays: Some((rate, sides)), muted: false }) = pages().get(&page).copied() else { return };
            let Ok(long) = usize::try_from(frames) else { return };
            if data.is_null() || long == 0 {
                return;
            }
            // SAFETY: Chromium says that there is a list for each of the channels it started with, and in each so many samples, and keeps
            // them until this returns. They are copied here.
            let lists = unsafe { std::slice::from_raw_parts(data, sides) };
            if lists.iter().any(|l| l.is_null()) {
                return;
            }
            // SAFETY: as above.
            let lists: Vec<&[f32]> = lists.iter().take(2).map(|l| unsafe { std::slice::from_raw_parts(*l, long) }).collect();
            OUT.sound(page, rate, lists.len() as u32, &joined(&lists));
        }
        fn on_audio_stream_stopped(&self, browser: Option<&mut Browser>) {
            stopped(number(browser));
        }
        fn on_audio_stream_error(&self, browser: Option<&mut Browser>, _message: Option<&CefString>) {
            stopped(number(browser));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_sides_become_one_list() {
        assert_eq!(joined(&[&[0.1, 0.2], &[0.3, 0.4]]), [0.1, 0.3, 0.2, 0.4]);
        assert_eq!(joined(&[&[0.1, 0.2]]), [0.1, 0.2]);
        assert!(joined(&[]).is_empty());
    }
}
