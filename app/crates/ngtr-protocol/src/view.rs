//! What a client knows of the host, folded from its events (`applyEvent` in `web/src/lib/agent/protocol.ts`).

use std::sync::Arc;

use indexmap::IndexMap;
use serde::de::Error;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::{Extra, Item, Session, SessionChange, ToolItem, ToolStatus};

/// The host as a client sees it. Cheap to clone, and unchanged sessions and items stay the same `Arc`, so an interface
/// can keep the view it drew last and find what changed with `Arc::ptr_eq`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct HostView {
    pub loaded: bool,
    /// In the order the host gave them; `ngtr-session` sorts them for a list.
    pub sessions: IndexMap<Arc<str>, Arc<Session>>,
    /// The turns that run now, by session id.
    pub running: IndexMap<Arc<str>, Arc<Run>>,
    pub automations: Arc<Vec<Automation>>,
    /// The last event in it.
    pub seq: u64,
}

/// A running turn.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Run {
    /// The tool call that waits for the user's answer.
    pub pending: Option<Pending>,
    /// Messages sent while the turn runs, not yet taken by it.
    pub queue: Vec<Arc<Item>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    pub tool_id: String,
    /// Names this one question: a script asks once per call inside it. An older host doesn't send it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ask: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Automation {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    /// When it runs next; none while it is off, or when an event starts it.
    pub next_at: Option<i64>,
    /// The rest of it, as the host keeps it (`Automation` in `web/src/lib/agent/automations.ts`).
    #[serde(flatten)]
    pub extra: Extra,
}

/// The items from index `from` on are replaced by these.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct ItemsChange {
    pub from: usize,
    pub items: Vec<Arc<Item>>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum HostEvent {
    Loaded {
        seq: u64,
        sessions: Vec<Arc<Session>>,
    },
    Put {
        seq: u64,
        session: Arc<Session>,
    },
    Changed {
        seq: u64,
        id: Arc<str>,
        change: Box<SessionChange>,
        items: Option<ItemsChange>,
    },
    Deleted {
        seq: u64,
        id: Arc<str>,
    },
    RunChanged {
        seq: u64,
        id: Arc<str>,
        run: Option<Arc<Run>>,
    },
    Automations {
        seq: u64,
        automations: Arc<Vec<Automation>>,
    },
    /// A newer host's event: only its place in the order is known.
    Other {
        seq: u64,
    },
}

impl HostEvent {
    pub fn seq(&self) -> u64 {
        match self {
            HostEvent::Loaded { seq, .. }
            | HostEvent::Put { seq, .. }
            | HostEvent::Changed { seq, .. }
            | HostEvent::Deleted { seq, .. }
            | HostEvent::RunChanged { seq, .. }
            | HostEvent::Automations { seq, .. }
            | HostEvent::Other { seq } => *seq,
        }
    }
}

/// By hand, so a known event that can't be read is an error (the view would go wrong unnoticed) and only an unknown
/// type is passed over.
impl<'de> Deserialize<'de> for HostEvent {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        fn take<T: serde::de::DeserializeOwned, E: Error>(ev: &mut Extra, key: &str) -> Result<T, E> {
            let v = ev.remove(key).unwrap_or(Value::Null);
            T::deserialize(v).map_err(|e| E::custom(format!("{key}: {e}")))
        }
        let mut ev = Extra::deserialize(d)?;
        let seq = take(&mut ev, "seq")?;
        let kind: String = take(&mut ev, "type")?;
        Ok(match kind.as_str() {
            "sessions.loaded" => HostEvent::Loaded {
                seq,
                sessions: take(&mut ev, "sessions")?,
            },
            "session.put" => HostEvent::Put {
                seq,
                session: take(&mut ev, "session")?,
            },
            "session.changed" => HostEvent::Changed {
                seq,
                id: take(&mut ev, "id")?,
                change: take(&mut ev, "change")?,
                items: take(&mut ev, "items")?,
            },
            "session.deleted" => HostEvent::Deleted {
                seq,
                id: take(&mut ev, "id")?,
            },
            "run.changed" => HostEvent::RunChanged {
                seq,
                id: take(&mut ev, "id")?,
                run: take(&mut ev, "run")?,
            },
            "automations.changed" => HostEvent::Automations {
                seq,
                automations: take(&mut ev, "automations")?,
            },
            _ => HostEvent::Other { seq },
        })
    }
}

impl HostView {
    /// Folds one event in. False when the view already has it (an older or equal `seq`): then nothing changed.
    pub fn apply(&mut self, ev: HostEvent) -> bool {
        if ev.seq() <= self.seq {
            return false;
        }
        self.seq = ev.seq();
        match ev {
            HostEvent::Loaded { sessions, .. } => {
                self.loaded = true;
                for s in sessions {
                    self.sessions.entry(s.id.clone()).or_insert(s);
                }
            }
            HostEvent::Put { session, .. } => {
                self.sessions.insert(session.id.clone(), session);
            }
            HostEvent::Changed { id, change, items, .. } => {
                if let Some(s) = self.sessions.get_mut(&id) {
                    let s = Arc::make_mut(s);
                    s.change(*change);
                    if let Some(new) = items {
                        s.items.truncate(new.from);
                        s.items.extend(new.items);
                    }
                }
            }
            HostEvent::Deleted { id, .. } => {
                self.sessions.shift_remove(&id);
                self.running.shift_remove(&id);
            }
            HostEvent::RunChanged { id, run: Some(run), .. } => {
                self.running.insert(id, run);
            }
            HostEvent::RunChanged { id, run: None, .. } => {
                self.running.shift_remove(&id);
            }
            HostEvent::Automations { automations, .. } => self.automations = automations,
            HostEvent::Other { .. } => {}
        }
        true
    }

    /// The call of a session that waits for the user's answer: inside a script, that one and not the script the host names.
    pub fn question(&self, session: &str) -> Option<&ToolItem> {
        let id = &self.running.get(session)?.pending.as_ref()?.tool_id;
        find_tool(&self.sessions.get(session)?.items, id).map(|t| t.inside().unwrap_or(t))
    }
}

impl Pending {
    /// Which question it is, to tell it from the next; an older host names only the tool call.
    pub fn question(&self) -> &str {
        self.ask.as_deref().unwrap_or(&self.tool_id)
    }
}

impl ToolItem {
    /// The call inside a script that is what is asked about.
    pub fn inside(&self) -> Option<&Self> {
        if self.name != "run_script" || self.status != ToolStatus::Waiting {
            return None;
        }
        self.sub.iter().find_map(|i| match &**i {
            Item::Tool(t) if t.status == ToolStatus::Waiting => Some(&**t),
            _ => None,
        })
    }
}

/// A tool call by its item id, also one of a subagent's. The one asked about is near the end.
fn find_tool<'a>(items: &'a [Arc<Item>], id: &str) -> Option<&'a ToolItem> {
    items.iter().rev().find_map(|it| match &**it {
        Item::Tool(t) if t.id == id => Some(&**t),
        Item::Tool(t) => find_tool(&t.sub, id),
        _ => None,
    })
}
