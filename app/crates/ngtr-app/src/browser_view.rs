//! What is around a page of the built-in browser, and what is there instead of one: `browser-panel.tsx`, `browser-chrome.tsx`
//! and `browser-pages.tsx` in `web/src/components/code/`. As there, everything is in the flow above the page: the system draws
//! the page itself, and hides it while something lies over it.

use everglass::Pointer;
use everglass::prelude::*;
use ngtr_fetch::{State as Fetched, Wait, Why};

use crate::browser::{
    ADDRESS, Browse, Browser, Download, FIND, Found, Kind, Problem, Saving, Sheet, State, Visit, host, recent_sites, short, site,
};
use crate::chats_settings::{Section, Setting};
use crate::chats_view::{action_line, action_menu};
use crate::desk::{Desk, Msg};
use crate::engine_pages::FetchAsk;
use crate::style::{self, Pic, ROUND, hover, pic, soft};
use crate::view::round;
use crate::words::{Arg, Words};

/// The connection sign beside the address (`connectionOf` in `web/src/lib/browser/panel.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Connection {
    Secure,
    Insecure,
    Local,
    Certificate,
}

impl Connection {
    fn of(s: &State) -> Option<Self> {
        if !s.open {
            return None;
        }
        match &s.problem {
            Some(p) if p.kind == "certificate" => Some(Connection::Certificate),
            _ if s.kind == Some(Kind::Local) => Some(Connection::Local),
            Some(_) => None,
            None if s.url.starts_with("https:") => Some(Connection::Secure),
            None => Some(Connection::Insecure),
        }
    }

    fn bad(self) -> bool {
        matches!(self, Connection::Insecure | Connection::Certificate)
    }

    fn sign(self) -> Pic {
        match self {
            Connection::Secure => Pic::Lock,
            Connection::Local => Pic::Monitor,
            Connection::Insecure | Connection::Certificate => Pic::Alert,
        }
    }
}

/// `text-xs`
fn small(words: impl Into<String>) -> El<Msg> {
    text(words).font_size(12.0).line_height(4.0 / 3.0)
}

/// `text-[11px]`
fn tiny(words: impl Into<String>) -> El<Msg> {
    text(words).font_size(11.0).line_height(1.5)
}

/// The browser's own keys, wherever in it the keyboard is.
pub(crate) fn shortcut(k: &Key, mods: Mods) -> Option<Msg> {
    match k {
        Key::Char('l') if mods.primary() && !mods.alt && !mods.shift => Some(act(Browse::Address)),
        Key::Char('f') if mods.primary() && !mods.alt && !mods.shift => Some(act(Browse::Find)),
        _ => None,
    }
}

fn act(what: Browse) -> Msg {
    Msg::Browse(what)
}

/// `iconBtn`
fn icon_button(t: &Theme, p: Pic, size: f32, name: String, does: Browse) -> El<Msg> {
    round(t, p, size, name, act(does)).size(32.0, 32.0)
}

/// `pillBtn`
fn pill(t: &Theme, words: String, does: Browse) -> El<Msg> {
    row()
        .fixed()
        .center()
        .min_h(32.0)
        .px(12.0)
        .radius(ROUND)
        .border(1.0, t.border)
        .hover_fill(hover(t))
        .target()
        .role(Role::Button)
        .label(words.clone())
        .on_press(act(does))
        .child(small(words).no_wrap())
}

/// Something under the toolbar, with a line below it.
fn strip(t: &Theme, inside: El<Msg>) -> El<Msg> {
    col().fixed().align(Align::Stretch).child(inside).child(ui::divider(t))
}

/// `Empty` in `browser-pages.tsx`.
fn empty(t: &Theme, sign: El<Msg>, title: String, hint: Option<String>) -> El<Msg> {
    let hint = hint.map(|h| {
        text(h)
            .font_size(12.0)
            .line_height(20.0 / 12.0)
            .color(t.muted)
            .text_center()
            .max_w(384.0)
    });
    col()
        .grow()
        .center()
        .min_h(192.0)
        .gap(8.0)
        .px(24.0)
        .child(
            row()
                .fixed()
                .center()
                .size(44.0, 44.0)
                .radius(ROUND)
                .fill(t.surface)
                .color(t.muted)
                .child(sign),
        )
        .child(text(title).font_size(14.0).line_height(20.0 / 14.0).weight(500.0).text_center())
        .maybe(hint)
}

/// What the view is drawn from.
struct Look<'a> {
    t: &'a Theme,
    w: &'a Words,
    b: &'a Browser,
    /// Narrower than `sm`.
    narrow: bool,
    /// Fingers need more room for each button.
    touch: bool,
    /// Minutes east of Greenwich.
    zone: i64,
}

impl Look<'_> {
    fn t(&self, key: &str) -> String {
        self.w.t(key)
    }

    fn named(&self, key: &str, name: &str, value: &str) -> String {
        self.w.say(key, &[(name, value.into())])
    }

    fn connection(&self, c: Connection) -> (String, String) {
        let (says, hint) = match c {
            Connection::Secure => ("code.browserPanel.secure", "code.browserPanel.secureHint"),
            Connection::Insecure => ("code.browserPanel.notSecure", "code.browserPanel.notSecureHint"),
            Connection::Local => ("code.browserPanel.onThisComputer", "code.browserPanel.onThisComputerHint"),
            Connection::Certificate => ("code.browserPanel.notPrivate", "code.browserPanel.problem.certificateHint"),
        };
        (self.t(says), self.t(hint))
    }

    /// `TabStrip`
    fn tabs(&self, s: &State) -> El<Msg> {
        let t = self.t;
        let chip = |id: &str, on: bool| {
            row()
                .key(id.to_owned())
                .group()
                .grow()
                .min_h(32.0)
                .min_w(96.0)
                .max_w(176.0)
                .gap(6.0)
                .ps(10.0)
                .radius(8.0)
                .when(on, |r| r.fill(t.surface))
                .when(!on, |r| r.color(t.muted).hover_color(t.text).hover_fill(hover(t)))
        };
        let shut = |id: String, name: &str, does: Browse| {
            round(
                t,
                Pic::Close,
                11.0,
                self.named("code.browserPanel.closeTab", "title", name),
                act(does),
            )
            .key(id)
            .size(24.0, 24.0)
            .radius(6.0)
            .margin(0.0, 4.0, 0.0, 0.0)
        };
        let tabs = s.tabs.iter().map(|tab| {
            let on = !self.b.fresh && s.active.as_ref() == Some(&tab.id);
            let name = [tab.title.trim().to_owned(), host(&tab.url), self.t("code.browserPanel.newTab")];
            let name = name.into_iter().find(|n| !n.is_empty()).unwrap_or_default();
            let sign = match s.agent.as_ref().filter(|a| a.tab == tab.id) {
                Some(agent) => pic(Pic::Sparkle, 13.0)
                    .color(soft(t).1)
                    .role(Role::Image)
                    .label(self.t("code.browserPanel.agentTab"))
                    .when(agent.busy, |p| p.pulse(2.0, 0.0)),
                None if tab.loading => row()
                    .fixed()
                    .size(12.0, 12.0)
                    .radius(6.0)
                    .border(1.5, if on { t.text } else { t.muted })
                    .pulse(1.0, 0.0),
                None => pic(if tab.kind == Kind::Local { Pic::Monitor } else { Pic::Globe }, 13.0),
            };
            let words = row()
                .key(format!("browser-tab-{}-name", tab.id))
                .grow()
                .min_h(32.0)
                .target()
                .gap(6.0)
                .role(Role::Button)
                .label(name.clone())
                .checked(on)
                .tooltip(format!("{name}\n{}", tab.url))
                .on_press(act(Browse::Select(tab.id.clone())))
                .child(sign)
                .child(small(name.clone()).truncate());
            let sound = if on && (tab.audible || tab.muted) {
                let (p, says) = if tab.muted {
                    (Pic::SpeakerOff, "code.browserPanel.unmute")
                } else {
                    (Pic::Speaker, "code.browserPanel.mute")
                };
                Some(
                    round(t, p, 12.0, self.t(says), act(Browse::Do("mute")))
                        .key("browser-tab-mute")
                        .size(24.0, 24.0)
                        .radius(6.0),
                )
            } else {
                (tab.audible && !tab.muted).then(|| pic(Pic::Speaker, 12.0))
            };
            chip(&format!("browser-tab-{}", tab.id), on)
                .on_middle_press(act(Browse::Close(tab.id.clone())))
                .child(words)
                .maybe(sound)
                .child(shut(format!("browser-tab-{}-close", tab.id), &name, Browse::Close(tab.id.clone())))
        });
        let fresh = (self.b.fresh && !s.tabs.is_empty()).then(|| {
            let name = self.t("code.browserPanel.newTab");
            let close = shut("browser-fresh-close".to_owned(), &name, Browse::CloseNew);
            chip("browser-fresh", true).child(small(name).truncate().grow()).child(close)
        });
        let list = row()
            .key("browser-tabs")
            .grow()
            .gap(4.0)
            .scroll_x()
            .no_bar()
            .role(Role::Group)
            .label(self.t("code.browserPanel.tabs"))
            .children(tabs)
            .maybe(fresh);
        let new = icon_button(t, Pic::Plus, 15.0, self.t("code.browserPanel.newTab"), Browse::New).key("browser-new");
        row().fixed().gap(4.0).px(8.0).pt(6.0).child(list).child(new)
    }

    /// `ConnectionSign`
    fn sign(&self, connection: Option<Connection>) -> El<Msg> {
        let t = self.t;
        let Some(c) = connection else {
            return row().fixed().ps(12.0).color(t.muted).child(pic(Pic::Search, 13.0));
        };
        let (says, _) = self.connection(c);
        row()
            .key("browser-about")
            .fixed()
            .center()
            .h(24.0)
            .gap(4.0)
            .px(8.0)
            .margin(0.0, 0.0, 0.0, 4.0)
            .radius(ROUND)
            .color(if c.bad() { t.danger } else { t.muted })
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(self.named("code.browserPanel.aboutThisSite", "connection", &says))
            .tooltip(says.clone())
            .expanded(self.b.about)
            .on_press(act(Browse::About))
            .child(pic(c.sign(), 13.0))
            .maybe((c.bad() && !self.narrow).then(|| tiny(says)))
    }

    /// The buttons, the address and what it suggests (`AddressBar`).
    fn bar(&self, s: &State, connection: Option<Connection>, on_page: bool) -> El<Msg> {
        let (t, b) = (self.t, self.b);
        let button = |p, size, key: &str, name: &str, does, on: bool| {
            style::off(icon_button(t, p, size, self.t(name), does).key(key.to_owned()), !on, 0.4)
        };
        let load = if s.loading {
            button(
                Pic::Close,
                14.0,
                "browser-reload",
                "code.browserPanel.stopLoading",
                Browse::Do("stop"),
                on_page,
            )
        } else {
            button(
                Pic::Refresh,
                14.0,
                "browser-reload",
                "code.browserPanel.reload",
                Browse::Do("reload"),
                on_page,
            )
        };
        let shown = if b.starting() { "" } else { short(&s.url) };
        let listed = b.typed.as_ref().is_some_and(|w| !w.trim().is_empty()) && b.found.is_some();
        let address = input(b.typed.as_deref().unwrap_or(shown))
            .key(ADDRESS)
            .role(Role::ComboBox)
            .expanded(listed)
            .label(self.t("code.browserPanel.address"))
            .placeholder(self.t("code.browserPanel.searchOrEnterAn"))
            .placeholder_color(t.text.with_alpha(0.5))
            .on_input(|s| act(Browse::Type(s)))
            .on_submit(act(Browse::Go))
            .on_key(|k, _| match k {
                Key::Escape => Some(act(Browse::Leave)),
                Key::Down => Some(act(Browse::Row(1))),
                Key::Up => Some(act(Browse::Row(-1))),
                _ => None,
            })
            .font_size(12.0)
            .line_height(4.0 / 3.0)
            .grow()
            .min_h(30.0)
            .target()
            .ps(8.0)
            .pe(12.0);
        let address = if listed {
            address.active(format!("browser-suggestion-{}", b.row))
        } else {
            address
        };
        let field = row()
            .grow()
            .min_h(32.0)
            .margin(0.0, 4.0, 0.0, 4.0)
            .radius(ROUND)
            .border(1.0, t.border)
            .focus_border(t.text.with_alpha(0.4))
            .fill(t.surface)
            .child(self.sign(connection.filter(|_| b.typed.is_none())))
            .child(address);
        let zoom = (on_page && s.zoom != 100).then(|| {
            let percent = self.w.percent(s.zoom as f64 / 100.0);
            let name = self.named("code.browserPanel.resetZoom", "zoom", &percent);
            row()
                .key("browser-zoom")
                .fixed()
                .center()
                .h(28.0)
                .px(8.0)
                .radius(ROUND)
                .border(1.0, t.border)
                .color(t.muted)
                .hover_color(t.text)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(name.clone())
                .tooltip(name)
                .on_press(act(Browse::Zoom("reset")))
                .child(tiny(percent).even_figures())
        });
        let zooms = (on_page && !self.narrow).then(|| {
            row()
                .fixed()
                .child(button(
                    Pic::ZoomOut,
                    15.0,
                    "browser-smaller",
                    "code.browserPanel.zoomOut",
                    Browse::Zoom("out"),
                    true,
                ))
                .child(button(
                    Pic::ZoomIn,
                    15.0,
                    "browser-larger",
                    "code.browserPanel.zoomIn",
                    Browse::Zoom("in"),
                    true,
                ))
        });
        let running = s
            .downloads
            .iter()
            .filter(|d| matches!(d.state, Saving::Running | Saving::Asking))
            .count();
        let downloads = (!s.downloads.is_empty()).then(|| {
            let open = b.sheet == Some(Sheet::Downloads);
            let name = if running > 0 {
                self.w.say("code.browserPanel.downloadsRunning", &[("count", running.into())])
            } else {
                self.t("code.browserPanel.downloads")
            };
            let dot = row()
                .absolute(Some(4.0), Some(4.0), None, None)
                .size(8.0, 8.0)
                .radius(4.0)
                .fill(t.accent)
                .pulse(2.0, 0.0);
            icon_button(t, Pic::Download, 15.0, name, Browse::Sheet((!open).then_some(Sheet::Downloads)))
                .key("browser-downloads")
                .checked(open)
                .when(open, |b| b.fill(hover(t)).color(t.text))
                .maybe((running > 0).then_some(dot))
        });
        // Beside buttons as large as a finger the address has no room left.
        let (beside, below) = if self.touch { (None, Some(field)) } else { (Some(field), None) };
        let line = row()
            .fixed()
            .gap(2.0)
            .px(8.0)
            .py(6.0)
            .child(button(
                Pic::Back,
                15.0,
                "browser-back",
                "code.browserPanel.back",
                Browse::Do("back"),
                on_page && s.can_go_back,
            ))
            .child(button(
                Pic::Forward,
                15.0,
                "browser-forward",
                "code.browserPanel.forward",
                Browse::Do("forward"),
                on_page && s.can_go_forward,
            ))
            .child(load)
            .child(beside.unwrap_or_else(spacer))
            .maybe(zoom)
            .maybe(zooms)
            .maybe(downloads)
            .child(self.menu(s, on_page));
        let loading = (s.loading && on_page).then(|| {
            row()
                .absolute(None, Some(0.0), Some(0.0), Some(0.0))
                .h(2.0)
                .child(row().h_full().w_part(1.0 / 3.0).fill(t.accent).pulse(2.0, 0.0))
        });
        let all = col()
            .align(Align::Stretch)
            .child(line)
            .maybe(below.map(|f| row().fixed().px(8.0).pb(6.0).child(f)))
            .maybe(listed.then(|| self.suggestions()));
        let all = if b.typed.is_some() {
            all.on_press_outside(act(Browse::Leave))
        } else {
            all
        };
        stack().fixed().w_full().child(strip(t, all).w_full()).maybe(loading)
    }

    fn suggestions(&self) -> El<Msg> {
        let (t, b) = (self.t, self.b);
        let line = |i: i32, p: Pic, name: String, does: Option<Browse>| {
            let on = b.row == i;
            let line = row()
                .key(format!("browser-suggestion-{i}"))
                .fixed()
                .min_h(36.0)
                .gap(10.0)
                .px(12.0)
                .radius(8.0)
                .role(Role::ListBoxOption)
                .label(name)
                .checked(on)
                // The keyboard stays in the field.
                .focusable(false)
                .when(on, |r| r.fill(hover(t)))
                .hover_fill(hover(t))
                .child(row().fixed().color(t.muted).child(pic(p, 14.0)));
            match does {
                Some(does) => line.on_press(act(does)),
                None => line.disabled(true),
            }
        };
        let words = b.typed.as_deref().unwrap_or_default().trim().to_owned();
        let Some(found) = &b.found else { return row() };
        let (sign, says, does) = match found.does.as_str() {
            "search" => {
                let args = [("engine", (&found.engine).into()), ("words", (&words).into())];
                (Pic::Search, self.w.say("code.browserPanel.searchFor", &args), true)
            }
            "open" => (Pic::Globe, self.named("code.browserPanel.openAddress", "address", &words), true),
            _ => (Pic::Globe, self.t("code.browserPanel.cantOpenThis"), false),
        };
        let typed = line(-1, sign, says.clone(), does.then_some(Browse::Open(words))).child(small(says).truncate());
        let visits = (0..).zip(&found.visits).map(|(i, v)| {
            let name = if v.title.is_empty() { host(&v.url) } else { v.title.clone() };
            line(
                i,
                Pic::Clock,
                format!("{name}, {}", short(&v.url)),
                Some(Browse::Open(v.url.clone())),
            )
            .child(small(name).truncate())
            .child(spacer())
            .child(small(short(&v.url)).color(t.muted).truncate())
        });
        let list = col()
            .key("browser-suggestions")
            .align(Align::Stretch)
            .p(6.0)
            .role(Role::ListBox)
            .label(self.t("code.browserPanel.suggestions"))
            .child(typed)
            .children(visits);
        col().fixed().align(Align::Stretch).child(ui::divider(t)).child(list)
    }

    /// The **Browser menu**.
    fn menu(&self, s: &State, on_page: bool) -> El<Msg> {
        let theme = *self.t;
        let title = self.t("code.browserPanel.menu");
        let mut lines = vec![
            (Pic::Plus, self.t("code.browserPanel.newTab"), None, true, act(Browse::New)),
            (
                Pic::Search,
                self.t("code.browserPanel.findInPage"),
                None,
                on_page,
                act(Browse::Find),
            ),
        ];
        // The toolbar has no room for these on a phone.
        if self.narrow && on_page {
            lines.push((Pic::ZoomIn, self.t("code.browserPanel.zoomIn"), None, true, act(Browse::Zoom("in"))));
            lines.push((
                Pic::ZoomOut,
                self.t("code.browserPanel.zoomOut"),
                None,
                true,
                act(Browse::Zoom("out")),
            ));
        }
        // macOS has no way to silence a page.
        let tab = s.tabs.iter().find(|x| s.active.as_ref() == Some(&x.id));
        if let Some(tab) = tab.filter(|_| on_page && !cfg!(target_os = "macos")) {
            let (p, says) = if tab.muted {
                (Pic::Speaker, "code.browserPanel.unmute")
            } else {
                (Pic::SpeakerOff, "code.browserPanel.mute")
            };
            lines.push((p, self.t(says), None, true, act(Browse::Do("mute"))));
        }
        if !s.local_only {
            lines.push((
                Pic::Download,
                self.t("code.browserPanel.downloads"),
                None,
                true,
                act(Browse::Sheet(Some(Sheet::Downloads))),
            ));
            lines.push((
                Pic::Clock,
                self.t("code.browserPanel.history"),
                None,
                true,
                act(Browse::Sheet(Some(Sheet::History))),
            ));
            lines.push((
                Pic::Settings,
                self.t("code.browserPanel.browserSettings"),
                Some(self.t("code.browserPanel.browserSettingsHint")),
                true,
                settings(),
            ));
        }
        let name = title.clone();
        round(self.t, Pic::Dots, 16.0, title, act(Browse::Dismiss))
            .key("browser-menu")
            .size(32.0, 32.0)
            .popup(Side::Below, move || {
                let lines = lines.iter().map(|(p, says, hint, on, press)| {
                    style::off(action_line(&theme, *p, says.clone(), hint.clone(), None, press.clone()), !on, 0.4)
                });
                action_menu(&theme, name.clone()).children(lines)
            })
            .popup_at_end()
    }

    /// `AgentBar`: the agent uses the browser, with the way to stop it, or was stopped.
    fn agent(&self, s: &State) -> Option<El<Msg>> {
        let t = self.t;
        let line = || row().fixed().wrap().gap(8.0).px(12.0).py(6.0).role(Role::Status);
        if s.held {
            let words = self.t("code.browserPanel.youStoppedTheAgent");
            let line = line()
                .fill(t.surface)
                .child(row().fixed().child(style::stop(6.0).fill(t.muted)).px(3.5))
                .child(small(words).grow())
                .child(pill(t, self.t("code.browserPanel.letItGoOn"), Browse::Agent(true)).key("browser-agent-on"));
            return Some(strip(t, line));
        }
        let agent = s.agent.as_ref()?;
        let other = s.active.as_ref() != Some(&agent.tab) && s.tabs.iter().any(|x| x.id == agent.tab);
        let button = |key: &str, words: String, does| {
            pill(t, words, does)
                .key(key.to_owned())
                .border(1.0, t.on_accent.with_alpha(0.4))
                .hover_fill(t.on_accent.with_alpha(0.15))
        };
        let words = self.t(if other {
            "code.browserPanel.agentInAnotherTab"
        } else {
            "code.browserPanel.agentUsesThisPage"
        });
        let line = line()
            .fill(t.accent)
            .color(t.on_accent)
            .child(pic(Pic::Sparkle, 13.0).when(agent.busy, |p| p.pulse(2.0, 0.0)))
            .child(small(words).weight(500.0).grow())
            .maybe(other.then(|| {
                button(
                    "browser-agent-show",
                    self.t("code.browserPanel.showIt"),
                    Browse::Select(agent.tab.clone()),
                )
            }))
            .child(button(
                "browser-agent-off",
                self.t("code.browserPanel.stopTheAgent"),
                Browse::Agent(false),
            ));
        Some(line)
    }

    /// `SiteInfo`: the connection, whether the agent may use the site, and what the site was allowed.
    fn about(&self, s: &State, c: Connection) -> El<Msg> {
        let t = self.t;
        let (says, hint) = self.connection(c);
        let tone = |good| if c.bad() { t.danger } else { good };
        let words = rich(vec![
            Span::new(format!("{says}.")).weight(500.0).color(tone(t.text)),
            Span::new(format!(" {hint}")).color(t.muted),
        ]);
        let head = row()
            .fixed()
            .align(Align::Start)
            .gap(12.0)
            .child(row().fixed().pt(2.0).color(tone(t.muted)).child(pic(c.sign(), 16.0)))
            .child(
                col()
                    .grow()
                    .align(Align::Stretch)
                    .gap(2.0)
                    .child(text(host(&s.url)).font_size(14.0).line_height(20.0 / 14.0).weight(500.0).truncate())
                    .child(words.font_size(12.0).line_height(20.0 / 12.0)),
            );
        let of = site(&s.url).filter(|_| c != Connection::Local && !s.local_only);
        let rules = of.map(|of| {
            let Some(info) = &self.b.site else {
                return small(self.t("code.browserPanel.loading")).color(t.muted).role(Role::Status);
            };
            let line = |key: String, words: String, again: Option<Browse>| {
                let again = again.map(|does| pill(t, self.t("code.browserPanel.askAgain"), does).key(key));
                row().fixed().min_h(32.0).gap(12.0).child(small(words).grow()).maybe(again)
            };
            let agent = info.sites.iter().find(|x| x.site == of);
            let says = self.t(match agent.map(|a| a.always) {
                Some(true) => "code.browserPanel.agentAlwaysMay",
                Some(false) => "code.browserPanel.agentMayForNow",
                None => "code.browserPanel.agentAsksFirst",
            });
            let forget = |permission| Browse::Forget {
                site: of.clone(),
                permission,
            };
            let agent = line("browser-forget".into(), says, agent.map(|_| forget(None)));
            let mut given: Vec<_> = info
                .permissions
                .iter()
                .filter(|p| p.site == of)
                .map(|p| {
                    let name = self.named("code.browserPanel.permissionName", "permission", &p.permission);
                    let words = format!(
                        "{name}: {}",
                        self.t(if p.allowed {
                            "code.browserPanel.allowed"
                        } else {
                            "code.browserPanel.notAllowed"
                        })
                    );
                    let key = format!("browser-forget-{}", p.permission);
                    line(key, words, Some(forget(Some(p.permission.clone()))))
                })
                .collect();
            if given.is_empty() {
                given.push(line(String::new(), self.t("code.browserPanel.noPermissions"), None).color(t.muted));
            }
            col()
                .fixed()
                .align(Align::Stretch)
                .pt(4.0)
                .child(ui::divider(t))
                .child(col().align(Align::Stretch).pt(6.0).child(agent).children(given))
        });
        let more = (!s.local_only).then(|| {
            let words = self.t("code.browserPanel.browserSettings");
            row()
                .key("browser-about-settings")
                .fixed()
                .target()
                .allow(everglass::Rule::SmallTarget, "a link of text, as high as the web app's")
                .align_self(Align::Start)
                .gap(6.0)
                .color(soft(t).1)
                .pointer(Pointer::Hand)
                .role(Role::Link)
                .label(words.clone())
                .on_press(settings())
                .child(pic(Pic::Globe, 12.0))
                .child(small(words))
        });
        let inside = col()
            .key("browser-info")
            .align(Align::Stretch)
            .max_h(288.0)
            .scroll()
            .gap(6.0)
            .px(16.0)
            .py(12.0)
            .role(Role::Region)
            .label(self.named("code.browserPanel.aboutThisSite", "connection", &says))
            .child(head)
            .maybe(rules)
            .maybe(more);
        strip(t, inside)
    }

    /// `FindBar`
    fn find(&self, found: Option<&Found>) -> El<Msg> {
        let (t, b) = (self.t, self.b);
        let found = found.filter(|_| !b.words.is_empty());
        let some = found.is_some_and(|f| f.matches != 0);
        let says = match found {
            Some(f) if f.matches > 0 => {
                let args = [("at", Arg::Number(f.at)), ("count", Arg::Number(f.matches))];
                self.w.say("code.browserPanel.matches", &args)
            }
            Some(f) if f.matches == 0 => self.t("code.browserPanel.noMatches"),
            _ => String::new(),
        };
        let button = |p, key: &str, name: &str, back| {
            let b = icon_button(t, p, 13.0, self.t(name), Browse::Next { back });
            style::off(b.key(key.to_owned()), !some, 0.4)
        };
        let field = input(&b.words)
            .key(FIND)
            .autofocus()
            .label(self.t("code.browserPanel.findInPage"))
            .placeholder(self.t("code.browserPanel.findInPage"))
            .placeholder_color(t.text.with_alpha(0.5))
            .on_input(|s| act(Browse::Words(s)))
            .on_submit(act(Browse::Next { back: false }))
            .on_key(|k, mods| match k {
                Key::Escape => Some(act(Browse::FindEnd)),
                Key::Enter if mods.shift => Some(act(Browse::Next { back: true })),
                _ => None,
            })
            .font_size(12.0)
            .line_height(4.0 / 3.0)
            .grow()
            .h(32.0);
        let line = row()
            .key("browser-find-bar")
            .role(Role::Search)
            .gap(4.0)
            .px(12.0)
            .py(6.0)
            .child(field)
            .child(small(says).color(t.muted).even_figures().no_wrap().role(Role::Status))
            .child(button(Pic::Up, "browser-find-back", "code.browserPanel.previousMatch", true))
            .child(button(Pic::ArrowDown, "browser-find-next", "code.browserPanel.nextMatch", false))
            .child(icon_button(t, Pic::Close, 13.0, self.t("code.browserPanel.closeFind"), Browse::FindEnd).key("browser-find-end"));
        strip(t, line)
    }

    /// `StartPage`. The way to bring sign-ins over comes with importing them.
    fn start(&self, s: &State) -> El<Msg> {
        let (t, b) = (self.t, self.b);
        let mut spans = Vec::new();
        let hint = self.t(if s.local_only {
            "code.browserPanel.startLocalHint"
        } else {
            "code.browserPanel.startHint"
        });
        for part in hint.split("<code>") {
            match part.split_once("</code>") {
                Some((code, after)) => spans.extend([Span::new(code).mono(), Span::new(after)]),
                None => spans.push(Span::new(part)),
            }
        }
        let title = self.t(if s.local_only {
            "code.browserPanel.onThisComputer"
        } else {
            "code.browserPanel.browseWithYourAgent"
        });
        let head = col()
            .fixed()
            .align(Align::Center)
            .gap(6.0)
            .child(
                text(title)
                    .font_size(18.0)
                    .line_height(28.0 / 18.0)
                    .weight(600.0)
                    .text_center()
                    .heading(3),
            )
            .child(
                rich(spans)
                    .font_size(13.0)
                    .line_height(20.0 / 13.0)
                    .color(t.muted)
                    .text_center()
                    .max_w(384.0),
            );
        let columns = if self.narrow { 2 } else { 4 };
        let sites = match &b.recent {
            _ if s.local_only => None,
            None => {
                let empty = (0..4).map(|_| row().h(80.0).radius(16.0).fill(t.surface).pulse(2.0, 0.0));
                Some(
                    grid(columns)
                        .gap(8.0)
                        .role(Role::Status)
                        .label(self.t("code.browserPanel.loading"))
                        .children(empty),
                )
            }
            Some(visits) => Some(recent_sites(visits)).filter(|s| !s.is_empty()).map(|sites| {
                let each = sites.into_iter().map(|(site, name)| {
                    let first = name.chars().next().map(|c| c.to_uppercase().to_string()).unwrap_or_default();
                    let sign = text(first).font_size(12.0).line_height(4.0 / 3.0).weight(600.0);
                    col()
                        .key(format!("browser-site-{name}"))
                        .center()
                        .h(80.0)
                        .gap(6.0)
                        .px(9.0)
                        .radius(16.0)
                        .border(1.0, t.border)
                        .hover_fill(hover(t))
                        .role(Role::Button)
                        .label(name.clone())
                        .on_press(act(Browse::Open(site)))
                        .child(
                            row()
                                .fixed()
                                .center()
                                .size(28.0, 28.0)
                                .radius(14.0)
                                .fill(soft(t).0)
                                .color(soft(t).1)
                                .child(sign),
                        )
                        .child(small(name).truncate().text_center())
                });
                let title = small(self.t("code.browserPanel.recentSites"))
                    .weight(500.0)
                    .color(t.muted)
                    .heading(4);
                col()
                    .fixed()
                    .align(Align::Stretch)
                    .gap(8.0)
                    .child(row().px(4.0).child(title))
                    .child(grid(columns).gap(8.0).children(each))
            }),
        };
        let bring = (!s.local_only).then(|| {
            let hint = text(self.t("code.browserPanel.bringYourSignInsHint"));
            row()
                .key("browser-bring")
                .fixed()
                .gap(12.0)
                .px(16.0)
                .py(12.0)
                .radius(16.0)
                .border(1.0, t.border)
                .hover_fill(hover(t))
                .role(Role::Button)
                .label(self.t("code.browserPanel.bringYourSignIns"))
                .on_press(settings())
                .child(row().fixed().color(t.muted).child(pic(Pic::Key, 18.0)))
                .child(
                    col()
                        .grow()
                        .align(Align::Stretch)
                        .gap(2.0)
                        .child(text(self.t("code.browserPanel.bringYourSignIns")).weight(500.0))
                        .child(hint.font_size(12.0).line_height(4.0 / 3.0).color(t.muted)),
                )
        });
        let inside = col()
            .w_full()
            .max_w(512.0)
            .grow()
            .align(Align::Stretch)
            .justify(Justify::Center)
            .gap(24.0)
            .px(24.0)
            .py(32.0)
            .child(head)
            .maybe(sites)
            .maybe(bring);
        col()
            .key("browser-start")
            .grow()
            .min_h(0.0)
            .scroll()
            .align(Align::Center)
            .child(inside)
    }

    /// While the engine is fetched, and when that came to nothing. None: it is there, or nobody has asked for it.
    fn fetch(&self, now: Fetched) -> Option<El<Msg>> {
        let t = self.t;
        let progress = |got: u64, of: u64| {
            let words = self.w.say(
                "code.browserPanel.download.running",
                &[("done", (&self.w.bytes(got)).into()), ("total", (&self.w.bytes(of)).into())],
            );
            col()
                .w_full()
                .max_w(280.0)
                .align(Align::Center)
                .gap(6.0)
                .child(ui::progress(
                    t,
                    self.t("code.browserPanel.engine.getting"),
                    got as f64 / of.max(1) as f64,
                ))
                .child(tiny(words).color(t.muted))
        };
        let button = |name: String, does, key: &'static str| pill(t, name, does).key(key);
        let cancel = || {
            button(
                self.t("code.browserPanel.cancel"),
                Browse::Engine(FetchAsk::Cancel),
                "engine-cancel",
            )
        };
        let (hint, bar, buttons) = match now {
            Fetched::Idle | Fetched::Checking | Fetched::Ready => return None,
            Fetched::Downloading { got, of } => (self.t("code.browserPanel.engine.once"), Some(progress(got, of)), vec![cancel()]),
            Fetched::Waiting { why, got, of } => {
                let why = match why {
                    Wait::Battery => self.t("code.browserPanel.engine.battery"),
                    Wait::Metered => self.t("code.browserPanel.engine.metered"),
                };
                let anyway = button(
                    self.t("code.browserPanel.engine.anyway"),
                    Browse::Engine(FetchAsk::Anyway),
                    "engine-anyway",
                );
                (why, Some(progress(got, of)), vec![anyway, cancel()])
            }
            Fetched::Unpacking => (self.t("code.browserPanel.engine.unpacking"), None, vec![cancel()]),
            Fetched::Failed(why) => {
                let hint = match why {
                    Why::Offline => self.t("code.browserPanel.engine.offline"),
                    Why::Missing => self.t("code.browserPanel.engine.missing"),
                    Why::Changed => self.t("code.browserPanel.engine.changed"),
                    Why::Damaged => self.t("code.browserPanel.engine.damaged"),
                    Why::Full(need) => self.named("code.browserPanel.engine.full", "size", &self.w.bytes(need)),
                    Why::NotOurs => self.t("code.browserPanel.engine.notOurs"),
                    Why::Disk => self.t("code.browserPanel.engine.disk"),
                    Why::Cancelled => self.t("code.browserPanel.engine.cancelled"),
                };
                let again = button(
                    self.t("code.browserPanel.tryAgain"),
                    Browse::Engine(FetchAsk::Again),
                    "engine-again",
                );
                // Another try finds the same files.
                (hint, None, if why == Why::Damaged { vec![] } else { vec![again] })
            }
        };
        let failed = matches!(now, Fetched::Failed(_));
        let title = self.t(if failed {
            "code.browserPanel.engine.failed"
        } else {
            "code.browserPanel.engine.getting"
        });
        let sign = pic(if failed { Pic::Alert } else { Pic::Download }, 20.0);
        let page = empty(t, sign, title, Some(hint)).key("browser-engine");
        // Said once as it comes. The bar says how far it is.
        let page = page.role(if failed { Role::Alert } else { Role::Status });
        Some(
            page.maybe(bar)
                .child(row().fixed().gap(8.0).margin(4.0, 0.0, 0.0, 0.0).children(buttons)),
        )
    }

    /// `ProblemPage`: why a page didn't load. A certificate that isn't valid has no way past it, and says so.
    fn problem(&self, p: &Problem) -> El<Msg> {
        let t = self.t;
        let of = host(&p.url);
        let (title, hint) = match p.kind.as_str() {
            "certificate" => (
                self.named("code.browserPanel.problem.certificate", "site", &of),
                "code.browserPanel.problem.certificateHint",
            ),
            "blocked" => (
                self.named("code.browserPanel.problem.blocked", "site", &of),
                "code.browserPanel.problem.blockedHint",
            ),
            "notFound" => (
                self.named("code.browserPanel.problem.notFound", "site", &of),
                "code.browserPanel.problem.notFoundHint",
            ),
            "offline" => (self.t("code.browserPanel.problem.offline"), "code.browserPanel.problem.offlineHint"),
            _ => (
                self.named("code.browserPanel.problem.failed", "site", &of),
                "code.browserPanel.problem.failedHint",
            ),
        };
        let again = (p.kind != "blocked").then(|| {
            let again = pill(t, self.t("code.browserPanel.tryAgain"), Browse::Do("reload")).key("browser-again");
            again.margin(4.0, 0.0, 0.0, 0.0)
        });
        // Only this one is a danger.
        let sign = pic(Pic::Alert, 20.0).when(p.kind == "certificate", |s| s.color(t.danger));
        empty(t, sign, title, Some(self.t(hint)))
            .key("browser-problem")
            .role(Role::Alert)
            .maybe((!p.code.is_empty()).then(|| tiny(&p.code).mono().color(t.muted).text_center()))
            .maybe(again)
    }

    /// `Sheet`: a page of the browser's own, with the way back.
    fn sheet(&self, title: String, action: Option<El<Msg>>, inside: Vec<El<Msg>>) -> El<Msg> {
        let name = text(title.clone())
            .font_size(14.0)
            .line_height(20.0 / 14.0)
            .weight(600.0)
            .truncate();
        let head = row()
            .fixed()
            .gap(8.0)
            .px(16.0)
            .py(10.0)
            .child(name.heading(3).grow())
            .maybe(action)
            .child(
                icon_button(
                    self.t,
                    Pic::Close,
                    14.0,
                    self.t("code.browserPanel.backToThePage"),
                    Browse::Sheet(None),
                )
                .key("browser-sheet-close"),
            );
        col()
            .key("browser-sheet")
            .grow()
            .min_h(0.0)
            .align(Align::Stretch)
            .role(Role::Region)
            .label(title)
            .child(head)
            .child(
                col()
                    .grow()
                    .min_h(0.0)
                    .scroll()
                    .align(Align::Stretch)
                    .px(8.0)
                    .pb(16.0)
                    .children(inside),
            )
    }

    fn downloads(&self, s: &State) -> El<Msg> {
        let list = if s.downloads.is_empty() {
            let hint = Some(self.t("code.browserPanel.noDownloadsHint"));
            vec![empty(
                self.t,
                pic(Pic::Download, 18.0),
                self.t("code.browserPanel.noDownloads"),
                hint,
            )]
        } else {
            s.downloads.iter().map(|d| self.download(d)).collect()
        };
        self.sheet(self.t("code.browserPanel.downloads"), None, list)
    }

    fn download(&self, d: &Download) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let says = match d.state {
            Saving::Asking => self.t("code.browserPanel.download.asking"),
            Saving::Running if d.total > 0 => {
                let args = [("done", (&w.bytes(d.received)).into()), ("total", (&w.bytes(d.total)).into())];
                w.say("code.browserPanel.download.running", &args)
            }
            Saving::Done if d.unmarked => self.t("code.browserPanel.download.unmarked"),
            Saving::Running | Saving::Done => w.bytes(d.received),
            Saving::Failed => self.t("code.browserPanel.download.failed"),
            Saving::Cancelled => self.t("code.browserPanel.download.cancelled"),
        };
        let name = if d.state == Saving::Cancelled {
            rich(vec![Span::new(&d.name).strike()]).color(t.muted)
        } else {
            text(&d.name)
        };
        let ink = if d.state == Saving::Failed || d.unmarked {
            t.danger
        } else {
            t.muted
        };
        let bar = (d.state == Saving::Running).then(|| {
            let part = if d.total > 0 {
                (d.received as f32 / d.total as f32).min(1.0)
            } else {
                1.0 / 3.0
            };
            let done = row().h_full().w_part(part).radius(2.0).fill(t.accent);
            let bar = row()
                .fixed()
                .h(4.0)
                .margin(6.0, 0.0, 0.0, 0.0)
                .radius(2.0)
                .fill(t.border)
                .role(Role::ProgressIndicator)
                .label(d.name.clone())
                .child(done.when(d.total == 0, |r| r.pulse(2.0, 0.0)));
            if d.total > 0 {
                bar.range(f64::from((part * 100.0).round()), 0.0, 100.0)
            } else {
                bar
            }
        });
        let does = match d.state {
            Saving::Done => Some(("code.browserPanel.showInFolder", true)),
            Saving::Running => Some(("code.browserPanel.cancel", false)),
            _ => None,
        };
        let does = does.map(|(says, show)| {
            let what = Browse::Download { id: d.id.clone(), show };
            pill(t, self.t(says), what).key(format!("download-{}", d.id))
        });
        row()
            .fixed()
            .gap(12.0)
            .px(8.0)
            .py(8.0)
            .radius(12.0)
            .role(Role::ListItem)
            .label(d.name.clone())
            .child(
                row()
                    .fixed()
                    .center()
                    .size(36.0, 36.0)
                    .radius(8.0)
                    .fill(t.surface)
                    .color(t.muted)
                    .child(pic(Pic::File, 16.0)),
            )
            .child(
                col()
                    .grow()
                    .align(Align::Stretch)
                    .child(name.font_size(14.0).line_height(20.0 / 14.0).truncate())
                    .child(small(format!("{says} · {}", d.site)).color(ink).truncate())
                    .maybe(bar),
            )
            .maybe(does)
    }

    fn history(&self) -> El<Msg> {
        let (t, b) = (self.t, self.b);
        let there = b.history.as_ref().is_some_and(|h| !h.is_empty() || !b.search.is_empty());
        let clear = there.then(|| {
            if b.sure {
                pill(t, self.t("code.browserPanel.clearAllHistory"), Browse::Clear)
                    .key("browser-clear-sure")
                    .border(1.0, t.danger.with_alpha(0.4))
                    .color(t.danger)
                    .on_press_outside(act(Browse::Sure(false)))
            } else {
                pill(t, self.t("code.browserPanel.clearHistory"), Browse::Sure(true)).key("browser-clear-history")
            }
        });
        let field = input(&b.search)
            .key("browser-search")
            .label(self.t("code.browserPanel.searchHistory"))
            .placeholder(self.t("code.browserPanel.searchHistory"))
            .placeholder_color(t.text.with_alpha(0.5))
            .on_input(|s| act(Browse::Search(s)))
            .font_size(12.0)
            .line_height(4.0 / 3.0)
            .grow()
            .h(34.0);
        let field = row()
            .fixed()
            .h(36.0)
            .gap(8.0)
            .px(12.0)
            .margin(0.0, 8.0, 8.0, 8.0)
            .radius(ROUND)
            .border(1.0, t.border)
            .focus_border(t.text.with_alpha(0.4))
            .child(row().fixed().color(t.muted).child(pic(Pic::Search, 14.0)))
            .child(field);
        let mut inside = vec![field];
        match &b.history {
            None => inside.push(
                row()
                    .px(12.0)
                    .py(16.0)
                    .child(small(self.t("code.browserPanel.loading")).color(t.muted).role(Role::Status)),
            ),
            Some(list) if list.is_empty() => {
                let (title, hint) = if b.search.is_empty() {
                    (
                        self.t("code.browserPanel.noHistory"),
                        Some(self.t("code.browserPanel.noHistoryHint")),
                    )
                } else {
                    (self.t("code.browserPanel.nothingFound"), None)
                };
                inside.push(empty(t, pic(Pic::Clock, 18.0), title, hint));
            }
            Some(list) => {
                let mut last = String::new();
                for v in list {
                    let day = self.w.medium_date(v.at + self.zone * 60_000);
                    if day != last {
                        let title = small(day.clone()).weight(500.0).color(t.muted).heading(4);
                        inside.push(row().fixed().px(12.0).pt(12.0).pb(4.0).child(title));
                        last = day;
                    }
                    inside.push(self.visit(v));
                }
            }
        }
        self.sheet(self.t("code.browserPanel.history"), clear, inside)
    }

    fn visit(&self, v: &Visit) -> El<Msg> {
        let t = self.t;
        let name = if v.title.is_empty() { host(&v.url) } else { v.title.clone() };
        let time = self.w.short_time(v.at + self.zone * 60_000);
        row()
            .key(format!("visit-{}", v.url))
            .fixed()
            .min_h(40.0)
            .gap(12.0)
            .px(12.0)
            .radius(12.0)
            .hover_fill(hover(t))
            .role(Role::Button)
            .label(format!("{time}, {name}, {}", short(&v.url)))
            .on_press(act(Browse::Open(v.url.clone())))
            .child(row().fixed().w(48.0).child(tiny(time).color(t.muted).even_figures().no_wrap()))
            .child(
                col()
                    .grow()
                    .align(Align::Stretch)
                    .child(small(name).truncate())
                    .child(tiny(short(&v.url)).color(t.muted).truncate()),
            )
    }
}

fn settings() -> Msg {
    Msg::Chat(crate::chats::Act::Setting(Setting::Open(Some(Section::Browser))))
}

impl Desk {
    /// What is around the page, and in its place when there is none.
    pub(crate) fn browser_pane(&self, env: &Env) -> El<Msg> {
        let (t, b) = (&env.theme, &self.browser);
        let look = Look {
            t,
            w: &self.words,
            b,
            narrow: env.size.width < 640.0,
            touch: env.touch,
            zone: self.chats.state.as_ref().map_or(0, |s| s.zone),
        };
        let pane = col().key("browser").align(Align::Stretch);
        let Some(s) = &b.state else {
            let words = match &b.error {
                Some(error) => text(error.clone()).color(t.danger).role(Role::Alert),
                None => text(look.t("code.browserPanel.openingTheBrowser"))
                    .color(t.muted)
                    .role(Role::Status),
            };
            return pane
                .grow()
                .child(row().p(16.0).child(words.font_size(14.0).line_height(20.0 / 14.0)));
        };
        let starting = b.starting();
        let on_page = s.open && !starting;
        let connection = Connection::of(s).filter(|_| !starting);
        let note = |words: String| row().px(16.0).py(8.0).child(small(words).wrap_wide().grow());
        let notice = s.notice.as_ref().filter(|_| on_page && b.sheet.is_none()).map(|n| {
            let words = look.named("code.browserPanel.pageTriedToOpen", "address", short(n));
            strip(t, note(words).fill(t.surface).role(Role::Status))
        });
        let error = b.error.as_ref().map(|e| {
            let shut = round(t, Pic::Close, 12.0, look.t("code.browserPanel.dismiss"), act(Browse::Dismiss))
                .key("browser-dismiss")
                .size(16.0, 16.0);
            strip(
                t,
                note(e.clone())
                    .align(Align::Start)
                    .gap(8.0)
                    .color(t.danger)
                    .role(Role::Alert)
                    .child(shut.color(t.danger)),
            )
        });
        let fetch = look.fetch(self.engine_fetch);
        let instead = match b.sheet {
            Some(Sheet::Downloads) => Some(look.downloads(s)),
            Some(Sheet::History) => Some(look.history()),
            None if crate::life::on_wayland() && self.engine_here.is_none() => {
                Some(empty(t, pic(Pic::Alert, 20.0), self.words.t("chat.previewPanel.noPages"), None).role(Role::Status))
            }
            None => match (&b.elsewhere, &s.problem) {
                (Some(site), _) => {
                    let title = look.t("code.browserPanel.websitesElsewhere");
                    let hint = look.named("code.browserPanel.websitesElsewhereHint", "site", &host(site));
                    // Whatever was typed: what opens is a web page or nothing.
                    let open =
                        style::outline(t, look.t("code.browserPanel.openInYourBrowser"), Msg::Link(site.clone())).key("browser-outside");
                    let page = empty(t, pic(Pic::Globe, 20.0), title, Some(hint)).key("browser-elsewhere");
                    let set_up = self.chats.setup.engine_waits().then(|| {
                        let general = Msg::Chat(crate::chats::Act::Setting(Setting::Open(Some(Section::General))));
                        style::outline(t, look.t("code.browserPanel.setUpInSettings"), general).key("browser-set-up")
                    });
                    Some(page.child(open.margin(4.0, 0.0, 0.0, 0.0)).maybe(set_up))
                }
                // Before the page that was asked for is there, the panel is still at its start.
                _ if fetch.is_some() => fetch,
                _ if starting => Some(look.start(s)),
                (None, Some(problem)) => Some(look.problem(problem)),
                (None, None) => None,
            },
        };
        let pane = pane
            .on_key(shortcut)
            .child(look.tabs(s))
            .child(look.bar(s, connection, on_page))
            .maybe(look.agent(s))
            .maybe(connection.filter(|_| b.about).map(|c| look.about(s, c)))
            .maybe((b.finding && on_page && b.sheet.is_none()).then(|| look.find(s.find.as_ref())))
            .maybe(notice)
            .maybe(error);
        match instead {
            Some(page) => pane.child(page).grow().min_h(0.0),
            None => pane.fixed(),
        }
    }
}
