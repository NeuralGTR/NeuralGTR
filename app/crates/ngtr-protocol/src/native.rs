//! What the app's own host asks the app (`desktop/src/app-host/native.ts`, docs/product/desktop-core.md#what-the-host-asks):
//! the system's dialogs, the keychain and the like. Only on the connection to a host the app
//! started itself.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// A question. What this version doesn't know isn't one: the client refuses it by itself.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "what", content = "arg")]
pub enum Ask {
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
    /// A website wants a name and a password. Answered with [`Answer::SignIn`], by the user only: never fill it in for them.
    #[serde(rename = "dialog.sign-in")]
    SignIn(SignInDialog),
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
    /// Where the user is, for a website that they let know. Answered with [`Answer::Place`].
    #[serde(rename = "place.find")]
    FindPlace {},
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
    /// A picture as a JPEG on white, its longer side at most `side`. Answered with [`Answer::Jpeg`].
    #[serde(rename = "picture.fit")]
    FitPicture { data: Bytes, side: u32 },
    /// A PDF's first pages, each with its longer side `side`. Answered with [`Answer::Jpegs`].
    #[serde(rename = "pdf.draw")]
    DrawPdf { data: Bytes, pages: usize, side: u32 },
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

/// All of it words to show: `name` and `password` are what the two boxes are called, `give` and `cancel` the buttons.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct SignInDialog {
    pub message: String,
    pub detail: String,
    pub name: String,
    pub password: String,
    pub give: String,
    pub cancel: String,
}

/// What the user typed for a website.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Login {
    pub name: Secret,
    pub password: Secret,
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

/// In degrees, about a kilometre exact.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Place {
    pub latitude: f64,
    pub longitude: f64,
}

/// The answer to an [`Ask`]; each one says which it wants, and the host takes any other as a no.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum Answer {
    /// It is done; for every question that wants nothing back.
    Done,
    /// `button`: the one pressed; none when the dialog was closed without one.
    Message {
        button: Option<usize>,
        checked: bool,
    },
    /// None when the user gave nothing.
    SignIn {
        given: Option<Login>,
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
    /// None when the system doesn't say.
    Place {
        place: Option<Place>,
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
    Jpeg {
        jpeg: Bytes,
    },
    Jpegs {
        jpegs: Vec<Bytes>,
    },
}

impl Ask {
    /// None for a question this version doesn't know, or can't read.
    pub fn read(what: &str, arg: Value) -> Option<Ask> {
        serde_json::from_value(serde_json::json!({ "what": what, "arg": arg })).ok()
    }
}
