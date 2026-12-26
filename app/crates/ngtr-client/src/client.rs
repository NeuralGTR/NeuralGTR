use std::future::Future;
use std::marker::PhantomData;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll, ready};

use ngtr_protocol::{Approval, Attachment, HostCommand, HostView, Project, RewindRestore, RunContext, Session, SessionSettings};
use serde::de::DeserializeOwned;
use serde_json::Value;
use tokio::runtime::Handle;
use tokio::sync::{mpsc, oneshot, watch};

use crate::driver::{Outgoing, Request, drive};
use crate::{CommandError, Connector, FromHost, Retry, State};

/// The connection to one host. Clones share it; it closes when the last one is dropped, or with [`Client::close`].
#[derive(Clone)]
pub struct Client {
    requests: mpsc::UnboundedSender<Request>,
    view: watch::Receiver<Arc<HostView>>,
    state: watch::Receiver<State>,
}

impl Client {
    /// Starts connecting, as a task on `runtime`.
    pub fn start(connector: impl Connector, retry: Retry, runtime: &Handle) -> Client {
        Client::run(connector, retry, None, runtime)
    }

    /// The same, for a host this app started itself: also what it asks the app and tells its windows. Never for a host
    /// reached over a network, which must not open dialogs here or have the keychain opened. A question it asks of
    /// [`Client::start`]'s client is refused.
    pub fn start_own(connector: impl Connector, retry: Retry, runtime: &Handle) -> (Client, mpsc::UnboundedReceiver<FromHost>) {
        let (own, from_host) = mpsc::unbounded_channel();
        (Client::run(connector, retry, Some(own), runtime), from_host)
    }

    fn run(connector: impl Connector, retry: Retry, own: Option<mpsc::UnboundedSender<FromHost>>, runtime: &Handle) -> Client {
        let (requests, asked) = mpsc::unbounded_channel();
        let (view_out, view) = watch::channel(Arc::default());
        let (state_out, state) = watch::channel(State::Connecting { attempt: 0 });
        runtime.spawn(drive(connector, retry, asked, own, view_out, state_out));
        Client { requests, view, state }
    }

    /// The host's sessions and running turns now.
    pub fn view(&self) -> Arc<HostView> {
        self.view.borrow().clone()
    }

    pub fn state(&self) -> State {
        self.state.borrow().clone()
    }

    /// Tells of each change to the view. Changes that come faster than they are looked at are seen as one.
    pub fn watch_view(&self) -> watch::Receiver<Arc<HostView>> {
        self.view.clone()
    }

    pub fn watch_state(&self) -> watch::Receiver<State> {
        self.state.clone()
    }

    /// Tries again now, without waiting, also after a failure.
    pub fn retry(&self) {
        let _ = self.requests.send(Request::Retry);
    }

    /// Closes the connection. The future resolves when it is gone, and with it a host process started for it.
    pub fn close(&self) -> impl Future<Output = ()> + Send + 'static {
        let (done, gone) = oneshot::channel();
        let _ = self.requests.send(Request::Close(done));
        async move {
            let _ = gone.await;
        }
    }

    /// Sends a command, whether or not the reply is waited for.
    pub fn command<T: DeserializeOwned>(&self, cmd: HostCommand) -> Reply<T> {
        self.request(Outgoing::Command(cmd))
    }

    /// A call to the desktop app's own functions, where the host serves them (the app's own host, `ngtr serve`; experimental).
    pub fn call<T: DeserializeOwned>(&self, channel: &str, arg: Option<Value>) -> Reply<T> {
        self.request(Outgoing::Call {
            channel: channel.to_owned(),
            arg,
        })
    }

    fn request<T>(&self, what: Outgoing) -> Reply<T> {
        let (reply, answer) = oneshot::channel();
        // A driver that is gone drops the sender: the reply says "not connected".
        let _ = self.requests.send(Request::Send {
            what: Box::new(what),
            reply,
        });
        Reply {
            answer,
            value: PhantomData,
        }
    }
}

/// The commands an interface sends most, with the type of each one's answer (`HostResults` in protocol.ts).
impl Client {
    pub fn create_session(&self, session: Session) -> Reply<()> {
        self.command(HostCommand::Create {
            session: Arc::new(session),
        })
    }

    pub fn delete_session(&self, id: &str) -> Reply<()> {
        self.command(HostCommand::Delete { id: id.into() })
    }

    pub fn set_session(&self, id: &str, set: SessionSettings) -> Reply<()> {
        self.command(HostCommand::Set { id: id.into(), set })
    }

    /// Answered when the turn ends.
    pub fn send(&self, id: &str, text: String, ctx: RunContext, attachments: Vec<Attachment>) -> Reply<()> {
        self.command(HostCommand::Send {
            id: id.into(),
            text,
            ctx: Box::new(ctx),
            attachments,
            command: None,
            goal: false,
            run: None,
        })
    }

    /// Adds a message to the running turn, or with `queue` keeps it for when the turn ends. False when nothing runs.
    pub fn steer(&self, id: &str, text: String, queue: bool) -> Reply<bool> {
        self.command(HostCommand::Steer {
            id: id.into(),
            text,
            queue,
        })
    }

    pub fn stop(&self, id: &str) -> Reply<()> {
        self.command(HostCommand::Stop { id: id.into() })
    }

    /// Answers the question the session waits with (`Pending::ask`).
    pub fn answer(&self, id: &str, ask: Option<String>, approval: Approval) -> Reply<()> {
        self.command(HostCommand::Answer {
            id: id.into(),
            ask,
            approval,
            whole: None,
        })
    }

    /// Answered when the turn that carries the plan out ends.
    pub fn approve_plan(&self, id: &str, ctx: RunContext) -> Reply<()> {
        self.command(HostCommand::ApprovePlan {
            id: id.into(),
            ctx: Box::new(ctx),
        })
    }

    /// Gives the text of the message rewound to, for the composer.
    pub fn rewind(&self, id: &str, item_id: String, project: Project, restore: Option<RewindRestore>) -> Reply<String> {
        self.command(HostCommand::Rewind {
            id: id.into(),
            item_id,
            project,
            restore,
        })
    }

    /// False when the conversation came back but the files couldn't.
    pub fn redo(&self, id: &str, project: Project) -> Reply<bool> {
        self.command(HostCommand::Redo { id: id.into(), project })
    }

    /// False when there is no earlier work to fold yet.
    pub fn compact(&self, id: &str, ctx: RunContext) -> Reply<bool> {
        self.command(HostCommand::Compact {
            id: id.into(),
            ctx: Box::new(ctx),
        })
    }
}

/// The host's answer to come. The command is on its way already: dropping this only means not hearing the answer. The
/// view has everything the command changed before the answer is here.
#[must_use = "a failed command says so only here"]
pub struct Reply<T> {
    answer: oneshot::Receiver<Result<Value, CommandError>>,
    value: PhantomData<fn() -> T>,
}

impl<T: DeserializeOwned> Future for Reply<T> {
    type Output = Result<T, CommandError>;

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        let answer = ready!(Pin::new(&mut self.answer).poll(cx));
        Poll::Ready(
            answer
                .unwrap_or(Err(CommandError::NotConnected))
                .and_then(|v| T::deserialize(v).map_err(|e| CommandError::Unreadable(e.to_string()))),
        )
    }
}
