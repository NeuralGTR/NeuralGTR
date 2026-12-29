//! The task that keeps a client connected: it opens links, moves messages between them and the [`Core`], and turns what
//! happens into the state machine's events.

use std::collections::HashMap;
use std::future::pending;
use std::pin::pin;
use std::sync::Arc;
use std::time::Duration;

use ngtr_protocol::{Ask, ClientMessage, HostCommand, HostView, MAX_MESSAGE, Unreadable, parse_message};
use serde_json::Value;
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time::{Instant, sleep, timeout_at};

use crate::own::refusal;
use crate::{CommandError, Connector, Core, Event, FromHost, Link, LinkError, Question, Retry, State, Step, transition};

/// A host says hello as soon as it runs. Long enough for a cold start of a slow computer.
const HELLO: Duration = Duration::from_secs(30);

type Answer = oneshot::Sender<Result<Value, CommandError>>;

pub(crate) enum Outgoing {
    Command(HostCommand),
    Call { channel: String, arg: Option<Value> },
}

pub(crate) enum Request {
    Send { what: Box<Outgoing>, reply: Answer },
    Retry,
    Close(oneshot::Sender<()>),
}

pub(crate) async fn drive(
    mut connector: impl Connector,
    retry: Retry,
    mut requests: mpsc::UnboundedReceiver<Request>,
    own: Option<mpsc::UnboundedSender<FromHost>>,
    view: watch::Sender<Arc<HostView>>,
    states: watch::Sender<State>,
) {
    let mut core = Core::default();
    let mut closing = None;
    loop {
        let now = states.borrow().clone();
        let event = match &now {
            State::Closed => break,
            State::Connecting { .. } | State::Live { .. } => {
                let mut attempt = Attempt {
                    core: &mut core,
                    waiting: HashMap::new(),
                    own: own.as_ref(),
                    view: &view,
                    states: &states,
                    retry: &retry,
                    live_since: None,
                };
                let end = attempt.run(&mut connector, &mut requests).await;
                let live_for = attempt.live_since.map(|t| t.elapsed());
                // Sent, and never answered now.
                for (_, reply) in attempt.waiting.drain() {
                    let _ = reply.send(Err(CommandError::Lost));
                }
                core.disconnected();
                match end {
                    End::Lost(error) => Event::Ended { error, live_for },
                    End::Closed(done) => {
                        closing = done;
                        Event::Close
                    }
                }
            }
            State::Lost { wait, .. } => idle(&mut requests, Some(*wait), &mut closing).await,
            State::Failed { .. } => idle(&mut requests, None, &mut closing).await,
        };
        let next = transition(states.borrow().clone(), event, &retry);
        states.send_replace(next);
    }
    if let Some(done) = closing {
        let _ = done.send(());
    }
}

/// Between attempts: until the wait is over or the user decides.
async fn idle(requests: &mut mpsc::UnboundedReceiver<Request>, wait: Option<Duration>, closing: &mut Option<oneshot::Sender<()>>) -> Event {
    let mut over = pin!(async {
        match wait {
            Some(wait) => sleep(wait).await,
            None => pending().await,
        }
    });
    loop {
        tokio::select! {
            () = &mut over => return Event::WaitOver,
            request = requests.recv() => match request {
                Some(Request::Send { reply, .. }) => refuse(reply),
                Some(Request::Retry) => return Event::Retry,
                Some(Request::Close(done)) => {
                    *closing = Some(done);
                    return Event::Close;
                }
                None => return Event::Close,
            },
        }
    }
}

fn refuse(reply: Answer) {
    let _ = reply.send(Err(CommandError::NotConnected));
}

enum End {
    Lost(LinkError),
    /// The client closed it, and may wait for it to be gone.
    Closed(Option<oneshot::Sender<()>>),
}

struct Attempt<'a> {
    core: &'a mut Core,
    waiting: HashMap<u64, Answer>,
    own: Option<&'a mpsc::UnboundedSender<FromHost>>,
    view: &'a watch::Sender<Arc<HostView>>,
    states: &'a watch::Sender<State>,
    retry: &'a Retry,
    live_since: Option<Instant>,
}

impl Attempt<'_> {
    async fn run(&mut self, connector: &mut impl Connector, requests: &mut mpsc::UnboundedReceiver<Request>) -> End {
        let mut link = {
            let mut connecting = pin!(connector.connect());
            loop {
                tokio::select! {
                    link = &mut connecting => match link {
                        Ok(link) => break link,
                        Err(error) => return End::Lost(error),
                    },
                    request = requests.recv() => match request {
                        Some(Request::Send { reply, .. }) => refuse(reply),
                        Some(Request::Retry) => {}
                        Some(Request::Close(done)) => return End::Closed(Some(done)),
                        None => return End::Closed(None),
                    },
                }
            }
        };
        self.core.connected(link.fresh);
        let end = self.talk(&mut link, requests).await;
        // Closing: the other side may still be writing, and a full pipe would keep it from ending.
        let Link {
            outgoing,
            mut incoming,
            ended,
            ..
        } = link;
        drop(outgoing);
        while incoming.recv().await.is_some() {}
        let why = ended.await.unwrap_or(LinkError::Dropped);
        end.unwrap_or(End::Lost(why))
    }

    /// Moves messages until the connection ends (`None`: the link says why) or is to be closed.
    async fn talk(&mut self, link: &mut Link, requests: &mut mpsc::UnboundedReceiver<Request>) -> Option<End> {
        let hello_by = Instant::now() + HELLO;
        let mut greeted = false;
        loop {
            let message = tokio::select! {
                // Until the hello, a host that says nothing is given up on.
                message = async {
                    if greeted { Ok(link.incoming.recv().await) } else { timeout_at(hello_by, link.incoming.recv()).await }
                } => message,
                request = requests.recv() => {
                    match request {
                        Some(Request::Send { what, reply }) => self.send(*what, reply, link),
                        Some(Request::Retry) => {}
                        Some(Request::Close(done)) => return Some(End::Closed(Some(done))),
                        None => return Some(End::Closed(None)),
                    }
                    continue;
                }
            };
            let Ok(message) = message else {
                return Some(End::Lost(LinkError::Silent));
            };
            let mut next = Some(message?);
            // What is here already goes in as one change: a reply's words come many times a second.
            let mut changed = false;
            while let Some(text) = next {
                match self.receive(&text, link, &mut changed) {
                    Ok(said_hello) => greeted |= said_hello,
                    Err(error) => return Some(End::Lost(error)),
                }
                next = link.incoming.try_recv().ok();
            }
            if changed {
                self.publish();
            }
        }
    }

    /// True once the host said hello.
    fn receive(&mut self, text: &str, link: &Link, changed: &mut bool) -> Result<bool, LinkError> {
        let message = match parse_message(text) {
            Ok(message) => message,
            // Something the runtime printed (a warning) between the messages.
            Err(Unreadable::NotJson) => return Ok(false),
            Err(Unreadable::Shape(why)) => return Err(LinkError::Unreadable(why)),
        };
        match self.core.receive(message)? {
            Step::Nothing => return Ok(false),
            // A link that ended meanwhile says so itself.
            Step::Send(message) => drop(link.outgoing.send(json(&message))),
            Step::ViewChanged => *changed = true,
            Step::CaughtUp => {
                self.publish();
                *changed = false;
                self.live_since.get_or_insert_with(Instant::now);
                self.states.send_modify(|s| *s = transition(s.clone(), Event::CaughtUp, self.retry));
            }
            Step::Ask { id, what, arg } => {
                // Dropped by an app that stopped listening, it refuses itself.
                match self.own.and_then(|own| Some((own, Ask::read(&what, arg)?))) {
                    Some((own, ask)) => drop(own.send(FromHost::Question(Question::new(id, ask, &link.outgoing)))),
                    None => drop(link.outgoing.send(json(&refusal(id, "This version of the app can't do that.")))),
                }
            }
            Step::Notice { channel, data } => {
                if let Some(own) = self.own {
                    let _ = own.send(FromHost::Notice { channel, data });
                }
            }
            Step::Reply { id, result } => {
                if std::mem::take(changed) {
                    self.publish();
                }
                if let Some(reply) = self.waiting.remove(&id) {
                    let _ = reply.send(result.map_err(CommandError::Refused));
                }
            }
        }
        Ok(true)
    }

    fn send(&mut self, what: Outgoing, reply: Answer, link: &Link) {
        if self.live_since.is_none() {
            return refuse(reply);
        }
        let (id, message) = match what {
            Outgoing::Command(cmd) => self.core.command(cmd),
            Outgoing::Call { channel, arg } => self.core.call(channel, arg),
        };
        let text = json(&message);
        if text.len() > MAX_MESSAGE {
            let _ = reply.send(Err(CommandError::TooLarge));
        } else if link.outgoing.send(text).is_err() {
            refuse(reply);
        } else {
            self.waiting.insert(id, reply);
        }
    }

    fn publish(&self) {
        self.view.send_replace(self.core.view().clone());
    }
}

pub(crate) fn json(message: &ClientMessage) -> String {
    serde_json::to_string(message).expect("a message is plain data with text keys")
}
