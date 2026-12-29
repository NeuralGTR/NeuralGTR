//! Answers what the host asks of the computer and no window is needed for (`ngtr-system`), before the window sees it.

use std::path::Path;

use ngtr_client::{Client, FromHost, Question, State};
use ngtr_package::NAME;
use ngtr_protocol::{Answer, Ask, Awake as Kept, Secret};
use ngtr_system::{Awake, Level, beep, copied, open, proxy, reveal};
use tokio::runtime::Handle;
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};

/// What the host says, without the questions answered here.
pub fn answering(client: &Client, mut from_host: UnboundedReceiver<FromHost>, on: &Handle) -> UnboundedReceiver<FromHost> {
    let (to_window, rest) = unbounded_channel();
    let mut states = client.watch_state();
    on.spawn(async move {
        let mut awake = Awake::new(NAME);
        loop {
            let message = tokio::select! {
                biased;
                Ok(()) = states.changed() => {
                    // It can't say any more that it is done.
                    if matches!(*states.borrow_and_update(), State::Lost { .. } | State::Failed { .. } | State::Closed) {
                        awake.stop_all();
                    }
                    continue;
                }
                message = from_host.recv() => message,
            };
            let unanswered = match message {
                Some(FromHost::Question(q)) => answer(q, &mut awake).map(FromHost::Question),
                Some(notice) => Some(notice),
                None => return,
            };
            if unanswered.is_some_and(|m| to_window.send(m).is_err()) {
                return;
            }
        }
    });
    rest
}

/// Gives back what isn't answered here.
fn answer(q: Question, awake: &mut Awake) -> Option<Question> {
    match &q.ask {
        Ask::KeepAwake { id, what } => {
            let level = match what {
                Kept::System => Level::System,
                Kept::Screen => Level::Screen,
            };
            awake.start(*id, level);
            q.answer(Answer::Done);
        }
        Ask::LetSleep { id } => {
            awake.stop(*id);
            q.answer(Answer::Done);
        }
        Ask::OpenPath { .. } | Ask::Reveal { .. } | Ask::Beep {} | Ask::ResolveProxy { .. } | Ask::ReadClipboard {} => {
            // Each waits for a program or the desktop.
            tokio::task::spawn_blocking(move || {
                let done = match &q.ask {
                    Ask::OpenPath { path } => open(Path::new(path)),
                    Ask::Reveal { path } => reveal(Path::new(path)),
                    Ask::ResolveProxy { url } => {
                        let proxy = proxy(url);
                        return q.answer(Answer::Proxy { proxy });
                    }
                    Ask::ReadClipboard {} => match copied() {
                        Ok(text) => return q.answer(Answer::Text { text: Secret(text) }),
                        Err(why) => Err(why),
                    },
                    _ => {
                        beep();
                        Ok(())
                    }
                };
                match done {
                    Ok(()) => q.answer(Answer::Done),
                    Err(why) => q.refuse(&why),
                }
            });
        }
        _ => return Some(q),
    }
    None
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use ngtr_client::{Connector, Link, LinkError, Retry};
    use serde_json::{Value, json};
    use tokio::sync::{mpsc, oneshot};

    use super::*;

    type Ends = (mpsc::UnboundedReceiver<String>, mpsc::Sender<String>, oneshot::Sender<LinkError>);

    /// Gives the host's ends of the one connection to the test.
    struct Door(mpsc::UnboundedSender<Ends>);

    impl Connector for Door {
        async fn connect(&mut self) -> Result<Link, LinkError> {
            let (link, from_app, to_app, end) = Link::new(false);
            let _ = self.0.send((from_app, to_app, end));
            Ok(link)
        }
    }

    #[tokio::test]
    async fn what_needs_no_window_never_reaches_it() {
        let retry = Retry {
            first: Duration::from_millis(10),
            longest: Duration::from_millis(10),
            limit: Some(1),
            steady: Duration::from_secs(60),
        };
        let (door, mut opened) = mpsc::unbounded_channel();
        let (client, from_host) = Client::start_own(Door(door), retry, &Handle::current());
        let mut to_window = answering(&client, from_host, &Handle::current());
        let (mut from_app, to_app, _end) = opened.recv().await.unwrap();

        let gone = std::env::temp_dir().join("ngtr-native-not-there");
        let asks = [
            ("awake.start", json!({"id": 1, "what": "system"}), true),
            ("awake.stop", json!({"id": 1}), true),
            ("open.path", json!({"path": "notes.txt"}), false),
            ("open.path", json!({"path": gone}), false),
            ("open.reveal", json!({"path": "-R"}), false),
        ];
        for (id, (what, arg, ok)) in (1..).zip(asks) {
            to_app
                .send(json!({"t": "ask", "id": id, "what": what, "arg": arg}).to_string())
                .await
                .unwrap();
            let said: Value = serde_json::from_str(&from_app.recv().await.unwrap()).unwrap();
            assert_eq!((&said["id"], &said["ok"]), (&json!(id), &json!(ok)), "{what} {arg}");
        }

        // The rest is the window's.
        let ask = json!({"t": "ask", "id": 9, "what": "window.show", "arg": {"session": null}});
        to_app.send(ask.to_string()).await.unwrap();
        let FromHost::Question(q) = to_window.recv().await.unwrap() else {
            panic!("not a question")
        };
        assert_eq!(q.ask, Ask::ShowWindow { session: None });
    }
}
