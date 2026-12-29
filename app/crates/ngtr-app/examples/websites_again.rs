//! A website in a real window whose host starts again: every page is closed, and the next one has another way out and the
//! same profile. `websites_again.mjs` starts it, gives a line `host port user password` for each way, and reads what
//! happens here.

use everglass::Through;
use everglass::prelude::*;
use ngtr_app::websites;

struct Trial {
    ways: Vec<Through>,
    /// Which of them the page has.
    at: usize,
    open: bool,
}

#[derive(Clone)]
enum Msg {
    /// From the page of this way.
    Page(usize, WebEvent),
    Open,
    /// It took too long with this way.
    Late(usize),
}

/// How long the host is away: hardly at all, then as long as it may take to start.
const AWAY: [f64; 2] = [0.5, 3.0];

impl Trial {
    fn next(&mut self, cx: &mut Cx<Msg>) {
        self.open = false;
        self.at += 1;
        if self.at < self.ways.len() {
            cx.after(AWAY[(self.at - 1) % AWAY.len()], Msg::Open);
        } else {
            cx.quit();
        }
    }
}

impl App for Trial {
    type Msg = Msg;

    fn start(&mut self, cx: &mut Cx<Msg>) {
        cx.after(0.0, Msg::Open);
    }

    fn update(&mut self, m: Msg, cx: &mut Cx<Msg>) {
        match m {
            Msg::Open => {
                self.open = true;
                cx.after(20.0, Msg::Late(self.at));
            }
            Msg::Late(of) if of == self.at && self.open => {
                println!("{of} late");
                self.next(cx);
            }
            Msg::Page(of, WebEvent::Title(t)) if of == self.at && t == "here" => {
                println!("{of} here");
                self.next(cx);
            }
            Msg::Page(of, e) => println!("  {of}: {e:?}"),
            Msg::Late(_) => {}
        }
    }

    fn view(&self, env: &Env) -> El<Msg> {
        let at = self.at;
        let page = self.ways.get(at).filter(|_| self.open).map(|way| {
            let page = websites::page("http://site.test/", way.clone())
                .profile("again")
                .unseen(400.0, 300.0);
            web(page)
                .key(format!("page-{at}"))
                .label("Page")
                .size(0.0, 0.0)
                .on_web(move |e| Msg::Page(at, e))
        });
        col().w_full().h_full().fill(env.theme.background).maybe(page)
    }

    fn first_window(&self) -> Window {
        Window::new("", "Websites", 400.0, 120.0)
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut ways = Vec::new();
    for line in std::io::stdin().lines() {
        let line = line?;
        let [host, port, user, password] = line.split_whitespace().collect::<Vec<_>>()[..] else {
            return Err("Run it with websites_again.mjs.".into());
        };
        ways.push(Through::new(host, port.parse()?).sign_in(user, password));
    }
    everglass::run("Websites", Trial { ways, at: 0, open: false })
}
