//! The browser engine through the whole app: its own window code, its real host and the built engine, without a screen.
//! `app/browser/test/window.test.mjs` starts it, with a dev server for the page, and reads what happened.

use std::error::Error;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use everglass::Input;
use everglass::agent::Session;
use ngtr_app::engine_pages::Engines;
use ngtr_app::windows::{Saved, Windows};
use ngtr_app::{Desk, link};
use ngtr_client::{Client, FromHost};
use ngtr_host::{AppHost, HostProcess};
use ngtr_protocol::{Answer, Ask};
use serde_json::Value;
use tokio::sync::mpsc::unbounded_channel;

/// The colour of the page in window.test.mjs, and of its button once it was pressed.
const PAPER: [u8; 3] = [230, 160, 30];
const PRESSED: [u8; 3] = [20, 120, 200];

struct Trial {
    s: Session,
    since: Instant,
}

impl Trial {
    fn until(&mut self, what: &str, there: impl Fn(&mut Session) -> bool) {
        let since = Instant::now();
        while !there(&mut self.s) {
            assert!(
                since.elapsed() < Duration::from_secs(30),
                "it never came: {what}\n{}",
                self.s.look()
            );
            self.s.wait(0.02);
            std::thread::sleep(Duration::from_millis(10));
        }
        println!("{what}: {} ms", self.since.elapsed().as_millis());
    }

    /// Opens an address as a person does, and waits until its page is seen.
    fn open(&mut self, url: &str) {
        self.fill(url);
        self.step("key Enter");
        self.until("the page", |s| titled(s, "Shop") && is(colour(s, 300.0, 400.0), PAPER));
    }

    /// Presses what is there, or comes once the host has said something.
    fn press(&mut self, what: &str) {
        self.until(what, |s| s.find(what).is_ok());
        self.step(&format!("click {what}"));
    }

    fn step(&mut self, step: &str) {
        self.s.step(step).unwrap_or_else(|e| panic!("{step}: {e}\n{}", self.s.look()));
        self.s.wait(0.05);
    }

    fn fill(&mut self, address: &str) {
        self.until("the address", |s| s.find("#browser-address").is_ok());
        self.s
            .fill("#browser-address", address)
            .unwrap_or_else(|e| panic!("the address: {e}\n{}", self.s.look()));
        self.s.wait(0.05);
    }
}

/// The page's own element, by the start of its name: the rest is the host's.
fn page(s: &mut Session) -> Option<String> {
    let look = s.look();
    let at = look.find("#engine-page-")?;
    look[at..].split_whitespace().next().map(str::to_owned)
}

/// The colour that is seen at a place on the page.
fn colour(s: &mut Session, x: f64, y: f64) -> Option<[u8; 3]> {
    let its = page(s)?;
    let rect = s.find(&its).ok()?.rect;
    let (scale, picture) = (s.app().env().scale, s.picture());
    let at = (((rect.y0 + y) * scale) as usize * picture.width as usize + ((rect.x0 + x) * scale) as usize) * 4;
    picture.rgba.get(at..at + 3)?.try_into().ok()
}

fn is(seen: Option<[u8; 3]>, wanted: [u8; 3]) -> bool {
    seen.is_some_and(|c| c.iter().zip(wanted).all(|(a, b)| a.abs_diff(b) < 12))
}

fn titled(s: &mut Session, title: &str) -> bool {
    page(s).and_then(|p| s.find(&p).ok()).is_some_and(|p| p.name == title)
}

fn main() -> Result<(), Box<dyn Error>> {
    let given: Vec<PathBuf> = std::env::args_os().skip(1).map(PathBuf::from).collect();
    let [node, script, data, folder, stop, engine, url] = &given[..] else {
        return Err("Run it with window.test.mjs.".into());
    };
    let (folder, url) = (folder.display().to_string(), url.display().to_string());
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
                // The user of this trial has one folder.
                FromHost::Question(q) => match &q.ask {
                    Ask::OpenDialog(_) => {
                        q.answer(Answer::Paths {
                            paths: vec![folder.clone()],
                        });
                        continue;
                    }
                    Ask::ResolveProxy { .. } => {
                        q.answer(Answer::Proxy { proxy: "DIRECT".into() });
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
    let app = Windows::new("en", Desk::new("en", connect), Saved::default(), Box::new(|_| {}));
    let mut t = Trial {
        s: everglass::test(app),
        since: Instant::now(),
    };
    t.until("live", |_| client.state().is_live());
    // The app begins with the chats, once they are read.
    t.until("the chats", |s| s.find("#to-code").is_ok());
    t.until("the welcome", |s| s.find("#welcome").is_ok());
    // It closes when the host says so.
    t.step("key Escape");
    t.until("the welcome gone", |s| s.find("#welcome").is_err());
    t.press("#to-code");
    t.press("#open-folder");
    t.press("#pick-folder");
    t.until("the folder", |s| s.step("click #folders-save").is_ok());
    t.until("the session", |s| {
        s.find("#toggle-panel").is_ok() || s.find("#side-browser").is_ok()
    });
    if t.s.find("#side-browser").is_err() {
        t.press("#toggle-panel");
    }
    t.press("#side-browser");
    t.open(&url);

    let its = page(&mut t.s).ok_or("There is no page.")?;
    t.step(&format!("click-at {its} 50 30"));
    t.until("its button pressed", |s| titled(s, "Pressed") && is(colour(s, 50.0, 30.0), PRESSED));
    t.step(&format!("click-at {its} 50 80"));
    t.until("a place to write", |s| s.app().caret().is_some());
    t.s.type_text("Ada")?;
    t.until("what was typed", |s| titled(s, "Wrote Ada"));
    t.s.app().handle(Input::Preedit {
        text: "にほん".into(),
        selected: None,
    });
    t.until("what is composed", |s| titled(s, "Wrote Adaにほん"));
    t.s.app().handle(Input::Preedit {
        text: String::new(),
        selected: None,
    });
    t.s.app().handle(Input::Text("日本".into()));
    t.until("what came of it", |s| titled(s, "Wrote Ada日本"));
    let all = if cfg!(target_os = "macos") { "cmd+a" } else { "ctrl+a" };
    t.s.key(all)?;
    t.s.type_text("x")?;
    t.until("all of it written over", |s| titled(s, "Wrote x"));
    t.step(&format!("scroll {its} 200"));
    t.until("scrolled", |s| titled(s, "Scrolled"));
    t.step("set size 1400x900");
    t.until("drawn in a larger window", |s| {
        let bottom = page(s).and_then(|p| s.find(&p).ok()).map(|p| p.rect.height() - 5.0);
        bottom.is_some_and(|y| y > 600.0 && is(colour(s, 300.0, y), PAPER))
    });

    // A page that never stops saying things doesn't hold up what the user asks of the host.
    let busy = format!("{url}/busy");
    t.fill(&busy);
    t.step("key Enter");
    t.until("the busy page", |s| {
        page(s).and_then(|p| s.find(&p).ok()).is_some_and(|p| p.name.starts_with("Busy"))
    });
    for _ in 0..20 {
        t.s.wait(0.1);
        std::thread::sleep(Duration::from_millis(50));
        let asked = Instant::now();
        runtime.block_on(client.call::<Value>("app:info", None))?;
        assert!(
            asked.elapsed() < Duration::from_secs(1),
            "the host answered after {:?}",
            asked.elapsed()
        );
    }

    // The host crashes, and its pages are gone with it. The next one has a new engine. What is half typed stays.
    t.fill("half an addr");
    std::fs::write(stop, "")?;
    t.until("the host gone", |_| !client.state().is_live());
    t.until("its page gone", |s| page(s).is_none());
    std::fs::remove_file(stop)?;
    t.until("the host again", |_| client.state().is_live());
    t.s.type_text("ess")?;
    t.until("what was typed before", |s| {
        s.find("#browser-address")
            .is_ok_and(|a| a.value.as_deref() == Some("half an address"))
    });
    t.open(&url);
    runtime.block_on(client.close());
    engines.close();
    println!("ended");
    Ok(())
}
