use std::future::Future;

use tokio::sync::{mpsc, oneshot};

use crate::LinkError;

/// One connection to a host, as text messages both ways.
pub struct Link {
    /// Dropped to close the connection.
    pub outgoing: mpsc::UnboundedSender<String>,
    /// Ends when the connection does.
    pub incoming: mpsc::Receiver<String>,
    /// Why it ended. Sent last, when nothing of it is left (a host process is gone).
    pub ended: oneshot::Receiver<LinkError>,
    /// The host behind it is a new one, whose events are numbered from the start again.
    pub fresh: bool,
}

/// Messages from the host that wait to be read; more make the host's side wait.
pub(crate) const INCOMING: usize = 256;

impl Link {
    /// A link and its other ends, for the task that moves the messages.
    pub fn new(
        fresh: bool,
    ) -> (
        Link,
        mpsc::UnboundedReceiver<String>,
        mpsc::Sender<String>,
        oneshot::Sender<LinkError>,
    ) {
        let (outgoing, from_client) = mpsc::unbounded_channel();
        let (to_client, incoming) = mpsc::channel(INCOMING);
        let (end, ended) = oneshot::channel();
        (
            Link {
                outgoing,
                incoming,
                ended,
                fresh,
            },
            from_client,
            to_client,
            end,
        )
    }
}

/// A way to reach a host. Called again for each new attempt.
pub trait Connector: Send + 'static {
    fn connect(&mut self) -> impl Future<Output = Result<Link, LinkError>> + Send;
}
