//! One website in a real window, opened as the app opens it. `websites.mjs` starts it, gives the way out on standard input
//! as `host port user password`, and reads what happens here.

use everglass::Through;
use everglass::prelude::*;
use ngtr_app::websites;

struct Trial {
    first: String,
    way: Through,
    profile: Option<String>,
}

#[derive(Clone)]
enum Msg {
    Page(WebEvent),
    Late,
}

impl App for Trial {
    type Msg = Msg;

    fn start(&mut self, cx: &mut Cx<Msg>) {
        cx.after(110.0, Msg::Late);
    }

    fn update(&mut self, m: Msg, cx: &mut Cx<Msg>) {
        match m {
            Msg::Late => {
                println!("late");
                cx.quit();
            }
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
            Msg::Page(WebEvent::Refused(ask)) => println!("refused {ask:?}"),
            Msg::Page(e) => println!("  {e:?}"),
        }
    }

    fn view(&self, env: &Env) -> El<Msg> {
        let mut page = websites::page(&self.first, self.way.clone()).unseen(400.0, 300.0);
        if let Some(name) = &self.profile {
            page = page.profile(name.clone());
        }
        let page = web(page).key("page").label("Page").size(0.0, 0.0).on_web(Msg::Page);
        col().w_full().h_full().fill(env.theme.background).child(page)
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
        },
    )
}
