//! Lists and follows the sessions of a real agent host, from a terminal (docs/product/desktop-core.md#ngtr-follow). A
//! developer's tool that shows the core works before there is a window: it watches sessions, never answering a question the
//! agent asks in one, and calls the app's functions. With the app's own host it asks you what that host asks the app
//! (ask.rs). Its words are English only, since it isn't part of what users install.

mod ask;
mod print;

use std::io::Write;
use std::path::PathBuf;
use std::process::ExitCode;

use clap::{Args, Parser, Subcommand};
use ngtr_client::{Client, Retry, ServeConnector, State};
use ngtr_host::{AppHost, HostProcess};
use ngtr_keychain::Keychain;
use ngtr_protocol::HostView;
use ngtr_session::session_list;
use serde_json::Value;
use tokio::runtime::Handle;

use crate::print::{Printer, describe, safe};

#[derive(Parser)]
#[command(about = "Lists and follows the sessions of an agent host", version)]
struct Cli {
    #[command(flatten)]
    at: Where,
    #[command(flatten)]
    app: App,
    #[command(subcommand)]
    what: What,
}

#[derive(Args)]
#[group(required = true, multiple = false)]
struct Where {
    /// The address `ngtr serve` prints; its key is read from NGTR_SERVE_KEY
    #[arg(long, value_name = "ADDRESS")]
    serve: Option<String>,
    /// Start this program as the host, by its full path; its arguments go after `--`
    #[arg(long, value_name = "PROGRAM")]
    host: Option<PathBuf>,
    /// Start the app's own host, by the full path of its app-host.js (desktop/dist after `npm run build`)
    #[arg(long, value_name = "FILE", requires_all = ["node", "data"])]
    app_host: Option<PathBuf>,
}

#[derive(Args)]
struct App {
    /// With --app-host: Node, by its full path
    #[arg(long, value_name = "PROGRAM", requires = "app_host")]
    node: Option<PathBuf>,
    /// With --app-host: the folder for its data, by its full path. Never one another app is using
    #[arg(long, value_name = "FOLDER", requires = "app_host")]
    data: Option<PathBuf>,
    /// With --app-host: keep its secrets sealed with a key in your keychain, named "ngtr-follow"; without it none are kept
    #[arg(long, requires = "app_host")]
    keychain: bool,
}

#[derive(Subcommand)]
enum What {
    /// Every session, the latest first
    List {
        /// The host's arguments
        #[arg(last = true)]
        args: Vec<String>,
    },
    /// One session: what it has so far, then what happens in it, until Ctrl+C
    Follow {
        /// Its id, or the start of it
        session: String,
        /// The host's arguments
        #[arg(last = true)]
        args: Vec<String>,
    },
    /// Calls one of the app's functions and prints what it gives: `call code:projects`
    Call {
        channel: String,
        /// Its argument, as JSON
        #[arg(value_parser = |s: &str| serde_json::from_str::<Value>(s))]
        arg: Option<Value>,
        /// The host's arguments
        #[arg(last = true)]
        args: Vec<String>,
    },
}

#[tokio::main]
async fn main() -> ExitCode {
    let cli = Cli::parse();
    match run(cli).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{}", safe(&error));
            ExitCode::FAILURE
        }
    }
}

async fn run(cli: Cli) -> Result<(), String> {
    let (What::List { args } | What::Follow { args, .. } | What::Call { args, .. }) = &cli.what;
    let mut retry = if cli.at.serve.is_some() {
        ServeConnector::retry()
    } else {
        HostProcess::retry()
    };
    if !matches!(cli.what, What::Follow { .. }) {
        retry.limit = Some(0);
    }
    let client = start(&cli, args, retry)?;
    let done = tokio::select! {
        done = watch(&client, &cli.what) => done,
        _ = tokio::signal::ctrl_c() => Ok(()),
    };
    // A host this program started ends with it.
    client.close().await;
    done
}

fn start(Cli { at, app, .. }: &Cli, args: &[String], retry: Retry) -> Result<Client, String> {
    if let Some(address) = &at.serve {
        let key = std::env::var("NGTR_SERVE_KEY").map_err(|_| "Set NGTR_SERVE_KEY to the key `ngtr serve key` prints.")?;
        let connector = ServeConnector::new(address, &key).map_err(|e| e.to_string())?;
        return Ok(Client::start(connector, retry, &Handle::current()));
    }
    if let Some(script) = &at.app_host {
        let data = app.data.clone().unwrap_or_default();
        let host = AppHost {
            node: app.node.clone().unwrap_or_default(),
            script: script.clone(),
            logs: data.join("logs"),
            downloads: data.join("downloads"),
            data,
            resources: None,
            version: env!("CARGO_PKG_VERSION").to_owned(),
            languages: vec!["en".to_owned()],
            electron_data: None,
            count_feed: None,
            own: None,
        };
        let keychain = app.keychain.then(|| Keychain::system("ngtr-follow")).transpose();
        let (client, from_host) = Client::start_own(host.process(std::env::vars_os()), retry, &Handle::current());
        ask::answer_questions(from_host, keychain.map_err(|e| e.to_string())?);
        return Ok(client);
    }
    let host = HostProcess {
        options: Vec::new(),
        team: None,
        runtime: at.host.clone().unwrap_or_default(),
        script: None,
        args: args.iter().map(Into::into).collect(),
        // It is started from a terminal, as `ngtr` itself would be, so it gets the terminal's environment.
        env: std::env::vars_os().collect(),
        folder: std::env::current_dir().map_err(|e| e.to_string())?,
    };
    Ok(Client::start(host, retry, &Handle::current()))
}

async fn watch(client: &Client, what: &What) -> Result<(), String> {
    let mut states = client.watch_state();
    let mut views = client.watch_view();
    // Connected, and the saved sessions are read.
    loop {
        if client.state().is_live() && client.view().loaded {
            break;
        }
        tokio::select! {
            changed = states.changed() => changed.map_err(|_| "The connection closed.")?,
            changed = views.changed() => changed.map_err(|_| "The connection closed.")?,
        }
        report(&states.borrow_and_update().clone())?;
    }
    match what {
        What::List { .. } => {
            print!("{}", list(&client.view()));
            Ok(())
        }
        What::Call { channel, arg, .. } => {
            let value: Value = client.call(channel, arg.clone()).await.map_err(|e| e.to_string())?;
            println!("{}", safe(&serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?));
            Ok(())
        }
        What::Follow { session, .. } => {
            let id = find(&client.view(), session)?;
            let mut printer = Printer::default();
            loop {
                let view = views.borrow_and_update().clone();
                let Some(session) = view.sessions.get(id.as_str()) else {
                    return Err("The session was deleted.".to_owned());
                };
                print!("{}", printer.next(session, view.running.get(id.as_str()).map(|r| &**r)));
                let _ = std::io::stdout().flush();
                tokio::select! {
                    changed = views.changed() => changed.map_err(|_| "The connection closed.")?,
                    changed = states.changed() => {
                        changed.map_err(|_| "The connection closed.")?;
                        report(&states.borrow_and_update().clone())?;
                    }
                }
            }
        }
    }
}

/// Says when the connection is lost; an error once it isn't tried again.
fn report(state: &State) -> Result<(), String> {
    match state {
        State::Lost { error, wait, .. } => eprintln!("{} Trying again in {} s.", safe(&error.to_string()), wait.as_secs_f32()),
        State::Failed { error } => return Err(error.to_string()),
        State::Connecting { .. } | State::Live { .. } | State::Closed => {}
    }
    Ok(())
}

fn list(view: &HostView) -> String {
    let mut out = String::new();
    for l in session_list(view, None, false).into_iter().chain(session_list(view, None, true)) {
        let s = &l.session;
        let below = if l.helper { "  " } else { "" };
        let archived = if s.archived == Some(true) { ", archived" } else { "" };
        out += &format!(
            "{below}{}  {}  ({}{archived})\n",
            s.id,
            safe(&s.title).replace('\n', " "),
            safe(&describe(&l.activity))
        );
    }
    if out.is_empty() { "No sessions.\n".to_owned() } else { out }
}

fn find(view: &HostView, start: &str) -> Result<String, String> {
    if view.sessions.contains_key(start) {
        return Ok(start.to_owned());
    }
    let mut found = view.sessions.keys().filter(|id| id.starts_with(start));
    match (found.next(), found.next()) {
        (Some(id), None) => Ok(id.to_string()),
        (None, _) => Err(format!("No session starts with {start}.")),
        (Some(_), Some(_)) => Err(format!("Several sessions start with {start}.")),
    }
}
