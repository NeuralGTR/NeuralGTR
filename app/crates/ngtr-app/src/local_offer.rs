//! The model menu's part for models on this computer that aren't in the list yet (`LocalOffer` in local-model-offer.tsx):
//! the download under way, those here that may not fit, one that Ollama or LM Studio has, what is recommended while there is
//! none, and what Hugging Face has for the words typed in the menu's search field.

use everglass::prelude::*;
use ngtr_chat::{COMMAND, ChatCommand, ChatState, Download, FitLevel, HubModel, Local, Specialist, Tiles};
use serde_json::{Value, json};
use std::sync::Arc;

use crate::chats::{Act, Asked};
use crate::chats_view::{say, tiny};
use crate::desk::{Msg, Out, Tag};
use crate::local_models::Search;
use crate::local_models_view::{downloading, facts, fit_note, gigabytes, on_device, small, takes, track};
use crate::models_settings_view::tile_of;
use crate::style::{self, Pic, hover, pic};
use crate::words::Words;

/// Typing pauses this long before a search goes out.
const PAUSE: f64 = 0.35;
/// How many of what was found are shown: the rest is in Settings.
const FOUND: usize = 5;

#[derive(Debug, Clone)]
pub enum Offered {
    /// Asks the host; until it answers this one says so and no other can be pressed.
    Start(String, ChatCommand),
    /// A download, which has its own line to say how it goes.
    Get(String),
    /// Downloads this one and uses it for what it does.
    Speech(Speech, String),
    /// Typing has paused since this try.
    Look(u32),
}

/// What a model can do for the voice.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Speech {
    /// Writes down what is said.
    Listen,
    /// Reads replies aloud.
    Speak,
}

impl Speech {
    /// As the host names it.
    fn job(self) -> &'static str {
        match self {
            Speech::Listen => "listen",
            Speech::Speak => "speak",
        }
    }

    /// The model picked for it.
    pub fn picked(self, l: &Local) -> Option<&String> {
        match self {
            Speech::Listen => l.settings.listen_with.as_ref(),
            Speech::Speak => l.settings.speak_with.as_ref(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OfferAsk {
    Started,
    Got,
    /// Which search it is the answer to.
    Found(u32),
}

#[derive(Default)]
pub(crate) struct Offers {
    starting: Option<String>,
    trouble: Option<String>,
    search: Arc<Search>,
    searched: String,
    attempt: u32,
}

fn call(asked: OfferAsk, command: ChatCommand, out: &dyn Fn(Out)) {
    out(Out::Call(Tag::Chat(Asked::Offer(asked)), COMMAND, Some(json!(command))));
}

fn go(what: Offered) -> Msg {
    Msg::Chat(Act::Offer(what))
}

impl Offers {
    /// The menu opens anew.
    pub fn opened(&mut self) {
        (self.trouble, self.search, self.searched) = (None, Arc::default(), String::new());
        self.attempt += 1;
    }

    /// The words in the menu's search field changed.
    pub fn typed(&mut self, words: &str, cx: &mut Cx<Msg>) {
        self.attempt += 1;
        self.searched = words.trim().chars().take(100).collect();
        if self.searched.chars().count() < 2 {
            self.search = Arc::default();
        } else {
            cx.after(PAUSE, go(Offered::Look(self.attempt)));
        }
    }

    pub fn act(&mut self, what: Offered, out: &dyn Fn(Out)) {
        match what {
            Offered::Start(id, command) if self.starting.is_none() => {
                (self.starting, self.trouble) = (Some(id), None);
                call(OfferAsk::Started, command, out);
            }
            Offered::Start(..) => {}
            Offered::Get(repo) => {
                self.trouble = None;
                let engine = "llama".to_owned();
                call(OfferAsk::Got, ChatCommand::LocalGet { repo, file: None, engine }, out);
            }
            Offered::Speech(job, repo) => {
                self.trouble = None;
                let job = job.job().to_owned();
                call(OfferAsk::Got, ChatCommand::VoiceGet { job, repo }, out);
            }
            Offered::Look(attempt) if attempt == self.attempt => {
                self.search = Arc::new(Search::Searching);
                let command = ChatCommand::LocalSearch {
                    query: self.searched.clone(),
                    engine: "llama".to_owned(),
                    job: "chat".to_owned(),
                };
                call(OfferAsk::Found(attempt), command, out);
            }
            Offered::Look(_) => {}
        }
    }

    pub fn replied(&mut self, asked: &OfferAsk, reply: Result<Value, String>) {
        match asked {
            OfferAsk::Found(attempt) if *attempt == self.attempt => {
                self.search = Arc::new(match reply.and_then(|v| serde_json::from_value(v).map_err(|e| e.to_string())) {
                    Ok(found) => Search::Found(found),
                    Err(error) => Search::Failed(error),
                });
            }
            OfferAsk::Found(_) => {}
            OfferAsk::Started | OfferAsk::Got => {
                if *asked == OfferAsk::Started {
                    self.starting = None;
                }
                if let Err(error) = reply {
                    self.trouble = Some(error);
                }
            }
        }
    }

    /// Where the voice needs a model and none is picked: one that is here, or the smallest there is to download.
    pub fn speech(&self, t: &Theme, w: &Words, s: &ChatState, job: Speech) -> Option<El<Msg>> {
        let l = s.local.as_ref().filter(|l| l.server.is_some() && job.picked(l).is_none())?;
        let all = |inside: Vec<El<Msg>>| col().key("speech-offer").align(Align::Stretch).gap(6.0).children(inside);
        if s.local_download.busy() {
            let words = w.say(
                "localModels.picker.downloading",
                &[("name", downloading(&s.local_download).0.into())],
            );
            let bar = track(t, s.local_download.share(), words.clone(), 4.0);
            return Some(all(vec![small(t, words).truncate(), bar]));
        }
        let here = l.models.iter().find(|m| m.jobs == [job.job()] && m.fit.level != FitLevel::TooBig);
        let (words, size, press) = if let Some(m) = here {
            let (name, id) = (format!("{}With", job.job()), json!(m.id));
            let change = [(name, id)].into_iter().collect();
            let words = w.say("localModels.found.useName", &[("name", (&m.name).into())]);
            (words, None, Offered::Start(m.id.clone(), ChatCommand::LocalSettings { change }))
        } else {
            // One that doesn't read the user's language is only in Settings, Models.
            let fits = |m: &&Specialist| m.job == job.job() && m.reads.as_deref().is_none_or(|r| w.locale().starts_with(r));
            let get = l.specialists.iter().find(fits)?;
            let words = w.say("localModels.picker.get", &[("name", (&get.name).into())]);
            let size = w.say("localModels.suggested.download", &[("size", gigabytes(w, get.size))]);
            (words, Some(size), Offered::Speech(job, get.repo.clone()))
        };
        let button = style::off(style::outline(t, words, go(press)).key("speech-get"), self.starting.is_some(), 0.5);
        let line = row().wrap().gap(10.0).child(button).maybe(size.map(|s| small(t, s)));
        let trouble = self.trouble.clone().map(|e| small(t, e).color(t.danger).role(Role::Alert));
        Some(all([Some(line), trouble].into_iter().flatten().collect()))
    }

    /// What the menu draws it from; none while the host hasn't said what is here.
    pub fn on(&self, s: &ChatState) -> Option<Offering> {
        Some(Offering {
            local: s.local.clone()?,
            download: s.local_download.clone(),
            tiles: s.maker_tiles.clone(),
            starting: self.starting.clone(),
            trouble: self.trouble.clone(),
            search: self.search.clone(),
            searched: self.searched.clone(),
        })
    }
}

#[derive(Clone)]
pub(crate) struct Offering {
    local: Arc<Local>,
    download: Arc<Download>,
    tiles: Arc<Tiles>,
    starting: Option<String>,
    trouble: Option<String>,
    search: Arc<Search>,
    searched: String,
}

impl Offering {
    /// `typed`: the words in the search field, in small letters.
    pub fn view(&self, t: &Theme, w: &Words, typed: &str) -> El<Msg> {
        let (l, busy) = (&self.local, self.download.busy());
        let device = on_device(Some(l));
        let tile = |maker: Option<&String>| tile_of(t, "", maker.and_then(|m| self.tiles.get(m)), 32.0);
        let line = |mark: El<Msg>, name: &str, about: El<Msg>| {
            let words = col()
                .grow()
                .min_w(0.0)
                .align(Align::Stretch)
                .gap(2.0)
                .child(say(name).weight(500.0).truncate().tooltip(name))
                .child(about);
            row().gap(12.0).px(6.0).py(8.0).radius(12.0).child(mark).child(words)
        };
        let button = |picture: Option<Pic>, words: String, label: String, off: bool, press: Msg| {
            let button = row()
                .fixed()
                .center()
                .gap(6.0)
                .min_h(32.0)
                .px(12.0)
                .radius(16.0)
                .fill(t.accent)
                .color(t.on_accent)
                .target()
                .role(Role::Button)
                .label(label)
                .stays_open()
                .on_press(press)
                .maybe(picture.map(|p| pic(p, 13.0)))
                .child(text(words).font_size(12.0).line_height(16.0 / 12.0).weight(500.0));
            style::off(button, off, 0.5)
        };
        let size = |bytes: f64| gigabytes(w, bytes);
        let start = |id: &str, command: ChatCommand, words: String, label: String| {
            let (words, label) = if self.starting.as_deref() == Some(id) {
                let words = w.t("localModels.picker.starting");
                (words.clone(), words)
            } else {
                (words, label)
            };
            button(
                None,
                words,
                label,
                self.starting.is_some(),
                go(Offered::Start(id.to_owned(), command)),
            )
            .key(format!("start-{id}"))
        };

        let mut all: Vec<El<Msg>> = Vec::new();
        if busy {
            let (label, maker) = downloading(&self.download);
            let words = w.say("localModels.picker.downloading", &[("name", label.into())]);
            let what = col()
                .grow()
                .min_w(0.0)
                .align(Align::Stretch)
                .gap(6.0)
                .child(say(words.clone()).truncate())
                .child(track(t, self.download.share(), words, 4.0));
            all.push(row().key("offer-download").gap(12.0).px(6.0).py(8.0).child(tile(maker)).child(what));
        }
        let stopped = l.models.iter().filter(|m| {
            l.server.is_some()
                && !m.offered
                && m.jobs.iter().any(|j| j == "chat")
                && (typed.is_empty() || m.name.to_lowercase().contains(typed))
        });
        all.extend(stopped.map(|m| {
            let words = w.say("localModels.picker.notRunning", &[("size", size(m.size))]);
            let command = ChatCommand::LocalStart { id: m.id.clone() };
            let words_of = w.t("localModels.picker.start");
            let label = format!("{words_of}: {}", m.name);
            line(tile(m.maker.as_ref()).opacity(0.7), &m.name, small(t, words).truncate()).child(start(&m.id, command, words_of, label))
        }));
        // One downloaded before it could look at pictures: one at a time, so the menu stays a list of models.
        let blind = l.models.iter().find(|m| m.offered && m.images.as_deref() == Some("get"));
        all.extend(blind.filter(|_| typed.is_empty() && !busy).map(|m| {
            let mark = row()
                .fixed()
                .center()
                .size(32.0, 32.0)
                .radius(8.0)
                .fill(t.surface)
                .color(t.muted)
                .child(pic(Pic::Image, 16.0));
            let press = go(Offered::Start(m.id.clone(), ChatCommand::LocalImagesGet { id: m.id.clone() }));
            let words = w.t("localModels.suggested.get");
            let get = button(
                Some(Pic::Download),
                words,
                w.t("localModels.installed.getImages"),
                self.starting.is_some(),
                press,
            )
            .tooltip(w.t("localModels.installed.getImagesTip"));
            line(mark, &m.name, small(t, w.t("localModels.picker.imagesOffer"))).child(get.key("get-images"))
        }));
        let none = typed.is_empty() && l.server.is_some() && l.models.is_empty();
        let mut found = l
            .found
            .iter()
            .filter(|f| none && f.engine == "llama" && f.fit.level != FitLevel::TooBig)
            .take(2)
            .peekable();
        let elsewhere = found.peek().is_some();
        all.extend(found.map(|f| {
            let words = w.say("localModels.picker.foundIn", &[("app", (&f.app).into()), ("size", size(f.size))]);
            let label = w.say("localModels.found.useName", &[("name", (&f.name).into())]);
            let command = ChatCommand::LocalUse { id: f.id.clone() };
            line(tile(f.maker.as_ref()), &f.name, small(t, words).truncate()).child(start(
                &f.id,
                command,
                w.t("localModels.found.use"),
                label,
            ))
        }));
        let offers = l
            .suggestions
            .iter()
            .filter(|s| none && !elsewhere && !busy && s.recommended)
            .take(2);
        all.extend(offers.map(|s| {
            let about = vec![small(t, w.say("localModels.suggested.download", &[("size", size(s.size))]))];
            let about = about.into_iter().chain(takes(t, w, s)).chain(fit_note(t, w, device, &s.fit));
            let label = w.say("localModels.picker.get", &[("name", (&s.name).into())]);
            let about_size = w.say("localModels.sizeAbout", &[("size", size(s.size))]);
            let tip = w.say("localModels.picker.getTip", &[("size", (&about_size).into())]);
            let press = go(Offered::Get(s.repo.clone()));
            let get = button(Some(Pic::Download), w.t("localModels.suggested.get"), label, false, press).tooltip(tip);
            line(tile(s.maker.as_ref()), &s.name, facts(about.collect())).child(get.key(format!("get-{}", s.repo)))
        }));
        if typed.chars().count() >= 2 {
            let head = text(w.t("localModels.picker.fromHub"))
                .font_size(11.0)
                .line_height(1.4)
                .weight(500.0)
                .color(t.muted);
            all.push(row().px(6.0).pt(8.0).pb(2.0).child(head.role(Role::Heading)));
            let note = |words: El<Msg>| col().align(Align::Stretch).px(6.0).py(8.0).child(words);
            match &*self.search {
                Search::Idle => {}
                Search::Searching => all.push(note(
                    style::shimmer(t, tiny(t, w.t("localModels.search.searching"))).role(Role::Status),
                )),
                Search::Failed(error) => {
                    let words = w.say("localModels.search.failed", &[("error", error.into())]);
                    all.push(note(say(words).color(t.danger).role(Role::Alert)));
                }
                Search::Found(found) if found.is_empty() => {
                    let words = w.say("localModels.search.empty", &[("query", (&self.searched).into())]);
                    all.push(note(tiny(t, words).role(Role::Status)));
                }
                Search::Found(found) => all.extend(found.iter().take(FOUND).map(|m: &HubModel| {
                    let (owner, name) = m.repo.split_once('/').unwrap_or(("", &m.repo));
                    let mut about = Vec::new();
                    if let Some(params) = m.params.filter(|p| *p > 0.0) {
                        let params = w.amount((params / 1e8).round() / 10.0);
                        about.push(small(t, w.say("localModels.search.params", &[("params", (&params).into())])));
                    }
                    if let Some(bytes) = m.size.filter(|s| *s > 0.0) {
                        about.push(small(t, w.say("localModels.sizeAbout", &[("size", size(bytes))])));
                    }
                    if m.gated {
                        about.push(small(t, w.t("localModels.search.gated")).color(t.danger));
                    } else if let Some(fit) = &m.fit {
                        about.extend(fit_note(t, w, device, fit));
                    }
                    let title = row()
                        .gap(4.0)
                        .child(say(name).weight(500.0).truncate().tooltip(m.repo.clone()))
                        .child(say(owner).color(t.muted).truncate().grow());
                    let words = col()
                        .grow()
                        .min_w(0.0)
                        .align(Align::Stretch)
                        .gap(2.0)
                        .child(title)
                        .child(facts(about));
                    let label = w.say("localModels.suggested.getName", &[("name", name.into())]);
                    let press = go(Offered::Get(m.repo.clone()));
                    let get = button(Some(Pic::Download), w.t("localModels.search.get"), label, busy || m.gated, press)
                        .tooltip(w.t("localModels.search.getTip"))
                        .key(format!("get-{}", m.repo));
                    row()
                        .gap(12.0)
                        .px(6.0)
                        .py(8.0)
                        .radius(12.0)
                        .hover_fill(hover(t))
                        .child(tile(m.maker.as_ref()))
                        .child(words)
                        .child(get)
                })),
            }
        }
        let failed = match &*self.download {
            Download::Failed { error, .. } => Some(error.clone()),
            _ => None,
        };
        let trouble = self.trouble.clone().or(failed);
        all.extend(trouble.map(|e| row().px(6.0).pb(4.0).child(small(t, e).color(t.danger).grow().role(Role::Alert))));
        col().key("local-offer").align(Align::Stretch).px(4.0).children(all)
    }
}
