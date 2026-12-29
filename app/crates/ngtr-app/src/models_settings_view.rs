//! How Settings, Models looks: `web/src/components/chat/models-settings.tsx` and `web/src/components/ui/brand-tile.tsx`.

use everglass::prelude::*;
use everglass::{Color, Icon};
use ngtr_chat::{Connection, Kept, ProviderKind, Tile};
use serde_json::Value;

use crate::chats_settings::Typed;
use crate::chats_settings_view::Page;
use crate::chats_view::{say, tiny};
use crate::desk::Msg;
use crate::models_settings::{Form, Models, ModelsSetup, Part, Slot, go, keeps};
use crate::style::{self, Pic, hover, pic};
use crate::view::round;

/// `MAX_CONNECTIONS` in `web/src/lib/models/providers.ts`
const CONNECTIONS: usize = 20;

/// A provider's logo on its colour, 36 across.
fn tile(t: &Theme, kind: &str, tile: Option<&Tile>) -> El<Msg> {
    tile_of(t, kind, tile, 36.0)
}

/// `BrandTile`: a provider's or a maker's mark on its colour.
pub(crate) fn tile_of(t: &Theme, kind: &str, tile: Option<&Tile>, size: f32) -> El<Msg> {
    let inner = (size * 0.5).round();
    let brand = tile.and_then(|t| t.brand.as_ref());
    let colour = |c: &String| style::hex(Some(c));
    let (behind, ink) = match brand.and_then(|b| Some((colour(&b.bg)?, colour(&b.fg)?))) {
        Some(both) => both,
        None => (t.surface, t.text),
    };
    let marks = tile.map(|t| t.mark.as_slice()).unwrap_or_default();
    let inside = if kind == "custom" {
        text("</>").font_size(11.0).weight(600.0)
    } else if marks.is_empty() {
        pic(Pic::Server, inner).color(t.muted)
    } else {
        let mark = |m: &ngtr_chat::Mark| Icon::filled(&m.d, 24.0).map(|i| icon(&i, inner).color(ink.with_alpha(m.o.unwrap_or(1.0) as f32)));
        stack().size(inner, inner).children(marks.iter().filter_map(mark))
    };
    row()
        .fixed()
        .center()
        .size(size, size)
        .radius(f64::from((size * 0.3).round()))
        .fill(behind)
        .border(1.0, t.text.with_alpha(0.1))
        .color(ink)
        .child(inside)
}

impl Page<'_> {
    pub(crate) fn models_setup(&self) -> &ModelsSetup {
        &self.setup().models
    }

    fn slot(&self, slot: Slot, value: &str, name: String, hint: String) -> El<Msg> {
        self.blank(value, name, hint).on_input(move |s| go(Models::Type(slot, Typed(s))))
    }

    pub(crate) fn models(&self) -> Vec<El<Msg>> {
        let inside = match self.models_setup().part {
            Part::Local => self.on_this_computer(),
            Part::Providers => self.providers(),
            Part::Computers => self.computers(),
            Part::Shared => self.shares(),
            Part::Presets => self.presets(),
            Part::Preferences => col()
                .align(Align::Stretch)
                .gap(24.0)
                .child(self.group(Some("settings.models.groups.helper"), false, vec![self.helper(), self.limits()]))
                .child(self.group(Some("settings.models.groups.perModel"), false, vec![self.one_model()]))
                .child(self.group(Some("settings.models.groups.file"), false, vec![self.setup_file()])),
        };
        vec![col().align(Align::Stretch).gap(24.0).child(self.parts()).child(inside)]
    }

    fn parts(&self) -> El<Msg> {
        let shared = self.s.account.shared_models;
        let tabs = [
            (Part::Local, "settings.models.tabs.local", Pic::Monitor),
            (Part::Computers, "settings.models.tabs.computers", Pic::Monitor),
            (Part::Providers, "settings.models.tabs.providers", Pic::Key),
            (Part::Shared, "settings.models.tabs.shared", Pic::Users),
            (Part::Presets, "settings.models.tabs.presets", Pic::Book),
            (Part::Preferences, "settings.models.tabs.preferences", Pic::Sliders),
        ];
        let tabs = tabs.into_iter().filter(|(part, ..)| shared || *part != Part::Shared);
        let tabs = tabs.map(|(part, name, p)| {
            let on = self.models_setup().part == part;
            (name.to_owned(), self.word(name), Some(p), on, go(Models::Part(part)))
        });
        self.segments(self.word("settings.models.tabs.label"), tabs.collect())
    }

    /// Tabs inside a section (`Tabs`): of each its key, words and picture, whether it is open, and what opens it.
    pub(crate) fn segments(&self, name: String, tabs: Vec<(String, String, Option<Pic>, bool, Msg)>) -> El<Msg> {
        let t = self.t;
        // Never a row that scrolls sideways: two a row on phones, and two rows of more than four.
        let across = match tabs.len() {
            _ if self.narrow => 2,
            few @ ..=4 => few,
            many => many.div_ceil(2),
        };
        let tab = |(key, words, p, on, press): (String, String, Option<Pic>, bool, Msg)| {
            row()
                .key(key)
                .grow()
                .center()
                .gap(6.0)
                .min_h(if self.narrow { 40.0 } else { 36.0 })
                .radius(12.0)
                .target()
                .role(Role::Tab)
                .label(words.clone())
                .checked(on)
                .on_press(press)
                .color(if on { t.text } else { t.muted })
                .hover_color(t.text)
                .when(on, |r| r.fill(t.background).shadow(1.0, 3.0, Color::BLACK.with_alpha(0.1)))
                .maybe(p.filter(|_| !self.narrow).map(|p| pic(p, 15.0)))
                .child(say(words).weight(if on { 500.0 } else { 400.0 }))
        };
        grid(across)
            .role(Role::TabList)
            .label(name)
            .gap(4.0)
            .p(4.0)
            .radius(16.0)
            .fill(t.surface)
            .children(tabs.into_iter().map(tab))
    }

    fn providers(&self) -> El<Msg> {
        let (t, m) = (self.t, self.models_setup());
        let quiet = |key: &str| text(self.word(key)).font_size(14.0).line_height(20.0 / 14.0).color(t.muted);
        let note = row()
            .gap(10.0)
            .align(Align::Start)
            .px(16.0)
            .py(12.0)
            .radius(16.0)
            .fill(t.surface)
            .child(pic(Pic::Alert, 16.0).fixed().pt(2.0))
            .child(quiet("settings.models.chatsWithYourOwn").grow());
        let page = col()
            .align(Align::Stretch)
            .gap(16.0)
            .maybe(self.plan())
            .child(quiet("settings.models.useYourOwnApi"))
            .child(note);
        let trouble = m.trouble.as_ref().filter(|_| m.form.is_none());
        let trouble = trouble.map(|e| say(e.clone()).color(t.danger).role(Role::Alert));
        let Some(list) = &m.list else { return page.maybe(trouble) };
        let last = list.connections.len().saturating_sub(1);
        let rows = list.connections.iter().enumerate().map(|(i, c)| {
            let kind = list.kinds.iter().find(|k| k.kind == c.kind);
            col()
                .align(Align::Stretch)
                .child(self.connection(c, kind))
                .maybe((i < last).then(|| ui::divider(t)))
        });
        let kept = (!list.connections.is_empty()).then(|| {
            col()
                .key("connections")
                .align(Align::Stretch)
                .radius(16.0)
                .border(1.0, t.border)
                .children(rows)
        });
        let more =
            (m.form.is_none() && list.connections.len() < CONNECTIONS).then(|| self.offers(&list.kinds, list.connections.is_empty()));
        page.maybe(kept)
            .maybe(trouble)
            .maybe(more)
            .maybe(m.form.as_ref().map(|f| self.form(f)))
    }

    /// For a key that no keychain can seal: it isn't written down, so it lasts until the app quits.
    pub(crate) fn until_quit(&self) -> El<Msg> {
        tiny(
            self.t,
            self.w.say("settings.models.untilQuit", &[("system", std::env::consts::OS.into())]),
        )
        .color(self.t.text)
        .role(Role::Status)
    }

    fn connection(&self, c: &Connection, kind: Option<&ProviderKind>) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let place = match c.place {
            Kept::Account => "settings.models.account",
            Kept::Device => "settings.models.thisDevice",
        };
        let badge = row()
            .fixed()
            .px(8.0)
            .py(1.0)
            .radius(style::ROUND)
            .fill(t.surface)
            .child(text(self.word(place)).font_size(11.0).line_height(1.5).color(t.muted));
        let host = c.base_url.split_once("://").map_or(c.base_url.as_str(), |h| h.1);
        let mut about = match kind {
            Some(k) if c.kind != "custom" => k.label.clone(),
            _ => host.split('/').next().unwrap_or_default().to_owned(),
        };
        if !c.key_hint.is_empty() {
            about += &w.say("settings.models.key", &[("keyHint", (&c.key_hint).into())]);
        }
        about += &if c.models.is_empty() {
            self.word("settings.models.everyModelItLists")
        } else {
            w.say("settings.models.model", &[("length", c.models.len().into())])
        };
        let tool = |p, key: &str, press| round(t, p, 15.0, w.say(key, &[("label", (&c.label).into())]), go(press)).size(32.0, 32.0);
        let name = row().gap(8.0).child(say(c.label.clone()).weight(500.0).truncate()).child(badge);
        row()
            .key(format!("connection-{}", c.id))
            .gap(12.0)
            .px(16.0)
            .py(12.0)
            .child(tile(t, &c.kind, kind.map(|k| &k.tile)))
            .child(
                col()
                    .grow()
                    .align(Align::Stretch)
                    .child(name)
                    .maybe(
                        c.refused
                            .as_ref()
                            .map(|why| text(why.clone()).font_size(12.0).line_height(16.0 / 12.0).color(t.danger)),
                    )
                    .child(text(about).font_size(12.0).line_height(16.0 / 12.0).color(t.muted).truncate())
                    .maybe(c.until_quit.then(|| self.until_quit())),
            )
            .child(tool(Pic::Edit, "settings.models.edit", Models::Change(c.clone())).tooltip(self.word("settings.models.edit2")))
            .child(
                tool(Pic::Trash, "settings.models.remove", Models::Remove(c.id.clone(), c.place))
                    .hover_color(t.danger)
                    .tooltip(self.word("settings.models.remove2")),
            )
    }

    fn offers(&self, kinds: &[ProviderKind], first: bool) -> El<Msg> {
        let query = self.models_setup().typed(Slot::Query).unwrap_or_default();
        let name = self.word("settings.models.searchProviders");
        let words = query.trim().to_lowercase();
        let found: Vec<El<Msg>> = kinds
            .iter()
            .filter(|k| format!("{} {}", k.kind, k.label).to_lowercase().contains(&words))
            .map(|k| self.offer(k))
            .collect();
        let across = if self.narrow { 1 } else { 2 };
        let mut lines = Vec::new();
        let mut found = found.into_iter().peekable();
        while found.peek().is_some() {
            let mut line: Vec<El<Msg>> = found.by_ref().take(across).collect();
            // The last one alone is still half as wide.
            line.extend((line.len()..across).map(|_| row().grow()));
            lines.push(row().align(Align::Stretch).gap(8.0).children(line));
        }
        let title = self.word(if first {
            "settings.models.connectAProvider"
        } else {
            "settings.models.addAnother"
        });
        col()
            .align(Align::Stretch)
            .gap(8.0)
            .child(row().px(4.0).child(say(title).weight(600.0).role(Role::Heading)))
            .child(self.slot(Slot::Query, query, name.clone(), name).key("provider-query"))
            .children(lines)
    }

    fn offer(&self, k: &ProviderKind) -> El<Msg> {
        let t = self.t;
        let name = if k.kind == "custom" {
            self.word("settings.models.customServer")
        } else {
            k.label.clone()
        };
        let blurb = self.w.say("settings.models.providerBlurb", &[("kind", (&k.kind).into())]);
        row()
            .key(format!("add-{}", k.kind))
            .grow()
            .gap(12.0)
            .px(14.0)
            .py(12.0)
            .radius(16.0)
            .border(1.0, t.border)
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(name.clone())
            .on_press(go(Models::Add(k.clone())))
            .child(tile(t, &k.kind, Some(&k.tile)))
            .child(
                col()
                    .grow()
                    .align(Align::Stretch)
                    .child(say(name).weight(500.0).truncate())
                    .child(text(blurb).font_size(12.0).line_height(16.0 / 12.0).color(t.muted).truncate()),
            )
            .child(pic(Pic::Plus, 16.0).fixed().color(t.muted).group_hover_color(t.text))
    }

    /// A field under its name, and what to know about it.
    fn labelled(&self, name: &str, field: impl FnOnce(String) -> El<Msg>, hint: Option<&str>) -> El<Msg> {
        let (t, name) = (self.t, self.word(name));
        let small = |words: String| text(words).font_size(12.0).line_height(16.0 / 12.0).color(t.muted);
        col()
            .align(Align::Stretch)
            .gap(6.0)
            .child(small(name.clone()).weight(500.0))
            .child(field(name))
            .maybe(hint.map(|h| small(self.word(h))))
    }

    fn form(&self, f: &Form) -> El<Msg> {
        let (t, w, m) = (self.t, self.w, self.models_setup());
        let (kind, was) = (&f.kind, f.was.as_ref());
        let typed = |slot| m.typed(slot).unwrap_or_default();
        let what = if kind.kind == "custom" {
            self.word("settings.models.aCustomServer")
        } else {
            kind.label.clone()
        };
        let does = self.word(if was.is_some() {
            "settings.models.edit2"
        } else {
            "settings.models.connect"
        });
        let get = kind.keys_url.as_ref().map(|url| {
            let span = Span::new(self.word("settings.models.getAnApiKey"))
                .link(url.clone())
                .underline()
                .color(t.muted)
                .hover_underline_color(t.text);
            rich(vec![span]).font_size(12.0).line_height(16.0 / 12.0).color(t.muted)
        });
        let head = row().gap(12.0).child(tile(t, &kind.kind, Some(&kind.tile))).child(
            col()
                .grow()
                .align(Align::Start)
                .child(say(format!("{does} {what}")).weight(500.0).role(Role::Heading))
                .maybe(get),
        );
        let address = kind.editable_url.then(|| {
            let hint = self.word("settings.models.httpsYourServerExample");
            let field = |name| self.slot(Slot::Address, typed(Slot::Address), name, hint).key("provider-address");
            self.labelled("settings.models.serverAddress", field, None)
        });
        let hint = match was {
            Some(c) => {
                let has = if c.key_hint.is_empty() { "false" } else { "true" };
                w.say(
                    "settings.models.savedLeaveEmptyTo",
                    &[("hasHint", has.into()), ("keyHint", (&c.key_hint).into())],
                )
            }
            None if kind.key_optional => self.word("settings.models.optional"),
            None => self.word("settings.models.pasteYourKey"),
        };
        let key = |name| self.slot(Slot::Key, typed(Slot::Key), name, hint).key("provider-key").secret();
        let name = |name| {
            self.slot(Slot::Name, typed(Slot::Name), name, kind.label.clone())
                .key("provider-name")
        };

        let words = say(self.word("settings.models.advanced")).color(t.muted).grow();
        let fold = row()
            .key("provider-advanced")
            .min_h(24.0)
            .target()
            .role(Role::Button)
            .label(self.word("settings.models.advanced"))
            .checked(f.advanced)
            .on_press(go(Models::Advanced))
            .child(words)
            .child(pic(if f.advanced { Pic::Fold } else { Pic::Down }, 14.0).color(t.muted));
        let more = f.advanced.then(|| {
            let hint = self.word("settings.models.everyModelItLists2");
            let models = |name| self.slot(Slot::Models, typed(Slot::Models), name, hint).key("provider-models");
            let saved = was.map(|c| c.header_names.join(", ")).filter(|h| !h.is_empty());
            let hint = match &saved {
                Some(names) => w.say("settings.models.savedLeaveEmptyTo2", &[("join", names.into())]),
                None => self.word("settings.models.openaiOrganizationOrg123"),
            };
            let headers = |name| {
                self.slot(Slot::Headers, typed(Slot::Headers), name, hint)
                    .key("provider-headers")
                    .multiline()
                    .min_h(56.0)
                    .max_h(160.0)
                    .mono()
                    .font_size(12.0)
            };
            col()
                .align(Align::Stretch)
                .gap(12.0)
                .child(self.labelled("settings.models.modelsToShow", models, Some("settings.models.modelsToShowHint")))
                .child(self.labelled("settings.models.extraHeaders", headers, Some("settings.models.extraHeadersHint")))
        });
        let advanced = col()
            .align(Align::Stretch)
            .gap(12.0)
            .px(14.0)
            .py(10.0)
            .radius(12.0)
            .border(1.0, t.border)
            .child(fold)
            .maybe(more);

        let place = if keeps(self.s) {
            let on = f.place == Kept::Account;
            let name = self.word("settings.models.keepInMyAccount");
            let hint = self.word(if on {
                "settings.models.encryptedOnTheServer"
            } else {
                "settings.models.onlyInThisBrowser"
            });
            row()
                .gap(12.0)
                .child(col().grow().align(Align::Stretch).child(say(name.clone())).child(tiny(t, hint)))
                .child(self.switch(on, name, go(Models::InAccount(!on))).key("provider-in-account"))
        } else {
            tiny(t, self.word("settings.models.keptOnlyInThis"))
        };
        let test = f.test.as_ref().map(|r| {
            let words = if r.ok {
                let names = r.models.iter().take(4).cloned().collect::<Vec<_>>().join(", ");
                let more = if r.models.len() > 4 { "true" } else { "false" };
                let args = [("length", r.models.len().into()), ("list", (&names).into()), ("more", more.into())];
                w.say("settings.models.connectedModel", &args)
            } else {
                r.error.clone().unwrap_or_default()
            };
            row()
                .role(Role::Status)
                .px(12.0)
                .py(8.0)
                .radius(12.0)
                .fill(t.surface)
                .child(say(words).color(if r.ok { t.text } else { t.danger }).grow())
        });
        let trouble = f.trouble.as_ref().map(|e| say(e.clone()).color(t.danger).role(Role::Alert));
        let ends = row()
            .wrap()
            .gap(8.0)
            .justify(Justify::End)
            .child(
                style::plain_button(t, self.word("settings.models.cancel"), go(Models::Cancel))
                    .weight(400.0)
                    .key("provider-cancel"),
            )
            .child(
                self.press(self.word("settings.models.testConnection"), go(Models::Test))
                    .key("provider-test")
                    .when(f.busy, style::pale(1.0)),
            )
            .child(
                style::ink_button(t, self.word("settings.models.save"), go(Models::Save))
                    .px(20.0)
                    .key("provider-save")
                    .disabled(f.busy),
            );
        col()
            .key("provider-form")
            .align(Align::Stretch)
            .gap(16.0)
            .p(if self.narrow { 16.0 } else { 20.0 })
            .radius(16.0)
            .border(1.0, t.border)
            .child(head)
            .maybe(address)
            .child(self.labelled("settings.models.apiKey", key, None))
            .child(self.labelled("settings.models.name", name, None))
            .child(advanced)
            .child(place)
            .maybe(test)
            .maybe(trouble)
            .child(ends)
    }

    /// A model as a list names it, with whose it is.
    fn model_name(&self, id: &str) -> String {
        match self.s.model_names.get(id) {
            Some(m) => match &m.provider {
                Some(p) => format!("{} ({p})", m.title),
                None => m.title.clone(),
            },
            None => id.to_owned(),
        }
    }

    fn helper(&self) -> El<Msg> {
        let helper = self.setup().value(self.s, "helperModel");
        let mut choices = vec![(self.word("settings.models.theChatSOwn"), go(Models::Helper(String::new())))];
        choices.extend(
            self.s
                .models
                .iter()
                .map(|m| (self.model_name(&m.id), go(Models::Helper(m.id.clone())))),
        );
        let on = self.s.models.iter().position(|m| helper == *m.id).map_or(0, |i| i + 1);
        let name = self.word("settings.models.helperModel");
        let select = self.select(name.clone(), choices, on).key("helper-model");
        let select = if self.narrow { select } else { select.w(256.0) };
        self.line(name, Some(self.word("settings.models.namesChatsUpdatesMemory")), select)
    }

    fn limits(&self) -> El<Msg> {
        let (t, limits) = (self.t, self.setup().value(self.s, "spendLimits"));
        let field = |slot, id: &'static str, key: &str| {
            let label = self.word(key);
            let name = self
                .w
                .say("settings.models.spendingLimit", &[("value", (&label.to_lowercase()).into())]);
            let set = limits[id].as_f64().map(|n| n.to_string()).unwrap_or_default();
            let input = self
                .blank(&set, name, self.word("settings.models.noLimit"))
                .key(format!("limit-{id}"))
                .w(158.0)
                .ps(24.0)
                .on_commit(move |s| go(Models::Keep(slot, Typed(s))));
            let dollars = say("$").color(t.muted).absolute(Some(9.0), None, None, Some(12.0));
            row()
                .gap(8.0)
                .child(say(label).color(t.muted).when(self.narrow, |l| l.w(64.0)))
                .child(stack().fixed().child(input).child(dollars))
        };
        let both = [
            field(Slot::Chat, "chat", "settings.models.perChat"),
            field(Slot::Day, "day", "settings.models.perDay"),
        ];
        let both = col()
            .align(if self.narrow { Align::Start } else { Align::End })
            .gap(8.0)
            .children(both);
        self.line(
            self.word("settings.models.spendingLimits"),
            Some(self.word("settings.models.forYourOwnKeys")),
            both,
        )
    }

    fn setup_file(&self) -> El<Msg> {
        let m = self.models_setup();
        let keys = row()
            .gap(8.0)
            .child(
                self.switch(
                    m.with_keys,
                    self.word("settings.models.includeKeys"),
                    go(Models::WithKeys(!m.with_keys)),
                )
                .key("file-keys"),
            )
            .child(say(self.word("settings.models.includeThisDeviceS")).font_size(14.0));
        let both = row()
            .gap(8.0)
            .child(
                self.press(self.word("settings.models.export"), go(Models::Export))
                    .key("export-setup"),
            )
            .child(
                self.press(self.word("settings.models.import"), go(Models::Import))
                    .key("import-setup"),
            );
        let said = m.file.as_ref().map(|(good, words)| {
            say(words.clone())
                .font_size(14.0)
                .color(if *good { self.t.muted } else { self.t.danger })
        });
        let inside = col().align(Align::Stretch).gap(12.0).child(keys).child(both).children(said);
        self.tall(
            self.word("settings.models.modelSetupFile"),
            Some(self.word("settings.models.yourProvidersHelperModel")),
            inside,
        )
    }

    fn one_model(&self) -> El<Msg> {
        let (w, setup, m) = (self.w, self.setup(), self.models_setup());
        let all = setup.value(self.s, "modelOptions");
        let mut choices = vec![(self.word("settings.models.chooseAModel"), go(Models::SetUp(String::new())))];
        choices.extend(self.s.models.iter().map(|one| {
            let ticked = if all.get(&one.id).is_some() { " \u{2713}" } else { "" };
            (format!("{}{ticked}", self.model_name(&one.id)), go(Models::SetUp(one.id.clone())))
        }));
        let on = self.s.models.iter().position(|one| one.id == m.model).map_or(0, |i| i + 1);
        let select = self
            .select(self.word("settings.models.modelToSetUp"), choices, on)
            .key("model-to-set-up")
            .w_full();
        let inside = col().align(Align::Stretch).gap(12.0).child(select);
        let (title, hint) = (
            self.word("settings.models.modelOptions"),
            self.word("settings.models.settingsForOneModel"),
        );
        if on == 0 {
            return self.tall(title, Some(hint), inside);
        }
        let options = all.get(&m.model).cloned().unwrap_or(Value::Null);
        let field = |slot, id: &str, name: &str, hint: String| {
            let set = match &options[id] {
                Value::String(s) => s.clone(),
                Value::Number(n) => n.to_string(),
                _ => String::new(),
            };
            let text = matches!(slot, Slot::Alias | Slot::Prompt | Slot::Extra);
            let field = if text {
                self.slot(slot, m.typed(slot).unwrap_or(&set), self.word(name), hint)
            } else {
                let field = self.blank(&set, self.word(name), hint);
                field.on_commit(move |s| go(Models::Keep(slot, Typed(s))))
            };
            field.key(format!("option-{id}"))
        };
        let heat = setup.value(self.s, "temperature").as_f64().unwrap_or_default();
        let longest = setup.value(self.s, "maxTokens").as_u64().unwrap_or_default() as usize;
        let efforts = self.s.model_names.get(&m.model).map(|n| n.efforts.as_slice()).unwrap_or_default();
        let effort = (!efforts.is_empty()).then(|| {
            let whose = self.s.model_names.get(&m.model).is_some_and(|n| n.provider.is_some());
            let usual = [
                "settings.models.reasoningEffort2",
                if whose {
                    "settings.models.provider"
                } else {
                    "settings.models.model2"
                },
                "settings.models.default",
            ];
            let usual = usual.map(|k| self.word(k)).join(" ");
            let mut levels = vec![(usual, go(Models::Effort(None)))];
            levels.extend(efforts.iter().map(|l| {
                let words = w.say("settings.models.reasoningEffort3", &[("l", l.into())]);
                (words, go(Models::Effort(Some(l.clone()))))
            }));
            let on = efforts.iter().position(|l| options["reasoningEffort"] == **l).map_or(0, |i| i + 1);
            self.select(self.word("settings.models.reasoningEffort"), levels, on)
                .key("option-effort")
        });
        let heat = w.say("settings.models.temperature", &[("temperature", heat.to_string().as_str().into())]);
        let longest = w.say("settings.models.maxReplyTokens", &[("maxTokens", longest.into())]);
        let alias = "settings.models.displayName";
        let mut fields = vec![field(Slot::Alias, "alias", alias, self.word(alias))];
        fields.extend(effort);
        fields.push(field(Slot::Temperature, "temperature", "settings.models.temperature2", heat));
        fields.push(field(
            Slot::TopP,
            "topP",
            "settings.models.topP",
            self.word("settings.models.topPDefault"),
        ));
        fields.push(field(Slot::Length, "maxTokens", "settings.models.maxReplyTokens2", longest));
        let across = if self.narrow { 1 } else { 2 };
        let mut lines = Vec::new();
        let mut fields = fields.into_iter().peekable();
        while fields.peek().is_some() {
            let mut line: Vec<El<Msg>> = fields.by_ref().take(across).map(|f| f.grow()).collect();
            line.extend((line.len()..across).map(|_| row().grow()));
            lines.push(row().align(Align::Stretch).gap(12.0).children(line));
        }
        let prompt = field(
            Slot::Prompt,
            "systemPrompt",
            "settings.models.instructionsForThisModel2",
            self.word("settings.models.instructionsForThisModel"),
        );
        // Only a provider's model takes fields of its own.
        let extra = m.model.starts_with("ext:").then(|| {
            let raw = field(
                Slot::Extra,
                "extra",
                "settings.models.rawRequestFields",
                self.word("settings.models.rawRequestFieldsJson"),
            );
            let wrong = m.extra.clone().map(|words| say(words).font_size(12.0).color(self.t.danger));
            col()
                .align(Align::Stretch)
                .gap(4.0)
                .child(raw.mono().font_size(12.0).multiline().min_h(74.0).max_h(240.0))
                .children(wrong)
        });
        let clear = self
            .press(self.word("settings.models.clearThisModelS"), go(Models::Clear))
            .key("clear-options");
        let inside = inside
            .children(lines)
            .child(prompt.multiline().spelled().min_h(82.0).max_h(240.0))
            .children(extra)
            .child(row().child(clear));
        self.tall(title, Some(hint), inside)
    }
}
