//! One website in a real window, opened as the app opens it. `websites.mjs` starts it, gives the way out on standard input
//! as `host port user password`, and reads what happens here.

use std::path::PathBuf;

use everglass::Through;
use everglass::prelude::*;
use ngtr_app::websites;

struct Trial {
    first: String,
    way: Through,
    profile: Option<String>,
    /// The folders of extensions for that profile.
    extensions: Vec<PathBuf>,
    /// The windows it opened.
    windows: Vec<u64>,
    /// How often it was pressed, and how many windows it opened. Each press opens the next one, unless the page is too busy for it.
    pressed: u32,
    opened: u32,
}

/// As many as `websites.mjs` has windows to open, and how often it is pressed for them at most: for as long as it stays there.
const WINDOWS: u32 = 5;
const PRESSES: u32 = 65;

#[derive(Clone)]
enum Msg {
    Page(WebEvent),
    /// In a window it opened.
    Inside(u64, WebEvent),
    Press,
    Late,
}

impl App for Trial {
    type Msg = Msg;

    fn start(&mut self, cx: &mut Cx<Msg>) {
        cx.after(170.0, Msg::Late);
    }

    fn update(&mut self, m: Msg, cx: &mut Cx<Msg>) {
        match m {
            Msg::Late => {
                println!("late");
                cx.quit();
            }
            Msg::Press => {
                self.pressed += 1;
                if self.opened < WINDOWS {
                    cx.web("page", WebDo::Press { x: 5.0, y: 5.0, clicks: 1 });
                }
                if self.opened < WINDOWS && self.pressed < PRESSES {
                    cx.after(0.7, Msg::Press);
                }
            }
            // It never ends loading: some of what it asks for gets no answer.
            Msg::Page(WebEvent::Title(t)) if t == "begun" => cx.after(1.5, Msg::Press),
            Msg::Page(WebEvent::Window { id, url }) => {
                println!("window {id} {url}");
                self.windows.push(id);
                self.opened += 1;
            }
            Msg::Inside(id, WebEvent::Closed) => {
                println!("closed {id}");
                self.windows.retain(|w| *w != id);
            }
            Msg::Inside(id, e) => println!("  {id}: {e:?}"),
            Msg::Page(WebEvent::Title(t)) if t == "ended" => {
                println!("ended");
                cx.quit();
            }
            Msg::Page(WebEvent::Unreachable { url, why }) => {
                println!("unreachable {url} {why:?}");
                if let Some(Ok(at)) = url.rsplit_once('-').map(|(_, n)| n.parse::<u32>()) {
                    cx.web("page", WebDo::Go(format!("http://site.test/step-{}", at + 1)));
                }
            }
            Msg::Page(WebEvent::Extensions(all)) => {
                for (folder, became) in self.extensions.iter().zip(all) {
                    let name = folder.file_name().unwrap_or_default().display();
                    match became {
                        Ok(_) => println!("extension {name} loaded"),
                        Err(why) => println!("extension {name} refused: {why}"),
                    }
                }
            }
            Msg::Page(WebEvent::Refused(ask)) => println!("refused {ask:?}"),
            Msg::Page(e) => println!("  {e:?}"),
        }
    }

    fn view(&self, env: &Env) -> El<Msg> {
        let mut page = websites::page(&self.first, self.way.clone()).unseen(400.0, 300.0);
        if let Some(name) = &self.profile {
            page = page.profile(name.clone());
        }
        if !self.extensions.is_empty() {
            page = page.extensions(self.extensions.iter().map(Extension::new));
        }
        let page = web(page).key("page").label("Page").size(0.0, 0.0).on_web(Msg::Page);
        let windows = self.windows.iter().map(|&id| {
            let page = websites::opened(id).unseen(400.0, 300.0);
            web(page)
                .key(format!("window-{id}"))
                .label("Window")
                .size(0.0, 0.0)
                .on_web(move |e| Msg::Inside(id, e))
        });
        col().w_full().h_full().fill(env.theme.background).child(page).children(windows)
    }

    fn first_window(&self) -> Window {
        Window::new("", "Websites", 400.0, 120.0)
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut line = String::new();
    std::io::stdin().read_line(&mut line)?;
    let [host, port, user, password] = line.split_whitespace().collect::<Vec<_>>()[..] else {
        return Err("Run it with websites.mjs.".into());
    };
    let way = Through::new(host, port.parse()?).sign_in(user, password);
    let first = std::env::args().nth(1).ok_or("Which address?")?;
    everglass::run(
        "Websites",
        Trial {
            first,
            way,
            profile: std::env::args().nth(2),
            extensions: std::env::args().skip(3).map(PathBuf::from).collect(),
            windows: Vec::new(),
            pressed: 0,
            opened: 0,
        },
    )
}
