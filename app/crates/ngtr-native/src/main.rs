//! NeuralGTR's desktop app, as it is installed (docs/product/desktop-core.md#packages): it finds its own Node and host,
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
use ngtr_app::words::Words;
use ngtr_app::{Desk, Msg};
use ngtr_client::Client;
use ngtr_fetch::{Packed, Wait};
use ngtr_host::{AppHost, HostProcess, Own};
use ngtr_keychain::Keychain;
use ngtr_package::{
    BEFORE, ENGINE_FILES, First, HOST_FILES, ID, ID_BEFORE, NAME, OWN, Once, PACKAGED, PROGRAM_BEFORE, Package, TEAM, VERSION, data_folder,
    take,
};
use ngtr_protocol::Ask;
#[cfg(any(target_os = "macos", target_os = "linux"))]
use ngtr_protocol::{MessageDialog, MessageKind};
use ngtr_system::{Login, Saving, saving};
use ngtr_update::{By, Config, Found, Ready, Restart, Updater, Updates};
use serde_json::{Value, json};
use tokio::runtime::Runtime;

#[cfg(target_os = "linux")]
mod locked;
mod no_window;
mod notice;
mod places;
#[cfg(target_os = "macos")]
mod settle;
mod switches;
mod system;

use notice::Notice;

#[derive(Parser)]
#[command(name = "neuralgtr-desktop", about = "NeuralGTR's desktop app", version = VERSION)]
struct Cli {
    /// The folder for its data, by its full path
    #[arg(long, value_name = "FOLDER")]
    data: Option<PathBuf>,
    /// The language, `de` or `pt-BR`, instead of the system's; one picked in Settings goes before both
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
    /// The same with the engine this app was built to fetch, on first use, to try it. An installed app never fetches one
    #[arg(long, conflicts_with = "engine")]
    fetch_engine: bool,
    /// Open the window, wait until the host answers, and close it: 0 when it did. No secret is read or kept
    #[arg(long)]
    check: bool,
    /// Go on as if the window couldn't be opened, to see what the user is told then
    #[arg(long, conflicts_with = "check")]
    try_no_window: bool,
    /// Install the newest version, if there is one, without opening the window
    #[arg(long, conflicts_with = "check")]
    update: bool,
}

/// Where the browser engine comes from.
enum FromWhere {
    Here(PathBuf),
    /// In the app's own package.
    Packed(Packed),
    /// A Flatpak's copy of it, which runs outside.
    #[cfg(target_os = "linux")]
    Outside(Packed),
    Fetched(ngtr_fetch::Config),
}

/// What the app runs: its host, and the package it came in.
struct Parts {
    node: PathBuf,
    host: PathBuf,
    engine: Option<FromWhere>,
    /// Not where the system first wants a profile for it: there it would only refuse.
    engine_may_start: bool,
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
    let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build()?;
    let (data, once) = match &cli.data {
        Some(data) if !data.is_absolute() => return Err("--data must be a full path.".into()),
        Some(data) => (data.clone(), runtime.block_on(Once::start(data, link))?),
        None => {
            let new = data_folder().ok_or("The system doesn't say where your data goes. Use --data.")?;
            runtime.block_on(take(&new, &new.with_file_name(BEFORE), link))?
        }
    };
    let first = match once {
        Once::First(first) => first,
        // What the user wanted has happened, unless they asked for something else.
        Once::Other { told: true } if !cli.check && !cli.update => return Ok(()),
        Once::Other { .. } => return Err("It is already open. Close it first.".into()),
    };
    let updater = updater(&parts, &data);
    if cli.update {
        return update(updater, first);
    }
    no_window::note_failures(data.join("logs"));
    let install = parts.package.as_ref().map(|p| p.install.clone());
    let (update, again, shown) = window(&cli, link, parts, data, updater, first, runtime);
    // The copy it was moved to looks for updates itself, and one that starts again finds this one the next time.
    if let Some(again) = again {
        again.start()?;
        return shown;
    }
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
        if PACKAGED {
            return Err("An installed app uses only the browser engine it came with.".into());
        }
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
            engine_may_start: true,
            package: None,
        });
    }
    let package = Package::here().ok_or("Some of its files are missing. Install it again.")?;
    // Packages of the same program can leave the engine out, where Chromium's sandbox isn't to be had (app/packaging/linux.mjs). Then
    // the web view shows the user's own pages, and no website opens. An engine that is there and was changed is never started.
    let packed = |place: PathBuf| Some(Packed::new(place, ENGINE_FILES?));
    let own = || {
        packed(package.engine())
            .filter(|_| package.engine().is_dir())
            .map(FromWhere::Packed)
    };
    #[cfg(not(target_os = "linux"))]
    let (engine, engine_may_start) = (own(), true);
    #[cfg(target_os = "linux")]
    let locked = to_lock(&package);
    #[cfg(target_os = "linux")]
    let engine_may_start = locked.as_ref().is_none_or(ngtr_system::Locked::on);
    #[cfg(target_os = "linux")]
    let engine = match locked.filter(|_| engine_may_start) {
        Some(l) if package.in_flatpak() => packed(l.home()).map(FromWhere::Outside),
        Some(l) => packed(l.home()).map(FromWhere::Packed),
        // Its own could never run.
        None if package.in_flatpak() => None,
        None => own(),
    };
    Ok(Parts {
        node: package.node(),
        host: package.host(),
        engine: engine.or(fetched),
        engine_may_start,
        package: Some(package),
    })
}

/// What the system wants before the engine of this package runs. A package that was installed has brought it.
#[cfg(target_os = "linux")]
fn to_lock(package: &Package) -> Option<ngtr_system::Locked> {
    let engine = package.engine();
    let list = ENGINE_FILES.filter(|_| engine.is_dir())?;
    if package.in_flatpak() {
        return ngtr_system::Locked::in_flatpak(&engine, list);
    }
    package.loose_share()?;
    ngtr_system::Locked::needed(&engine, list)
}

/// A question or a message in the window. Enter presses `default`, Esc the last button.
#[cfg(any(target_os = "macos", target_os = "linux"))]
fn message<const N: usize>(kind: MessageKind, message: String, detail: String, buttons: [String; N], default: usize) -> Ask {
    Ask::Message(MessageDialog {
        kind,
        title: String::new(),
        message,
        detail,
        buttons: buttons.into(),
        default,
        cancel: Some(N - 1),
        checkbox: None,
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
    let brings = Package::here().and_then(|p| p.brings());
    let updater = updater.ok_or("This copy doesn't update itself.")?;
    match updater.check(By::User)? {
        Found::Nothing => println!("{NAME} {VERSION} is up to date."),
        Found::Elsewhere(r) if brings.is_some() => println!("{NAME} {} is out. It comes with your system's updates.", r.version),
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

/// Shows the window until it is closed. Gives the update to install now, and whether the user wants the app back after it. The other one
/// is the app where the user had it moved to, or itself to start once more.
fn window(
    cli: &Cli,
    link: &str,
    parts: Parts,
    data: PathBuf,
    updater: Option<Updater>,
    mut first: First,
    runtime: Runtime,
) -> (Option<(Ready, bool)>, Option<Restart>, Ended) {
    let language = cli
        .language
        .clone()
        .or_else(sys_locale::get_locale)
        .unwrap_or_else(|| "en".to_owned());
    let keychain = (!cli.check)
        .then(|| {
            Keychain::system(OWN)
                .map(|k| k.called_before(BEFORE))
                .inspect_err(|e| eprintln!("{NAME}: no keychain, so secrets are kept until it closes: {e}"))
                .ok()
        })
        .flatten();
    // One with a data folder of its own would start with the usual one instead.
    let at_login = parts
        .package
        .as_ref()
        .filter(|_| cli.data.is_none())
        .and_then(|p| Login::new(ID, NAME, &p.starts()?));
    // The entries that 0.7.0 wrote name its program, and on Linux its id.
    if let Some(Err(e)) = at_login
        .as_ref()
        .filter(|_| !cli.check)
        .map(|l| l.take_over(ID_BEFORE, PROGRAM_BEFORE))
    {
        eprintln!("{NAME}: it may not start with the computer: {e}");
    }
    #[cfg(target_os = "linux")]
    let in_menu = parts
        .package
        .as_ref()
        .filter(|_| cli.data.is_none())
        .and_then(|p| ngtr_system::Menu::new(ID, &p.loose_share()?, &p.starts()?));
    #[cfg(target_os = "linux")]
    if let Some(menu) = in_menu.clone().filter(|_| !cli.check) {
        // The desktop is told with programs of its own, which the window doesn't wait for.
        std::thread::spawn(move || {
            if let Err(e) = menu.take_over(ID_BEFORE) {
                eprintln!("{NAME}: the menu keeps the entry of an earlier version: {e}");
            }
        });
    }
    // Without websites the engine isn't worth a password: the web view shows the user's own pages.
    #[cfg(target_os = "linux")]
    let locked = parts
        .package
        .as_ref()
        .filter(|_| !cli.check && cli.data.is_none() && opens_websites())
        .and_then(|p| Some((to_lock(p)?, p.install.clone())));
    // Nor does it ask to be moved.
    #[cfg(target_os = "macos")]
    let settle = parts
        .package
        .as_ref()
        .filter(|_| !cli.check && cli.data.is_none())
        .and_then(|p| ngtr_update::Settle::offered(&p.install));
    let brings = parts.package.as_ref().and_then(Package::brings);
    let windows = data.join(places::FILE);
    let (engine_data, chosen_in) = (data.clone(), data.clone());
    let host = AppHost {
        node: parts.node,
        script: parts.host,
        logs: data.join("logs"),
        downloads: downloads(&data),
        resources: parts.package.map(|p| p.resources),
        data,
        version: VERSION.to_owned(),
        languages: vec![language.clone()],
        count_feed: count_feed(cli, updater.is_some()),
        own: HOST_FILES.map(|list| Own {
            list: list.to_owned(),
            team: TEAM.map(str::to_owned),
        }),
    };
    // The app's own pages, where the system has no web view for them.
    let draws_own = draws_own(
        std::env::var_os(OWN_PAGES),
        PACKAGED,
        ngtr_app::life::without_x11() && parts.engine_may_start,
    );
    let engines = parts.engine.map(|from| match from {
        FromWhere::Here(program) => Engines::new(program, &engine_data),
        FromWhere::Packed(packed) => Engines::packed(packed, &engine_data),
        #[cfg(target_os = "linux")]
        FromWhere::Outside(packed) => Engines::packed_through(packed, ngtr_system::outside, &engine_data),
        FromWhere::Fetched(config) => Engines::fetched(config, &engine_data, engine_waits),
    });
    if let Some(engines) = engines.as_ref().filter(|_| draws_own) {
        engines.draw_own();
    }
    let (client, from_host) = Client::start_own(
        host.process(environment(std::env::vars_os(), engines.is_some(), opens_websites(), PACKAGED)),
        HostProcess::retry(),
        runtime.handle(),
    );
    let from_host = system::answering(&client, from_host, runtime.handle());
    let updates = {
        let _in = runtime.enter();
        Updates::start(updater.filter(|_| !cli.check))
    };
    let to_window = Arc::new(OnceLock::new());
    let notice = Notice::new(Words::chosen(&chosen_in).unwrap_or(&language), brings);
    #[cfg(target_os = "linux")]
    let locks = locked
        .clone()
        .map(|(l, install)| locked::Offer::new(l, install, &chosen_in, Words::chosen(&chosen_in).unwrap_or(&language)));
    #[cfg(target_os = "macos")]
    let offer = settle::Offer::new(settle, &chosen_in, Words::chosen(&chosen_in).unwrap_or(&language));
    let connect = {
        let inner = ngtr_app::link::connect(client.clone(), from_host, keychain, engines.clone(), runtime.handle().clone());
        let all = switches::connect(notice.connect(inner, to_window.clone(), updates.clone()), "login", at_login);
        #[cfg(target_os = "linux")]
        let all = {
            let all = switches::connect(switches::missing(all), "menu", in_menu);
            let locked = locked.map(|(l, _)| l);
            let outside = locked.as_ref().is_some_and(ngtr_system::Locked::is_outside);
            let all = switches::connect(all, if outside { "engine-outside" } else { "engine-lock" }, locked);
            match locks.clone() {
                Some(offer) => offer.connect(all),
                None => all,
            }
        };
        #[cfg(target_os = "macos")]
        let all = match offer.clone() {
            Some(offer) => offer.connect(all),
            None => all,
        };
        all
    };
    runtime.spawn(notice.clone().follow(updates.watch(), to_window.clone()));

    let checked = Arc::new(OnceLock::new());
    let took = Took::from_now();
    if cli.check {
        let (client, to, result, tried) = (client.clone(), to_window.clone(), checked.clone(), engines.clone());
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
                println!("engine: {}", engine_runs(tried.as_ref()).await);
                took.say("engine");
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

    let language = Words::chosen(&chosen_in).map_or(language, str::to_owned);
    let desk = Desk::new(&language, connect);
    let shown = if cli.try_no_window {
        Err("This was only a trial: nothing is wrong.".into())
    } else {
        everglass::run(NAME, Windows::new(&language, desk, places::read(&windows), places::keep(windows)))
    };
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
    // The program that CI checks has nobody to tell.
    if let Err(e) = &shown
        && !cli.check
    {
        no_window::tell(&Words::new(&language), &chosen_in.join("logs"), &e.to_string());
    }
    let shown = match checked.get() {
        _ if shown.is_err() => shown,
        Some(Err(why)) => Err(why.clone().into()),
        None if cli.check => Err("The window closed before the host answered.".into()),
        _ => shown,
    };
    #[cfg(target_os = "macos")]
    let again = offer.and_then(|o| o.take_moved());
    #[cfg(target_os = "linux")]
    let again = locks.and_then(|o| o.take_again());
    #[cfg(windows)]
    let again = None;
    (update, again, shown)
}

/// Why the engine's download should wait now.
fn engine_waits() -> Option<Wait> {
    saving().map(|s| match s {
        Saving::Battery => Wait::Battery,
        Saving::Metered => Wait::Metered,
    })
}

/// The systems and processors on which the app's browser opens websites, as `std::env::consts` names them: `("macos", "aarch64")`.
/// Each needs a trial of its own and the owner's yes (docs/operations/security.md#switching-websites-on).
const WEBSITES: &[(&str, &str)] = &[
    ("macos", "aarch64"),
    ("macos", "x86_64"),
    ("linux", "x86_64"),
    ("linux", "aarch64"),
    ("windows", "x86_64"),
    ("windows", "aarch64"),
];

fn opens_websites() -> bool {
    WEBSITES.contains(&(std::env::consts::OS, std::env::consts::ARCH))
}

/// The app's own pages (diagrams, previews, Python, servers' apps) are the system's web view's, and the browser engine's where the window
/// can't have that one (docs/product/desktop-core.md#the-apps-own-pages). Set to `off` there are none in the engine; set to `engine` they are
/// the engine's everywhere, to try them, from source only.
const OWN_PAGES: &str = "NEURALGTR_OWN_PAGES";

/// `alone`: there is no web view, and an engine that may start.
fn draws_own(set: Option<OsString>, packaged: bool, alone: bool) -> bool {
    match set {
        Some(v) if v == "off" => false,
        Some(v) if v == "engine" && !packaged => true,
        _ => alone,
    }
}

/// What the host gets of the app's environment. It gives its browser's pages to an engine only when the app starts one. Websites
/// open in the engine alone, where `WEBSITES` says so: the user's own environment has no say in a package, and from source it can
/// only switch them on, to try them.
fn environment(
    all: impl Iterator<Item = (OsString, OsString)>,
    engine: bool,
    websites: bool,
    packaged: bool,
) -> impl Iterator<Item = (OsString, OsString)> {
    const ENGINE: &str = "NEURALGTR_BROWSER_ENGINE";
    const OPEN: &str = "NEURALGTR_NATIVE_WEBSITES";
    let websites = engine && websites;
    let on = [(ENGINE, engine), (OPEN, websites)].into_iter().filter(|(_, on)| *on);
    all.filter(move |(name, _)| !(name.eq_ignore_ascii_case(ENGINE) || (packaged || websites) && name.eq_ignore_ascii_case(OPEN)))
        .chain(on.map(|(name, _)| (name.into(), "on".into())))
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

/// Whether the app's browser engine starts, which it does only with its sandbox, and loads a page in a process of the page's own: `yes`, or
/// what is wrong. The page is empty, so nothing is asked of the network, and the proxy isn't there.
async fn engine_runs(engines: Option<&Engines>) -> &'static str {
    let Some(engines) = engines else { return "none" };
    let (say, mut heard) = tokio::sync::mpsc::unbounded_channel();
    let damaged = say.clone();
    let host: ngtr_app::engine_pages::ToHost = Arc::new(move |v| drop(say.send(v)));
    let window: ngtr_app::engine_pages::ToWindow = Arc::new(move |m| {
        if matches!(m, Msg::EngineFetch(_)) {
            let _ = damaged.send(json!({ "damaged": true }));
        }
    });
    let proxy = json!({ "address": "127.0.0.1:9", "user": "check", "password": "check" });
    engines.told(
        json!({ "kind": "local", "start": { "pages": "local", "proxy": proxy } }),
        &host,
        &window,
    );
    let all = async {
        while let Some(v) = heard.recv().await {
            if v["damaged"] == true {
                return "damaged";
            } else if v["ended"] == true {
                return "ended";
            } else if v["said"]["said"] == "ready" {
                let open = json!({ "ask": 1, "size": { "width": 200, "height": 100, "scale": 1 } });
                engines.told(json!({ "kind": "local", "tell": { "open": open } }), &host, &window);
            } else if v["said"]["said"] == "crashed" {
                return "crashed";
            } else if v["said"]["said"] == "loaded" {
                return "yes";
            }
        }
        "ended"
    };
    tokio::time::timeout(Duration::from_secs(60), all).await.unwrap_or("late")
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
    fn the_apps_own_pages_are_the_engines_where_there_is_no_web_view() {
        for packaged in [true, false] {
            for (set, alone, want) in [
                (None, true, true),
                (None, false, false),
                (Some("off"), true, false),
                (Some("off"), false, false),
                (Some("on"), true, true),
                (Some("on"), false, false),
                (Some("engine"), true, true),
                // To try them, which a package doesn't let the environment choose.
                (Some("engine"), false, !packaged),
            ] {
                assert_eq!(
                    draws_own(set.map(OsString::from), packaged, alone),
                    want,
                    "{set:?} {packaged} {alone}"
                );
            }
        }
    }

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
        let names = |engine, websites, packaged| -> Vec<(String, String)> {
            let user = ["PATH", "NEURALGTR_BROWSER_ENGINE", "NeuralGTR_Native_Websites"].map(|n| (n.into(), "user".into()));
            let all = environment(user.into_iter(), engine, websites, packaged);
            all.map(|(n, v)| (n.into_string().unwrap(), v.into_string().unwrap())).collect()
        };
        let pair = |name: &str, value: &str| (name.to_owned(), value.to_owned());
        let (path, tried) = (pair("PATH", "user"), pair("NeuralGTR_Native_Websites", "user"));
        let (engine, open) = (pair("NEURALGTR_BROWSER_ENGINE", "on"), pair("NEURALGTR_NATIVE_WEBSITES", "on"));
        for (has_engine, websites, packaged, want) in [
            (false, false, false, vec![&path, &tried]),
            (true, false, false, vec![&path, &tried, &engine]),
            (true, true, false, vec![&path, &engine, &open]),
            (false, false, true, vec![&path]),
            (true, false, true, vec![&path, &engine]),
            (true, true, true, vec![&path, &engine, &open]),
            // Not in the system's web view.
            (false, true, true, vec![&path]),
        ] {
            assert_eq!(
                names(has_engine, websites, packaged).iter().collect::<Vec<_>>(),
                want,
                "{has_engine} {websites} {packaged}"
            );
        }
    }

    #[test]
    fn a_link_brings_no_options_with_it() {
        let words = |w: &[&str]| w.iter().map(|w| (*w).to_owned()).collect::<Vec<_>>();
        assert_eq!(link(&words(&["neuralgtr://chat/a"])), Ok(Some("neuralgtr://chat/a")));
        assert_eq!(link(&words(&["--check"])), Ok(None));
        // `…chat/a" --node C:\evil.exe --app-host "x`, as Windows puts it in the command.
        for added in [
            &["neuralgtr://chat/a", "--node", "/evil", "--app-host", "/x"][..],
            &["--data", "/x", "NEURALGTR:x"],
            &["neuralgtr:a", "neuralgtr:b"],
        ] {
            assert!(link(&words(added)).is_err(), "{added:?}");
        }
    }
}
