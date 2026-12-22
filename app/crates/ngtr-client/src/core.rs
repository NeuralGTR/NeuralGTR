//! The client's part of the protocol without any input or output: messages in, messages and view changes out
//! (`createClient` in `web/src/lib/agent/sdk.ts`).

use std::sync::Arc;

use ngtr_protocol::{Caught, ClientMessage, HostCommand, HostEvent, HostView, PROTOCOL, ServerMessage};
use serde::Deserialize;
use serde_json::Value;

use crate::LinkError;

#[derive(Debug, Default)]
pub struct Core {
    view: Arc<HostView>,
    phase: Phase,
    last_id: u64,
    /// The `ngtr serve` the view came from.
    instance: Option<String>,
}

#[derive(Debug, Default)]
enum Phase {
    #[default]
    Offline,
    /// Connected, before the host's hello. `fresh`: this host never sent us anything.
    Greeting {
        fresh: bool,
    },
    /// The subscribe is on its way. Events that come before its answer wait and go on top of it.
    CatchingUp {
        id: u64,
        early: Vec<HostEvent>,
    },
    Live,
}

/// What a message from the host leads to.
#[derive(Debug, PartialEq)]
pub enum Step {
    Nothing,
    Send(ClientMessage),
    /// The view is current: a snapshot or the missed events are in it.
    CaughtUp,
    ViewChanged,
    Ask {
        id: u64,
        what: String,
        arg: Value,
    },
    Notice {
        channel: String,
        data: Value,
    },
    Reply {
        id: u64,
        result: Result<Value, String>,
    },
}

impl Core {
    pub fn view(&self) -> &Arc<HostView> {
        &self.view
    }

    /// A new connection is there; the host speaks first.
    pub fn connected(&mut self, fresh: bool) {
        self.phase = Phase::Greeting { fresh };
    }

    pub fn disconnected(&mut self) {
        self.phase = Phase::Offline;
    }

    pub fn command(&mut self, cmd: HostCommand) -> (u64, ClientMessage) {
        let id = self.next_id();
        (id, ClientMessage::Command { id, cmd: Box::new(cmd) })
    }

    pub fn call(&mut self, channel: String, arg: Option<Value>) -> (u64, ClientMessage) {
        let id = self.next_id();
        (id, ClientMessage::Call { id, channel, arg })
    }

    pub fn receive(&mut self, message: ServerMessage) -> Result<Step, LinkError> {
        match message {
            ServerMessage::Hello { protocol, instance } => {
                let fresh = match self.phase {
                    Phase::Offline => return Ok(Step::Nothing),
                    Phase::Greeting { fresh } => fresh,
                    // The app's own host says it again when its sessions' process started again: a new one, as far as
                    // the numbers go. An answer still on its way was the old one's.
                    Phase::CatchingUp { .. } | Phase::Live => true,
                };
                if protocol != PROTOCOL {
                    return Err(LinkError::WrongProtocol { host: protocol });
                }
                // The numbers of a host that started again say nothing about this one's: ask for everything.
                let same = !fresh && instance == self.instance;
                self.instance = instance;
                let id = self.next_id();
                self.phase = Phase::CatchingUp { id, early: Vec::new() };
                Ok(Step::Send(ClientMessage::Subscribe {
                    id,
                    since: if same { self.view.seq } else { 0 },
                }))
            }
            ServerMessage::Event(ev) => Ok(match &mut self.phase {
                Phase::CatchingUp { early, .. } => {
                    early.push(ev);
                    Step::Nothing
                }
                Phase::Live if ev.seq() > self.view.seq => {
                    Arc::make_mut(&mut self.view).apply(ev);
                    Step::ViewChanged
                }
                _ => Step::Nothing,
            }),
            ServerMessage::Reply { id, result } => match &mut self.phase {
                Phase::CatchingUp { id: subscribe, early } if *subscribe == id => {
                    let early = std::mem::take(early);
                    let caught =
                        Caught::deserialize(result.map_err(LinkError::NotCaughtUp)?).map_err(|e| LinkError::Unreadable(e.to_string()))?;
                    let events = match caught {
                        Caught::Snapshot(view) => {
                            self.view = Arc::new(HostView { loaded: true, ..view });
                            early
                        }
                        Caught::Events(mut missed) => {
                            missed.extend(early);
                            missed
                        }
                    };
                    let view = Arc::make_mut(&mut self.view);
                    for ev in events {
                        view.apply(ev);
                    }
                    self.phase = Phase::Live;
                    Ok(Step::CaughtUp)
                }
                _ => Ok(Step::Reply { id, result }),
            },
            ServerMessage::Ask { id, what, arg } => Ok(Step::Ask { id, what, arg }),
            ServerMessage::Notice { channel, data } => Ok(Step::Notice { channel, data }),
            ServerMessage::Other => Ok(Step::Nothing),
        }
    }

    fn next_id(&mut self) -> u64 {
        self.last_id += 1;
        self.last_id
    }
}
