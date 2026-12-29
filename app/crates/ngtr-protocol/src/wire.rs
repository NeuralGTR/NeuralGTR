//! The messages of a connection (`web/src/lib/agent/wire.ts`, docs/product/agent-host.md#the-wire): JSON, one per line on
//! stdio, one per frame on a WebSocket.

use std::borrow::Cow;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{Answer, HostCommand, HostEvent, HostView};

pub const PROTOCOL: &str = "agent-protocol/v1";
/// The largest message a host takes from a client; it drops a larger one without an answer.
pub const MAX_MESSAGE: usize = 32 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum ClientMessage {
    /// Start getting events; `since` is the last `seq` the client has, 0 for none.
    Subscribe {
        id: u64,
        since: u64,
    },
    Command {
        id: u64,
        cmd: Box<HostCommand>,
    },
    /// A call to the desktop app's own functions, only where the host serves them (`ngtr serve`).
    Call {
        id: u64,
        channel: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        arg: Option<Value>,
    },
    /// The answer to the host's question of this id. Only to a host the app started itself.
    Answer {
        id: u64,
        ok: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        value: Option<Answer>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub enum ServerMessage {
    /// The first message of a connection. `instance` (only `ngtr serve`) changes when the server starts again.
    Hello {
        protocol: String,
        instance: Option<String>,
    },
    Reply {
        id: u64,
        result: Result<Value, String>,
    },
    Event(HostEvent),
    /// The app's own host asks the app something ([`crate::Ask::read`]).
    Ask {
        id: u64,
        what: String,
        arg: Value,
    },
    /// The app's own host says something to the window: a terminal's output, a download's progress.
    Notice {
        channel: String,
        data: Value,
    },
    /// A newer host's message.
    Other,
}

/// The answer to a subscribe: the events since, or everything when the host no longer has them.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Caught {
    Events(Vec<HostEvent>),
    Snapshot(HostView),
}

/// Why a message from the host couldn't be read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Unreadable {
    /// Not JSON: on stdio, something else printed to the same output.
    NotJson,
    /// A message of the protocol with a part this client doesn't understand.
    Shape(String),
}

/// Reads one message from the host.
pub fn parse_message(text: &str) -> Result<ServerMessage, Unreadable> {
    #[derive(Deserialize)]
    struct Raw {
        t: String,
        id: Option<u64>,
        ok: Option<bool>,
        value: Option<Value>,
        error: Option<String>,
        ev: Option<HostEvent>,
        protocol: Option<String>,
        instance: Option<String>,
        what: Option<String>,
        arg: Option<Value>,
        channel: Option<String>,
        data: Option<Value>,
    }
    let value: Value = serde_json::from_str(&whole_characters(text)).map_err(|_| Unreadable::NotJson)?;
    if value.get("t").is_none_or(|t| !t.is_string()) {
        return Err(Unreadable::NotJson);
    }
    let shape = |what: &str| Unreadable::Shape(what.to_owned());
    let raw = Raw::deserialize(value).map_err(|e| Unreadable::Shape(e.to_string()))?;
    Ok(match raw.t.as_str() {
        "hello" => ServerMessage::Hello {
            protocol: raw.protocol.ok_or_else(|| shape("hello without a protocol"))?,
            instance: raw.instance,
        },
        "reply" => ServerMessage::Reply {
            id: raw.id.ok_or_else(|| shape("reply without an id"))?,
            result: if raw.ok == Some(true) {
                Ok(raw.value.unwrap_or(Value::Null))
            } else {
                Err(raw.error.unwrap_or_default())
            },
        },
        "event" => ServerMessage::Event(raw.ev.ok_or_else(|| shape("event without its content"))?),
        "ask" => ServerMessage::Ask {
            id: raw.id.ok_or_else(|| shape("ask without an id"))?,
            what: raw.what.ok_or_else(|| shape("ask without a question"))?,
            arg: raw.arg.unwrap_or(Value::Null),
        },
        "notice" => ServerMessage::Notice {
            channel: raw.channel.ok_or_else(|| shape("notice without a channel"))?,
            data: raw.data.unwrap_or(Value::Null),
        },
        _ => ServerMessage::Other,
    })
}

/// JavaScript cuts strings between the two halves of an emoji (a session title is the first 60 units of the message), and
/// JSON carries such a half as `\ud83d`, which no Rust string can hold: each becomes `\ufffd`, as a browser shows it.
fn whole_characters(text: &str) -> Cow<'_, str> {
    // The four digits of a `\uXXXX` at `i`.
    let unit = |i: usize| -> Option<u16> {
        let digits = text.get(i..i + 6)?.strip_prefix("\\u")?;
        digits
            .bytes()
            .all(|b| b.is_ascii_hexdigit())
            .then(|| u16::from_str_radix(digits, 16).ok())?
    };
    let mut out = String::new();
    let mut done = 0;
    let mut i = 0;
    while let Some(at) = text[i..].find('\\') {
        i += at;
        match unit(i) {
            Some(0xD800..=0xDBFF) if matches!(unit(i + 6), Some(0xDC00..=0xDFFF)) => i += 12,
            Some(0xD800..=0xDFFF) => {
                out.push_str(&text[done..i]);
                out.push_str("\\ufffd");
                i += 6;
                done = i;
            }
            Some(_) => i += 6,
            // Any other escape is two characters, so `\\ud83d` isn't taken for a half.
            None => i += 1 + text[i + 1..].chars().next().map_or(0, char::len_utf8),
        }
    }
    if done == 0 {
        return Cow::Borrowed(text);
    }
    out.push_str(&text[done..]);
    Cow::Owned(out)
}
