//! The running client: against a stand-in host in this process, and over a real WebSocket.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use ngtr_client::{Client, CommandError, Connector, Event, FromHost, Link, LinkError, Retry, ServeConnector, State, transition};
use ngtr_protocol::{Answer, Approval, Ask, SessionSettings};
use serde_json::{Value, json};
use tokio::net::TcpListener;
use tokio::runtime::Handle;
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::{Message, http::StatusCode};

const QUICK: Retry = Retry {
    first: Duration::from_millis(10),
    longest: Duration::from_millis(40),
    limit: Some(2),
    steady: Duration::from_secs(60),
};
const HELLO: &str = r#"{"t":"hello","protocol":"agent-protocol/v1"}"#;

/// The host's end of one connection.
struct Host {
    from_client: mpsc::UnboundedReceiver<String>,
    to_client: mpsc::Sender<String>,
    end: oneshot::Sender<LinkError>,
}

impl Host {
    async fn say(&self, message: Value) {
        self.to_client.send(message.to_string()).await.unwrap();
    }

    async fn hear(&mut self) -> Value {
        serde_json::from_str(&self.from_client.recv().await.expect("the client closed")).unwrap()
    }

    /// Hello, the subscribe, an empty snapshot; gives the `since` the client asked for.
    async fn welcome(&mut self) -> u64 {
        self.to_client.send(HELLO.to_owned()).await.unwrap();
        let ask = self.hear().await;
        self.say(json!({"t": "reply", "id": ask["id"], "ok": true, "value": {"snapshot": {"loaded": true, "seq": 1, "running": {}, "automations": [], "sessions": {"a": session("first")}}}})).await;
        ask["since"].as_u64().unwrap()
    }

    fn die(self, why: LinkError) {
        drop(self.to_client);
        let _ = self.end.send(why);
    }
}

fn session(title: &str) -> Value {
    json!({"id": "a", "projectId": "p", "title": title, "createdAt": 0, "updatedAt": 0, "items": [], "todos": [], "mode": "ask"})
}

/// Gives each connection to the test, or the errors it was told to.
struct Doors {
    errors: Vec<LinkError>,
    hosts: mpsc::UnboundedSender<Host>,
}

impl Connector for Doors {
    async fn connect(&mut self) -> Result<Link, LinkError> {
        if let Some(error) = self.errors.pop() {
            return Err(error);
        }
        let (link, from_client, to_client, end) = Link::new(false);
        let _ = self.hosts.send(Host {
            from_client,
            to_client,
            end,
        });
        Ok(link)
    }
}

fn start(errors: Vec<LinkError>) -> (Client, mpsc::UnboundedReceiver<Host>) {
    let (hosts, doors) = mpsc::unbounded_channel();
    (Client::start(Doors { errors, hosts }, QUICK, &Handle::current()), doors)
}

async fn until(client: &Client, wanted: impl Fn(&State) -> bool) -> State {
    let mut states = client.watch_state();
    let state = tokio::time::timeout(Duration::from_secs(10), states.wait_for(|s| wanted(s))).await;
    state.expect("the state never came").unwrap().clone()
}

#[tokio::test]
async fn the_view_has_a_change_before_the_command_that_made_it_is_answered() {
    let (client, mut doors) = start(vec![]);
    assert_eq!(client.stop("a").await, Err(CommandError::NotConnected));
    let mut host = doors.recv().await.unwrap();
    host.welcome().await;
    until(&client, State::is_live).await;

    let renamed = client.set_session(
        "a",
        SessionSettings {
            title: Some("second".to_owned()),
            ..SessionSettings::default()
        },
    );
    let command = host.hear().await;
    assert_eq!(
        command["cmd"],
        json!({"type": "session.set", "id": "a", "set": {"title": "second"}})
    );
    host.to_client
        .send("(node:7) Warning: printed in between".to_owned())
        .await
        .unwrap();
    host.say(json!({"t": "event", "ev": {"type": "session.changed", "seq": 2, "id": "a", "change": {"title": "second"}}}))
        .await;
    host.say(json!({"t": "reply", "id": command["id"], "ok": true, "value": null}))
        .await;
    assert_eq!(renamed.await, Ok(()));
    assert_eq!(client.view().sessions["a"].title, "second");

    let steered = client.steer("a", "x".to_owned(), false);
    let id = host.hear().await["id"].clone();
    host.say(json!({"t": "reply", "id": id, "ok": true, "value": false})).await;
    assert_eq!(steered.await, Ok(false));

    let refused = client.answer("a", None, Approval::Once);
    let id = host.hear().await["id"].clone();
    host.say(json!({"t": "reply", "id": id, "ok": false, "error": "Not here."})).await;
    assert_eq!(refused.await, Err(CommandError::Refused("Not here.".to_owned())));

    // The host would drop it without a word, and the answer would never come.
    assert_eq!(
        client.steer("a", "x".repeat(33 * 1024 * 1024), false).await,
        Err(CommandError::TooLarge)
    );

    // Closing waits until the host's side is gone.
    let closed = client.close();
    assert!(host.from_client.recv().await.is_none());
    host.die(LinkError::Dropped);
    closed.await;
    assert_eq!(client.state(), State::Closed);
    assert_eq!(client.stop("a").await, Err(CommandError::NotConnected));
}

#[tokio::test]
async fn a_lost_connection_keeps_the_view_and_goes_on_from_its_last_event() {
    let (client, mut doors) = start(vec![LinkError::Unreachable("not yet".to_owned())]);
    let mut host = doors.recv().await.unwrap();
    assert_eq!(host.welcome().await, 0);
    until(&client, State::is_live).await;

    let waiting = client.stop("a");
    host.hear().await;
    host.die(LinkError::Dropped);
    assert_eq!(waiting.await, Err(CommandError::Lost));
    assert_eq!(client.view().sessions["a"].title, "first");

    let mut host = doors.recv().await.unwrap();
    assert_eq!(host.welcome().await, 1);
    until(&client, State::is_live).await;
}

#[tokio::test]
async fn gives_up_when_trying_again_cannot_help_until_it_is_asked_to() {
    let gone = LinkError::Unreachable("gone".to_owned());
    // The errors come from the end of the list: three in a row, more than the two tries again allowed.
    let (client, mut doors) = start(vec![gone.clone(), gone.clone(), gone.clone()]);
    assert_eq!(
        until(&client, |s| matches!(s, State::Failed { .. })).await,
        State::Failed { error: gone }
    );
    client.retry();
    let host = doors.recv().await.unwrap();
    host.say(json!({"t": "hello", "protocol": "agent-protocol/v2"})).await;
    // Hearing it, the client closes; the host goes away then.
    let mut from_client = host.from_client;
    assert!(from_client.recv().await.is_none());
    drop(host.to_client);
    let _ = host.end.send(LinkError::Dropped);
    let failed = until(&client, |s| {
        matches!(
            s,
            State::Failed {
                error: LinkError::WrongProtocol { .. }
            }
        )
    })
    .await;
    assert!(failed.error().unwrap().to_string().contains("agent-protocol/v2"));
}

#[tokio::test(start_paused = true)]
async fn a_host_that_never_says_hello_is_not_waited_for() {
    let (client, mut doors) = start(vec![]);
    let host = doors.recv().await.unwrap();
    host.to_client.send("something else entirely".to_owned()).await.unwrap();
    let mut from_client = host.from_client;
    assert!(from_client.recv().await.is_none());
    drop(host.to_client);
    let _ = host.end.send(LinkError::Dropped);
    let lost = tokio::time::timeout(Duration::from_secs(60), async {
        client.watch_state().wait_for(|s| s.error().is_some()).await.unwrap().clone()
    });
    assert_eq!(lost.await.unwrap().error(), Some(&LinkError::Silent));
}

#[test]
fn the_connection_moves_between_states_by_these_rules() {
    let lost = |attempt, ms| State::Lost {
        error: LinkError::Dropped,
        attempt,
        wait: Duration::from_millis(ms),
    };
    let ended = |live_for| Event::Ended {
        error: LinkError::Dropped,
        live_for,
    };
    let failed = || State::Failed { error: LinkError::Dropped };
    let missing = || LinkError::MissingRuntime("/node".into());
    let long = Some(Duration::from_secs(61));
    for (state, event, next) in [
        (State::Connecting { attempt: 0 }, Event::CaughtUp, State::Live { attempt: 0 }),
        (State::Connecting { attempt: 0 }, ended(None), lost(1, 10)),
        (lost(1, 10), Event::WaitOver, State::Connecting { attempt: 1 }),
        (State::Connecting { attempt: 1 }, ended(None), lost(2, 20)),
        (State::Connecting { attempt: 2 }, ended(None), failed()),
        // A crash right after it got there counts on, one much later doesn't.
        (State::Live { attempt: 2 }, ended(Some(Duration::from_secs(1))), failed()),
        (State::Live { attempt: 2 }, ended(long), lost(1, 10)),
        (
            State::Live { attempt: 0 },
            Event::Ended {
                error: missing(),
                live_for: long,
            },
            State::Failed { error: missing() },
        ),
        (lost(2, 20), Event::Retry, State::Connecting { attempt: 0 }),
        (failed(), Event::Retry, State::Connecting { attempt: 0 }),
        (failed(), Event::Close, State::Closed),
        // What doesn't apply changes nothing.
        (failed(), Event::WaitOver, failed()),
        (State::Live { attempt: 1 }, Event::Retry, State::Live { attempt: 1 }),
        (State::Closed, ended(None), State::Closed),
    ] {
        assert_eq!(transition(state.clone(), event.clone(), &QUICK), next, "{state:?} + {event:?}");
    }
    let patient = Retry { limit: None, ..QUICK };
    assert_eq!(
        transition(State::Connecting { attempt: 5000 }, ended(None), &patient),
        lost(5001, 40)
    );
}

/// A WebSocket server that lets in who has the key, as `ngtr serve` does; its answers to the others are given.
async fn serve(refusal: Option<StatusCode>) -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let offered = Arc::new(Mutex::new(Vec::new()));
    let seen = offered.clone();
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let seen = seen.clone();
            #[allow(clippy::result_large_err, reason = "the library's own signature")]
            let check = move |request: &Request, mut response: Response| -> Result<Response, ErrorResponse> {
                let protocols = request.headers()["sec-websocket-protocol"].to_str().unwrap().to_owned();
                seen.lock().unwrap().push(format!("{} {protocols}", request.uri()));
                if let Some(status) = refusal {
                    return Err(Response::builder().status(status).body(None).unwrap());
                }
                response
                    .headers_mut()
                    .insert("sec-websocket-protocol", "neuralgtr-agent-v1".parse().unwrap());
                Ok(response)
            };
            let Ok(mut socket) = tokio_tungstenite::accept_hdr_async(stream, check).await else {
                continue;
            };
            tokio::spawn(async move {
                socket
                    .send(Message::text(r#"{"t":"hello","protocol":"agent-protocol/v1","instance":"one"}"#))
                    .await
                    .unwrap();
                while let Some(Ok(Message::Text(text))) = socket.next().await {
                    let ask: Value = serde_json::from_str(&text).unwrap();
                    let value = if ask["t"] == "subscribe" {
                        json!({"snapshot": {"loaded": true, "seq": 1, "running": {}, "automations": [], "sessions": {"a": session("served")}}})
                    } else {
                        ask["arg"].clone()
                    };
                    socket
                        .send(Message::text(
                            json!({"t": "reply", "id": ask["id"], "ok": true, "value": value}).to_string(),
                        ))
                        .await
                        .unwrap();
                }
            });
        }
    });
    (address, offered)
}

#[tokio::test]
async fn talks_to_ngtr_serve_with_the_key_in_the_subprotocol_and_never_in_the_address() {
    let (address, offered) = serve(None).await;
    let client = Client::start(
        ServeConnector::new(&address, "secret").unwrap(),
        ServeConnector::retry(),
        &Handle::current(),
    );
    until(&client, State::is_live).await;
    assert_eq!(client.view().sessions["a"].title, "served");
    assert_eq!(client.call::<Value>("code:projects", Some(json!([1]))).await, Ok(json!([1])));
    assert_eq!(*offered.lock().unwrap(), ["/api/serve/socket neuralgtr-agent-v1, token.secret"]);
    client.close().await;
}

#[tokio::test]
async fn says_why_ngtr_serve_does_not_let_it_in() {
    for (status, last) in [(401, true), (403, true), (404, true), (503, false)] {
        let (address, _) = serve(Some(StatusCode::from_u16(status).unwrap())).await;
        let client = Client::start(
            ServeConnector::new(&address, "wrong").unwrap(),
            ServeConnector::retry(),
            &Handle::current(),
        );
        let state = until(&client, |s| s.error().is_some()).await;
        assert_eq!(matches!(state, State::Failed { .. }), last, "{status}: {state:?}");
        assert!(!format!("{state:?}").contains("wrong"), "the key is never in an error");
    }
    for address in ["", "127.0.0.1:4790", "ftp://x", "http://", "http://user@host", "file:///x"] {
        assert!(matches!(ServeConnector::new(address, "k"), Err(LinkError::Refused(_))), "{address}");
    }
    assert!(ServeConnector::new("https://code.example.com/", "k").is_ok());
    assert!(ServeConnector::new("http://127.0.0.1:1", "a\nb").is_err());
}

fn start_own() -> (Client, mpsc::UnboundedReceiver<FromHost>, mpsc::UnboundedReceiver<Host>) {
    let (hosts, doors) = mpsc::unbounded_channel();
    let (client, from_host) = Client::start_own(Doors { errors: vec![], hosts }, QUICK, &Handle::current());
    (client, from_host, doors)
}

fn read_clipboard(id: u64) -> Value {
    json!({"t": "ask", "id": id, "what": "clipboard.read", "arg": {}})
}

#[tokio::test]
async fn a_question_is_answered_once_and_refuses_itself_when_dropped() {
    let (_client, mut from_host, mut doors) = start_own();
    let mut host = doors.recv().await.unwrap();
    // Asked while the host still starts: before it said hello, and before the sessions are here.
    host.say(read_clipboard(1)).await;
    let FromHost::Question(question) = from_host.recv().await.unwrap() else {
        panic!("not a question")
    };
    assert_eq!(question.ask, Ask::ReadClipboard {});
    question.answer(Answer::Done);
    assert_eq!(host.hear().await, json!({"t": "answer", "id": 1, "ok": true, "value": null}));

    host.say(read_clipboard(2)).await;
    drop(from_host.recv().await.unwrap());
    assert_eq!(
        host.hear().await,
        json!({"t": "answer", "id": 2, "ok": false, "error": "The app didn't answer."})
    );
    host.say(json!({"t": "ask", "id": 3, "what": "camera.open", "arg": {}})).await;
    let refused = host.hear().await;
    assert_eq!((&refused["id"], &refused["ok"]), (&json!(3), &json!(false)));

    host.say(json!({"t": "notice", "channel": "app:work", "data": {"running": 1}}))
        .await;
    let FromHost::Notice { channel, data } = from_host.recv().await.unwrap() else {
        panic!("not a notice")
    };
    assert_eq!((channel.as_str(), data), ("app:work", json!({"running": 1})));

    // An app that stopped listening.
    drop(from_host);
    host.say(read_clipboard(4)).await;
    assert_eq!(host.hear().await["ok"], json!(false));
}

#[tokio::test]
async fn a_host_that_is_not_the_apps_own_gets_no_answers() {
    let (client, mut doors) = start(vec![]);
    let mut host = doors.recv().await.unwrap();
    host.welcome().await;
    until(&client, State::is_live).await;
    for what in ["dialog.message", "keychain.open", "clipboard.read"] {
        host.say(json!({"t": "ask", "id": 5, "what": what, "arg": {}})).await;
        let said = host.hear().await;
        assert_eq!(
            (&said["t"], &said["ok"], said.get("value")),
            (&json!("answer"), &json!(false), None)
        );
    }
}

#[tokio::test]
async fn an_open_question_does_not_keep_the_host_running() {
    let (client, mut from_host, mut doors) = start_own();
    let mut host = doors.recv().await.unwrap();
    host.welcome().await;
    host.say(read_clipboard(1)).await;
    let open = from_host.recv().await.unwrap();
    let closed = client.close();
    // Its input ends, as a host's stdin does.
    let ended = tokio::time::timeout(Duration::from_secs(5), host.from_client.recv()).await;
    assert_eq!(ended.expect("the connection stayed open"), None);
    host.die(LinkError::Dropped);
    closed.await;
    drop(open);
}

#[tokio::test]
async fn asks_for_everything_when_the_host_says_hello_again() {
    let (client, _from_host, mut doors) = start_own();
    let mut host = doors.recv().await.unwrap();
    assert_eq!(host.welcome().await, 0);
    until(&client, State::is_live).await;
    // The answer to the first one was the old process's; it never comes.
    host.say(serde_json::from_str(HELLO).unwrap()).await;
    assert_eq!(host.hear().await["since"], json!(0));
    assert_eq!(host.welcome().await, 0);
    host.say(json!({"t": "event", "ev": {"type": "session.deleted", "id": "a", "seq": 2}}))
        .await;
    let mut views = client.watch_view();
    let empty = tokio::time::timeout(Duration::from_secs(5), views.wait_for(|v| v.sessions.is_empty() && v.seq == 2)).await;
    assert!(empty.is_ok_and(|v| v.is_ok()), "the new process's events didn't count");
    assert!(client.state().is_live());
}
