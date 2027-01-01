//! Settings, Browser (docs/product/code.md#the-browser-profile): how the
//! built-in browser searches, and what the agent and websites may do. The host keeps it and confirms clearing it; without
//! websites it answers nothing, and the section isn't there. Bringing sign-ins over is browser_import.rs's.

use everglass::prelude::*;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::browser_import::{Import, Importing};
use crate::chats::Asked;
use crate::chats_settings::Setting;
use crate::chats_settings_view::{Page, set};
use crate::chats_view::say;
use crate::desk::{Msg, Out, Tag};
use crate::joins::read;
use crate::style::{self, Pic, ROUND, hover, pic};

/// `BrowserSettingsInfo` in `web/src/lib/browser/state.ts`.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Info {
    engine: String,
    engines: Vec<Engine>,
    pub sites: Vec<Site>,
    pub permissions: Vec<Permission>,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Engine {
    id: String,
    name: String,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Site {
    pub site: String,
    pub always: bool,
    project: String,
    name: String,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Permission {
    pub site: String,
    pub permission: String,
    pub allowed: bool,
}

/// `BrowserExtensionInfo`.
#[derive(Debug, Clone, Deserialize)]
struct Added {
    id: String,
    name: String,
    version: String,
    on: bool,
    failed: bool,
    changed: bool,
    #[serde(rename = "everySite")]
    every_site: bool,
    sites: Vec<String>,
    more: usize,
}

/// The system's web view has extensions, also behind the proxy (docs/product/desktop-core.md#the-built-in-browser). Whether
/// there are any is the host's to say (`takesExtensions` in `web-view.ts`).
const EXTENSIONS: bool = cfg!(target_os = "macos");

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WebAsk {
    Settings,
    Clear,
    Extensions,
    /// The other browsers on this computer.
    Sources,
    /// The sites in one of them, and their cookies, each asked for once.
    Look(u32),
    Import(u32),
}

#[derive(Debug, Clone)]
pub enum Webbing {
    Engine(String),
    /// The agent of this project may not use this site any more without asking.
    Site {
        site: String,
        project: String,
    },
    /// This site has to ask for this again.
    Permission {
        site: String,
        permission: String,
    },
    Clear,
    AddExtension,
    RemoveExtension(String),
    SwitchExtension(String, bool),
    Import(Importing),
}

#[derive(Default)]
pub(crate) struct WebSettings {
    info: Option<Info>,
    error: Option<String>,
    clearing: bool,
    cleared: bool,
    /// None where the host takes none.
    extensions: Option<Vec<Added>>,
    /// One is being added or removed.
    changing: bool,
    import: Import,
}

pub(crate) fn view(ask: WebAsk, op: Value, out: &dyn Fn(Out)) {
    out(Out::Call(Tag::Chat(Asked::Web(ask)), "code:browser-view", Some(op)));
}

pub(crate) fn go(what: Webbing) -> Msg {
    set(Setting::Web(what))
}

/// `hostOf`: the site without its scheme.
fn host_of(site: &str) -> String {
    site.split_once("://").map_or(site, |s| s.1).to_owned()
}

impl WebSettings {
    /// Settings opened: whether the section is there is the host's to say.
    pub fn load(out: &dyn Fn(Out)) {
        view(WebAsk::Settings, json!({ "op": "settings" }), out);
    }

    /// The section opened.
    pub fn open(&mut self, out: &dyn Fn(Out)) {
        self.import.left();
        Import::load(out);
        if EXTENSIONS {
            view(WebAsk::Extensions, json!({ "op": "extensions" }), out);
        }
    }

    pub fn there(&self) -> bool {
        self.info.is_some()
    }

    pub fn act(&mut self, what: Webbing, out: &dyn Fn(Out)) {
        self.error = None;
        let op = match what {
            Webbing::Import(what) => return self.import.act(what, out),
            Webbing::AddExtension | Webbing::RemoveExtension(_) | Webbing::SwitchExtension(..) if self.changing || self.clearing => return,
            Webbing::AddExtension => {
                self.changing = true;
                return view(WebAsk::Extensions, json!({ "op": "extension-add" }), out);
            }
            Webbing::RemoveExtension(id) => {
                self.changing = true;
                return view(WebAsk::Extensions, json!({ "op": "extension-remove", "id": id }), out);
            }
            Webbing::SwitchExtension(id, on) => {
                self.changing = true;
                return view(WebAsk::Extensions, json!({ "op": "extension-switch", "id": id, "on": on }), out);
            }
            Webbing::Engine(id) => json!({ "op": "engine", "engine": id }),
            Webbing::Site { site, project } => json!({ "op": "forget-site", "site": site, "of": project }),
            Webbing::Permission { site, permission } => {
                json!({ "op": "forget-permission", "site": site, "permission": permission })
            }
            Webbing::Clear => {
                if !std::mem::replace(&mut self.clearing, true) {
                    self.cleared = false;
                    view(WebAsk::Clear, json!({ "op": "clear" }), out);
                }
                return;
            }
        };
        view(WebAsk::Settings, op, out);
    }

    pub fn replied(&mut self, ask: WebAsk, reply: Result<Value, String>, out: &dyn Fn(Out)) {
        match ask {
            WebAsk::Settings => match read::<Option<Info>>(reply) {
                Ok(info) => self.info = info,
                Err(error) => self.error = Some(error),
            },
            WebAsk::Extensions => {
                self.changing = false;
                match read(reply) {
                    Ok(all) => self.extensions = all,
                    Err(error) => self.error = Some(error),
                }
            }
            WebAsk::Sources => self.import.sources(reply),
            WebAsk::Look(run) | WebAsk::Import(run) => self.import.replied(run, reply),
            WebAsk::Clear => {
                self.clearing = false;
                match reply {
                    // Saying no in the host's question isn't an error.
                    Ok(done) => self.cleared = done["cleared"] == true,
                    Err(error) => self.error = Some(error),
                }
                if self.cleared {
                    Self::load(out);
                }
            }
        }
    }
}

impl Page<'_> {
    /// Which search engine gets the words typed into the address field.
    fn searchers(&self, info: &Info) -> El<Msg> {
        let on = info.engines.iter().position(|e| e.id == info.engine).unwrap_or(info.engines.len());
        let engines = info
            .engines
            .iter()
            .map(|e| (e.name.clone(), go(Webbing::Engine(e.id.clone()))))
            .collect();
        self.select(self.word("settings.browser.searchEngine"), engines, on)
            .key("browser-engine")
    }

    /// The same choice in the first start's setup. None where the browser opens no websites.
    pub(crate) fn first_engine(&self) -> Option<El<Msg>> {
        let mine = &self.setup().web;
        let hint = self.word("chat.welcomeDialog.setup.engineHint");
        let line = self.line(
            self.word("settings.browser.searchEngine"),
            Some(hint),
            self.searchers(mine.info.as_ref()?),
        );
        let error = mine
            .error
            .as_ref()
            .map(|e| say(e.clone()).color(style::red(self.t)).role(Role::Alert));
        Some(col().align(Align::Stretch).gap(8.0).child(line).maybe(error))
    }

    pub(crate) fn browser(&self) -> Vec<El<Msg>> {
        let mine = &self.setup().web;
        let Some(info) = &mine.info else { return Vec::new() };
        let t = self.t;
        let word = |key: &str| self.word(&format!("settings.browser.{key}"));
        let named = |key: &str, name: &str| self.w.say(&format!("settings.browser.{key}"), &[("name", name.into())]);
        let item = |key: String, title: String, hint: String, action: String, label: String, press: Msg| {
            let hint = text(hint).font_size(12.0).line_height(4.0 / 3.0).color(t.muted);
            row()
                .gap(12.0)
                .role(Role::ListItem)
                .label(title.clone())
                .child(col().grow().align(Align::Stretch).child(say(title).truncate()).child(hint))
                .child(self.press(action, press).key(key).label(label).fixed())
        };
        let headed = |key: &str, hint: &str, list: El<Msg>| {
            let hint = text(word(hint)).font_size(12.0).line_height(4.0 / 3.0).color(t.muted);
            let head = say(word(key)).weight(600.0).role(Role::Heading);
            let head = col().align(Align::Stretch).gap(2.0).px(4.0).child(head).child(hint);
            col().align(Align::Stretch).gap(8.0).child(head).child(list)
        };
        let titled = |key: &str, hint: &str, none: &str, items: Vec<El<Msg>>| {
            let items = if items.is_empty() {
                vec![say(word(none)).color(t.muted)]
            } else {
                // A line of a list has less room above and below it than a setting.
                let close = |one: El<Msg>| col().align(Align::Stretch).child(one.margin(-4.0, 0.0, -4.0, 0.0));
                items.into_iter().map(close).collect()
            };
            headed(key, hint, self.group(None, false, items).role(Role::List).label(word(key)))
        };
        let extensions = mine.extensions.as_ref().map(|all| {
            let mut rows: Vec<El<Msg>> = Vec::new();
            rows.extend(all.iter().map(|x| {
                let hint = if x.changed {
                    word("extensionChanged")
                } else if x.failed {
                    word("extensionFailed")
                } else {
                    let version = self.w.say("settings.browser.version", &[("version", (&x.version).into())]);
                    let may = if x.every_site {
                        word("extensionEverySite")
                    } else if x.sites.is_empty() {
                        word("extensionNoSites")
                    } else {
                        let sites = x.sites.join(", ");
                        let all = [("sites", sites.as_str().into()), ("more", x.more.into())];
                        self.w.say("settings.browser.extensionSites", &all)
                    };
                    format!("{version} · {may}")
                };
                let press = go(Webbing::SwitchExtension(x.id.clone(), !x.on));
                let switch = self.switch(x.on, named("extensionUse", &x.name), press);
                let line = item(
                    format!("extension-{}", x.id),
                    x.name.clone(),
                    hint,
                    word("remove"),
                    named("removeNamed", &x.name),
                    go(Webbing::RemoveExtension(x.id.clone())),
                );
                let line = line.child(switch.key(format!("extension-on-{}", x.id)));
                style::off(line, mine.changing, 0.5)
            }));
            let add = word(if mine.changing { "working" } else { "addExtension" });
            let add = self.press(add, go(Webbing::AddExtension)).key("add-extension");
            let limits = text(format!(
                "{} {}",
                word("extensionLimits"),
                self.word("settings.browser.extensionReload")
            ))
            .font_size(12.0)
            .line_height(20.0 / 12.0)
            .color(t.muted);
            rows.push(
                col()
                    .align(Align::Start)
                    .gap(8.0)
                    .child(style::off(add, mine.changing, 0.4))
                    .child(limits),
            );
            headed("extensions", "extensionsHint", self.group(None, false, rows))
        });
        let error = mine.error.as_ref().map(|e| say(e.clone()).color(style::red(t)).role(Role::Alert));
        let engine = self.line(word("searchEngine"), Some(word("searchEngineHint")), self.searchers(info));
        let sites = info.sites.iter().map(|s| {
            let host = host_of(&s.site);
            let until = word(if s.always { "always" } else { "untilYouQuit" });
            let hint = if s.name.is_empty() {
                until
            } else {
                format!("{} · {until}", s.name)
            };
            let (site, project) = (s.site.clone(), s.project.clone());
            let key = format!("site-{project}-{site}");
            item(
                key,
                host.clone(),
                hint,
                word("remove"),
                named("removeNamed", &host),
                go(Webbing::Site { site, project }),
            )
        });
        let permissions = info.permissions.iter().map(|p| {
            let host = host_of(&p.site);
            let key = if p.allowed { "allowedTo" } else { "refusedTo" };
            let hint = self
                .w
                .say(&format!("settings.browser.{key}"), &[("permission", (&p.permission).into())]);
            let (site, permission) = (p.site.clone(), p.permission.clone());
            let key = format!("permission-{permission}-{site}");
            item(
                key,
                host.clone(),
                hint,
                word("askAgain"),
                named("askAgainNamed", &host),
                go(Webbing::Permission { site, permission }),
            )
        });
        let clear = word(if mine.clearing { "working" } else { "clear" });
        let button = row()
            .key("browser-clear")
            .center()
            .gap(8.0)
            .min_h(38.0)
            .px(16.0)
            .radius(ROUND)
            .border(1.0, t.danger.with_alpha(0.4))
            .color(t.danger)
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(clear.clone())
            .on_press(go(Webbing::Clear))
            .child(pic(Pic::Trash, 15.0))
            .child(say(clear));
        let done = mine.cleared.then(|| {
            let words = text(word("cleared")).font_size(12.0).line_height(4.0 / 3.0).color(t.muted);
            words.role(Role::Status)
        });
        let button = col()
            .align(Align::Stretch)
            .gap(8.0)
            .child(style::off(button, mine.clearing, 0.4))
            .maybe(done);
        let clear = self.line(word("clearData"), Some(word("clearHint")), button);
        [
            Some(say(word("intro")).line_height(24.0 / 14.0).color(t.muted).px(4.0)),
            error,
            Some(self.group(None, false, vec![engine])),
            Some(headed(
                "signIns",
                "signInsHint",
                self.group(None, false, self.imports(&mine.import)),
            )),
            Some(titled("sites", "sitesHint", "noSites", sites.collect())),
            Some(titled("permissions", "permissionsHint", "noPermissions", permissions.collect())),
            extensions,
            Some(self.group(Some("settings.browser.clearTitle"), true, vec![clear])),
        ]
        .into_iter()
        .flatten()
        .collect()
    }
}
