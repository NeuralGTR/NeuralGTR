//! The panel's **Browser** tab (`web/src/components/code/browser-panel.tsx`) for the user's own servers on this computer. It
//! is the Electron app's `local` kind of tab (`desktop/src/code/browser.ts`): a page may go nowhere but this computer, downloads
//! and permissions are refused, and nothing it stores is kept. Websites, which need rules the web view can't hold yet, open in the
//! user's own browser, and only when they press for it. The agent has no part in this tab.

use std::collections::HashMap;

use everglass::Web;
use everglass::prelude::*;
use url::{Host, Url};

use crate::desk::{Desk, Msg, Panel};
use crate::style::{self, Pic, hover, pic};
use crate::view::round;

/// `MAX_TABS` in `desktop/src/code/browser-web-rules.ts`, here for all projects together: every one is a page that runs.
const TABS: usize = 20;
/// The longest title and address that are kept. A page may say anything.
const LONG: usize = 2000;

#[derive(Debug, Clone)]
pub enum Browse {
    Type(String),
    /// Opens what was typed.
    Go,
    /// Leaves the address as it is.
    Leave,
    New,
    CloseNew,
    Select(u64),
    Close(u64),
    Back,
    Forward,
    Reload,
    About,
    Page(u64, WebEvent),
}

struct Tab {
    id: u64,
    project: String,
    /// What its page began with. Another one is loaded at once.
    start: String,
    /// Where it is, always on this computer.
    url: String,
    title: String,
    loading: bool,
    back: bool,
    forward: bool,
    /// A page is there.
    loaded: bool,
    failed: bool,
    /// Where it wanted to go before it had a page, which isn't on this computer.
    away: Option<String>,
}

#[derive(Default)]
pub(crate) struct Browser {
    tabs: Vec<Tab>,
    /// The tab each project shows.
    active: HashMap<String, u64>,
    next: u64,
    /// The start page is shown beside tabs that are there.
    fresh: bool,
    typed: Option<String>,
    about: bool,
    /// A website that was typed.
    site: Option<String>,
    trouble: Option<String>,
    /// This system shows no pages.
    none: bool,
}

/// The address when it is of this computer (`pageAllowed` in `desktop/src/code/browser-rules.ts`), as browsers write it.
fn local(address: &str) -> Option<String> {
    let url = Url::parse(address).ok()?;
    if !matches!(url.scheme(), "http" | "https") || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    let here = match url.host()? {
        // One name below it, as there.
        Host::Domain(name) => name == "localhost" || name.strip_suffix(".localhost").is_some_and(plain),
        Host::Ipv4(ip) => ip.is_loopback(),
        Host::Ipv6(ip) => ip.is_loopback(),
    };
    here.then(|| url.into())
}

fn plain(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

#[derive(Debug, PartialEq)]
enum Typed {
    Local(String),
    Site(String),
    Neither,
}

/// What the user typed (`normalizeAddress` in `browser-rules.ts`): a port is enough for a server of their own.
fn read(typed: &str) -> Typed {
    let typed = typed.trim();
    let port = typed.split('/').next().unwrap_or_default();
    let whole = if (2..=5).contains(&port.len()) && port.bytes().all(|b| b.is_ascii_digit()) {
        format!("http://localhost:{typed}")
    } else if typed.contains("://") {
        typed.to_owned()
    } else if let Some(own) = local(&format!("http://{typed}")) {
        own
    } else if typed.contains('.') {
        format!("https://{typed}")
    } else {
        return Typed::Neither;
    };
    if let Some(own) = local(&whole) {
        return Typed::Local(own);
    }
    match Url::parse(&whole) {
        Ok(url) if matches!(url.scheme(), "http" | "https") && url.username().is_empty() && url.password().is_none() => {
            Typed::Site(url.into())
        }
        _ => Typed::Neither,
    }
}

/// `shortAddress` in `web/src/lib/browser/panel.ts`.
fn short(url: &str) -> &str {
    let url = url.strip_prefix("https://").unwrap_or(url);
    match url.strip_suffix('/') {
        Some(host) if !host.trim_start_matches("http://").contains(['/', '?', '#']) => host,
        _ => url,
    }
}

fn host(url: &str) -> String {
    let parsed = Url::parse(url).ok();
    let host = parsed.as_ref().and_then(|u| Some((u.host_str()?, u.port())));
    match host {
        Some((h, Some(port))) => format!("{h}:{port}"),
        Some((h, None)) => h.trim_start_matches("www.").to_owned(),
        None => url.to_owned(),
    }
}

fn key(id: u64) -> String {
    format!("browser-page-{id}")
}

/// All a page here may do: go on to another address of this computer, or show one in a frame.
fn allowed(ask: &WebAsk) -> bool {
    matches!(ask, WebAsk::Go(url) | WebAsk::Frame(url) if local(url).is_some())
}

impl Tab {
    fn told(&mut self, event: WebEvent) {
        match event {
            WebEvent::At(at) => {
                if let Some(url) = local(&at.url).filter(|u| u.len() <= LONG) {
                    self.url = url;
                } else if !at.loading && !matches!(&*at.url, "" | "about:blank") {
                    // It should not be there, so it isn't shown.
                    self.away = Some(at.url);
                    self.loaded = false;
                }
                // One that is there says so next.
                self.failed = self.loading && !at.loading;
                if at.loading && !self.loading {
                    self.away = None;
                }
                (self.loading, self.back, self.forward) = (at.loading, at.back, at.forward);
            }
            WebEvent::Loaded if local(&self.url).is_some() => {
                (self.loaded, self.failed, self.away) = (true, false, None);
            }
            WebEvent::Title(title) => self.title = title.chars().take(200).collect(),
            WebEvent::Refused(WebAsk::Go(url)) => {
                self.failed = false;
                if !self.loaded {
                    self.away = Some(url);
                }
            }
            _ => {}
        }
    }

    fn name(&self) -> String {
        if self.title.trim().is_empty() {
            host(&self.url)
        } else {
            self.title.clone()
        }
    }
}

impl Desk {
    fn browser_tab(&self) -> Option<&Tab> {
        let b = &self.browser;
        let id = b.active.get(&self.work_project()?)?;
        b.tabs.iter().find(|t| t.id == *id).filter(|_| !b.fresh)
    }

    pub(crate) fn browse(&mut self, what: Browse, cx: &mut Cx<Msg>) {
        let Some(project) = self.work_project() else { return };
        let now = self.browser_tab().map(|t| (t.id, t.url.clone(), t.failed || t.away.is_some()));
        let b = &mut self.browser;
        if !matches!(what, Browse::Page(..) | Browse::Type(_)) {
            b.trouble = None;
        }
        let to = |cx: &mut Cx<Msg>, does| {
            if let Some((id, ..)) = &now {
                cx.web(key(*id), does);
            }
        };
        match what {
            Browse::Type(s) => b.typed = Some(s),
            Browse::Leave => b.typed = None,
            Browse::About => b.about = !b.about,
            Browse::Back => to(cx, WebDo::Back),
            Browse::Forward => to(cx, WebDo::Forward),
            Browse::Reload => {
                b.site = None;
                // One that never came has nothing to load again.
                match &now {
                    Some((_, url, true)) => to(cx, WebDo::Go(url.clone())),
                    _ => to(cx, WebDo::Reload),
                }
            }
            Browse::New => {
                (b.fresh, b.typed, b.about, b.site) = (true, None, false, None);
                cx.focus("browser-address");
            }
            Browse::CloseNew => (b.fresh, b.typed, b.site) = (false, None, None),
            Browse::Select(id) => {
                (b.fresh, b.typed, b.about, b.site) = (false, None, false, None);
                b.active.insert(project, id);
            }
            Browse::Close(id) => {
                let Some(at) = b.tabs.iter().position(|t| t.id == id) else { return };
                let of = b.tabs.remove(at).project;
                if b.active.get(&of) == Some(&id) {
                    let beside = |t: &&Tab| t.project == of;
                    let after = b.tabs[at..].iter().find(beside);
                    match after.or_else(|| b.tabs[..at].iter().rev().find(beside)).map(|t| t.id) {
                        Some(next) => b.active.insert(of, next),
                        None => b.active.remove(&of),
                    };
                    (b.about, b.site) = (false, None);
                }
            }
            Browse::Go => {
                let Some(typed) = b.typed.take().filter(|s| !s.trim().is_empty()) else {
                    return;
                };
                b.site = None;
                match read(&typed) {
                    Typed::Local(url) if url.len() <= LONG => match now {
                        Some((id, ..)) => {
                            if let Some(tab) = b.tabs.iter_mut().find(|t| t.id == id) {
                                (tab.away, tab.failed) = (None, false);
                            }
                            cx.web(key(id), WebDo::Go(url));
                        }
                        None if b.tabs.len() >= TABS => {
                            b.trouble = Some(self.words.say("code.browserPanel.tooManyTabs", &[("count", TABS.into())]));
                        }
                        None => {
                            b.next += 1;
                            b.fresh = false;
                            b.active.insert(project.clone(), b.next);
                            b.tabs.push(Tab {
                                id: b.next,
                                project,
                                start: url.clone(),
                                url,
                                title: String::new(),
                                loading: true,
                                back: false,
                                forward: false,
                                loaded: false,
                                failed: false,
                                away: None,
                            });
                        }
                    },
                    Typed::Site(url) => b.site = Some(url),
                    _ => b.trouble = Some(self.words.t("code.browserPanel.cantOpenThis")),
                }
            }
            Browse::Page(_, WebEvent::Failed(_)) => b.none = true,
            // A window it wants is the tab it is in, as in the Electron app.
            Browse::Page(id, WebEvent::Window(url)) => {
                if let Some(url) = local(&url).filter(|_| b.tabs.iter().any(|t| t.id == id)) {
                    cx.web(key(id), WebDo::Go(url));
                }
            }
            Browse::Page(id, event) => {
                if let Some(tab) = b.tabs.iter_mut().find(|t| t.id == id) {
                    tab.told(event);
                }
            }
        }
    }

    /// The panel closes, and its pages with it: next time they begin where they were.
    pub(crate) fn browser_changed(&mut self) {
        if !self.panel {
            self.browser.tabs.iter_mut().for_each(|t| t.start.clone_from(&t.url));
        }
    }

    /// Every page that is open, each in its own view: those out of sight have no size, and go on.
    pub(crate) fn browser_pages(&self) -> Option<El<Msg>> {
        let b = &self.browser;
        if b.tabs.is_empty() || b.none {
            return None;
        }
        let on = self.browser_shows();
        let pages = b.tabs.iter().map(|tab| {
            let id = tab.id;
            let page = web(Web::url(tab.start.clone()).allow(allowed))
                .key(key(id))
                .label(tab.name())
                .on_web(move |e| Msg::Browse(Browse::Page(id, e)));
            if on == Some(id) {
                page.grow().min_h(0.0)
            } else {
                page.fixed().size(0.0, 0.0)
            }
        });
        let all = col().key("browser-pages").align(Align::Stretch).children(pages);
        Some(if on.is_some() { all.grow().min_h(0.0) } else { all.fixed().h(0.0) })
    }

    /// The tab whose page is in sight.
    fn browser_shows(&self) -> Option<u64> {
        let tab = self
            .browser_tab()
            .filter(|_| self.tab == Panel::Browser && self.browser.site.is_none())?;
        (!tab.failed && tab.away.is_none()).then_some(tab.id)
    }

    /// What is around the page, and in its place when there is none.
    pub(crate) fn browser_pane(&self, env: &Env) -> El<Msg> {
        let (t, w, b) = (&env.theme, &self.words, &self.browser);
        let say = |key: &str| w.t(&format!("code.browserPanel.{key}"));
        let act = Msg::Browse;
        let small = |s: String| text(s).font_size(12.0).line_height(4.0 / 3.0);
        let tab = self.browser_tab();
        let mut pane = col().key("browser").align(Align::Stretch).child(self.browser_tabs(t));
        let button = |p, key: &str, name: &str, does, on: bool| {
            let button = round(t, p, 15.0, say(name), act(does)).key(key.to_owned()).size(32.0, 32.0);
            style::off(button, !on, 0.4)
        };
        let sign = match tab.filter(|_| b.typed.is_none() && b.site.is_none()) {
            Some(_) => {
                let name = w.say(
                    "code.browserPanel.aboutThisSite",
                    &[("connection", (&say("onThisComputer")).into())],
                );
                round(t, Pic::Monitor, 13.0, name, act(Browse::About))
                    .key("browser-about")
                    .expanded(b.about)
                    .size(28.0, 24.0)
            }
            None => row()
                .fixed()
                .w(28.0)
                .justify(Justify::End)
                .color(t.muted)
                .child(pic(Pic::Search, 13.0)),
        };
        let there = b.site.as_deref().or(tab.map(|t| &*t.url)).unwrap_or_default();
        let address = input(b.typed.clone().unwrap_or_else(|| short(there).to_owned()))
            .key("browser-address")
            .label(say("address"))
            .placeholder(say("address"))
            .on_input(|s| Msg::Browse(Browse::Type(s)))
            .on_submit(act(Browse::Go))
            .on_key(|k, _| (*k == Key::Escape).then_some(Msg::Browse(Browse::Leave)))
            .font_size(12.0)
            .line_height(4.0 / 3.0)
            .grow()
            .h(30.0)
            .px(8.0);
        let bar = row()
            .fixed()
            .gap(2.0)
            .px(8.0)
            .py(6.0)
            .child(button(Pic::Back, "browser-back", "back", Browse::Back, tab.is_some_and(|t| t.back)))
            .child(button(
                Pic::Forward,
                "browser-forward",
                "forward",
                Browse::Forward,
                tab.is_some_and(|t| t.forward),
            ))
            .child(button(Pic::Refresh, "browser-reload", "reload", Browse::Reload, tab.is_some()))
            .child(
                row()
                    .grow()
                    .px(3.0)
                    .h(32.0)
                    .radius(style::ROUND)
                    .border(1.0, t.border)
                    .focus_border(t.text.with_alpha(0.4))
                    .fill(t.surface)
                    .child(sign)
                    .child(address),
            );
        pane = pane.child(bar).child(ui::divider(t));
        if b.about
            && let Some(tab) = tab
        {
            let words = rich(vec![
                Span::new(format!("{}.", say("onThisComputer"))).bold(),
                Span::new(format!(" {}", say("onThisComputerHint"))).color(t.muted),
            ]);
            let about = row()
                .key("browser-info")
                .fixed()
                .align(Align::Start)
                .gap(12.0)
                .px(16.0)
                .py(12.0)
                .child(row().fixed().color(t.muted).child(pic(Pic::Monitor, 16.0)))
                .child(
                    col()
                        .grow()
                        .align(Align::Stretch)
                        .gap(2.0)
                        .child(text(host(&tab.url)).font_size(14.0).weight(500.0).truncate())
                        .child(words.font_size(12.0).line_height(20.0 / 12.0)),
                );
            pane = pane.child(about).child(ui::divider(t));
        }
        if let Some(trouble) = &b.trouble {
            let words = small(trouble.clone()).color(t.danger).role(Role::Alert);
            pane = pane.child(row().fixed().px(16.0).py(8.0).child(words)).child(ui::divider(t));
        }
        let instead = if b.none && tab.is_some() {
            Some(self.browser_says(t, Pic::Alert, w.t("chat.previewPanel.noPages"), String::new(), None))
        } else if let Some(site) = b.site.as_ref().or(tab.and_then(|t| t.away.as_ref())) {
            let hint = w.say("code.browserPanel.websitesElsewhereHint", &[("site", (&host(site)).into())]);
            // A page may name any address: what opens is a web page or nothing.
            let open = style::outline(t, w.t("code.browserPanel.openInYourBrowser"), Msg::Link(site.clone())).key("browser-outside");
            Some(self.browser_says(t, Pic::Globe, w.t("code.browserPanel.websitesElsewhere"), hint, Some(open)))
        } else if let Some(tab) = tab {
            tab.failed.then(|| {
                let title = w.say("code.browserPanel.problem.failed", &[("site", (&host(&tab.url)).into())]);
                let again = style::outline(t, say("tryAgain"), act(Browse::Reload)).key("browser-again");
                self.browser_says(t, Pic::Alert, title, w.t("code.browserPanel.ownServerHint"), Some(again))
            })
        } else {
            Some(self.browser_says(
                t,
                Pic::Monitor,
                say("onThisComputer"),
                w.t("code.browserPanel.startLocalHint"),
                None,
            ))
        };
        match instead {
            Some(page) => pane.child(page).grow(),
            None => pane.fixed(),
        }
    }

    fn browser_says(&self, t: &Theme, p: Pic, title: String, hint: String, does: Option<El<Msg>>) -> El<Msg> {
        let hint = (!hint.is_empty()).then(|| {
            text(hint)
                .font_size(13.0)
                .line_height(20.0 / 13.0)
                .color(t.muted)
                .text_center()
                .max_w(384.0)
        });
        col()
            .key("browser-says")
            .grow()
            .center()
            .gap(8.0)
            .px(24.0)
            .py(32.0)
            .child(row().fixed().color(t.muted).child(pic(p, 20.0)))
            .child(
                text(title)
                    .font_size(16.0)
                    .line_height(1.5)
                    .weight(600.0)
                    .text_center()
                    .role(Role::Status),
            )
            .maybe(hint)
            .maybe(does)
    }

    fn browser_tabs(&self, t: &Theme) -> El<Msg> {
        let (w, b) = (&self.words, &self.browser);
        let say = |key: &str| w.t(&format!("code.browserPanel.{key}"));
        let project = self.work_project();
        let now = self.browser_tab().map(|t| t.id);
        let chip = |name: String, on: bool, select: Option<u64>, close: Browse, id: String| {
            let words = row()
                .key(format!("{id}-name"))
                .grow()
                .h_full()
                .gap(6.0)
                .px(6.0)
                .maybe(select.map(|_| pic(Pic::Monitor, 13.0)))
                .child(text(name.clone()).font_size(12.0).line_height(4.0 / 3.0).truncate())
                .role(Role::Button)
                .label(name.clone())
                .checked(on);
            let words = match select {
                Some(tab) => words.on_press(Msg::Browse(Browse::Select(tab))),
                None => words,
            };
            let shut = w.say("code.browserPanel.closeTab", &[("title", (&name).into())]);
            row()
                .key(id.clone())
                .grow()
                .h(32.0)
                .min_w(96.0)
                .max_w(176.0)
                .px(4.0)
                .radius(8.0)
                .when(on, |r| r.fill(t.surface))
                .when(!on, |r| r.color(t.muted).hover_fill(hover(t)))
                .child(words)
                .child(
                    round(t, Pic::Close, 11.0, shut, Msg::Browse(close))
                        .key(format!("{id}-close"))
                        .size(24.0, 24.0),
                )
        };
        let own: Vec<_> = b.tabs.iter().filter(|t| Some(&t.project) == project.as_ref()).collect();
        let fresh = (b.fresh && !own.is_empty()).then(|| chip(say("newTab"), true, None, Browse::CloseNew, "browser-fresh".to_owned()));
        let tabs = own.iter().map(|tab| {
            chip(
                tab.name(),
                now == Some(tab.id),
                Some(tab.id),
                Browse::Close(tab.id),
                format!("browser-tab-{}", tab.id),
            )
        });
        row()
            .fixed()
            .gap(4.0)
            .px(8.0)
            .pt(6.0)
            .child(
                row()
                    .key("browser-tabs")
                    .grow()
                    .gap(4.0)
                    .scroll_x()
                    .role(Role::Group)
                    .label(say("tabs"))
                    .children(tabs)
                    .maybe(fresh),
            )
            .child(
                round(t, Pic::Plus, 15.0, say("newTab"), Msg::Browse(Browse::New))
                    .key("browser-new")
                    .size(32.0, 32.0),
            )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_this_computer_is_local() {
        // The cases of `browser-rules.test.ts`, and other ways to write an address.
        for yes in [
            "http://localhost:3000/a?b=1",
            "https://localhost/",
            "http://127.0.0.1:8080/",
            "http://127.9.9.9/",
            "http://[::1]:5173/",
            "http://app.localhost:3000/",
            "http://0x7f.1/",
            "http://LOCALHOST/",
        ] {
            assert!(local(yes).is_some(), "{yes}");
        }
        for no in [
            "https://example.com/",
            "http://localhost.example.com/",
            "http://localhost@example.com/",
            "http://me:pw@localhost/",
            "http://example.com#localhost",
            "http://evil.com\\@localhost/",
            "http://a.b.localhost/",
            "http://.localhost/",
            "http://0.0.0.0/",
            "http://192.168.1.1/",
            "http://10.0.0.1/",
            "http://169.254.169.254/",
            "http://[::ffff:127.0.0.1]/",
            "http://[::]/",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,x",
            "blob:http://localhost/1",
            "about:blank",
            "ftp://localhost/",
            "",
        ] {
            assert_eq!(local(no), None, "{no}");
        }
    }

    #[test]
    fn a_typed_address_is_read_as_the_web_app_reads_it() {
        let here = |s: &str| Typed::Local(s.to_owned());
        assert_eq!(read(" 3000 "), here("http://localhost:3000/"));
        assert_eq!(read("5173/a"), here("http://localhost:5173/a"));
        assert_eq!(read("localhost:3000/x"), here("http://localhost:3000/x"));
        assert_eq!(read("[::1]:80/x"), here("http://[::1]/x"));
        assert_eq!(read("example.com/a"), Typed::Site("https://example.com/a".into()));
        assert_eq!(read("http://10.0.0.1"), Typed::Site("http://10.0.0.1/".into()));
        for neither in [
            "two words",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "https://me:pw@example.com",
            "ssh://a.b",
        ] {
            assert_eq!(read(neither), Typed::Neither, "{neither}");
        }
    }

    #[test]
    fn an_address_is_shown_short() {
        assert_eq!(short("http://localhost:3000/"), "http://localhost:3000");
        assert_eq!(short("https://localhost/a/"), "localhost/a/");
        assert_eq!(short("https://localhost/"), "localhost");
    }

    #[test]
    fn a_page_may_only_go_on_here() {
        assert!(allowed(&WebAsk::Go("http://localhost:3000/next".into())));
        assert!(allowed(&WebAsk::Frame("http://localhost:6006/part".into())));
        for no in [
            WebAsk::Go("https://example.com/".into()),
            WebAsk::Go("http://192.168.0.1/".into()),
            WebAsk::Frame("https://example.com/".into()),
            WebAsk::Frame("http://192.168.0.1/".into()),
            WebAsk::Download("http://localhost:3000/a.zip".into()),
            WebAsk::Camera,
            WebAsk::Microphone,
            WebAsk::Other("Geolocation".into()),
        ] {
            assert!(!allowed(&no), "{no:?}");
        }
    }
}
