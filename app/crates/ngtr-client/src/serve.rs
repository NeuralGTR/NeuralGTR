//! `ngtr serve` over a WebSocket (`web/src/lib/pairing/serve-protocol.ts`, docs/product/remote.md#a-server-ngtr-serve).

use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use ngtr_protocol::MAX_MESSAGE;
use tokio::net::TcpStream;
use tokio::sync::{mpsc, oneshot};
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::{HeaderValue, StatusCode, Uri, header};
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::{Error, Message, handshake::client::Request};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async_with_config};

use crate::{Connector, Link, LinkError, Retry};

const SOCKET: &str = "/api/serve/socket";
const SUBPROTOCOL: &str = "neuralgtr-agent-v1";
const CONNECT: Duration = Duration::from_secs(10);
const CLOSE: Duration = Duration::from_secs(2);
/// `ngtr serve` pings every 30 seconds: after two missed ones the connection is gone, though nothing said so (a computer
/// that slept, a network that changed).
const QUIET: Duration = Duration::from_secs(75);
/// A snapshot has every session with its pictures in one message.
const LARGEST: usize = 32 * MAX_MESSAGE;

/// Connects to an `ngtr serve`.
pub struct ServeConnector {
    request: Request,
}

impl ServeConnector {
    /// `address`: as `ngtr serve` prints it. `key`: from `ngtr serve key`; it gives full access to the served folders. It
    /// travels as a WebSocket subprotocol, never in an address.
    pub fn new(address: &str, key: &str) -> Result<ServeConnector, LinkError> {
        let wrong = || {
            LinkError::Refused(format!(
                "{address} isn't an address of ngtr serve. It looks like http://127.0.0.1:4790."
            ))
        };
        let uri: Uri = address.trim().parse().map_err(|_| wrong())?;
        let scheme = match uri.scheme_str() {
            Some("http") => "ws",
            Some("https") => "wss",
            _ => return Err(wrong()),
        };
        // rustls has no cryptography of its own chosen; an app that chose one already keeps it.
        let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
        let host = uri.authority().filter(|a| !a.as_str().contains('@')).ok_or_else(wrong)?;
        let mut request = format!("{scheme}://{host}{SOCKET}").into_client_request().map_err(|_| wrong())?;
        let mut protocols = HeaderValue::from_str(&format!("{SUBPROTOCOL}, token.{key}")).map_err(|_| unknown_key())?;
        protocols.set_sensitive(true);
        request.headers_mut().insert(header::SEC_WEBSOCKET_PROTOCOL, protocols);
        Ok(ServeConnector { request })
    }

    /// Tried for as long as it takes, as the browser does.
    pub fn retry() -> Retry {
        Retry {
            first: Duration::from_millis(500),
            longest: Duration::from_secs(15),
            limit: None,
            steady: Duration::ZERO,
        }
    }
}

fn unknown_key() -> LinkError {
    LinkError::Refused("ngtr serve doesn't know this key.".to_owned())
}

impl Connector for ServeConnector {
    async fn connect(&mut self) -> Result<Link, LinkError> {
        let config = WebSocketConfig::default()
            .max_message_size(Some(LARGEST))
            .max_frame_size(Some(LARGEST));
        let opened = timeout(CONNECT, connect_async_with_config(self.request.clone(), Some(config), true)).await;
        let (socket, _) = opened
            .map_err(|_| LinkError::Unreachable("no answer in time".to_owned()))?
            .map_err(|e| match e {
                Error::Http(response) => match response.status() {
                    StatusCode::UNAUTHORIZED => unknown_key(),
                    StatusCode::FORBIDDEN => {
                        LinkError::Refused("ngtr serve doesn't answer to this address. Use the one it printed.".to_owned())
                    }
                    status if status.is_server_error() => LinkError::Unreachable(status.to_string()),
                    status => LinkError::Refused(format!("There is no ngtr serve at this address ({status}).")),
                },
                Error::Protocol(e) => LinkError::Refused(format!("There is no ngtr serve at this address ({e}).")),
                e => LinkError::Unreachable(e.to_string()),
            })?;
        let (link, from_client, to_client, end) = Link::new(false);
        tokio::spawn(carry(socket, from_client, to_client, end));
        Ok(link)
    }
}

async fn carry(
    mut socket: WebSocketStream<MaybeTlsStream<TcpStream>>,
    mut from_client: mpsc::UnboundedReceiver<String>,
    to_client: mpsc::Sender<String>,
    end: oneshot::Sender<LinkError>,
) {
    let why = loop {
        tokio::select! {
            message = timeout(QUIET, socket.next()) => match message {
                Err(_) => break LinkError::Silent,
                // Pings are answered by the library.
                Ok(Some(Ok(Message::Text(text)))) => {
                    if to_client.send(text.as_str().to_owned()).await.is_err() {
                        break LinkError::Dropped;
                    }
                }
                Ok(Some(Ok(Message::Close(_)) | Err(_)) | None) => break LinkError::Dropped,
                Ok(Some(Ok(_))) => {}
            },
            text = from_client.recv() => match text {
                Some(text) => {
                    if socket.send(Message::text(text)).await.is_err() {
                        break LinkError::Dropped;
                    }
                }
                None => {
                    let _ = timeout(CLOSE, socket.close(None)).await;
                    break LinkError::Dropped;
                }
            },
        }
    };
    drop(to_client);
    let _ = end.send(why);
}
