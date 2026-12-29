//! The window's connection to the app's own host.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, PoisonError};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::Proxy;
use ngtr_client::{Client, FromHost, Question};
use ngtr_keychain::Keychain;
use ngtr_protocol::{Answer, Ask, Bytes, Secret};
use serde_json::{Value, json};
use tokio::runtime::Handle;
use tokio::sync::mpsc::UnboundedReceiver;

use crate::attach::Handed;
use crate::desk::{Connect, Msg, Out, Tag, Unlocking};
use crate::engine_pages::{Engines, ToHost, ToWindow};

type Open = Arc<Mutex<HashMap<u64, Question>>>;

/// `keychain`: none keeps no secrets, as on a computer without one. `engines`: none leaves the browser to the system's web view.
pub fn connect(
    client: Client,
    from_host: UnboundedReceiver<FromHost>,
    keychain: Option<Keychain>,
    engines: Option<Engines>,
    on: Handle,
) -> Connect {
    let keychain = keychain.map(Arc::new);
    if let Some(engines) = &engines {
        engines.sealed_with(keychain.clone());
    }
    Box::new(move |to| {
        let fetches = engines.clone();
        let mut views = client.watch_view();
        let mut states = client.watch_state();
        let (app, now, its) = (to.clone(), client.clone(), engines.clone());
        let window = to_window(&to);
        // Before it is live, as the host is told then whether Python can run.
        let said = to_host(&client, on.clone());
        if let Some(own) = engines.as_ref().and_then(|e| e.own_pages(&said, &window)) {
            to.send(Msg::OwnPages(own));
        }
        on.spawn(async move {
            // In this order, so the window never thinks it is live with an old view.
            loop {
                if !(app.send(Msg::View(now.view())) && app.send(Msg::State(now.state()))) {
                    return;
                }
                if let Some(engines) = its.as_ref().filter(|_| !now.state().is_live()) {
                    engines.stop(&window);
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
        on.spawn(questions(
            from_host,
            open.clone(),
            to.clone(),
            keychain,
            to_engines(engines, said, &to),
        ));
        let (orders, answers, runs) = (client.clone(), to.clone(), on.clone());
        let order = move |tag, cmd| {
            let (reply, to) = (orders.command::<Value>(cmd), answers.clone());
            runs.spawn(async move { to.send(Msg::Reply(tag, reply.await.map_err(|e| e.to_string()))) });
        };
        Box::new(move |out| match out {
            Out::Command(cmd) => order(Tag::Command, cmd),
            Out::Order(tag, cmd) => order(tag, cmd),
            Out::Call(tag, channel, arg) => {
                let (reply, to) = (client.call::<Value>(channel, arg), to.clone());
                on.spawn(async move { to.send(Msg::Reply(tag, reply.await.map_err(|e| e.to_string()))) });
            }
            Out::Offer(tag, o) => {
                let arg = json!({ "session": o.session, "callId": o.call, "name": o.name, "value": o.value });
                let (reply, to) = (client.call::<Value>("code:secret-offer", Some(arg)), to.clone());
                on.spawn(async move { to.send(Msg::Reply(tag, reply.await.map_err(|e| e.to_string()))) });
            }
            Out::Read {
                files,
                images,
                videos,
                taken,
                to: tag,
            } => {
                let (client, to) = (client.clone(), to.clone());
                on.spawn(async move {
                    let files = tokio::task::spawn_blocking(move || files.into_iter().map(handed).collect::<Vec<Value>>()).await;
                    // A chat takes a folder's files; Code has the project.
                    let folders = matches!(tag, Tag::Chat(_));
                    let mut arg = json!({ "files": files.unwrap_or_default(), "images": images, "taken": taken, "folders": folders, "keep": folders });
                    if folders {
                        arg["videos"] = json!(videos);
                    }
                    let read = client.call::<Value>("app:read-files", Some(arg)).await;
                    to.send(Msg::Reply(tag, read.map_err(|e| e.to_string())))
                });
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
            Out::Engine(what) => {
                if let Some(engines) = &fetches {
                    engines.asked(what);
                }
            }
        })
    })
}

fn take(open: &Open, id: u64) -> Option<Question> {
    open.lock().unwrap_or_else(PoisonError::into_inner).remove(&id)
}

/// The longest side of a copied picture that is sent on: what a model gets (`MAX_IMAGE_SIDE`).
const SIDE: u32 = 1024;

fn bytes(data: &[u8]) -> Bytes {
    Bytes {
        base64: STANDARD.encode(data),
    }
}

fn handed(h: Handed) -> Value {
    match h {
        Handed::File(path) => json!(path.to_string_lossy()),
        // One that can't be written down is refused by the host as an unreadable picture.
        Handed::Picture(p) => json!(bytes(
            &ngtr_pictures::png(p.width(), p.height(), p.pixels(), SIDE).unwrap_or_default()
        )),
    }
}

/// Pictures and PDF pages for the host, drawn on this thread.
fn drawn(ask: &Ask) -> Option<Answer> {
    let data = |b: &Bytes| STANDARD.decode(&b.base64).ok();
    Some(match ask {
        Ask::FitPicture { data: d, side } => Answer::Jpeg {
            jpeg: bytes(&ngtr_pictures::fit(&data(d)?, *side).ok()?),
        },
        Ask::DrawPdf { data: d, pages, side } => Answer::Jpegs {
            jpegs: ngtr_pictures::pages(&data(d)?, *pages, *side)
                .ok()?
                .iter()
                .map(|p| bytes(p))
                .collect(),
        },
        _ => return None,
    })
}

fn to_window(to: &Proxy<Msg>) -> ToWindow {
    let to = to.clone();
    Arc::new(move |msg| {
        to.send(msg);
    })
}

/// How many of the engines' messages may wait for the host's answer. The user's own commands go the same way and must get through
/// whatever a page does, so an engine is read only as fast as the host takes them.
const WAITING: usize = 16;

/// Brings the host what the engines say.
fn to_host(client: &Client, on: Handle) -> ToHost {
    let client = client.clone();
    let sent = Mutex::new(VecDeque::new());
    Arc::new(move |said| {
        let mut sent = sent.lock().unwrap_or_else(PoisonError::into_inner);
        sent.push_back(client.call::<Value>("app:engine-said", Some(said)));
        if sent.len() > WAITING
            && let Some(first) = sent.pop_front()
        {
            // An answer always comes: without a host it is an error.
            let _ = on.block_on(first);
        }
    })
}

/// Takes what the host says of its browser engines there.
fn to_engines(engines: Option<Engines>, host: ToHost, to: &Proxy<Msg>) -> impl Fn(Value) + Send + 'static {
    let window = to_window(to);
    move |notice| {
        if let Some(engines) = &engines {
            engines.told(notice, &host, &window);
        }
    }
}

/// Answers the keychain's questions and draws pictures here, and gives the window the others.
async fn questions(
    mut from_host: UnboundedReceiver<FromHost>,
    open: Open,
    to: Proxy<Msg>,
    keychain: Option<Arc<Keychain>>,
    to_engines: impl Fn(Value),
) {
    let mut last = 0;
    while let Some(message) = from_host.recv().await {
        let q = match message {
            FromHost::Question(q) => q,
            FromHost::Notice { channel, data } if channel == "app:engine" => {
                to_engines(data);
                continue;
            }
            FromHost::Notice { channel, data } => {
                if !to.send(Msg::Notice(channel, data)) {
                    return;
                }
                continue;
            }
        };
        match &q.ask {
            Ask::KeychainAvailable {} | Ask::Seal { .. } | Ask::Unseal { .. } => {
                let (keychain, to) = (keychain.clone(), to.clone());
                // The host asks this at its start, and goes on only with the answer.
                let starts = matches!(q.ask, Ask::KeychainAvailable {});
                let tell = move |now| {
                    if starts {
                        to.send(Msg::Keychain(now));
                    }
                };
                tell(Unlocking::Asked);
                // It may wait for the user to unlock the keychain.
                tokio::task::spawn_blocking(move || {
                    let answer = sealed(&q.ask, keychain.as_deref());
                    tell(Unlocking::No);
                    match answer {
                        Ok(answer) => q.answer(answer),
                        Err(why) => q.refuse(&why),
                    }
                });
            }
            // The window has a page that reads AVIF; there is no reader for it here.
            Ask::FitPicture { data, .. } if crate::diagrams::avif_in(&data.base64) => {
                if !ask_window(q, &mut last, &open, &to) {
                    return;
                }
            }
            Ask::FitPicture { .. } | Ask::DrawPdf { .. } => {
                let ask = q.ask.clone();
                tokio::spawn(async move {
                    // A file made to break the reader ends its thread, not the app.
                    match tokio::task::spawn_blocking(move || drawn(&ask)).await {
                        Ok(Some(answer)) => q.answer(answer),
                        _ => q.refuse("The file can't be read."),
                    }
                });
            }
            Ask::ResolveProxy { .. } => q.answer(Answer::Proxy {
                proxy: "DIRECT".to_owned(),
            }),
            _ => {
                if !ask_window(q, &mut last, &open, &to) {
                    return;
                }
            }
        }
    }
}

/// The window answers with its number. False once there is no window any more.
fn ask_window(q: Question, last: &mut u64, open: &Open, to: &Proxy<Msg>) -> bool {
    *last += 1;
    let ask = q.ask.clone();
    open.lock().unwrap_or_else(PoisonError::into_inner).insert(*last, q);
    to.send(Msg::Asked(*last, ask))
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
