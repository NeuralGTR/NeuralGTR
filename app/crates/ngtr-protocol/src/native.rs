//! What the app's own host asks the app (`desktop/src/app-host/native.ts`, docs/product/desktop-core.md#what-the-host-asks):
//! the system's dialogs, the keychain, pictures of the screen and the like. Only on the connection to a host the app
//! started itself.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// A question. What this version doesn't know isn't one: the client refuses it by itself.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "what", content = "arg")]
pub enum Ask {
    /// Answered with [`Answer::Facts`].
    #[serde(rename = "facts")]
    Facts {},
    /// Answered with [`Answer::Message`]. It is the user's own decision: never answer it for them.
    #[serde(rename = "dialog.message")]
    Message(MessageDialog),
    /// Answered with [`Answer::Paths`].
    #[serde(rename = "dialog.open")]
    OpenDialog(OpenDialog),
    /// Answered with [`Answer::Path`].
    #[serde(rename = "dialog.save")]
    SaveDialog {
        title: String,
        /// A name, or a full path, to start with.
        path: String,
        filters: Vec<FileFilter>,
    },
    /// Bring the window forward, on this session when one is named.
    #[serde(rename = "window.show")]
    ShowWindow { session: Option<String> },
    #[serde(rename = "app.quit")]
    Quit { restart: bool },
    #[serde(rename = "open.url")]
    OpenUrl { url: String },
    #[serde(rename = "open.path")]
    OpenPath { path: String },
    #[serde(rename = "open.reveal")]
    Reveal { path: String },
    /// Answered with [`Answer::Text`].
    #[serde(rename = "clipboard.read")]
    ReadClipboard {},
    #[serde(rename = "clipboard.write")]
    WriteClipboard { text: String },
    /// Answered with [`Answer::Clicked`] once the notification is gone.
    #[serde(rename = "notify")]
    Notify { title: String, body: String, silent: bool },
    #[serde(rename = "beep")]
    Beep {},
    /// Keep the computer awake until [`Ask::LetSleep`] with the same id.
    #[serde(rename = "awake.start")]
    KeepAwake { id: u64, what: Awake },
    #[serde(rename = "awake.stop")]
    LetSleep { id: u64 },
    /// Answered with [`Answer::Available`].
    #[serde(rename = "keychain.available")]
    KeychainAvailable {},
    /// Answered with [`Answer::Sealed`].
    #[serde(rename = "keychain.seal")]
    Seal { text: Secret },
    /// Answered with [`Answer::Text`].
    #[serde(rename = "keychain.open")]
    Unseal { sealed: String },
    /// Answered with [`Answer::Proxy`].
    #[serde(rename = "proxy.resolve")]
    ResolveProxy { url: String },
    /// Answered with [`Answer::Pictures`].
    #[serde(rename = "screen.pictures")]
    Pictures { of: PicturesOf, width: u32, height: u32 },
    /// A picture as a JPEG on white, its longer side at most `side`. Answered with [`Answer::Jpeg`].
    #[serde(rename = "picture.fit")]
    FitPicture { data: Bytes, side: u32 },
    /// A PDF's first pages, each with its longer side `side`. Answered with [`Answer::Jpegs`].
    #[serde(rename = "pdf.draw")]
    DrawPdf { data: Bytes, pages: usize, side: u32 },
    /// The glow, the cursor and the Pause/Stop bar as they should be now; no screen takes them away. Answered with
    /// [`Answer::Windows`] once they are shown.
    #[serde(rename = "screen.overlay")]
    Overlay {
        screen: Option<Screen>,
        paused: bool,
        hidden: bool,
    },
    /// NeuralGTR's cursor glides to a point, or shows a click there.
    #[serde(rename = "screen.pointer")]
    Pointer { x: f64, y: f64, click: bool },
    /// While on, Esc calls `app:screen` with `stop`, whichever app is in front.
    #[serde(rename = "screen.stop-key")]
    StopKey { on: bool },
    #[serde(rename = "screen.ask-accessibility")]
    AskAccessibility {},
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct MessageDialog {
    #[serde(rename = "type")]
    pub kind: MessageKind,
    pub title: String,
    pub message: String,
    pub detail: String,
    pub buttons: Vec<String>,
    /// The button Enter presses.
    pub default: usize,
    /// The button Esc and closing the dialog press.
    pub cancel: Option<usize>,
    pub checkbox: Option<Checkbox>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MessageKind {
    None,
    Info,
    Warning,
    Error,
    Question,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Checkbox {
    pub label: String,
    pub checked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct OpenDialog {
    pub title: String,
    pub message: String,
    /// The word on its button; empty for the system's own.
    pub button: String,
    /// Where it starts; empty for the system's choice.
    pub folder: String,
    pub filters: Vec<FileFilter>,
    /// Pick folders rather than files.
    pub folders: bool,
    pub many: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct FileFilter {
    pub name: String,
    /// Without the dot; `*` for every file.
    pub extensions: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Awake {
    /// The screen may still turn off.
    System,
    Screen,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PicturesOf {
    Screens,
    Windows,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Rectangle {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// A display, in the units `ngtr-input` takes: points on macOS, physical pixels on Windows and Linux.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Screen {
    pub id: u64,
    pub bounds: Rectangle,
    /// Without the menu bar, the taskbar and the Dock.
    pub work: Rectangle,
}

/// Bytes as they travel to and from the host: `{ "$bytes": "<base64>" }`.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Bytes {
    #[serde(rename = "$bytes")]
    pub base64: String,
}

impl std::fmt::Debug for Bytes {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Bytes({} as base64)", self.base64.len())
    }
}

/// A text that never shows in a debug print.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Secret(pub String);

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secret(..)")
    }
}

/// The answer to an [`Ask`]; each one says which it wants, and the host takes any other as a no.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum Answer {
    /// It is done; for every question that wants nothing back.
    Done,
    Facts {
        /// The main one first.
        screens: Vec<Screen>,
        /// macOS's Screen Recording and Accessibility permissions; true elsewhere.
        recording: bool,
        accessibility: bool,
        /// The app's id as macOS keeps its permissions; none outside a .app bundle.
        bundle: Option<String>,
    },
    /// `button`: the one pressed; none when the dialog was closed without one.
    Message {
        button: Option<usize>,
        checked: bool,
    },
    /// Full paths; none when it was cancelled.
    Paths {
        paths: Vec<String>,
    },
    Path {
        path: Option<String>,
    },
    Text {
        text: Secret,
    },
    Clicked {
        clicked: bool,
    },
    Available {
        available: bool,
    },
    /// Base64.
    Sealed {
        sealed: String,
    },
    /// As a PAC file says it: `PROXY host:port; DIRECT`.
    Proxy {
        proxy: String,
    },
    Pictures {
        pictures: Vec<Picture>,
    },
    Jpeg {
        jpeg: Bytes,
    },
    Jpegs {
        jpegs: Vec<Bytes>,
    },
    /// The overlay's own windows, as `ngtr-input` knows them, so that its pointer goes through them.
    Windows {
        windows: Vec<u64>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Picture {
    /// The window's id as `ngtr-input` knows it, or the screen's.
    pub id: u64,
    pub name: String,
    pub width: u32,
    pub height: u32,
    /// Base64.
    pub jpeg: String,
}

impl Ask {
    /// None for a question this version doesn't know, or can't read.
    pub fn read(what: &str, arg: Value) -> Option<Ask> {
        serde_json::from_value(serde_json::json!({ "what": what, "arg": arg })).ok()
    }
}
