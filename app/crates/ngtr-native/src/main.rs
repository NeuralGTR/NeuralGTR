//! NeuralGTR's native desktop app, as it is installed (docs/product/desktop-core.md#packages): it finds its own Node and host,
//! runs once per data folder, and puts an update in place when it ends. The window itself is `ngtr-app`'s.
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

use std::error::Error;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use clap::Parser;
use everglass::Proxy;
use ngtr_app::address::Address;
use ngtr_app::engine_pages::Engines;
use ngtr_app::windows::Windows;
use ngtr_app::{Desk, Msg};
use ngtr_client::Client;
use ngtr_fetch::Wait;
use ngtr_host::{AppHost, HostProcess, Own};
use ngtr_keychain::Keychain;
use ngtr_package::{First, HOST_FILES, ID, NAME, Once, PACKAGED, Package, TEAM, VERSION, data_folder, electron_data_folder};
use ngtr_protocol::Ask;
use ngtr_system::{Login, Saving, saving};
use ngtr_update::{By, Config, Found, Ready, Restart, Updater, Updates};
use serde_json::Value;
use tokio::runtime::Runtime;

mod login;
mod notice;
mod places;
mod system;

use notice::Notice;

#[derive(Parser)]
#[command(name = "neuralgtr-native", about = "NeuralGTR's native desktop app", version = VERSION)]
struct Cli {
    /// The folder for its data, by its full path. Never the Electron app's
    #[arg(long, value_name = "FOLDER")]
    data: Option<PathBuf>,
    /// The Electron app's data folder, to offer a copy of it. It is found without this, unless --data is given
    #[arg(long, value_name = "FOLDER")]
    electron_data: Option<PathBuf>,
    /// The language, `de` or `pt-BR`; the system's without it
    #[arg(long, value_name = "TAG")]
    language: Option<String>,
    /// Node, by its full path, for a program that isn't in a package
    #[arg(long, value_name = "PROGRAM", requires = "app_host")]
    node: Option<PathBuf>,
    /// The app's host, by the full path of its app-host.js, for a program that isn't in a package
    #[arg(long, value_name = "FILE", requires = "node")]
    app_host: Option<PathBuf>,
    /// The browser engine, `ngtr-browser` by its full path, in place of the system's web view, to try it
    #[arg(long, value_name = "PROGRAM", requires = "app_host")]
    engine: Option<PathBuf>,
    /// The same with the engine this app was built to fetch, on first use, to try it
    #[arg(long, conflicts_with = "engine")]
    fetch_engine: bool,
    /// Open the window, wait until the host answers, and close it: 0 when it did. No secret is read or kept
    #[arg(long)]
    check: bool,
    /// Install the newest version, if there is one, without opening the window
    #[arg(long, conflicts_with = "check")]
    update: bool,
}

/// Where the browser engine comes from.
enum FromWhere {
    Here(PathBuf),
    Fetched(ngtr_fetch::Config),
}

/// What the app runs: its host, and the package it came in.
struct Parts {
    node: PathBuf,
    host: PathBuf,
    engine: Option<FromWhere>,
    package: Option<Package>,
}

type Ended = Result<(), Box<dyn Error>>;

/// The link the system started the program with. Whoever wrote it may have tried to add options to the command it is part of,
/// so it counts only alone.
fn link(words: &[String]) -> Result<Option<&str>, &'static str> {
    match words {
        [one] if Address::ours(one) => Ok(Some(one)),
        words if words.iter().any(|w| Address::ours(w)) => Err("A link is opened without anything beside it."),
        _ => Ok(None),
    }
}

fn main() -> ExitCode {
    let words: Vec<String> = std::env::args_os().skip(1).map(|w| w.to_string_lossy().into_owned()).collect();
    let ran = match link(&words) {
        Ok(Some(link)) => run(Cli::parse_from([NAME]), link),
        Ok(None) => run(Cli::parse(), ""),
        Err(e) => Err(e.into()),
    };
    match ran {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{NAME}: {e}");
            ExitCode::FAILURE
        }
    }
}

fn run(cli: Cli, link: &str) -> Ended {
    let parts = parts(&cli)?;
    let data = cli
        .data
        .clone()
        .or_else(data_folder)
        .ok_or("The system doesn't say where your data goes. Use --data.")?;
    if !data.is_absolute() {
        return Err("--data must be a full path.".into());
    }
    let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build()?;
    let first = match runtime.block_on(Once::start(&data, link))? {
        Once::First(first) => first,
        // What the user wanted has happened, unless they asked for something else.
        Once::Other { told: true } if !cli.check && !cli.update => return Ok(()),
        Once::Other { .. } => return Err("It is already open. Close it first.".into()),
    };
    let updater = updater(&parts, &data);
    if cli.update {
        return update(updater, first);
    }
    let install = parts.package.as_ref().map(|p| p.install.clone());
    let (update, shown) = window(&cli, link, parts, data, updater, first, runtime);
    // The host has ended and the data folder is free: only now may the app's files change.
    if let (Some((ready, restart)), Some(install)) = (update, install) {
        let again = ready.install(restart).unwrap_or_else(|e| {
            eprintln!("{NAME}: {e}");
            restart.then(|| Restart::of(&install))
        });
        if let Some(again) = again {
            again.start()?;
        }
    }
    shown
}

fn parts(cli: &Cli) -> Result<Parts, Box<dyn std::error::Error>> {
    let fetched = if cli.fetch_engine {
        let config = ngtr_fetch::Config::built(PACKAGED)?.ok_or("This build has no browser engine to fetch.")?;
        Some(FromWhere::Fetched(config))
    } else {
        None
    };
    if let (Some(node), Some(host)) = (cli.node.clone(), cli.app_host.clone()) {
        own_host_allowed(PACKAGED)?;
        let engine = cli.engine.clone().map(FromWhere::Here).or(fetched);
        return Ok(Parts {
            node,
            host,
            engine,
            package: None,
        });
    }
    let package = Package::here().ok_or("Some of its files are missing. Install it again.")?;
    Ok(Parts {
        node: package.node(),
        host: package.host(),
        engine: fetched,
        package: Some(package),
    })
}

/// The host has the keychain opened for it. An installed app has the system's trust there, so it runs only the host it came with:
/// any program of the user's could start it with another one and be given every key.
fn own_host_allowed(packaged: bool) -> Result<(), &'static str> {
    if packaged {
        return Err("An installed app runs only its own host: --node and --app-host are for a build from source.");
    }
    Ok(())
}

fn updater(parts: &Parts, data: &Path) -> Option<Updater> {
    let (package, config) = (parts.package.as_ref()?, Config::built()?);
    Updater::new(config, package.install.clone(), VERSION, data)
        .inspect_err(|e| eprintln!("{NAME}: no updates: {e}"))
        .ok()
}

/// Where this copy says once a day that it was used (docs/product/analytics.md#app-installs), fixed when it was built. Only the
/// installed app with its usual data does: not a trial, a check of a package or a build that never updates.
fn count_feed(cli: &Cli, updates: bool) -> Option<String> {
    let counts = updates && !cli.check && cli.data.is_none();
    option_env!("NGTR_COUNT_FEED").filter(|_| counts).map(str::to_owned)
}

fn update(updater: Option<Updater>, first: First) -> Ended {
    let updater = updater.ok_or("This copy doesn't update itself.")?;
    match updater.check(By::User)? {
        Found::Nothing => println!("{NAME} {VERSION} is up to date."),
        Found::Elsewhere(r) => println!("{NAME} {} is out. This copy can't install it: {}", r.version, r.page),
        Found::Update(r) => {
            let ready = updater.download(&r)?;
            drop(first);
            // Not started again: it wasn't open.
            ready.install(false)?;
            println!("{NAME} {} is installed.", r.version);
        }
    }
    Ok(())
}

/// Shows the window until it is closed. Gives the update to install now, and whether the user wants the app back after it.
fn window(
    cli: &Cli,
    link: &str,
    parts: Parts,
    data: PathBuf,
    updater: Option<Updater>,
    mut first: First,
    runtime: Runtime,
) -> (Option<(Ready, bool)>, Ended) {
    let language = cli
        .language
        .clone()
        .or_else(sys_locale::get_locale)
        .unwrap_or_else(|| "en".to_owned());
    let keychain = (!cli.check)
        .then(|| {
            Keychain::system(NAME)
                .inspect_err(|e| eprintln!("{NAME}: no keychain, so secrets are kept until it closes: {e}"))
                .ok()
        })
        .flatten();
    // A trial with a folder of its own has nothing to do with the user's installed app.
    let electron_data = cli
        .electron_data
        .clone()
        .or_else(|| electron_data_folder().filter(|_| cli.data.is_none()))
        .filter(|f| !cli.check && f.is_absolute() && f.is_dir());
    // One with a data folder of its own would start with the usual one instead.
    let at_login = parts
        .package
        .as_ref()
        .filter(|_| cli.data.is_none())
        .and_then(|p| Login::new(ID, NAME, &p.starts()?));
    let windows = data.join(places::FILE);
    let engine_data = data.clone();
    let host = AppHost {
        node: parts.node,
        script: parts.host,
        logs: data.join("logs"),
        downloads: downloads(&data),
        resources: parts.package.map(|p| p.resources),
        data,
        version: VERSION.to_owned(),
        languages: vec![language.clone()],
        electron_data,
        count_feed: count_feed(cli, updater.is_some()),
        own: HOST_FILES.map(|list| Own {
            list: list.to_owned(),
            team: TEAM.map(str::to_owned),
        }),
    };
    let engines = parts.engine.map(|from| match from {
        FromWhere::Here(program) => Engines::new(program, &engine_data),
        FromWhere::Fetched(config) => Engines::fetched(config, &engine_data, engine_waits),
    });
    let (client, from_host) = Client::start_own(
        host.process(environment(std::env::vars_os(), engines.is_some(), PACKAGED)),
        HostProcess::retry(),
        runtime.handle(),
    );
    let from_host = system::answering(&client, from_host, runtime.handle());
    let updates = {
        let _in = runtime.enter();
        Updates::start(updater.filter(|_| !cli.check))
    };
    let to_window = Arc::new(OnceLock::new());
    let notice = Notice::new(&language);
    let connect = {
        let inner = ngtr_app::link::connect(client.clone(), from_host, keychain, engines.clone(), runtime.handle().clone());
        login::connect(notice.connect(inner, to_window.clone(), updates.clone()), at_login)
    };
    runtime.spawn(notice.clone().follow(updates.watch(), to_window.clone()));

    let checked = Arc::new(OnceLock::new());
    let took = Took::from_now();
    if cli.check {
        let (client, to, result) = (client.clone(), to_window.clone(), checked.clone());
        runtime.spawn(async move {
            opened(&to).await;
            took.say("window");
            let host = answers(&client, &took).await;
            if host.is_ok() {
                let shown = shows_pages(&to).await;
                took.say("page");
                match shown {
                    Ok(()) => println!("pages: yes"),
                    Err(why) => println!("pages: no ({why})"),
                }
            }
            let _ = result.set(host);
            close(&to).await;
        });
    }
    let (to, started_with) = (to_window.clone(), Address::read(link));
    let forward = runtime.spawn(async move {
        if let Some(address) = started_with {
            opened(&to).await.send(Msg::Address(address));
        }
        loop {
            let words = first.asked_forward().await;
            let message = Address::read(&words).map_or(Msg::Asked(OURS, Ask::ShowWindow { session: None }), Msg::Address);
            if let Some(to) = to.get() {
                to.send(message);
            }
        }
    });

    let desk = Desk::new(&language, connect);
    let shown = everglass::run(NAME, Windows::new(&language, desk, places::read(&windows), places::keep(windows)));
    let say = |part| cli.check.then(|| took.say(part));
    say("window closed");
    // The host ends with the app, and gets a moment to write down what it has.
    let _ = runtime.block_on(async { tokio::time::timeout(Duration::from_secs(6), client.close()).await });
    say("host closed");
    if let Some(engines) = engines {
        engines.close();
    }
    forward.abort();
    let update = updates
        .take_ready()
        .filter(|_| shown.is_ok())
        .map(|ready| (ready, notice.wants_restart()));
    // Ends what still runs, and with it lets go of the data folder.
    runtime.shutdown_timeout(Duration::from_secs(2));
    say("all closed");
    let shown = match checked.get() {
        _ if shown.is_err() => shown,
        Some(Err(why)) => Err(why.clone().into()),
        None if cli.check => Err("The window closed before the host answered.".into()),
        _ => shown,
    };
    (update, shown)
}

/// Why the engine's download should wait now.
fn engine_waits() -> Option<Wait> {
    saving().map(|s| match s {
        Saving::Battery => Wait::Battery,
        Saving::Metered => Wait::Metered,
    })
}

/// What the host gets of the app's environment. It gives its browser's pages to an engine only when the app starts one, and a
/// package opens no websites yet, whatever the user's own environment says.
fn environment(
    all: impl Iterator<Item = (OsString, OsString)>,
    engine: bool,
    packaged: bool,
) -> impl Iterator<Item = (OsString, OsString)> {
    const SWITCH: &str = "NEURALGTR_BROWSER_ENGINE";
    let on = engine.then(|| (SWITCH.into(), "on".into()));
    all.filter(move |(name, _)| !(name.eq_ignore_ascii_case(SWITCH) || packaged && name.eq_ignore_ascii_case("NEURALGTR_NATIVE_WEBSITES")))
        .chain(on)
}

/// The number of a question that comes from here and not from the host. The window's answer to it goes nowhere.
const OURS: u64 = u64::MAX;

type ToWindow = Arc<OnceLock<Proxy<Msg>>>;

/// The window's way in, there once it has begun.
async fn opened(to: &ToWindow) -> &Proxy<Msg> {
    loop {
        match to.get() {
            Some(to) => return to,
            None => tokio::time::sleep(Duration::from_millis(50)).await,
        }
    }
}

async fn close(to: &ToWindow) {
    opened(to).await.send(Msg::Asked(OURS, Ask::Quit { restart: false }));
}

/// Whether this computer's web view runs a page of the app's own. The app goes on without one.
async fn shows_pages(to: &ToWindow) -> Result<(), String> {
    if !cfg!(feature = "pages") {
        return Err("built without them".to_owned());
    }
    let (tell, told) = tokio::sync::oneshot::channel();
    let tell = std::sync::Mutex::new(Some(tell));
    opened(to).await.send(Msg::TryPage(Arc::new(move |came| {
        if let Some(tell) = tell.lock().ok().and_then(|mut t| t.take()) {
            let _ = tell.send(came);
        }
    })));
    let came = tokio::time::timeout(Duration::from_secs(60), told).await;
    came.map_err(|_| "it took too long".to_owned())?
        .unwrap_or_else(|_| Err("the window closed".to_owned()))
}

/// Says how long after the start each part of it was there, and gone again: a package that is slow shows where.
#[derive(Clone, Copy)]
struct Took(std::time::Instant);

impl Took {
    fn from_now() -> Self {
        Self(std::time::Instant::now())
    }

    fn say(&self, part: &str) {
        println!("{part}: after {:.1} s", self.0.elapsed().as_secs_f32());
    }
}

/// Whether the host starts, and answers as the app needs it: with its server, the user's projects and the chats.
async fn answers(client: &Client, took: &Took) -> Result<(), String> {
    let mut states = client.watch_state();
    let all = async {
        loop {
            let state = states.borrow_and_update().clone();
            if state.is_live() {
                break;
            }
            if let ngtr_client::State::Failed { error } = state {
                return Err(error.to_string());
            }
            states.changed().await.map_err(|_| "The connection ended.".to_owned())?;
        }
        took.say("host");
        let info = client.call::<Value>("app:info", None).await.map_err(|e| e.to_string())?;
        if info["server"]["origin"].as_str().is_none() {
            return Err(format!("The host has no server: {info}"));
        }
        took.say("server");
        client.call::<Value>("code:projects", None).await.map_err(|e| e.to_string())?;
        took.say("projects");
        client.call::<Value>("chat:state", None).await.map_err(|e| e.to_string())?;
        took.say("chats");
        Ok(())
    };
    match tokio::time::timeout(Duration::from_secs(120), all).await {
        Ok(result) => result,
        Err(_) => Err(format!("The host didn't answer in time: {:?}", client.state())),
    }
}

fn downloads(data: &Path) -> PathBuf {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
    home.map_or_else(|| data.join("downloads"), |h| PathBuf::from(h).join("Downloads"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_installed_app_runs_only_its_own_host() {
        assert!(own_host_allowed(true).is_err());
        assert_eq!(own_host_allowed(false), Ok(()));
        assert!(Cli::try_parse_from([NAME, "--engine", "/e"]).is_err());
        let cli = Cli::parse_from([NAME, "--node", "/n", "--app-host", "/h", "--engine", "/e"]);
        assert_eq!(parts(&cli).is_err(), PACKAGED);
    }

    #[test]
    fn the_hosts_switches_are_the_apps_to_set() {
        let names = |engine, packaged| -> Vec<(String, String)> {
            let user = ["PATH", "NEURALGTR_BROWSER_ENGINE", "NeuralGTR_Native_Websites"].map(|n| (n.into(), "user".into()));
            let all = environment(user.into_iter(), engine, packaged);
            all.map(|(n, v)| (n.into_string().unwrap(), v.into_string().unwrap())).collect()
        };
        let pair = |name: &str, value: &str| (name.to_owned(), value.to_owned());
        let (path, websites) = (pair("PATH", "user"), pair("NeuralGTR_Native_Websites", "user"));
        assert_eq!(names(false, false), [path.clone(), websites.clone()]);
        assert_eq!(names(true, false), [path.clone(), websites, pair("NEURALGTR_BROWSER_ENGINE", "on")]);
        assert_eq!(names(false, true), [path]);
    }

    #[test]
    fn a_link_brings_no_options_with_it() {
        let words = |w: &[&str]| w.iter().map(|w| (*w).to_owned()).collect::<Vec<_>>();
        assert_eq!(link(&words(&["neuralgtr-native://chat/a"])), Ok(Some("neuralgtr-native://chat/a")));
        assert_eq!(link(&words(&["--check"])), Ok(None));
        // `…chat/a" --node C:\evil.exe --app-host "x`, as Windows puts it in the command.
        for added in [
            &["neuralgtr-native://chat/a", "--node", "/evil", "--app-host", "/x"][..],
            &["--data", "/x", "NEURALGTR-NATIVE:x"],
            &["neuralgtr-native:a", "neuralgtr-native:b"],
        ] {
            assert!(link(&words(added)).is_err(), "{added:?}");
        }
    }
}
