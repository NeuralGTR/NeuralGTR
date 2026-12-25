//! Settings, Code: the browser extension (`web/src/components/chat/browser-extension-settings.tsx`) and paired phones and
//! browsers (`phones-settings.tsx`). The host holds the links and their keys; this only shows how they are and asks.

use std::sync::atomic::{AtomicU32, Ordering};

use everglass::prelude::*;
use ngtr_chat::{Access, BrowserLink, ChatCommand, Phone, Phones, Trust};
use serde_json::{Value, json};

use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out};
use crate::joins::{For, Join, JoinAsk, call, go as join, read, tell};
use crate::local_models_view::small;
use crate::style;

/// How often the browser link is looked at, in seconds, while the page is open.
const EVERY: f64 = 1.5;

const ACCESS: [(Access, &str, &str); 3] = [
    (Access::Watch, "access.watch", "access.watchHint"),
    (Access::Steer, "access.steer", "access.steerHint"),
    (Access::Full, "access.full", "access.fullHint"),
];
const TRUST: [(Trust, &str); 4] = [
    (Trust::Ask, "trust.ask"),
    (Trust::Watch, "trust.watch"),
    (Trust::Steer, "trust.steer"),
    (Trust::Full, "trust.full"),
];

#[derive(Debug, Clone)]
pub enum BrowserPart {
    /// Starts pairing one, or ends it.
    Pair(bool),
    Look(u32),
}

#[derive(Default)]
pub(crate) struct Linked {
    link: Option<BrowserLink>,
    error: Option<String>,
    /// This round of looking; another once the page was opened again.
    round: u32,
}

impl Linked {
    pub fn load(&mut self, out: &dyn Fn(Out)) {
        static ROUNDS: AtomicU32 = AtomicU32::new(1);
        self.round = ROUNDS.fetch_add(1, Ordering::Relaxed);
        self.look(None, out);
    }
    fn look(&self, pair: Option<bool>, out: &dyn Fn(Out)) {
        tell(JoinAsk::Browser(self.round), ChatCommand::CodeBrowser { pair }, out);
    }
    pub fn act(&mut self, what: BrowserPart, out: &dyn Fn(Out)) {
        match what {
            // A round of its own, so that there is one of them.
            BrowserPart::Pair(on) => {
                self.load_with(on, out);
            }
            BrowserPart::Look(round) if round == self.round => self.look(None, out),
            BrowserPart::Look(_) => {}
        }
    }
    fn load_with(&mut self, on: bool, out: &dyn Fn(Out)) {
        self.error = None;
        self.look(Some(on), out);
    }
    pub fn replied(&mut self, round: u32, reply: Result<Value, String>, cx: &mut Cx<Msg>) {
        if round != self.round {
            return;
        }
        match read::<Option<BrowserLink>>(reply) {
            Ok(link) => self.link = link,
            Err(error) => self.error = Some(error),
        }
        cx.after(EVERY, join(Join::Browser(BrowserPart::Look(round))));
    }
}

#[derive(Debug, Clone)]
pub enum Phoning {
    Relay(String),
    /// What the next device may do.
    Next(Access),
    List(bool),
    Trust(Trust),
    Allow(String, Access),
    Remove(String),
}

#[derive(Default)]
pub(crate) struct Phoned {
    all: Option<Phones>,
    /// As typed; none is the one used last.
    relay: Option<String>,
    next: Access,
    error: Option<String>,
}

fn go(what: Phoning) -> Msg {
    join(Join::Phone(what))
}

impl Phoned {
    pub fn act(&mut self, what: Phoning, out: &dyn Fn(Out)) {
        let send = |channel, arg| call(JoinAsk::Phone, channel, arg, out);
        self.error = None;
        match what {
            Phoning::Relay(text) => self.relay = Some(text),
            Phoning::Next(access) => self.next = access,
            Phoning::List(on) => {
                if let Some(all) = &mut self.all {
                    all.listed = on;
                }
                send("phone:set-listed", json!({ "on": on }));
            }
            Phoning::Trust(trust) => {
                if let Some(all) = &mut self.all {
                    all.trust = trust;
                }
                send("phone:set-trust", json!({ "trust": trust }));
            }
            Phoning::Allow(id, access) => send("phone:set", json!({ "id": id, "access": access })),
            Phoning::Remove(id) => send("phone:remove", json!({ "id": id })),
        }
    }

    pub fn replied(&mut self, asked: &JoinAsk, reply: Result<Value, String>) {
        match (asked, reply) {
            (JoinAsk::Phones, reply) => match read(reply) {
                Ok(all) => self.all = Some(all),
                Err(error) => self.error = Some(error),
            },
            // The host says `phone:changed` when the list has.
            (_, Err(error)) => self.error = Some(error),
            _ => {}
        }
    }
}

impl Page<'_> {
    pub(crate) fn browser_extension(&self) -> Option<El<Msg>> {
        let t = self.t;
        let word = |key: &str| self.word(&format!("settings.browserExtension.{key}"));
        let now = &self.joins().browser;
        let link = now.link.as_ref()?;
        let pair = |on: bool| join(Join::Browser(BrowserPart::Pair(on)));
        let below = match &link.code {
            Some(code) => {
                let code = text(code.0.clone())
                    .key("browser-code")
                    .mono()
                    .font_size(16.0)
                    .line_height(1.5)
                    .selectable(true);
                let code = row().px(8.0).py(4.0).radius(6.0).border(1.0, t.border).child(code);
                let cancel = self.press(word("cancel"), pair(false)).key("cancel-browser");
                let words = say(word("clickTheExtensionS").replace("<b>", "").replace("</b>", ""));
                let told = col().gap(6.0).child(words).child(code);
                Some(row().wrap().gap(12.0).child(told).child(cancel))
            }
            None if link.failed => None,
            None => {
                let key = if link.paired { "pairAnotherBrowser" } else { "pairABrowser" };
                Some(row().child(self.press(word(key), pair(true)).key("pair-browser")))
            }
        };
        let error = now.error.clone().map(|e| say(e).color(style::red(t)).role(Role::Alert));
        let inside = col()
            .align(Align::Stretch)
            .gap(8.0)
            .child(say(link.summary.clone()).color(t.muted))
            .maybe(below)
            .maybe(error);
        Some(self.tall(word("browserExtension"), Some(word("letsChatsAndCode")), inside))
    }

    fn phone_word(&self, key: &str) -> String {
        self.word(&format!("settings.phones.{key}"))
    }

    /// As wide as it needs to be.
    fn access(&self, now: Access, name: String, key: String, does: impl Fn(Access) -> Msg) -> El<Msg> {
        let choices = ACCESS.map(|(a, words, _)| (self.phone_word(words), does(a))).into();
        let on = ACCESS.iter().position(|a| a.0 == now).unwrap_or(0);
        self.select(name, choices, on).key(key).min_h(42.0).fixed()
    }

    pub(crate) fn phones(&self) -> Vec<El<Msg>> {
        let t = self.t;
        let now = &self.joins().phones;
        let all = now.all.as_ref();
        let relay = now.relay.as_deref().or(all.map(|a| a.relay.as_str())).unwrap_or_default();
        let keychain = all.is_none_or(|a| a.keychain);
        let field = self
            .blank(relay, self.phone_word("relayAddress"), self.phone_word("httpsYourNeuralgtrServer"))
            .key("phone-relay")
            .on_input(|s| go(Phoning::Relay(s)));
        let field = col()
            .align(Align::Stretch)
            .gap(6.0)
            .child(say(self.phone_word("relayAddress")).color(t.muted))
            .child(field);
        let may = self.phone_word("whatTheNewDevice");
        let pick = self.access(now.next, may.clone(), "phone-access".to_owned(), |a| go(Phoning::Next(a)));
        let pick = row()
            .justify(Justify::Between)
            .gap(16.0)
            .child(say(may).grow().min_w(0.0))
            .child(pick);
        let hint = ACCESS.iter().find(|a| a.0 == now.next).map_or("", |a| a.2);
        let hint = small(t, self.phone_word(hint)).line_height(20.0 / 12.0);
        let pair = join(Join::Pair(For::Code(relay.trim().to_owned(), now.next)));
        let pair = self.press(self.phone_word("pairADevice"), pair).key("pair-phone");
        let pair = style::off(pair, relay.trim().is_empty() || !keychain, 0.5);
        let inside = col()
            .align(Align::Stretch)
            .gap(12.0)
            .maybe((!keychain).then(|| say(self.phone_word("pairingNeedsTheSystem")).color(t.muted)))
            .child(field)
            .child(col().align(Align::Stretch).gap(6.0).child(pick).child(hint))
            .child(row().child(pair))
            .maybe(now.error.clone().map(|e| say(e).color(style::red(t)).role(Role::Alert)));
        let title = self.phone_word("phonesAndBrowsers");
        let mut rows = vec![self.tall(title, Some(self.phone_word("followCodeFromYour")), inside)];

        let account = all.and_then(|a| a.account.as_ref());
        let listed = account.is_some() && all.is_some_and(|a| a.listed);
        let title = self.phone_word("connectThroughYourAccount");
        let hint = match account {
            Some(site) => self.w.say("settings.phones.listThisComputerUnder", &[("hostOf", site.into())]),
            None => self.phone_word("signInToYour"),
        };
        let switch = self.switch(listed, title.clone(), go(Phoning::List(!listed))).key("phones-listed");
        rows.push(self.line(title, Some(hint), switch));
        if let (true, Some(all)) = (listed, all) {
            let title = self.phone_word("browsersInYourAccount");
            let choices = TRUST.map(|(x, words)| (self.phone_word(words), go(Phoning::Trust(x)))).into();
            let on = TRUST.iter().position(|x| x.0 == all.trust).unwrap_or(0);
            let pick = self.select(title.clone(), choices, on).key("phones-trust").min_h(42.0);
            let hint = self.phone_word("browsersInYourAccountHint");
            rows.push(self.line(title, Some(hint), row().child(pick)));
        }
        let one = |p: &Phone| {
            let (id, name) = (p.id.clone(), self.w.say("settings.phones.whatMayDo", &[("name", (&p.name).into())]));
            let access = self.access(p.access, name, format!("access-{id}"), |a| go(Phoning::Allow(id.clone(), a)));
            let remove = self
                .press(self.phone_word("remove"), go(Phoning::Remove(p.id.clone())))
                .key(format!("remove-{}", p.id));
            let both = row().wrap().gap(12.0).child(access).child(remove);
            if self.narrow {
                return self.line(p.name.clone(), Some(p.line.clone()), both);
            }
            // The controls go below where large words leave them no room.
            row()
                .wrap()
                .gap(12.0)
                .child(self.what(p.name.clone(), Some(p.line.clone())).share(1.0).min_w(240.0))
                .child(both.fixed())
        };
        rows.extend(all.into_iter().flat_map(|a| &a.phones).map(one));
        rows
    }
}
