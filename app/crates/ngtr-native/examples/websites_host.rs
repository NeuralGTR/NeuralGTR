//! Websites through the whole app: its own window code, its real host and the system's web view, with a host that ends in the
//! middle. `websites_host.mjs` starts it, plays the website behind a company's proxy, and reads what happened.
//! `websites.rs` in ngtr-app tries the hostile page.

use std::error::Error;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use ngtr_app::windows::{Saved, Windows};
use ngtr_app::{Desk, link};
use ngtr_client::{Client, FromHost, State};
use ngtr_host::{AppHost, HostProcess};
use ngtr_protocol::{Answer, Ask};
use serde_json::{Value, json};
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};

type Ended = Result<(), Box<dyn Error + Send + Sync>>;

struct Trial {
    client: Client,
    /// What the host says to the window. A press is put in here, as the host has one for the agent.
    window: UnboundedSender<FromHost>,
    /// The pages that the host opened, the newest last.
    pages: Arc<Mutex<Vec<String>>>,
    /// The host ends when this file is there.
    stop: PathBuf,
}

async fn wait(seconds: f64) {
    tokio::time::sleep(Duration::from_secs_f64(seconds)).await;
}

impl Trial {
    async fn live(&self) -> Ended {
        for _ in 0..600 {
            if self.client.state().is_live() && self.client.call::<Value>("code:projects", None).await.is_ok() {
                return Ok(());
            }
            if let State::Failed { error } = self.client.state() {
                return Err(error.to_string().into());
            }
            wait(0.1).await;
        }
        Err(format!("The host isn't there: {:?}", self.client.state()).into())
    }

    /// Opens an address as the browser's bar does, and says what the panel would show in the end.
    async fn open(&self, project: &Value, name: &str, url: &str) -> Ended {
        let op = json!({ "project": project, "op": "open", "url": url, "newTab": true });
        self.client.call::<Value>("code:browser-view", Some(op)).await?;
        let mut state = Value::Null;
        // On Windows a page with the new host's proxy can wait ten seconds for the profile's browser to end (Everglass's `Web::through`),
        // before it begins to load.
        for _ in 0..250 {
            wait(0.1).await;
            state = self
                .client
                .call("code:browser-view", Some(json!({ "project": project, "op": "state" })))
                .await?;
            if state["loading"] != true {
                break;
            }
        }
        println!("{name}: {state}");
        Ok(())
    }

    /// Until the page has heard from the window it opened. A slow computer is given time, and one that lost the window says what
    /// there is instead.
    async fn signed_in(&self, project: &Value) -> Ended {
        let (heard, began) = (self.stop.with_file_name("signed-in"), Instant::now());
        while !heard.exists() && began.elapsed() < Duration::from_secs(30) {
            wait(0.05).await;
        }
        println!(
            "window: {} after {} ms",
            if heard.exists() { "heard" } else { "lost" },
            began.elapsed().as_millis()
        );
        let state: Value = self
            .client
            .call("code:browser-view", Some(json!({ "project": project, "op": "state" })))
            .await?;
        println!("then: {state}");
        Ok(())
    }

    async fn run(&self) -> Ended {
        self.live().await?;
        let project: Value = self.client.call("code:add-project", Some(json!({}))).await?;
        let project = &project["id"];
        println!("project: {project}");
        self.open(project, "near", "http://intranet/near").await?;
        self.open(project, "first", "http://site.example/first").await?;
        let page = self.pages.lock().unwrap().last().cloned().ok_or("No page was opened.")?;
        let press = json!({ "id": page, "do": "press", "site": "http://site.example", "x": 20, "y": 20, "clicks": 1 });
        self.window.send(FromHost::Notice {
            channel: "app:web".into(),
            data: press,
        })?;
        self.signed_in(project).await?;
        std::fs::write(&self.stop, "")?;
        while self.client.state().is_live() {
            wait(0.02).await;
        }
        println!("host: ended");
        std::fs::remove_file(&self.stop)?;
        self.live().await?;
        println!("host: there again");
        self.open(project, "again", "http://site.example/again").await?;
        let cleared = self.client.call::<Value>("code:browser-view", Some(json!({ "op": "clear" }))).await;
        println!("cleared: {cleared:?}");
        self.open(project, "after", "http://site.example/after").await?;
        println!("ended");
        Ok(())
    }
}

fn main() -> Result<(), Box<dyn Error>> {
    let given: Vec<PathBuf> = std::env::args_os().skip(1).map(PathBuf::from).collect();
    let [node, script, data, folder, stop, proxy] = &given[..] else {
        return Err("Run it with websites_host.mjs.".into());
    };
    let (folder, proxy) = (folder.display().to_string(), format!("PROXY {}", proxy.display()));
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
    let trial = Trial {
        client: client.clone(),
        window: window.clone(),
        pages: Arc::default(),
        stop: stop.clone(),
    };
    let pages = trial.pages.clone();
    runtime.spawn(async move {
        while let Some(message) = from_host.recv().await {
            let message = match message {
                // The user of this trial: one folder, this computer's proxy, and a yes to what is asked.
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
                    Ask::Message(m) => {
                        println!("asked: {}", m.message);
                        q.answer(Answer::Message {
                            button: Some(0),
                            checked: false,
                        });
                        continue;
                    }
                    _ => FromHost::Question(q),
                },
                FromHost::Notice { channel, data } => {
                    if channel == "app:web" {
                        if data["do"] == "open" {
                            pages.lock().unwrap().push(data["id"].as_str().unwrap_or_default().to_owned());
                        }
                        println!("order: {} {}", data["do"], data["url"]);
                    }
                    FromHost::Notice { channel, data }
                }
            };
            if window.send(message).is_err() {
                return;
            }
        }
    });
    let connect = link::connect(client.clone(), to_window, None, None, runtime.handle().clone());
    runtime.spawn(async move {
        let done = tokio::time::timeout(Duration::from_secs(100), trial.run()).await;
        let code = match done {
            Ok(Ok(())) => 0,
            Ok(Err(why)) => {
                println!("failed: {why}");
                1
            }
            Err(_) => {
                println!("failed: it took too long");
                1
            }
        };
        let _ = tokio::time::timeout(Duration::from_secs(6), trial.client.close()).await;
        std::process::exit(code);
    });
    everglass::run(
        "NeuralGTR trial",
        Windows::new("en", Desk::new("en", connect), Saved::default(), Box::new(|_| {})),
    )
}
