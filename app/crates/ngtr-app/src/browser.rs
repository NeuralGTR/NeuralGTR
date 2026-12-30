//! The panel's **Browser** tab (`web/src/components/code/browser-panel.tsx`, docs/product/code.md#the-agent-browser): the
//! built-in browser of a project, which the user and the agent share. What there is, is the host's `BrowserState`; this keeps what
//! only the panel knows, such as what is being typed. Drawn in `browser_view.rs`; the pages are in `web_pages.rs`.

use everglass::prelude::*;
use serde::Deserialize;
use serde_json::{Value, json};
use url::Url;

use crate::browser_settings::Info;
use crate::chats_settings::Setup;
use crate::desk::{Desk, Msg, Out, Panel, Tag};
use crate::engine_pages::FetchAsk;
use crate::joins::read;

/// The address field, which shortcuts go to.
pub(crate) const ADDRESS: &str = "browser-address";
pub(crate) const FIND: &str = "browser-find";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Kind {
    Local,
    Web,
}

/// `BrowserTab` in `web/src/lib/browser/state.ts`.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Tab {
    pub id: String,
    pub kind: Kind,
    pub title: String,
    pub url: String,
    pub loading: bool,
    pub audible: bool,
    pub muted: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Saving {
    Asking,
    Running,
    Done,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Download {
    pub id: String,
    pub name: String,
    pub site: String,
    pub state: Saving,
    pub received: u64,
    /// 0 when the site doesn't say.
    pub total: u64,
    /// It is there, but the system won't warn before it first runs.
    #[serde(default)]
    pub unmarked: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Problem {
    pub kind: String,
    pub url: String,
    pub code: String,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Found {
    /// -1 where the system doesn't count them.
    pub matches: i64,
    pub at: i64,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Agent {
    pub tab: String,
    pub busy: bool,
}

/// `BrowserState`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct State {
    pub project: String,
    pub open: bool,
    pub url: String,
    pub loading: bool,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    #[serde(default)]
    opened: bool,
    pub tabs: Vec<Tab>,
    pub active: Option<String>,
    /// The page of the active tab, by the number its orders have.
    #[serde(default)]
    pub view: Option<String>,
    pub kind: Option<Kind>,
    pub zoom: i64,
    pub problem: Option<Problem>,
    pub notice: Option<String>,
    pub find: Option<Found>,
    pub downloads: Vec<Download>,
    pub agent: Option<Agent>,
    pub held: bool,
    elsewhere: Option<String>,
    /// This app opens no websites.
    #[serde(default)]
    pub local_only: bool,
    command: Option<String>,
}

impl State {
    /// How it is in a host that has just started, until that says so itself.
    fn without_tabs(self) -> State {
        State {
            project: self.project,
            local_only: self.local_only,
            zoom: 100,
            open: false,
            url: String::new(),
            loading: false,
            can_go_back: false,
            can_go_forward: false,
            opened: false,
            tabs: Vec::new(),
            active: None,
            view: None,
            kind: None,
            problem: None,
            notice: None,
            find: None,
            downloads: Vec::new(),
            agent: None,
            held: false,
            elsewhere: None,
            command: None,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Visit {
    pub url: String,
    pub title: String,
    pub at: i64,
}

/// What the address field offers while the user types.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Suggestions {
    pub does: String,
    pub engine: String,
    pub visits: Vec<Visit>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sheet {
    Downloads,
    History,
}

/// What a question to the host was, with its number where only the latest answer counts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Asked {
    State,
    Suggest(u64),
    History(u64),
    Recent,
    Site,
    Cleared,
}

#[derive(Debug, Clone)]
pub enum Browse {
    Type(String),
    /// Opens what was typed, or the suggestion the arrows are on.
    Go,
    /// The keyboard goes to the address.
    Address,
    /// Leaves the address as it is.
    Leave,
    /// The arrows, among the suggestions.
    Row(i32),
    Open(String),
    New,
    CloseNew,
    Select(String),
    Close(String),
    /// Something the host does by its name alone: `back`, `mute`, `find-stop`.
    Do(&'static str),
    Zoom(&'static str),
    About,
    Find,
    FindEnd,
    Words(String),
    Next {
        back: bool,
    },
    Sheet(Option<Sheet>),
    Search(String),
    Sure(bool),
    Clear,
    Download {
        id: String,
        show: bool,
    },
    /// The agent may go on, or not.
    Agent(bool),
    /// This site has to ask again: for this permission, or for the agent.
    Forget {
        site: String,
        permission: Option<String>,
    },
    Dismiss,
    /// The page has the keyboard now, or lost it.
    Typed(bool),
    /// About the engine's download.
    Engine(FetchAsk),
}

#[derive(Default)]
pub(crate) struct Browser {
    /// Whose browser it is.
    project: Option<String>,
    asked: bool,
    pub state: Option<State>,
    pub error: Option<String>,
    /// A website that was typed where this app opens none.
    pub elsewhere: Option<String>,
    /// A new tab: the start page, until something is opened in it.
    pub fresh: bool,
    pub sheet: Option<Sheet>,
    pub finding: bool,
    pub words: String,
    pub about: bool,
    pub site: Option<Info>,
    /// What the user is typing; nothing shows the page's own address.
    pub typed: Option<String>,
    pub found: Option<Suggestions>,
    /// -1 is the typed words themselves.
    pub row: i32,
    pub recent: Option<Vec<Visit>>,
    pub history: Option<Vec<Visit>>,
    pub search: String,
    pub sure: bool,
    count: u64,
    /// An address was opened, whose page gets the keyboard.
    entered: bool,
}

impl Browser {
    /// The start page is shown.
    pub fn starting(&self) -> bool {
        self.fresh || self.state.as_ref().is_some_and(|s| s.tabs.is_empty())
    }

    /// What the page in sight calls itself.
    pub fn title(&self) -> Option<&str> {
        let s = self.state.as_ref()?;
        let tab = s.tabs.iter().find(|t| s.active.as_ref() == Some(&t.id))?;
        Some(tab.title.trim()).filter(|t| !t.is_empty())
    }

    /// Back to the pages: the start page and the browser's own pages close.
    fn show_page(&mut self) {
        (self.fresh, self.sheet, self.about, self.elsewhere) = (false, None, false, None);
        self.stop_typing();
    }

    fn stop_typing(&mut self) {
        self.count += 1;
        (self.typed, self.found, self.row) = (None, None, -1);
    }

    fn visits(&self) -> &[Visit] {
        self.found.as_ref().map_or(&[], |f| &f.visits)
    }
}

/// `shortAddress` in `web/src/lib/browser/panel.ts`: an address as the field shows it while it isn't edited.
pub(crate) fn short(url: &str) -> &str {
    let url = url.strip_prefix("https://").unwrap_or(url);
    match url.strip_suffix('/') {
        Some(host) if !host.contains(['/', '?', '#']) => host,
        _ => url,
    }
}

/// `hostOf`.
pub(crate) fn host(url: &str) -> String {
    let parsed = Url::parse(url).ok();
    let host = parsed.as_ref().and_then(|u| Some((u.host_str()?, u.port())));
    match host {
        Some((h, port)) => {
            let h = h.strip_prefix("www.").unwrap_or(h);
            port.map_or_else(|| h.to_owned(), |port| format!("{h}:{port}"))
        }
        None => url.to_owned(),
    }
}

/// `siteOf` in `web/src/lib/browser/policy.ts`: the scheme, name and port of a website.
pub(crate) fn site(url: &str) -> Option<String> {
    let url = Url::parse(url).ok().filter(|u| matches!(u.scheme(), "http" | "https"))?;
    Some(url.origin().ascii_serialization())
}

/// `recentSites`: the sites visited last, one each.
pub(crate) fn recent_sites(visits: &[Visit]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    for site in visits.iter().filter_map(|v| site(&v.url)) {
        if out.len() < 8 && !out.iter().any(|s| s.0 == site) {
            let name = host(&site);
            out.push((site, name));
        }
    }
    out
}

/// `moveRow`: -1 is the typed words themselves, and it wraps around.
fn move_row(at: i32, by: i32, count: usize) -> i32 {
    let count = i32::try_from(count).unwrap_or(i32::MAX);
    match at + by {
        n if n < -1 => count - 1,
        n if n >= count => -1,
        n => n,
    }
}

impl Desk {
    fn ask_browser(&self, asked: Asked, op: Value) {
        let Some(project) = self.browser.project.clone() else { return };
        let mut arg = json!({ "project": project });
        if let (Some(arg), Value::Object(op)) = (arg.as_object_mut(), op) {
            arg.extend(op);
        }
        self.out(Out::Call(Tag::Browser(asked, project), "code:browser-view", Some(arg)));
    }

    /// Does something, whose answer is how the browser is then.
    fn do_in_browser(&mut self, op: Value) {
        self.browser.error = None;
        self.ask_browser(Asked::State, op);
    }

    /// The panel shows another project now, or this tab for the first time.
    pub(crate) fn browser_changed(&mut self) {
        let project = self.work_project();
        if self.browser.project != project {
            self.browser = Browser {
                project,
                row: -1,
                ..Browser::default()
            };
        }
        if self.browser_on() && !self.browser.asked {
            self.browser.asked = true;
            self.ask_browser(Asked::State, json!({ "op": "state" }));
        }
    }

    /// The host started again, with no tabs. The address stays with what is typed in it, and keeps the keyboard.
    pub(crate) fn browser_again(&mut self) {
        self.pages_gone();
        let b = std::mem::take(&mut self.browser);
        self.browser = Browser {
            project: b.project,
            state: b.state.map(State::without_tabs),
            typed: b.typed,
            row: -1,
            // Answers of the one before are for nobody.
            count: b.count + 1,
            ..Browser::default()
        };
        self.browser_changed();
    }

    /// The tab is in sight.
    pub(crate) fn browser_on(&self) -> bool {
        self.panel && self.tab == Panel::Browser && !self.chats.shown() && self.session().is_some() && !self.away()
    }

    /// The project whose page is in sight, or would be.
    pub(crate) fn browser_in_sight(&self) -> Option<&str> {
        let b = &self.browser;
        let there = self.browser_on() && b.state.is_some() && !b.starting() && b.sheet.is_none();
        b.project.as_deref().filter(|_| there)
    }

    /// The tab whose page has the keyboard.
    pub(crate) fn tab_typed_in(&self) -> Option<&str> {
        self.browser_shows().filter(|_| self.page_typed_in)?;
        self.browser.state.as_ref()?.active.as_deref()
    }

    /// The page that is in sight, when it isn't one of the browser's own.
    pub(crate) fn browser_shows(&self) -> Option<&str> {
        let b = &self.browser;
        let s = b
            .state
            .as_ref()
            .filter(|_| self.browser_on() && !b.starting() && b.sheet.is_none())?;
        let there = s.open && s.problem.is_none() && b.elsewhere.is_none();
        s.view.as_deref().filter(|_| there)
    }

    /// `code:browser-state`: something changed in a project's browser.
    pub(crate) fn browser_told(&mut self, data: Value, cx: &mut Cx<Msg>) {
        let Ok(state) = State::deserialize(data) else { return };
        if self.browser.project.is_none() {
            self.browser_changed();
        }
        if self.browser.project.as_ref() != Some(&state.project) {
            return;
        }
        let (opened, command) = (state.opened, state.command.clone());
        self.browser.state = Some(state);
        if opened {
            (self.browser.fresh, self.browser.sheet) = (false, None);
            // The user sees what the agent checks. On a narrow window it would cover the session.
            if self.wide.get() == Some(true) && !self.away() {
                (self.panel, self.tab) = (true, Panel::Browser);
                self.panel_changed();
            }
        }
        // Shortcuts pressed while the page had the keyboard.
        match command.as_deref() {
            Some("address") => cx.focus(ADDRESS),
            Some("find") => self.browse(Browse::Find, cx),
            Some("new-tab") => self.browse(Browse::New, cx),
            _ => {}
        }
        self.start_page();
    }

    /// The sites opened last are read each time the start page is shown.
    fn start_page(&mut self) {
        let b = &mut self.browser;
        let websites = b.state.as_ref().is_some_and(|s| !s.local_only);
        if !b.starting() {
            b.recent = None;
        } else if websites && b.recent.is_none() {
            // Empty until they come would say that there are none.
            self.ask_browser(Asked::Recent, json!({ "op": "history", "query": "" }));
        }
    }

    pub(crate) fn browser_replied(&mut self, asked: Asked, project: &str, reply: Result<Value, String>, cx: &mut Cx<Msg>) {
        let b = &mut self.browser;
        if b.project.as_deref() != Some(project) {
            return;
        }
        let trouble = match asked {
            Asked::State => match read::<State>(reply) {
                Ok(mut state) => {
                    b.elsewhere = state.elsewhere.take();
                    b.state = Some(state);
                    None
                }
                Err(e) => Some(e),
            },
            Asked::Suggest(n) if n == b.count => match read(reply) {
                Ok(found) => {
                    b.found = Some(found);
                    None
                }
                Err(e) => Some(e),
            },
            Asked::History(n) if n == b.count => {
                b.history = Some(reply.map(|v| read(Ok(v)).unwrap_or_default()).unwrap_or_default());
                None
            }
            Asked::Suggest(_) | Asked::History(_) => None,
            Asked::Recent => {
                b.recent = Some(reply.map(|v| read(Ok(v)).unwrap_or_default()).unwrap_or_default());
                None
            }
            Asked::Site => match read(reply) {
                Ok(info) => {
                    b.site = info;
                    None
                }
                Err(e) => Some(e),
            },
            Asked::Cleared => match reply {
                Ok(_) => {
                    b.history = Some(Vec::new());
                    None
                }
                Err(e) => Some(e),
            },
        };
        if trouble.is_some() {
            b.error = trouble;
        }
        if asked == Asked::State {
            if self.browser.elsewhere.is_some() {
                Setup::ask_engine(&|o| self.out(o));
            }
            self.start_page();
            if std::mem::take(&mut self.browser.entered) {
                self.focus_page(cx);
            }
        }
    }

    /// The keyboard leaves the address, for the page.
    fn focus_page(&self, cx: &mut Cx<Msg>) {
        if let Some(page) = self.browser_shows().and_then(|id| self.pages.iter().find(|p| &*p.id == id)) {
            cx.focus(page.key());
        } else if let Some(id) = &self.engine_here {
            cx.focus(crate::engine_pages::key(id));
        }
    }

    fn read_history(&mut self) {
        self.browser.count += 1;
        let op = json!({ "op": "history", "query": self.browser.search });
        self.ask_browser(Asked::History(self.browser.count), op);
    }

    fn find_words(&mut self, next: bool, back: bool) {
        if !self.browser.words.is_empty() {
            let op = json!({ "op": "find", "text": self.browser.words, "next": next, "back": back });
            self.do_in_browser(op);
        }
    }

    fn open_address(&mut self, address: &str) {
        // What is typed stays until there is a host to open it.
        if !self.state.is_live() {
            return;
        }
        let new = self.browser.fresh;
        self.browser.show_page();
        self.browser.entered = true;
        self.do_in_browser(json!({ "op": "open", "url": address, "newTab": new }));
    }

    pub(crate) fn browse(&mut self, what: Browse, cx: &mut Cx<Msg>) {
        let b = &mut self.browser;
        let websites = b.state.as_ref().is_some_and(|s| !s.local_only);
        match what {
            Browse::Type(words) => {
                (b.row, b.found) = (-1, b.found.take().filter(|_| !words.trim().is_empty()));
                b.count += 1;
                let ask = websites && !words.trim().is_empty();
                let op = json!({ "op": "suggest", "query": words });
                b.typed = Some(words);
                if ask {
                    self.ask_browser(Asked::Suggest(self.browser.count), op);
                }
            }
            Browse::Go => {
                let row = usize::try_from(b.row).ok().and_then(|i| b.visits().get(i)).map(|v| v.url.clone());
                if let Some(to) = row.or_else(|| b.typed.clone()).filter(|s| !s.trim().is_empty()) {
                    self.open_address(&to);
                }
            }
            Browse::Typed(on) => self.page_typed_in = on,
            Browse::Address => cx.focus(ADDRESS),
            Browse::Leave => {
                b.stop_typing();
                self.focus_page(cx);
            }
            Browse::Row(by) => b.row = move_row(b.row, by, b.visits().len()),
            Browse::Open(url) => self.open_address(&url),
            Browse::New => {
                b.show_page();
                (b.fresh, b.finding) = (true, false);
                self.start_page();
                cx.focus(ADDRESS);
            }
            Browse::CloseNew => (b.fresh, b.elsewhere) = (false, None),
            Browse::Select(id) => {
                b.show_page();
                b.finding = false;
                self.do_in_browser(json!({ "op": "select", "tab": id }));
            }
            Browse::Close(id) => self.do_in_browser(json!({ "op": "close-tab", "tab": id })),
            Browse::Do(op) => self.do_in_browser(json!({ "op": op })),
            Browse::Zoom(to) => self.do_in_browser(json!({ "op": "zoom", "to": to })),
            Browse::About => {
                b.about = !b.about;
                b.site = None;
                if b.about && websites && b.state.as_ref().is_some_and(|s| s.kind == Some(Kind::Web)) {
                    self.ask_browser(Asked::Site, json!({ "op": "settings" }));
                }
            }
            Browse::Find => {
                if b.state.as_ref().is_some_and(|s| s.open) && !b.starting() {
                    if !std::mem::replace(&mut b.finding, true) {
                        b.words.clear();
                    }
                    cx.focus(FIND);
                }
            }
            Browse::FindEnd => {
                b.finding = false;
                self.do_in_browser(json!({ "op": "find-stop" }));
            }
            Browse::Words(words) => {
                b.words = words;
                self.find_words(false, false);
            }
            Browse::Next { back } => self.find_words(true, back),
            Browse::Sheet(sheet) => {
                b.sheet = sheet;
                if sheet == Some(Sheet::History) {
                    (b.history, b.sure) = (None, false);
                    b.search.clear();
                    self.read_history();
                }
            }
            Browse::Search(words) => {
                b.search = words;
                self.read_history();
            }
            Browse::Sure(sure) => b.sure = sure,
            Browse::Clear => {
                b.sure = false;
                self.ask_browser(Asked::Cleared, json!({ "op": "history-clear" }));
            }
            Browse::Download { id, show } => {
                let op = if show { "download-show" } else { "download-cancel" };
                self.do_in_browser(json!({ "op": op, "id": id }));
            }
            Browse::Agent(on) => self.do_in_browser(json!({ "op": "agent", "on": on })),
            Browse::Forget { site, permission } => {
                let op = match permission {
                    Some(permission) => json!({ "op": "forget-permission", "site": site, "permission": permission }),
                    None => json!({ "op": "forget-site", "site": site }),
                };
                self.ask_browser(Asked::Site, op);
            }
            Browse::Dismiss => b.error = None,
            Browse::Engine(what) => {
                self.out(Out::Engine(what));
                // The page that waited for it. Its engine never heard of the address, so there is nothing to load again.
                let there = self.browser.state.as_ref().filter(|_| !self.browser.starting());
                if let Some(url) = there.map(|s| s.url.clone()).filter(|u| what == FetchAsk::Again && !u.is_empty()) {
                    self.browse(Browse::Open(url), cx);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn visit(url: &str) -> Visit {
        Visit {
            url: url.into(),
            title: String::new(),
            at: 0,
        }
    }

    #[test]
    fn an_address_is_shown_short() {
        // As `panel.test.ts` has it.
        assert_eq!(short("http://localhost:3000/"), "http://localhost:3000/");
        assert_eq!(short("https://localhost/a/"), "localhost/a/");
        assert_eq!(short("https://example.com/"), "example.com");
        assert_eq!(short("https://example.com/?q=1"), "example.com/?q=1");
        assert_eq!(host("https://www.example.com/a"), "example.com");
        assert_eq!(host("http://localhost:3000/a"), "localhost:3000");
        assert_eq!(host("nonsense"), "nonsense");
    }

    #[test]
    fn each_site_is_there_once_and_eight_at_most() {
        let all = ["https://a.com/1", "https://a.com/2", "https://www.b.com/", "file:///x"].map(visit);
        let named = |v: &[Visit]| recent_sites(v).into_iter().map(|s| s.1).collect::<Vec<_>>();
        assert_eq!(named(&all), ["a.com", "b.com"]);
        let many: Vec<_> = (0..20).map(|n| visit(&format!("https://s{n}.com/"))).collect();
        assert_eq!(named(&many).len(), 8);
    }

    #[test]
    fn the_arrows_go_round() {
        assert_eq!(
            [move_row(-1, 1, 2), move_row(1, 1, 2), move_row(-1, -1, 2), move_row(-1, 1, 0)],
            [0, -1, 1, -1]
        );
    }
}
