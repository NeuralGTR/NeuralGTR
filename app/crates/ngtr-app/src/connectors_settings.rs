//! Settings, Connectors (`web/src/components/chat/connectors-settings.tsx`): the apps a model can use. The host reads,
//! connects and signs in; a token typed here goes to it and is dropped.

use everglass::prelude::*;
use ngtr_chat::{ChatCommand, Connect, ConnectStep, Connecting, Connector, ConnectorAuth, ConnectorOffer, ConnectorPlace, Key as Secret};
use serde_json::Value;

use crate::chats::{Act, Asked};
use crate::chats_settings::{Setting, Typed, ask};
use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out};
use crate::local_models_view::{small, title};
use crate::models_settings_view::tile_of;
use crate::style::{self, Pic};
use crate::view::round;

const CATEGORIES: [(&str, &str); 7] = [
    ("all", "settings.connectors.categories.all"),
    ("work", "settings.connectors.categories.work"),
    ("code", "settings.connectors.categories.code"),
    ("docs", "settings.connectors.categories.docs"),
    ("business", "settings.connectors.categories.business"),
    ("files", "settings.connectors.categories.files"),
    ("search", "settings.connectors.categories.search"),
];
const PLACES: [(ConnectorPlace, &str); 3] = [
    (ConnectorPlace::Device, "settings.connectors.places.device"),
    (ConnectorPlace::Account, "settings.connectors.places.account"),
    (ConnectorPlace::AccountSignin, "settings.connectors.places.accountSignin"),
];

#[derive(Debug, Clone)]
pub enum Plug {
    Find(String),
    Category(&'static str),
    /// Connects one of the directory; one that needs a token shows a field for it first, or hides it again.
    Connect(String),
    Token(Typed),
    SendToken,
    Name(String),
    Address(Typed),
    Headers(Typed),
    Add,
    /// Signs in to this one, or out.
    SignIn(String, bool),
    Do(ChatCommand),
}

/// How a sign-in the user started from a connector's row goes.
pub(crate) enum Signing {
    Waiting,
    Failed(String),
}

#[derive(Default)]
pub(crate) struct Plugs {
    find: String,
    category: usize,
    token_for: Option<String>,
    token: Typed,
    name: String,
    address: Typed,
    headers: Typed,
    signing: Vec<(String, Signing)>,
}

fn go(what: Plug) -> Msg {
    Msg::Chat(Act::Setting(Setting::Connectors(what)))
}

impl Plugs {
    pub fn load(out: &dyn Fn(Out)) {
        ask(Asked::Done, ChatCommand::ConnectorsLoad, out);
    }

    fn set_signing(&mut self, name: &str, now: Option<Signing>) {
        self.signing.retain(|s| s.0 != name);
        self.signing.extend(now.map(|n| (name.to_owned(), n)));
    }

    pub fn signed(&mut self, name: &str, reply: Result<Value, String>) {
        self.set_signing(name, reply.err().map(Signing::Failed));
    }

    /// Whether another may be connected now, and the name of a server of the user's own.
    fn own(&self, working: bool) -> Option<&str> {
        let name = self.name.trim();
        (!working && !name.is_empty() && !self.address.0.trim().is_empty()).then_some(name)
    }

    pub fn act(&mut self, what: Plug, offers: &[ConnectorOffer], working: bool, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let run = |command| ask(Asked::Done, command, out);
        match what {
            Plug::Find(words) => self.find = words,
            Plug::Category(id) => self.category = CATEGORIES.iter().position(|c| c.0 == id).unwrap_or(0),
            Plug::Connect(id) => {
                let shown = self.token_for.take();
                self.token = Typed::default();
                if offers.iter().any(|o| o.id == id && o.auth == ConnectorAuth::Token) {
                    if shown.as_ref() != Some(&id) {
                        self.token_for = Some(id);
                        cx.focus("connector-token");
                    }
                } else if !working {
                    run(ChatCommand::ConnectorsConnect(Connect::Listed { id, token: None }));
                }
            }
            Plug::Token(token) => self.token = token,
            Plug::SendToken => {
                if !working && !self.token.0.trim().is_empty() {
                    let token = Some(Secret(std::mem::take(&mut self.token).0));
                    if let Some(id) = self.token_for.take() {
                        run(ChatCommand::ConnectorsConnect(Connect::Listed { id, token }));
                    }
                }
            }
            Plug::Name(name) => {
                self.name = name
                    .chars()
                    .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
                    .collect();
            }
            Plug::Address(url) => self.address = url,
            Plug::Headers(headers) => self.headers = headers,
            Plug::Add => {
                if let Some(name) = self.own(working).map(str::to_owned) {
                    let headers = std::mem::take(&mut self.headers).0;
                    run(ChatCommand::ConnectorsConnect(Connect::Own {
                        name,
                        url: Secret(std::mem::take(&mut self.address).0.trim().to_owned()),
                        headers: (!headers.trim().is_empty()).then_some(Secret(headers)),
                    }));
                    self.name.clear();
                }
            }
            Plug::SignIn(name, out_of) => {
                if !self.signing.iter().any(|s| s.0 == name && matches!(s.1, Signing::Waiting)) {
                    self.set_signing(&name, Some(Signing::Waiting));
                    let command = ChatCommand::ConnectorsSignIn {
                        name: name.clone(),
                        out: out_of,
                    };
                    ask(Asked::SignedIn(name), command, out);
                }
            }
            Plug::Do(command) => run(command),
        }
    }

    /// `findConnectors` in `web/src/lib/connectors/directory.ts`
    fn found<'a>(&self, offers: &'a [ConnectorOffer]) -> Vec<&'a ConnectorOffer> {
        let find = self.find.to_lowercase();
        let category = CATEGORIES[self.category].0;
        let has = |o: &ConnectorOffer| {
            find.split_whitespace()
                .all(|w| o.name.to_lowercase().contains(w) || o.id.contains(w))
        };
        offers
            .iter()
            .filter(|o| (self.category == 0 || o.category == category) && has(o))
            .collect()
    }
}

impl Page<'_> {
    fn plug(&self, key: &str) -> String {
        self.word(&format!("settings.connectors.{key}"))
    }

    fn alert(&self, words: String) -> El<Msg> {
        say(words).color(self.t.danger).role(Role::Alert)
    }

    /// A card with its heading and a line under it (`Group`).
    fn card(&self, name: &str, hint: &str, inside: El<Msg>) -> El<Msg> {
        let head = col()
            .align(Align::Stretch)
            .gap(2.0)
            .px(4.0)
            .child(title(self.plug(name)))
            .child(small(self.t, self.plug(hint)));
        let card = self.boxed().px(if self.narrow { 16.0 } else { 20.0 }).child(inside.py(16.0));
        col().align(Align::Stretch).gap(8.0).child(head).child(card)
    }

    /// Words to press, with a line under them.
    #[track_caller]
    fn underlined(&self, words: String, size: f32, press: Msg) -> El<Msg> {
        let line = rich(vec![Span::new(words.clone()).underline()])
            .font_size(size)
            .line_height((size + 4.0 + (size - 12.0)) / size);
        row()
            .fixed()
            .center()
            .min_h(24.0)
            .min_w(24.0)
            .target()
            .role(Role::Button)
            .label(words)
            .hover_color(self.t.text)
            .on_press(press)
            .child(line)
    }

    /// What the one being worked on is at, in place of its button.
    fn step(&self) -> El<Msg> {
        let key = match &self.s.connectors.state {
            Connecting::Working {
                step: ConnectStep::SigningIn,
                ..
            } => "finishSigningIn",
            Connecting::Working {
                step: ConnectStep::Removing,
                ..
            } => "removing",
            _ => "connecting",
        };
        let words = small(self.t, self.plug(key)).role(Role::Status);
        // On a phone the name beside it keeps its room.
        if self.narrow { words.max_w(120.0) } else { words.fixed() }
    }

    pub(crate) fn connectors(&self) -> Vec<El<Msg>> {
        let (t, now) = (self.t, &self.s.connectors);
        let Some(servers) = &now.servers else {
            return vec![say(self.plug("loading")).color(t.muted).role(Role::Status)];
        };
        let busy = match &now.state {
            Connecting::Working { name, .. } => Some(name.as_str()),
            _ => None,
        };
        let chats = self.toggle(
            "settings.connectors.useInChats",
            "settings.connectors.useInChatsHint",
            "settings.connectors.useInChats",
            "mcpInChats",
        );
        let rows = vec![chats, self.mcp_apps(), self.your_connectors(servers, busy)];
        let failed = match &now.state {
            Connecting::Failed { name, error, .. } => {
                let title = self.s.connector_directory.iter().find(|o| o.id == *name).map_or(name, |o| &o.name);
                let words = self
                    .w
                    .say("settings.connectors.failed", &[("name", title.into()), ("error", error.into())]);
                let dismiss = go(Plug::Do(ChatCommand::ConnectorsDismiss));
                let dismiss = self
                    .underlined(self.plug("dismiss"), 14.0, dismiss)
                    .key("dismiss-failed")
                    .color(t.danger);
                Some(row().wrap().gap(4.0).child(self.alert(words)).child(dismiss))
            }
            _ => None,
        };
        let mut all = vec![self.group(None, false, rows)];
        all.extend(failed);
        all.push(self.directory(servers, busy));
        all.push(self.own_server(busy.is_some()));
        vec![col().align(Align::Stretch).gap(24.0).children(all)]
    }

    /// Whether MCP servers may show pages of their own (`McpAppsSwitch`).
    pub(crate) fn mcp_apps(&self) -> El<Msg> {
        let apps = &self.s.connectors.apps;
        let name = self.word("settings.mcp.apps");
        let hint = apps.error.is_none().then(|| self.word("settings.mcp.appsHint"));
        let what = self.what(name.clone(), hint).maybe(apps.error.clone().map(|e| {
            text(e)
                .font_size(13.0)
                .line_height(20.0 / 13.0)
                .color(self.t.danger)
                .role(Role::Alert)
        }));
        let switch = apps.on.map(|on| {
            self.switch(on, name, go(Plug::Do(ChatCommand::ConnectorsApps { on: !on })))
                .key("mcp-apps")
        });
        if self.narrow {
            let switch = switch.map(|s| col().align(Align::Stretch).child(s));
            return col().align(Align::Stretch).gap(12.0).child(what).maybe(switch);
        }
        row().gap(32.0).justify(Justify::Between).child(what.grow()).maybe(switch)
    }

    fn your_connectors(&self, servers: &[Connector], busy: Option<&str>) -> El<Msg> {
        let (t, now) = (self.t, &self.s.connectors);
        let hint = match (servers.is_empty(), self.keeps_in_account()) {
            (true, _) => "noneYet",
            (_, true) => "yoursHintAccount",
            _ => "yoursHint",
        };
        let broken = |e: &String| self.w.say("settings.connectors.fileError", &[("error", e.into())]);
        let mut inside: Vec<_> = now.load_error.iter().map(|e| self.alert(broken(e))).collect();
        inside.extend(now.place_error.clone().map(|e| self.alert(e)));
        if !servers.is_empty() {
            let rows = servers.iter().enumerate().map(|(i, c)| {
                let line = (i > 0).then(|| ui::divider(t));
                // The line to sign in has a taller button in it than its words are.
                let below = if c.signs_in { 6.0 } else { 10.0 };
                col()
                    .align(Align::Stretch)
                    .maybe(line)
                    .child(self.connector(c, busy).pt(10.0).pb(below))
            });
            inside.push(col().align(Align::Stretch).children(rows));
        }
        let inside = col().align(Align::Stretch).gap(12.0).children(inside);
        self.tall(self.plug("yours"), Some(self.plug(hint)), inside)
    }

    /// Signed in with sync on: the host checks it too.
    fn keeps_in_account(&self) -> bool {
        self.signed_in() && !self.s.account.off.iter().any(|f| f == "sync")
    }

    fn logo(&self, id: Option<&str>) -> El<Msg> {
        let offer = id.and_then(|id| self.s.connector_directory.iter().find(|o| o.id == id));
        tile_of(self.t, "", offer.map(|o| &o.tile), 32.0)
    }

    fn connector(&self, c: &Connector, busy: Option<&str>) -> El<Msg> {
        let t = self.t;
        let names = col()
            .grow()
            .align(Align::Stretch)
            .child(say(c.title.clone()).weight(500.0).truncate())
            .child(small(t, c.host.clone()).truncate());
        let end = if busy == Some(&c.name) {
            self.step()
        } else {
            let name = self.w.say("settings.connectors.remove", &[("name", (&c.name).into())]);
            let remove = go(Plug::Do(ChatCommand::ConnectorsRemove { name: c.name.clone() }));
            round(t, Pic::Trash, 15.0, name, remove)
                .key(format!("remove-{}", c.name))
                .size(36.0, 36.0)
                .hover_color(t.danger)
                .disabled(busy.is_some())
        };
        let head = row().gap(8.0).child(self.logo(c.id.as_deref())).child(names).child(end);
        let kept = self.keeps_in_account().then(|| self.kept(c, busy.is_some()));
        col()
            .align(Align::Stretch)
            .child(col().align(Align::Stretch).gap(4.0).child(head).maybe(kept))
            .maybe(c.signs_in.then(|| self.signing_in(&c.name, c.signed_in, c.needs_sign_in)))
    }

    /// Where it is kept.
    fn kept(&self, c: &Connector, working: bool) -> El<Msg> {
        let (t, placing) = (self.t, self.s.connectors.placing.as_deref());
        let at = PLACES.iter().position(|p| p.0 == c.place).unwrap_or(0);
        let choices = PLACES.map(|(place, key)| {
            let name = c.name.clone();
            (self.word(key), go(Plug::Do(ChatCommand::ConnectorsPlace { name, place })))
        });
        let name = self.w.say("settings.connectors.keptInFor", &[("name", (&c.title).into())]);
        let pick = self
            .select(name, choices.into(), at)
            .key(format!("place-{}", c.name))
            .font_size(12.0)
            .px(12.0)
            .min_h(36.0)
            .disabled(working || placing.is_some());
        row()
            .wrap()
            .gap(8.0)
            .ps(44.0)
            .child(small(t, self.plug("keptIn")))
            .child(pick)
            .maybe((placing == Some(&c.name)).then(|| small(t, self.plug("saving")).role(Role::Status)))
    }

    /// `McpSignIn`
    pub(crate) fn signing_in(&self, name: &str, signed_in: bool, needs_sign_in: bool) -> El<Msg> {
        let t = self.t;
        let signing = self.setup().plugs.signing.iter().find(|s| s.0 == name).map(|s| &s.1);
        let press = |words: String, out: bool| {
            let press = go(Plug::SignIn(name.to_owned(), out));
            self.underlined(words, 12.0, press).key(format!("sign-{name}")).color(t.muted)
        };
        let mut all = Vec::new();
        if matches!(signing, Some(Signing::Waiting)) {
            all.push(small(t, self.word("settings.mcp.finishSigningInIn")).role(Role::Status));
        } else if signed_in {
            all.push(small(t, self.word("settings.mcp.signedIn")));
            all.push(press(self.word("settings.mcp.signOut"), true));
        } else {
            let mut words = self.word("settings.mcp.signIn");
            if needs_sign_in {
                all.push(small(t, self.word("settings.mcp.needsYouToSign")).color(t.danger));
            } else {
                words += &self.word("settings.mcp.ifTheServerUses");
            }
            all.push(press(words, false));
        }
        let failed = match signing {
            Some(Signing::Failed(error)) => Some(small(t, error.clone()).color(t.danger).role(Role::Alert)),
            _ => None,
        };
        col().align(Align::Stretch).child(row().wrap().gap(8.0).children(all)).maybe(failed)
    }

    fn directory(&self, servers: &[Connector], busy: Option<&str>) -> El<Msg> {
        let (t, plugs) = (self.t, &self.setup().plugs);
        let words = self.plug("searchPlaceholder");
        let find = self
            .blank(&plugs.find, words.clone(), words)
            .key("find-connector")
            .on_input(|s| go(Plug::Find(s)));
        let choices = CATEGORIES.map(|(id, key)| (self.word(key), go(Plug::Category(id))));
        let category = self
            .select(self.plug("category"), choices.into(), plugs.category)
            .key("connector-category")
            .px(14.0);
        let filters = if self.narrow {
            col().align(Align::Stretch).gap(8.0).child(find).child(category)
        } else {
            row().align(Align::Stretch).gap(8.0).child(find.grow()).child(category.fixed())
        };
        let shown = plugs.found(&self.s.connector_directory);
        let none = shown
            .is_empty()
            .then(|| say(self.plug("nothingFound")).color(t.muted).role(Role::Status));
        let rows = shown.into_iter().enumerate().map(|(i, o)| {
            let line = (i > 0).then(|| ui::divider(t));
            let there = servers.iter().any(|c| c.id.as_ref() == Some(&o.id));
            col()
                .align(Align::Stretch)
                .maybe(line)
                .child(self.on_offer(o, there, busy).py(10.0))
        });
        let list = col().align(Align::Stretch).children(rows);
        let inside = col().align(Align::Stretch).gap(12.0).child(filters).maybe(none).child(list);
        self.card("directory", "directoryHint", inside)
    }

    fn on_offer(&self, o: &ConnectorOffer, there: bool, busy: Option<&str>) -> El<Msg> {
        let t = self.t;
        let auth = self.word(match o.auth {
            ConnectorAuth::OAuth => "settings.connectors.auth.oauth",
            ConnectorAuth::Token => "settings.connectors.auth.token",
            ConnectorAuth::None => "settings.connectors.auth.none",
        });
        let end = if busy == Some(&o.id) {
            self.step()
        } else if there {
            small(t, self.plug("connected")).fixed()
        } else {
            let connect = self.plug("connect");
            self.press(connect.clone(), go(Plug::Connect(o.id.clone())))
                .key(format!("connect-{}", o.id))
                .label(format!("{connect} {}", o.name))
                .fixed()
                .disabled(busy.is_some())
        };
        let names = col()
            .grow()
            .align(Align::Stretch)
            .child(say(o.name.clone()).weight(500.0).truncate())
            .child(small(t, auth));
        let head = row().gap(12.0).child(self.logo(Some(&o.id))).child(names).child(end);
        let token = (self.setup().plugs.token_for.as_ref() == Some(&o.id)).then(|| self.token(o, busy.is_some()));
        col().align(Align::Stretch).gap(8.0).child(head).maybe(token)
    }

    fn token(&self, o: &ConnectorOffer, working: bool) -> El<Msg> {
        let (t, token) = (self.t, &self.setup().plugs.token.0);
        let words = self.w.say("settings.connectors.pasteToken", &[("name", (&o.name).into())]);
        let field = self
            .blank(token, words.clone(), words)
            .key("connector-token")
            .secret()
            .on_input(|s| go(Plug::Token(Typed(s))))
            .on_submit(go(Plug::SendToken));
        let make = o.make_token.as_ref().map(|url| {
            rich(vec![
                Span::new(self.plug("makeToken"))
                    .color(t.muted)
                    .link(url.clone())
                    .underline()
                    .hover_underline_color(t.text),
            ])
            .font_size(12.0)
            .line_height(16.0 / 12.0)
            .on_link(Msg::Link)
        });
        let send = style::main_button(t, self.plug("connect"), go(Plug::SendToken))
            .key("send-token")
            .min_h(36.0)
            .disabled(working || token.trim().is_empty());
        let ends = row().gap(8.0).maybe(make).child(send);
        if self.narrow {
            return col().align(Align::Stretch).gap(8.0).child(field).child(ends);
        }
        row().gap(8.0).child(field.grow()).child(ends.fixed())
    }

    fn own_server(&self, working: bool) -> El<Msg> {
        let plugs = &self.setup().plugs;
        let words = self.plug("customName");
        let name = self
            .blank(&plugs.name, words.clone(), words)
            .key("own-server-name")
            .on_input(|s| go(Plug::Name(s)))
            .on_submit(go(Plug::Add));
        let address = self
            .blank(&plugs.address.0, self.plug("customUrl"), self.plug("customUrlPlaceholder"))
            .key("own-server-address")
            .mono()
            .font_size(13.0)
            .on_input(|s| go(Plug::Address(Typed(s))))
            .on_submit(go(Plug::Add));
        let words = self.plug("customHeaders");
        let headers = self
            .blank(&plugs.headers.0, words.clone(), words)
            .key("own-server-headers")
            .multiline()
            .mono()
            .font_size(13.0)
            .min_h(62.0)
            .on_input(|s| go(Plug::Headers(Typed(s))));
        let add = self
            .pictured(Pic::Plus, "settings.connectors.addCustom", 6.0, go(Plug::Add))
            .key("own-server-add")
            .disabled(plugs.own(working).is_none());
        let form = col()
            .align(Align::Stretch)
            .gap(8.0)
            .child(name)
            .child(address)
            .child(headers)
            .child(row().child(add));
        self.card("custom", "customHint", form)
    }
}
