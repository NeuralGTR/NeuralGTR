//! What a website plays on Linux, through the whole app: its real window, its real host, the built engine and the system's sound
//! service. `engine_sound.mjs` starts it, plays the website behind a company's proxy, presses it, and listens to the loudspeaker.
//! It opens the address in the browser's panel. Then each line it is given is something the panel does (`mute`, `close`), until `end`.

use std::error::Error;
use std::io::BufRead;
use std::path::PathBuf;
use std::sync::mpsc::channel;
use std::time::Duration;

use ngtr_app::engine_pages::Engines;
use ngtr_app::windows::{Saved, Windows};
use ngtr_app::{ChatAct, Desk, Msg, Panel, link};
use ngtr_client::{Client, FromHost};
use ngtr_host::{AppHost, HostProcess};
use ngtr_protocol::{Answer, Ask};
use serde_json::{Value, json};
use tokio::sync::mpsc::unbounded_channel;

type Failed = Box<dyn Error + Send + Sync>;

fn main() -> Result<(), Box<dyn Error>> {
    let given: Vec<PathBuf> = std::env::args_os().skip(1).map(PathBuf::from).collect();
    let [node, script, data, folder, engine, proxy, url] = &given[..] else {
        return Err("Run it with engine_sound.mjs.".into());
    };
    let (folder, url) = (folder.display().to_string(), url.display().to_string());
    let proxy = format!("PROXY {}", proxy.display());
    let host = AppHost {
        node: node.clone(),
        script: script.clone(),
        data: data.clone(),
        logs: data.join("logs"),
        downloads: data.join("downloads"),
        resources: None,
        version: "0.0.0".into(),
        languages: vec!["en".into()],
        electron_data: None,
        count_feed: None,
        own: None,
    };
    let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build()?;
    let (client, mut from_host) = Client::start_own(host.process(std::env::vars_os()), HostProcess::retry(), runtime.handle());
    let (window, to_window) = unbounded_channel();
    runtime.spawn(async move {
        while let Some(message) = from_host.recv().await {
            let message = match message {
                // The user of this trial: one folder, and this computer's proxy.
                FromHost::Question(q) => match &q.ask {
                    Ask::OpenDialog(_) => {
                        q.answer(Answer::Paths {
                            paths: vec![folder.clone()],
                        });
                        continue;
                    }
                    Ask::ResolveProxy { .. } => {
                        q.answer(Answer::Proxy { proxy: proxy.clone() });
                        continue;
                    }
                    _ => FromHost::Question(q),
                },
                other => other,
            };
            if window.send(message).is_err() {
                return;
            }
        }
    });
    let engines = Engines::new(engine.clone(), data);
    let connect = link::connect(client.clone(), to_window, None, Some(engines.clone()), runtime.handle().clone());
    // The window says what it is told with, and the trial opens the panel with that, as its buttons do.
    let (tell, told) = channel();
    let connect = Box::new(move |to: everglass::Proxy<Msg>| {
        let _ = tell.send(to.clone());
        connect(to)
    });
    let on = runtime.handle().clone();
    std::thread::spawn(move || {
        let run = || -> Result<(), Failed> {
            let to = told.recv()?;
            let ask = |what: Value| on.block_on(client.call::<Value>("code:browser-view", Some(what)));
            let mut project = Err("the host never came".into());
            for _ in 0..600 {
                std::thread::sleep(Duration::from_millis(100));
                if client.state().is_live() {
                    project = on
                        .block_on(client.call::<Value>("code:add-project", Some(json!({}))))
                        .map_err(|e| e.to_string());
                    if project.is_ok() {
                        break;
                    }
                }
            }
            let id = project.map_err(Failed::from)?["id"]
                .as_str()
                .ok_or("There is no project.")?
                .to_owned();
            // The window has to know of the project first.
            std::thread::sleep(Duration::from_secs(1));
            for msg in [Msg::Chat(ChatAct::Show(false)), Msg::New(id.clone()), Msg::Tabbed(Panel::Browser)] {
                to.send(msg);
                std::thread::sleep(Duration::from_secs(1));
            }
            println!("open: {}", ask(json!({ "project": id, "op": "open", "url": url, "newTab": true }))?);
            for line in std::io::stdin().lock().lines() {
                match line?.as_str() {
                    "end" => break,
                    op => println!("{op}: {}", ask(json!({ "project": id, "op": op }))?),
                }
            }
            let _ = on.block_on(async { tokio::time::timeout(Duration::from_secs(6), client.close()).await });
            engines.close();
            Ok(())
        };
        let ended = run();
        if let Err(why) = &ended {
            println!("failed: {why}");
        }
        std::process::exit(i32::from(ended.is_err()));
    });
    everglass::run(
        "NeuralGTR trial",
        Windows::new("en", Desk::new("en", connect), Saved::default(), Box::new(|_| {})),
    )
}
