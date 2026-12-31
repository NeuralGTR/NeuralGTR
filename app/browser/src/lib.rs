//! The native app's browser engine: Chromium without a window. The app starts it, tells it what to do on its standard input
//! (`orders.rs`), and gets pictures and answers on its standard output (`out.rs`). It opens no port, takes no options from its
//! command line but its own lock on Linux (`apart.rs`), and every page goes out through the proxy that the app named (docs/product/desktop-core.md#the-browser-engine).
#[cfg(target_os = "linux")]
pub mod apart;
mod crowd;
mod engine;
mod extensions;
mod hold;
mod inside;
mod keep;
mod keys;
#[cfg(any(target_os = "linux", test))]
mod linux;
#[cfg(target_os = "macos")]
pub mod lock;
#[cfg(target_os = "macos")]
mod mac;
mod orders;
mod out;
mod own;
mod picture;
mod rules;
mod sites;
mod sound;
#[cfg(windows)]
mod windows;

use cef::{args::Args, *};
use engine::OUT;
pub use inside::Inside;
use orders::{Order, Proxy, Start};
#[cfg(all(feature = "made-up-devices", not(debug_assertions)))]
compile_error!("Made-up microphones and cameras are for tests, never for a release.");
use std::{
    fs::File,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

/// What Chromium does by itself for itself, and would ask its maker's servers for. `disable-features` is added to CEF's own list.
const OFF: &str = "NetworkTimeServiceQuerying,PreconnectToSearch,SearchEnginePreconnectV2,SearchEnginePreconnect2,\
AimEnabled,AimServerEligibilityEnabled,AimServerRequestOnStartupEnabled,AimEligibilityServiceStartup,AimServerRequestOnIdentityChangeEnabled";
/// A page asks before it reaches this computer's own servers, and nobody is there to answer. The proxy decides that.
const ASKS: &str = "LocalNetworkAccessChecks";
/// A page that is kept whole when it is left, for going back to it. One that comes back so can't be zoomed any more.
const KEPT: &str = "BackForwardCache";
/// Paying: Chromium's own window for it (`ITS_OWN_WINDOWS`).
const PAYING: &str = "WebPayments";
/// What pages don't get at all. Passkeys aren't there (`on_after_created`). Chromium hears speech by sending the sound to its maker, and
/// asks the user only for the microphone, so a yes to one site would be one to another. The languages' models would come from there
/// too, but nothing fetches any, and a page would wait for them for ever.
const NOT_OFFERED: &str = "WebAuth,ScriptedSpeechRecognition,UnprefixedSpeechRecognition,\
TranslationAPI,TranslationAPIForWorkers,LanguageDetectionAPI,LanguageDetectionAPIForWorkers";
/// Nor what Chromium would ask about in a window of its own, over the app, in which no rule of ours decides: a page over all others, the
/// user's files and folders, a color anywhere on the screen, sharing with another app, paying, signing in with another site's account
/// or a wallet, another screen, and devices.
const ITS_OWN_WINDOWS: &str = "DocumentPictureInPictureAPI,FileSystemAccessLocal,EyeDropperAPI,WebShare,PaymentRequest,SecurePaymentConfirmation,\
FedCm,WebIdentityDigitalCredentials,Presentation,RemotePlayback,WebHID,WebUSB,Serial,WebBluetooth,SmartCard,DirectSockets";
/// Linux: no connection to the user's screen, through which a program could see and type in all others.
#[cfg(target_os = "linux")]
const SCREEN: &str = "headless";
/// macOS: the option in which the engine tells its other processes the proxy's port (`lock.rs`).
const WAY_OUT: &str = "way-out";
/// A place that takes everything and has nothing.
const NOWHERE: &str = if cfg!(windows) { r"\\.\NUL" } else { "/dev/null" };
/// Where Chromium's log goes. Not to `/dev/null`: before the first line the C library asks whether that is a terminal, and Linux's
/// lock on Chromium's processes ends the one that asks (glibc 2.42 on). So it is a place where no file can be.
const LOG: &str = if cfg!(windows) { NOWHERE } else { "/dev/null/none" };
const SWITCHES: [&str; 6] = [
    "no-pings",
    "no-startup-window",
    "disable-background-networking",
    "disable-component-update",
    // Goes around the proxy.
    "disable-quic",
    // Asks for the proxy's password in a window of its own instead of asking us.
    "disable-chrome-login-prompt",
];

wrap_app! {
    struct Engine { proxy: Proxy, folder: PathBuf, extensions: String }
    impl App {
        fn on_before_command_line_processing(&self, process_type: Option<&CefStringUtf16>, command_line: Option<&mut CommandLine>) {
            let Some(line) = command_line else { return };
            if process_type.is_some_and(|p| !p.to_string().is_empty()) {
                return;
            }
            for s in SWITCHES {
                line.append_switch(Some(&s.into()));
            }
            #[cfg(feature = "made-up-devices")]
            line.append_switch(Some(&"use-fake-device-for-media-stream".into()));
            // Chromium itself keeps nothing, and the lock keeps it from the system's keychain, so it doesn't ask. The app seals the
            // cookies (`keep.rs`).
            #[cfg(target_os = "macos")]
            line.append_switch(Some(&"use-mock-keychain".into()));
            #[cfg(target_os = "linux")]
            for (name, value) in [("password-store", "basic"), ("ozone-platform", SCREEN)] {
                line.append_switch_with_value(Some(&name.into()), Some(&value.into()));
            }
            let had = CefString::from(&line.switch_value(Some(&"disable-features".into()))).to_string();
            let off = [had.as_str(), OFF, ASKS, KEPT, PAYING].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(",");
            line.remove_switch(Some(&"disable-features".into()));
            for (name, value) in [
                ("disable-features", off.as_str()),
                ("disable-blink-features", &format!("{NOT_OFFERED},{ITS_OWN_WINDOWS}")),
                // Where it asks what the fields of a form are for, with a number that stands for the form. No setting stops it, and this
                // address is nowhere.
                ("autofill-server-url", "data:,"),
                ("webrtc-ip-handling-policy", "disable_non_proxied_udp"),
                // The proxy looks names up. Chromium itself never does, whatever wants one.
                ("host-resolver-rules", &format!("MAP * ~NOTFOUND , EXCLUDE {}", self.proxy.address.ip())),
                // No site is signed in to with the account of the user's computer. It asks by the sites on this list, and by the
                // system's own settings when there is none.
                ("auth-server-allowlist", "nobody.invalid"),
                ("proxy-server", &format!("http://{}", self.proxy.address)),
                // This computer's own addresses go through it too.
                ("proxy-bypass-list", "<-loopback>"),
            ] {
                line.append_switch_with_value(Some(&name.into()), Some(&value.into()));
            }
            if !self.extensions.is_empty() {
                line.append_switch_with_value(Some(&"load-extension".into()), Some(&self.extensions.as_str().into()));
            }
            // The project's files never leave this computer, so their pages may use what browsers keep for safe addresses. Websites'
            // engine has no such files, and there a network could answer to the name.
            if engine::PAGES_ARE.get() == Some(&rules::Pages::Local) {
                line.append_switch_with_value(Some(&"unsafely-treat-insecure-origin-as-secure".into()), Some(&format!("*{}", rules::FILES).as_str().into()));
            }
        }
        fn browser_process_handler(&self) -> Option<BrowserProcessHandler> {
            Some(Process::new(self.proxy.clone(), self.folder.clone(), !self.extensions.is_empty()))
        }
    }
}

unsafe extern "C" {
    /// Chromium's own word on its version. The crate has only the one that it was made for, and a newer one may run.
    fn cef_version_info(entry: std::os::raw::c_int) -> std::os::raw::c_int;
}

/// Pages can open now.
fn ready() {
    // SAFETY: it takes a number and gives one, and these four are Chromium's version (`cef_version_info.h`).
    let [major, minor, build, patch] = [4, 5, 6, 7].map(|entry| unsafe { cef_version_info(entry) });
    let chromium = format!("{major}.{minor}.{build}.{patch}");
    OUT.say(0, &out::Said::Ready { chromium: &chromium });
}

wrap_browser_process_handler! {
    struct Process { proxy: Proxy, folder: PathBuf, extensions: bool }
    impl BrowserProcessHandler {
        fn on_before_child_process_launch(&self, command_line: Option<&mut CommandLine>) {
            let Some(line) = command_line else { return };
            if cfg!(target_os = "macos") {
                line.append_switch_with_value(Some(&WAY_OUT.into()), Some(&self.proxy.address.port().to_string().as_str().into()));
            }
            if engine::is_own() {
                line.append_switch(Some(&inside::OWN.into()));
            }
        }
        fn on_context_initialized(&self) {
            if self.extensions {
                extensions::watch();
                engine::begin_with_extensions(&self.proxy, || extensions::when_they_run(ready));
            } else {
                engine::begin(ready);
            }
        }
        /// For a window that Chromium makes by itself. Nobody here asks for one.
        fn default_client(&self) -> Option<Client> {
            Some(engine::stranger(self.folder.clone()))
        }
        /// A second one on the same folder: Chromium would open a window here for it.
        fn on_already_running_app_relaunch(&self, _command_line: Option<&mut CommandLine>, _current_directory: Option<&CefString>) -> std::os::raw::c_int {
            1
        }
    }
}

wrap_task! {
    struct Todo { line: String, proxy: Proxy }
    impl Task {
        fn execute(&self) {
            match serde_json::from_str::<Order>(&self.line) {
                Ok(order) => engine::carry_out(order, &self.proxy),
                // Never the line: it may hold what the user typed.
                Err(_) => eprintln!("An order wasn't understood."),
            }
        }
    }
}

/// The app removes its folder too, unless it was killed. Only one that was made for this.
fn leave(folder: &Path) {
    // On Windows Chromium still has some files open in this very program, which go only after it. The app does that, at once or at its
    // next start.
    leave_within(folder, if cfg!(windows) { 3 } else { 20 });
}
fn leave_within(folder: &Path, tries: u32) {
    if !folder.file_name().is_some_and(|n| n.to_string_lossy().starts_with("ngtr-browser-")) {
        return;
    }
    // On Windows nobody can remove what another program still has open, and Chromium's other processes end a moment later.
    for _ in 0..tries {
        if std::fs::remove_dir_all(folder).is_ok() || !folder.exists() {
            // By this the app knows of a folder that was left (`crates/ngtr-engine/src/folder.rs`).
            let _ = std::fs::remove_file(folder.with_extension("in-use"));
            return;
        }
        remove_all_but_open(folder);
        // Locked in on Linux it can only empty its folder. The one outside takes it away once this one is gone (`run`).
        if cfg!(target_os = "linux") && std::fs::read_dir(folder).is_ok_and(|mut left| left.next().is_none()) {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// `remove_dir_all` ends at the first file that it can't remove, and leaves the others too.
fn remove_all_but_open(folder: &Path) {
    for one in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        // A link counts as a file: what it leads to stays.
        if one.file_type().is_ok_and(|t| t.is_dir()) {
            remove_all_but_open(&one.path());
            let _ = std::fs::remove_dir(one.path());
        } else {
            let _ = std::fs::remove_file(one.path());
        }
    }
}

/// Where the system has no dictionaries of its own for it, Chromium gets some from Google as soon as it starts. It looks for the
/// languages in its settings before anything here is asked, so they are written before that: there are none. On Windows it adds
/// the first of the user's by itself, so all of those are never to be loaded.
fn no_dictionaries(folder: &Path, languages: &str) -> std::io::Result<()> {
    let its = folder.join("Default");
    std::fs::create_dir_all(&its)?;
    // The last two are those it has when it is told none.
    let never: Vec<&str> = languages.split(',').filter(|l| !l.is_empty()).chain(["en-US", "en"]).collect();
    let settings = serde_json::json!({ "spellcheck": { "dictionaries": [], "dictionary": "", "blocked_dictionaries": never } });
    std::fs::write(its.join("Preferences"), settings.to_string())
}

/// What it does while it ends.
static ENDS_WITH: Mutex<&str> = Mutex::new("its pages");
fn ends_with(what: &'static str) {
    *ENDS_WITH.lock().unwrap_or_else(|e| e.into_inner()) = what;
}

fn quit(proxy: &Proxy, folder: &Path) {
    post_task(ThreadId::UI, Some(&mut Todo::new(r#""quit""#.into(), proxy.clone())));
    let folder = folder.to_owned();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(5));
        // Nobody may be there to read it, where `eprintln!` would end this thread instead.
        let _ = writeln!(
            std::io::stderr(),
            "It didn't end in time and still waited for {}.",
            ENDS_WITH.lock().unwrap_or_else(|e| e.into_inner())
        );
        // The disk may be what it waits for, and the app doesn't wait for long (`GRACE` in `crates/ngtr-engine`).
        let (done, cleared) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            leave_within(&folder, 5);
            let _ = done.send(());
        });
        let _ = cleared.recv_timeout(Duration::from_millis(500));
        end_now();
    });
}

/// Ends it whatever its other threads do. Windows has each library say goodbye when a program ends as usual, which waits for good
/// where Chromium is stuck in the middle of something.
fn end_now() -> ! {
    #[cfg(windows)]
    let _ = winsafe::HPROCESS::GetCurrentProcess().TerminateProcess(1);
    std::process::exit(1);
}

/// The pipes to the app, taken away from their usual places: Chromium's other processes get those, and must not read orders or
/// write pictures.
#[cfg(unix)]
fn pipes() -> std::io::Result<(File, File)> {
    use rustix::{io::fcntl_dupfd_cloexec, stdio};
    let orders = fcntl_dupfd_cloexec(stdio::stdin(), 3)?;
    let out = fcntl_dupfd_cloexec(stdio::stdout(), 3)?;
    let nothing = File::options().read(true).write(true).open(NOWHERE)?;
    stdio::dup2_stdin(&nothing)?;
    stdio::dup2_stdout(&nothing)?;
    Ok((orders.into(), out.into()))
}
#[cfg(windows)]
fn pipes() -> std::io::Result<(File, File)> {
    use filedescriptor::{FileDescriptor, StdioDescriptor};
    use std::os::windows::io::{AsHandle, OwnedHandle};
    // No other process gets these.
    let orders = std::io::stdin().as_handle().try_clone_to_owned()?;
    let out = std::io::stdout().as_handle().try_clone_to_owned()?;
    // A container of Windows' may not open that place. A pipe whose other end is gone gives and takes nothing either.
    let nothing = || File::options().read(true).write(true).open(NOWHERE).map(OwnedHandle::from);
    let (ends, takes) = (
        || std::io::pipe().map(|(from, _)| from.into()),
        || std::io::pipe().map(|(_, to)| to.into()),
    );
    let places = [
        (StdioDescriptor::Stdin, nothing().or_else(|_| ends())?),
        (StdioDescriptor::Stdout, nothing().or_else(|_| takes())?),
    ];
    for (place, nothing) in places {
        let first = FileDescriptor::redirect_stdio(&nothing, place).map_err(std::io::Error::other)?;
        // Chromium noted its number when it was loaded, and would use whatever got that number next.
        std::mem::forget(first);
    }
    Ok((orders.into(), out.into()))
}

/// The engine itself, until it ends. `sandbox` is what Chromium's starter gives on Windows, and nothing elsewhere.
pub fn run(sandbox: *mut u8) -> u8 {
    let failed = |why: &str| {
        eprintln!("{why}");
        2
    };
    // What a crash leaves behind would have the cookies in it, unsealed.
    #[cfg(unix)]
    {
        use rustix::process::{Resource, Rlimit, getrlimit, setrlimit};
        // Linux hands the memory to a program that collects crashes, such as systemd's, at a limit of 0 too, and only at 1 it doesn't.
        // Where the system allows none at all, nobody may raise it.
        let wanted = u64::from(cfg!(target_os = "linux"));
        let least = Some(getrlimit(Resource::Core).maximum.map_or(wanted, |most| most.min(wanted)));
        let none = Rlimit {
            current: least,
            maximum: least,
        };
        if setrlimit(Resource::Core, none).is_err() {
            return failed("The system would keep what a crash leaves.");
        }
    }
    #[cfg(target_os = "linux")]
    if !linux::sandbox(|path| std::fs::read_to_string(path).ok()) {
        return failed("This system doesn't let Chromium lock its pages in.");
    }
    let (orders, out) = match pipes() {
        Ok(p) => p,
        Err(e) => return failed(&format!("The pipes to the app aren't there: {e}")),
    };
    let mut orders = BufReader::new(orders);
    let mut first = String::new();
    let start = orders
        .read_line(&mut first)
        .map_err(|_| "Nothing said how to start.")
        .and_then(|_| Start::read(&first));
    let start = match start {
        Ok(s) => s,
        Err(why) => return failed(why),
    };
    // From here on the one that goes on reaches nothing but the proxy.
    #[cfg(target_os = "linux")]
    {
        let not = |why| failed(&format!("The system doesn't lock the engine in: {why}"));
        if std::env::args().nth(1).as_deref() == Some(apart::APART) {
            // An AppImage has its program in `/tmp`.
            let Some(own) = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_owned)) else {
                return failed("The program's own path isn't known.");
            };
            let mut folders = vec![own.as_path(), &start.folder];
            folders.extend(start.downloads.as_deref());
            folders.extend(start.extensions.iter().map(|e| e.folder.as_path()));
            if let Err(why) = apart::lock(start.proxy.address, &folders, orders.get_ref()) {
                return not(why);
            }
        } else {
            let ended = apart::start(&first, orders, out, start.proxy.address).unwrap_or_else(not);
            // In `/tmp` the other one can empty its folder, and only this one take it away.
            leave(&start.folder);
            return ended;
        }
    }
    drop(first);
    let languages = start.languages();
    let Start {
        pages,
        proxy,
        folder,
        downloads,
        certificates,
        cookies,
        sites,
        extensions,
        ..
    } = start;
    engine::PAGES_ARE.get_or_init(|| pages);
    engine::CERTIFICATES.get_or_init(|| certificates);
    // Nor do the user's own pages keep anything.
    if let Some(cookies) = cookies.filter(|_| pages == rules::Pages::Web) {
        engine::COOKIES.get_or_init(|| Some(cookies).into());
    }
    engine::SITES.get_or_init(|| sites && pages == rules::Pages::Web);
    // The user's own pages download nothing.
    if let Some(downloads) = downloads.filter(|_| pages == rules::Pages::Web) {
        engine::DOWNLOADS.get_or_init(|| downloads);
    }

    let args = Args::new();
    #[cfg(target_os = "macos")]
    {
        let Ok(here) = std::env::current_exe() else {
            return failed("The program's own path isn't known.");
        };
        // It is in Contents/MacOS of its app. From here on the engine reaches nothing but the proxy.
        let Some(app) = here.ancestors().nth(3) else {
            return failed("The program isn't in an app.");
        };
        if let Err(why) = lock::engine(proxy.address.port(), app) {
            return failed(&format!("The system doesn't lock the engine in: {why}"));
        }
        let loader = library_loader::LibraryLoader::new(&here, false);
        if !loader.load() {
            return failed("Chromium isn't where it belongs.");
        }
        // It would unload Chromium when it goes.
        std::mem::forget(loader);
    }
    let _ = api_hash(sys::CEF_API_VERSION_LAST, 0);
    #[cfg(target_os = "macos")]
    mac::application();

    if cfg!(not(target_os = "macos")) && no_dictionaries(&folder, &languages).is_err() {
        return failed("Its folder can't be written.");
    }

    let extensions = match extensions::loadable(&extensions, &folder) {
        Ok(all) => all,
        Err(_) => return failed("Its folder can't be written."),
    };

    // Inside another app, as in ours, Chromium would take that one for its own on macOS and look for its parts there.
    let own = std::env::current_exe()
        .ok()
        .filter(|_| cfg!(target_os = "macos"))
        .and_then(|here| here.ancestors().nth(3).map(Path::to_owned))
        .unwrap_or_default();
    let framework = if cfg!(target_os = "macos") {
        own.join("Contents/Frameworks/Chromium Embedded Framework.framework")
    } else {
        own.clone()
    };
    // On macOS and Windows Chromium finds it by itself.
    let helper = match std::env::current_exe() {
        Ok(here) if cfg!(target_os = "linux") => here.with_file_name("ngtr-browser-helper").to_string_lossy().into_owned(),
        _ => String::new(),
    };
    let settings = Settings {
        windowless_rendering_enabled: 1,
        // Nobody who starts this program can switch anything of Chromium's on or off.
        command_line_args_disabled: 1,
        root_cache_path: folder.to_string_lossy().as_ref().into(),
        // Addresses would be in a log. Some parts of Chromium write one all the same, so it goes nowhere.
        log_severity: LogSeverity::DISABLE,
        log_file: LOG.into(),
        browser_subprocess_path: helper.as_str().into(),
        main_bundle_path: own.to_string_lossy().as_ref().into(),
        framework_dir_path: framework.to_string_lossy().as_ref().into(),
        // A script hears only the first: pages are in a private context, where Chromium says no more.
        accept_language_list: languages.as_str().into(),
        ..Default::default()
    };
    if initialize(
        Some(args.as_main_args()),
        Some(&settings),
        Some(&mut Engine::new(proxy.clone(), folder.clone(), extensions)),
        sandbox,
    ) != 1
    {
        return failed("Chromium didn't start.");
    }
    let writer = std::thread::spawn({
        let (proxy, folder) = (proxy.clone(), folder.clone());
        move || {
            if OUT.write(out).is_err() {
                quit(&proxy, &folder);
            }
        }
    });
    engine::watch();
    let its = folder.clone();
    std::thread::spawn(move || {
        for line in orders.lines().map_while(Result::ok) {
            post_task(ThreadId::UI, Some(&mut Todo::new(line, proxy.clone())));
        }
        // The app is gone, or says no more.
        quit(&proxy, &its);
    });
    run_message_loop();
    ends_with("Chromium");
    hold::over();
    // What was stored in the last second.
    extensions::tell();
    shutdown();
    engine::leave_none();
    ends_with("the app to read");
    OUT.end();
    let _ = writer.join();
    ends_with("its folder");
    leave(&folder);
    0
}
