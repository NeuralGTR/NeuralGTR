//! A video the model made, on its card in a chat (docs/product/desktop-core.md#the-chats). The system's web view plays it with the decoders
//! that the computer has, so the app brings none. The page is ours and has nothing of a stranger's but the video, which it is told in
//! pieces, since a page may be 2 MB at most on Windows. Where there is no page, or it can't be played, the card names it.

use std::sync::Arc;

use everglass::WebEvent;
use everglass::prelude::*;
use serde::Deserialize;
use serde_json::json;

use crate::chats::Act;
use crate::desk::Msg;
use crate::pages::{self, Page, Shower};

/// A video is told in pieces this long, in whole groups of base64.
const PIECE: usize = 400_000;
/// No more than this is played: more than the largest that is made (`MAX_VIDEO_BYTES` in `web/src/lib/server/media.ts`), in base64.
const MOST: usize = 84_000_000;

const PAGE: &str = r#"<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; media-src blob:; base-uri 'none'; form-action 'none'"><style>html,body{margin:0;height:100%;overflow:hidden;background:#000}video{display:block;width:100%;height:100%;outline:0}</style></head><body><video controls playsinline preload="metadata"></video><script>
const video = document.querySelector("video"), parts = [], say = (what) => window.ipc.postMessage(JSON.stringify(what));
video.onloadedmetadata = () => say({ width: video.videoWidth, height: video.videoHeight });
video.onerror = () => say({ failed: true });
addEventListener("everglass", (e) => {
  const told = JSON.parse(e.detail);
  if (told.part) parts.push(Uint8Array.from(atob(told.part), (c) => c.charCodeAt(0)));
  if (told.type) video.src = URL.createObjectURL(new Blob(parts.splice(0), { type: told.type }));
});
say({ ready: true });
</script></body></html>"#;

#[derive(Clone)]
pub(crate) struct Video {
    /// `video/mp4`, or what else it is.
    kind: String,
    /// In base64.
    data: Arc<str>,
    /// How high it is for its width, once it is known.
    shape: Option<f32>,
    shower: Shower,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Says {
    Ready { ready: bool },
    Shape { width: f32, height: f32 },
    Failed { failed: bool },
}

/// What came of a word from the page.
pub(crate) enum Heard {
    Nothing,
    /// It can't be shown here.
    Failed,
    Tell(Vec<String>),
}

pub(crate) fn key(id: &str) -> String {
    format!("video-{id}")
}

impl Video {
    /// From a `data:` address; none when it is no video, or there are no pages here.
    pub fn of(url: &str, shower: &Shower) -> Option<Self> {
        let (kind, data) = url.strip_prefix("data:")?.split_once(";base64,")?;
        let plain = |c: char| c.is_ascii_alphanumeric() || "/.+-".contains(c);
        let good = kind.starts_with("video/") && kind.chars().all(plain) && data.len() <= MOST && data.is_ascii();
        (good && shower.can()).then(|| Self {
            kind: kind.to_owned(),
            data: data.into(),
            shape: None,
            shower: shower.clone(),
        })
    }

    /// The page comes anew when it was scrolled away, and says so: it is told the video again.
    pub fn hear(&mut self, event: WebEvent) -> Heard {
        let text = match event {
            WebEvent::Failed(_) | WebEvent::Gone => return Heard::Failed,
            WebEvent::Message { from, text } if pages::own(&from) => text,
            _ => return Heard::Nothing,
        };
        match serde_json::from_str(&text) {
            Ok(Says::Ready { ready: true }) => {
                let mut tell = Vec::new();
                let mut rest = &*self.data;
                while !rest.is_empty() {
                    let (part, more) = rest.split_at(rest.len().min(PIECE));
                    tell.push(json!({ "part": part }).to_string());
                    rest = more;
                }
                tell.push(json!({ "type": self.kind }).to_string());
                Heard::Tell(tell)
            }
            Ok(Says::Shape { width, height }) if width >= 1.0 && height >= 1.0 => {
                self.shape = Some((height / width).clamp(0.05, 20.0));
                Heard::Nothing
            }
            // Only sound, or a format the system can't read.
            Ok(Says::Shape { .. } | Says::Failed { failed: true }) => Heard::Failed,
            _ => Heard::Nothing,
        }
    }

    /// As wide as the card, no taller than `max-h-[32rem]`.
    pub fn view(&self, id: &str, name: &str, wide: f32) -> El<Msg> {
        let high = (wide * self.shape.unwrap_or(9.0 / 16.0)).min(512.0);
        let id = id.to_owned();
        // It goes nowhere, loads nothing and opens nothing: what isn't allowed is refused.
        let page = Page {
            html: PAGE.into(),
            key: key(&id),
            label: name.to_owned(),
            talks: true,
            parts: None,
        };
        self.shower
            .show(page, move |e| Msg::Chat(Act::Played(id.clone(), e)))
            .w_full()
            .h(high)
    }
}
