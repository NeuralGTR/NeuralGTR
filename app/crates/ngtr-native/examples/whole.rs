//! The whole app without a screen: its own window code and its real host, used one step a line from standard input.
//! `app/crates/ngtr-native/tests/whole/` drives it with a made-up provider. What would leave the app (a file opened by the system,
//! the clipboard, the system's keychain) stays inside, so it never touches what is the user's.
//!
//! A line is a step of Everglass (`click #send`), or one of these: `/look`, `/until SELECTOR` and `/gone SELECTOR` (30 seconds at most),
//! `/live` (until its host answers), `/picture FILE`, `/colour SELECTOR X Y` (what is seen there), `/audit`, `/notices`, `/links`, `/windows`, `/outside` (what would have left), `/again`
//! (closes the app and starts it), `/asked` (until the keychain that `NGTR_KEYCHAIN` makes is asked) and `/answer` (it answers), `/quit`. Each is answered with lines that end with one of `ok` or `no: WHY`.

use std::any::Any;
use std::collections::HashMap;
use std::error::Error;
use std::io::{BufRead, Write};
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use everglass::agent::Session;
use keyring_core::api::CredentialStoreApi;
use keyring_core::{CredentialStore, Entry};
use ngtr_app::engine_pages::Engines;
use ngtr_app::windows::{Saved, Windows};
use ngtr_app::words::Words;
use ngtr_app::{Desk, link};
use ngtr_client::{Client, FromHost};
use ngtr_host::{AppHost, HostProcess};
use ngtr_keychain::Keychain;
use ngtr_protocol::{Answer, Ask, Secret};
use tokio::runtime::Runtime;
use tokio::sync::mpsc::unbounded_channel;

type Outside = Arc<Mutex<Vec<String>>>;
type Kept = Arc<Mutex<Saved>>;

struct Whole {
    runtime: Runtime,
    host: AppHost,
    keys: Arc<CredentialStore>,
    answer: Arc<Mutex<Its>>,
    outside: Outside,
    kept: Kept,
}

const SERVICE: &str = "NeuralGTR trial";

/// The app's own pages in the browser engine that `NGTR_ENGINE` names, as `NEURALGTR_OWN_PAGES=engine` has it in the app.
fn engines(data: &std::path::Path) -> Option<Engines> {
    let engines = Engines::new(std::env::var_os("NGTR_ENGINE")?.into(), data);
    engines.draw_own();
    Some(engines)
}

/// The colour that is seen at a place on what a selector names.
fn colour(s: &mut Session, what: &str) -> Result<String, String> {
    let usage = "Give a selector and two numbers.";
    let (rest, y) = what.rsplit_once(' ').ok_or(usage)?;
    let (its, x) = rest.rsplit_once(' ').ok_or(usage)?;
    let (x, y): (f64, f64) = (x.parse().map_err(|_| usage)?, y.parse().map_err(|_| usage)?);
    let rect = s.find(its).map_err(|e| e.to_string())?.rect;
    let (scale, picture) = (s.app().env().scale, s.picture());
    let at = (((rect.y0 + y) * scale) as usize * picture.width as usize + ((rect.x0 + x) * scale) as usize) * 4;
    let seen = picture.rgba.get(at..at + 3).ok_or("It is outside the window.")?;
    Ok(format!("{} {} {}", seen[0], seen[1], seen[2]))
}

/// The made-up keychain's one key, kept in the trial's own folder so that a real restart finds it again.
fn key(keys: &Arc<CredentialStore>, file: &std::path::Path) -> Result<(), Box<dyn Error>> {
    let entry = Entry::new_in_store(keys, SERVICE, "sealing key")?;
    match (entry.get_secret(), std::fs::read(file)) {
        (Ok(key), _) => std::fs::write(file, key)?,
        (Err(_), Ok(key)) => entry.set_secret(&key)?,
        _ => {}
    }
    Ok(())
}

/// The keychain as `NGTR_KEYCHAIN` has it at the start: `late` answers once `/answer` says so, as when the system asks the user first, and
/// `no` is what the app gets when they refuse. No time is counted: the app's clock here goes slower than the real one on a busy machine.
#[derive(Debug)]
struct Asking {
    keys: Arc<CredentialStore>,
    refused: bool,
    answer: Arc<Mutex<Its>>,
}

#[derive(Debug, Default)]
struct Its {
    asked: bool,
    given: bool,
}

impl CredentialStoreApi for Asking {
    fn vendor(&self) -> String {
        self.keys.vendor()
    }

    fn id(&self) -> String {
        self.keys.id()
    }

    fn build(&self, service: &str, user: &str, modifiers: Option<&HashMap<&str, &str>>) -> keyring_core::Result<Entry> {
        self.answer.lock().unwrap().asked = true;
        while !self.answer.lock().unwrap().given {
            std::thread::sleep(Duration::from_millis(10));
        }
        if self.refused {
            return Err(keyring_core::Error::NoStorageAccess("The user said no.".into()));
        }
        self.keys.build(service, user, modifiers)
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

fn keychain(keys: Arc<CredentialStore>, answer: Arc<Mutex<Its>>) -> Keychain {
    let refused = match std::env::var("NGTR_KEYCHAIN").as_deref() {
        Ok("late") => false,
        Ok("no") => true,
        _ => return Keychain::in_store(keys, SERVICE),
    };
    Keychain::in_store(Arc::new(Asking { keys, refused, answer }), SERVICE)
}

/// What the installed app answers with the system (`src/system.rs`). None is for the window.
fn answered(ask: &Ask) -> Option<Answer> {
    Some(match ask {
        Ask::KeepAwake { .. } | Ask::LetSleep { .. } | Ask::OpenPath { .. } | Ask::Reveal { .. } | Ask::Beep {} => Answer::Done,
        Ask::ReadClipboard {} => Answer::Text {
            text: Secret(String::new()),
        },
        Ask::ResolveProxy { .. } => Answer::Proxy { proxy: "DIRECT".into() },
        _ => return None,
    })
}

impl Whole {
    fn open(&self) -> (Client, Session, Option<Engines>) {
        // A folder of its own for everything that a program keeps for the user.
        let env = std::env::vars_os().filter(|(name, _)| name != "NGTR_WHOLE_NODE");
        let (client, mut from_host) = Client::start_own(self.host.process(env), HostProcess::retry(), self.runtime.handle());
        let (window, to_window) = unbounded_channel();
        let outside = self.outside.clone();
        self.runtime.spawn(async move {
            while let Some(message) = from_host.recv().await {
                let message = match message {
                    FromHost::Question(q) => match answered(&q.ask) {
                        Some(answer) => {
                            outside.lock().unwrap().push(format!("{:?}", q.ask));
                            q.answer(answer);
                            continue;
                        }
                        None => FromHost::Question(q),
                    },
                    other => other,
                };
                if window.send(message).is_err() {
                    return;
                }
            }
        });
        let keychain = Some(keychain(self.keys.clone(), self.answer.clone()));
        let engines = engines(&self.host.data);
        let connect = link::connect(client.clone(), to_window, keychain, engines.clone(), self.runtime.handle().clone());
        let (kept, places) = (self.kept.clone(), self.kept.lock().unwrap().clone());
        let language = Words::chosen(&self.host.data).unwrap_or("en");
        let app = Windows::new(
            language,
            Desk::new(language, connect),
            places,
            Box::new(move |s| *kept.lock().unwrap() = s.clone()),
        );
        (client, everglass::test(app), engines)
    }

    fn close(&self, client: &Client, engines: Option<&Engines>) -> Duration {
        let since = Instant::now();
        // As long as the installed app gives it.
        let _ = self
            .runtime
            .block_on(async { tokio::time::timeout(Duration::from_secs(6), client.close()).await });
        if let Some(engines) = engines {
            engines.close();
        }
        since.elapsed()
    }
}

fn wait(s: &mut Session, there: impl Fn(&mut Session) -> bool) -> Result<String, String> {
    let since = Instant::now();
    while !there(s) {
        if since.elapsed() > Duration::from_secs(30) {
            return Err("it never came".into());
        }
        s.wait(0.02);
        std::thread::sleep(Duration::from_millis(10));
    }
    Ok(format!("{} ms", since.elapsed().as_millis()))
}

fn main() -> Result<(), Box<dyn Error>> {
    let given: Vec<PathBuf> = std::env::args_os().skip(1).map(PathBuf::from).collect();
    let [node, script, data] = &given[..] else {
        return Err("Give Node, app-host.js and a data folder.".into());
    };
    let home = std::env::var_os("HOME").unwrap_or_default();
    if !data.starts_with(&home) || std::env::var_os("NGTR_WHOLE").is_none() {
        return Err("Start it with NGTR_WHOLE=1 and a HOME of its own that has the data folder in it.".into());
    }
    let whole = Whole {
        runtime: tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build()?,
        host: AppHost {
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
        },
        keys: keyring_core::mock::Store::new()?,
        answer: Arc::default(),
        outside: Outside::default(),
        kept: Kept::default(),
    };
    let (line, lines) = channel();
    std::thread::spawn(move || {
        for l in std::io::stdin().lock().lines().map_while(Result::ok) {
            if line.send(l).is_err() {
                return;
            }
        }
    });
    let kept_key = data.join("trial-key");
    key(&whole.keys, &kept_key)?;
    let (mut client, mut s, mut engines) = whole.open();
    while let Some(line) = next(&mut s, &lines) {
        let (word, rest) = line.split_once(' ').unwrap_or((&line, ""));
        let said = match word {
            "/look" => Ok(s.look()),
            "/until" => wait(&mut s, |s| s.find(rest).is_ok()),
            "/gone" => wait(&mut s, |s| s.find(rest).is_err()),
            "/live" => wait(&mut s, |_| client.state().is_live()),
            "/picture" => std::fs::write(rest, s.png()).map(|()| String::new()).map_err(|e| e.to_string()),
            "/colour" => colour(&mut s, rest),
            "/audit" => Ok(s.audit().iter().map(|f| format!("{f:?}\n")).collect()),
            "/notices" => Ok(format!("{:?}", s.notices())),
            "/links" => Ok(format!("{:?}", s.opened())),
            "/windows" => {
                let ended = s.ended();
                Ok(format!("{:?} ended {ended} hidden {}", s.windows(), s.hidden()))
            }
            "/outside" => Ok(whole.outside.lock().unwrap().drain(..).map(|o| o + "\n").collect()),
            "/asked" => wait(&mut s, |_| whole.answer.lock().unwrap().asked),
            "/answer" => {
                whole.answer.lock().unwrap().given = true;
                Ok(String::new())
            }
            "/again" => {
                let took = whole.close(&client, engines.as_ref());
                (client, s, engines) = whole.open();
                Ok(format!("closed in {} ms", took.as_millis()))
            }
            "/quit" => break,
            _ => s.step(&line).map(|()| String::new()),
        };
        let said = match word {
            "/until" | "/gone" | "/live" => said.map_err(|why| format!("{why}; its connection: {:?}", client.state())),
            _ => said,
        };
        // A first secret makes the key.
        key(&whole.keys, &kept_key)?;
        let mut out = std::io::stdout().lock();
        match said {
            Ok(said) => writeln!(out, "{}\nok", said.trim_end())?,
            Err(why) => writeln!(out, "no: {}", why.replace('\n', " | "))?,
        }
        out.flush()?;
    }
    println!("closed in {} ms\nok", whole.close(&client, engines.as_ref()).as_millis());
    Ok(())
}

/// The next line. The app goes on while there is none, as a real one does.
fn next(s: &mut Session, lines: &Receiver<String>) -> Option<String> {
    loop {
        match lines.recv_timeout(Duration::from_millis(30)) {
            Ok(line) => return Some(line),
            Err(RecvTimeoutError::Timeout) => s.wait(0.03),
            Err(RecvTimeoutError::Disconnected) => return None,
        }
    }
}
