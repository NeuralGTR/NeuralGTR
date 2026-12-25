//! Copying sign-ins from another browser on this computer, in Settings, Browser (`ImportSignIns` in
//! `web/src/components/chat/browser-settings.tsx`, `web/src/lib/browser/import-machine.ts`;
//! docs/product/code.md#importing-sign-ins). The host asks its own two questions and does the reading: only names of sites
//! and how many cookies they have ever come here, never a cookie.

use everglass::prelude::*;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::browser_settings::{WebAsk, Webbing, go, view};
use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out};
use crate::joins::read;
use crate::style::{self, Pic, hover, pic};

/// `MAX_IMPORT_SITES` in `desktop/src/code/browser-import.ts`, which enforces it.
const MOST: usize = 25;

/// `ImportSource` in `web/src/lib/browser/state.ts`.
#[derive(Debug, Clone, Deserialize)]
struct Source {
    id: String,
    name: String,
    blocked: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct Profile {
    id: String,
    name: String,
    sites: Vec<Site>,
}

#[derive(Debug, Clone, Deserialize)]
struct Site {
    site: String,
    cookies: usize,
}

/// `ImportLook` and `ImportResult`.
#[derive(Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
enum Found {
    Sites { profiles: Vec<Profile> },
    Done { imported: usize, skipped: usize },
    Refused,
    Blocked { reason: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Importing {
    /// Look at which sites this browser has cookies of.
    Look(String),
    Profile(usize),
    Site(String),
    Filter(String),
    Import,
    Cancel,
}

#[derive(Default)]
enum Step {
    #[default]
    Idle,
    /// An answer to another run is one the user left.
    Looking {
        run: u32,
        browser: String,
    },
    Picking {
        browser: String,
        profiles: Vec<Profile>,
        profile: usize,
        picked: Vec<String>,
        filter: String,
    },
    Bringing {
        run: u32,
        browser: String,
    },
    Done {
        browser: String,
        imported: usize,
        skipped: usize,
    },
    Blocked {
        browser: String,
        reason: String,
    },
    Failed(String),
}

#[derive(Default)]
pub(crate) struct Import {
    sources: Option<Vec<Source>>,
    step: Step,
    runs: u32,
}

impl Import {
    /// The section opened. Before that no other browser's folder is looked for.
    pub fn load(out: &dyn Fn(Out)) {
        view(WebAsk::Sources, json!({ "op": "import-sources" }), out);
    }

    /// What was picked and isn't brought over yet is dropped with the section.
    pub fn left(&mut self) {
        if !matches!(self.step, Step::Looking { .. } | Step::Bringing { .. }) {
            self.step = Step::Idle;
        }
    }

    pub fn act(&mut self, what: Importing, out: &dyn Fn(Out)) {
        match (what, &mut self.step) {
            (Importing::Look(_), Step::Looking { .. } | Step::Bringing { .. }) => {}
            (Importing::Look(browser), _) => {
                self.runs += 1;
                view(WebAsk::Look(self.runs), json!({ "op": "import-look", "browser": browser }), out);
                self.step = Step::Looking { run: self.runs, browser };
            }
            // Another profile has its own sites: what was ticked in the last one doesn't carry over.
            (
                Importing::Profile(to),
                Step::Picking {
                    profiles, profile, picked, ..
                },
            ) if to < profiles.len() => {
                *profile = to;
                picked.clear();
            }
            (Importing::Site(site), Step::Picking { picked, .. }) => match picked.iter().position(|p| *p == site) {
                Some(at) => drop(picked.remove(at)),
                None if picked.len() < MOST => picked.push(site),
                None => {}
            },
            (Importing::Filter(words), Step::Picking { filter, .. }) => *filter = words,
            (
                Importing::Import,
                Step::Picking {
                    browser,
                    profiles,
                    profile,
                    picked,
                    ..
                },
            ) if !picked.is_empty() => {
                self.runs += 1;
                let of = profiles.get(*profile).map(|p| p.id.clone());
                let op = json!({ "op": "import", "browser": browser, "profile": of, "sites": picked });
                view(WebAsk::Import(self.runs), op, out);
                self.step = Step::Bringing {
                    run: self.runs,
                    browser: std::mem::take(browser),
                };
            }
            (Importing::Cancel, Step::Picking { .. }) => self.step = Step::Idle,
            _ => {}
        }
    }

    pub fn sources(&mut self, reply: Result<Value, String>) {
        self.sources = Some(read(reply).unwrap_or_default());
    }

    pub fn replied(&mut self, of: u32, reply: Result<Value, String>) {
        let (Step::Looking { run, browser } | Step::Bringing { run, browser }) = &mut self.step else {
            return;
        };
        if *run != of {
            return;
        }
        let browser = std::mem::take(browser);
        self.step = match read::<Found>(reply) {
            Ok(Found::Sites { profiles }) => Step::Picking {
                browser,
                profiles,
                profile: 0,
                picked: Vec::new(),
                filter: String::new(),
            },
            Ok(Found::Done { imported, skipped }) => Step::Done {
                browser,
                imported,
                skipped,
            },
            // The user said no in the host's question.
            Ok(Found::Refused) => Step::Idle,
            Ok(Found::Blocked { reason }) => Step::Blocked { browser, reason },
            Err(error) => Step::Failed(error),
        };
    }

    fn name_of<'a>(&'a self, id: &'a str) -> &'a str {
        let all = self.sources.as_deref().unwrap_or_default();
        all.iter().find(|s| s.id == id).map_or(id, |s| &s.name)
    }
}

fn act(what: Importing) -> Msg {
    go(Webbing::Import(what))
}

impl Page<'_> {
    fn why_blocked(&self, reason: &str, browser: &str) -> String {
        let key = match reason {
            "appBound" => "settings.browser.blocked.appBound",
            "keychain" => "settings.browser.blocked.keychain",
            "safari" => "settings.browser.blocked.safari",
            "empty" => "settings.browser.blocked.empty",
            _ => "settings.browser.blocked.unreadable",
        };
        self.w.say(key, &[("browser", browser.into())])
    }

    /// What is in the group, one below the other.
    pub(crate) fn imports(&self, mine: &Import) -> Vec<El<Msg>> {
        let t = self.t;
        let Some(sources) = &mine.sources else {
            return vec![say(self.word("settings.browser.loading")).color(t.muted).role(Role::Status)];
        };
        if let Step::Picking {
            browser,
            profiles,
            profile,
            picked,
            filter,
        } = &mine.step
        {
            return vec![self.pick_sites(mine.name_of(browser), profiles, *profile, picked, filter)];
        }
        let busy = match &mine.step {
            Step::Looking { browser, .. } | Step::Bringing { browser, .. } => Some(browser),
            _ => None,
        };
        let mut rows: Vec<El<Msg>> = Vec::new();
        if sources.is_empty() {
            rows.push(
                say(self.word("settings.browser.noBrowsers"))
                    .line_height(20.0 / 14.0)
                    .color(t.muted),
            );
        }
        let small = |words: String| text(words).font_size(12.0).line_height(20.0 / 12.0).color(t.muted);
        rows.extend(sources.iter().map(|s| {
            let why = s.blocked.as_deref().map(|r| small(self.why_blocked(r, &s.name)));
            let button = s.blocked.is_none().then(|| {
                let words = self.word(if busy == Some(&s.id) {
                    "settings.browser.working"
                } else {
                    "settings.browser.chooseSites"
                });
                let button = self
                    .press(words, act(Importing::Look(s.id.clone())))
                    .key(format!("import-{}", s.id))
                    .label(self.w.say("settings.browser.importFrom", &[("browser", (&s.name).into())]));
                style::off(button, busy.is_some(), 0.4)
            });
            row()
                .gap(12.0)
                .child(col().grow().align(Align::Stretch).child(say(s.name.clone())).maybe(why))
                .maybe(button)
        }));
        let note = |words: String, role: Role| {
            say(words)
                .line_height(20.0 / 14.0)
                .px(12.0)
                .py(10.0)
                .radius(12.0)
                .fill(t.surface)
                .role(role)
        };
        rows.extend(match &mine.step {
            Step::Done {
                browser,
                imported,
                skipped,
            } => {
                let name = mine.name_of(browser);
                let args = [("count", (*imported).into()), ("browser", name.into())];
                let mut words = self.w.say("settings.browser.imported", &args);
                if *skipped > 0 {
                    words += " ";
                    words += &self.w.say("settings.browser.skipped", &[("count", (*skipped).into())]);
                }
                Some(note(words, Role::Status))
            }
            Step::Blocked { browser, reason } => Some(note(self.why_blocked(reason, mine.name_of(browser)), Role::Alert)),
            Step::Failed(error) => Some(say(error.clone()).color(style::red(t)).role(Role::Alert)),
            _ => None,
        });
        vec![col().align(Align::Stretch).gap(12.0).children(rows)]
    }

    fn pick_sites(&self, browser: &str, profiles: &[Profile], profile: usize, picked: &[String], filter: &str) -> El<Msg> {
        let t = self.t;
        let word = |key: &str| self.word(&format!("settings.browser.{key}"));
        let title = say(self.w.say("settings.browser.pickSites", &[("browser", browser.into())])).weight(500.0);
        let which = (profiles.len() > 1).then(|| {
            let all = profiles.iter().enumerate();
            let choices = all.map(|(i, p)| (p.name.clone(), act(Importing::Profile(i)))).collect();
            self.select(word("profile"), choices, profile).key("import-profile")
        });
        let search = self
            .blank(filter, word("filterSites"), word("filterSites"))
            .key("import-filter")
            .on_input(|s| act(Importing::Filter(s)));
        let fields = if self.narrow {
            col().align(Align::Stretch).maybe(which).child(search)
        } else {
            row().maybe(which.map(|w| w.fixed().w(192.0))).child(search.grow())
        };
        let full = picked.len() >= MOST;
        let words = filter.trim().to_lowercase();
        let sites = profiles.get(profile).map(|p| p.sites.as_slice()).unwrap_or_default();
        let sites: Vec<_> = sites.iter().filter(|s| s.site.contains(&words)).collect();
        let none = sites.is_empty().then(|| {
            row()
                .px(12.0)
                .py(16.0)
                .child(say(word("noSitesFound")).color(t.muted).role(Role::Status))
        });
        let one = |s: &Site| {
            let on = picked.contains(&s.site);
            let count = self.w.say("settings.browser.cookies", &[("count", s.cookies.into())]);
            let tick = row()
                .fixed()
                .center()
                .size(16.0, 16.0)
                .radius(3.0)
                .border(1.0, if on { t.accent } else { t.muted })
                .when(on, |r| r.fill(t.accent).color(t.on_accent).child(pic(Pic::Check, 12.0)));
            let line = row()
                .key(format!("import-site-{}", s.site))
                .gap(12.0)
                .min_h(40.0)
                .target()
                .px(12.0)
                .radius(8.0)
                .hover_fill(hover(t))
                .role(Role::CheckBox)
                .label(format!("{}, {count}", s.site))
                .checked(on)
                .on_press(act(Importing::Site(s.site.clone())))
                .child(tick)
                .child(say(s.site.clone()).truncate().grow())
                .child(text(count).font_size(12.0).line_height(4.0 / 3.0).color(t.muted).fixed());
            style::off(line, !on && full, 0.4)
        };
        let list = col()
            .key("import-sites")
            .align(Align::Stretch)
            .max_h(288.0)
            .scroll()
            .p(4.0)
            .radius(12.0)
            .border(1.0, t.border)
            .role(Role::Group)
            .label(self.w.say("settings.browser.pickSites", &[("browser", browser.into())]))
            .children(sites.into_iter().map(one))
            .maybe(none);
        let bring = style::main_button(
            t,
            self.w.say("settings.browser.importSites", &[("count", picked.len().into())]),
            act(Importing::Import),
        );
        let bring = style::off(bring.key("import-go"), picked.is_empty(), 0.4);
        let most = self.w.say("settings.browser.atMost", &[("max", MOST.into())]);
        let foot = row()
            .wrap()
            .gap(8.0)
            .child(bring)
            .child(self.press(word("cancel"), act(Importing::Cancel)).key("import-cancel"))
            .child(text(most).font_size(12.0).line_height(4.0 / 3.0).color(t.muted));
        col()
            .align(Align::Stretch)
            .gap(12.0)
            .child(title)
            .child(fields.gap(8.0))
            .child(list)
            .child(foot)
    }
}
