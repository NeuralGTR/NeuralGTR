//! The window's connection to the app's own host.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};

use everglass::Proxy;
use ngtr_client::{Client, FromHost, Question};
use ngtr_keychain::Keychain;
use ngtr_protocol::{Answer, Ask, Secret};
use serde_json::Value;
use tokio::runtime::Handle;
use tokio::sync::mpsc::UnboundedReceiver;

use crate::desk::{Connect, Msg, Out, Tag};

type Open = Arc<Mutex<HashMap<u64, Question>>>;

/// `keychain`: none keeps no secrets, as on a computer without one.
pub fn connect(client: Client, from_host: UnboundedReceiver<FromHost>, keychain: Option<Keychain>, on: Handle) -> Connect {
    Box::new(move |to| {
        let mut views = client.watch_view();
        let mut states = client.watch_state();
        let (app, now) = (to.clone(), client.clone());
        on.spawn(async move {
            // In this order, so the window never thinks it is live with an old view.
            loop {
                if !(app.send(Msg::View(now.view())) && app.send(Msg::State(now.state()))) {
                    return;
                }
                let gone = tokio::select! {
                    changed = views.changed() => changed.is_err(),
                    changed = states.changed() => changed.is_err(),
                };
                if gone {
                    return;
                }
                views.mark_unchanged();
                states.mark_unchanged();
            }
        });
        let open = Open::default();
        on.spawn(questions(from_host, open.clone(), to.clone(), keychain.map(Arc::new)));
        Box::new(move |out| match out {
            Out::Command(cmd) => {
                let (reply, to) = (client.command::<Value>(cmd), to.clone());
                on.spawn(async move { to.send(Msg::Reply(Tag::Command, reply.await.map_err(|e| e.to_string()))) });
            }
            Out::Call(tag, channel, arg) => {
                let (reply, to) = (client.call::<Value>(channel, arg), to.clone());
                on.spawn(async move { to.send(Msg::Reply(tag, reply.await.map_err(|e| e.to_string()))) });
            }
            Out::Answer(id, answer) => {
                if let Some(q) = take(&open, id) {
                    q.answer(answer);
                }
            }
            Out::Refuse(id, why) => {
                if let Some(q) = take(&open, id) {
                    q.refuse(why);
                }
            }
            Out::Retry => client.retry(),
        })
    })
}

fn take(open: &Open, id: u64) -> Option<Question> {
    open.lock().unwrap_or_else(PoisonError::into_inner).remove(&id)
}

/// Answers the keychain's questions here, and gives the window the others.
async fn questions(mut from_host: UnboundedReceiver<FromHost>, open: Open, to: Proxy<Msg>, keychain: Option<Arc<Keychain>>) {
    let mut last = 0;
    while let Some(message) = from_host.recv().await {
        let FromHost::Question(q) = message else { continue };
        match &q.ask {
            Ask::KeychainAvailable {} | Ask::Seal { .. } | Ask::Unseal { .. } => {
                let keychain = keychain.clone();
                // It may wait for the user to unlock the keychain.
                tokio::task::spawn_blocking(move || match sealed(&q.ask, keychain.as_deref()) {
                    Ok(answer) => q.answer(answer),
                    Err(why) => q.refuse(&why),
                });
            }
            Ask::ResolveProxy { .. } => q.answer(Answer::Proxy {
                proxy: "DIRECT".to_owned(),
            }),
            ask => {
                last += 1;
                let ask = ask.clone();
                open.lock().unwrap_or_else(PoisonError::into_inner).insert(last, q);
                if !to.send(Msg::Asked(last, ask)) {
                    return;
                }
            }
        }
    }
}

fn sealed(ask: &Ask, keychain: Option<&Keychain>) -> Result<Answer, String> {
    let there = keychain.ok_or("This app was started without a keychain.");
    Ok(match ask {
        Ask::Seal { text } => Answer::Sealed {
            sealed: there?.seal(&text.0).map_err(|e| e.to_string())?,
        },
        Ask::Unseal { sealed } => Answer::Text {
            text: Secret(there?.open(sealed).map_err(|e| e.to_string())?),
        },
        _ => Answer::Available {
            available: keychain.is_some_and(Keychain::available),
        },
    })
}
