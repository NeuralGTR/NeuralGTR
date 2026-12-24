//! What connects to this computer, in Settings: Code's plugins (`plugins_settings.rs`), the user's browser and paired devices
//! (`devices_settings.rs`), Local Anywhere (`anywhere_settings.rs`), and the dialog with a pairing link
//! (`web/src/components/chat/pair-dialog.tsx`), which the last two share. And what this app connects to: a ChatGPT plan
//! (`plan_settings.rs`), the connections shared with other accounts (`shares_settings.rs`) and the user's other computers
//! (`computers_settings.rs`).

use everglass::Image;
use everglass::prelude::*;
use ngtr_chat::{Access, ChatCommand, ChatState, Invite, Key, PairLink};
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::anywhere_settings::{Reach, Sharing};
use crate::chats::{Act, Asked};
use crate::chats_settings::{Section, Setting, ask};
use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::computers_settings::Computed;
use crate::desk::{Msg, Out, Tag};
use crate::devices_settings::{BrowserPart, Linked, Phoned, Phoning};
use crate::local_api_settings::copy;
use crate::plan_settings::Plan;
use crate::plugins_settings::{PlugAsk, Plugged, Plugging};
use crate::project_dialog::Frame;
use crate::shares_settings::Shares;
use crate::style::{Pic, pic};

/// The notices about devices, as the Electron app's window gets them.
const CHANGED: &str = "phone:changed";
const PAIRED: &str = "phone:paired";
/// How the sign-in with a ChatGPT plan is.
const PLAN: &str = "plan:changed";

#[derive(Debug, Clone)]
pub enum Join {
    Plugin(Plugging),
    Browser(BrowserPart),
    Phone(Phoning),
    Reach(Reach),
    /// One of the plan's calls to the main process.
    Plan(&'static str),
    Shares(crate::shares_settings::Sharing),
    Computer(crate::computers_settings::Computing),
    Pair(For),
    /// The code of this try can't be used any more.
    Expired(u32),
    ClosePair,
}

/// What the host was asked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum JoinAsk {
    Plugin(PlugAsk),
    /// How the browser link is, in this round of looking.
    Browser(u32),
    Phones,
    /// A change to a device for Code.
    Phone,
    Anywhere,
    /// A change to Local Anywhere, or to who uses it.
    Reach,
    Plan,
    /// The account's computers that are on.
    Computers,
    /// A change to those used here.
    Computer,
    /// The shares; whether a new one was asked for.
    Shares(bool),
    Pair(u32),
    /// Nothing to be told.
    Nothing,
}

/// Whom a link is made for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum For {
    Code(String, Access),
    /// Another device of the user's own, for the models.
    Own(String),
    Guest(String, Invite),
}

#[derive(Default)]
pub(crate) enum Pairing {
    #[default]
    None,
    Starting(For),
    Showing(For, Key, Option<Image>),
    Paired(For, String),
    /// Without words: the code expired.
    Failed(For, Option<String>),
}

#[derive(Default)]
pub(crate) struct Joins {
    pub plugins: Plugged,
    pub browser: Linked,
    pub phones: Phoned,
    pub sharing: Sharing,
    pub plan: Plan,
    pub shares: Shares,
    pub computers: Computed,
    pairing: Pairing,
    tries: u32,
}

pub(crate) fn go(what: Join) -> Msg {
    Msg::Chat(Act::Setting(Setting::Join(what)))
}

pub(crate) fn tell(asked: JoinAsk, command: ChatCommand, out: &dyn Fn(Out)) {
    ask(Asked::Join(asked), command, out);
}

/// One of the main process's own calls.
pub(crate) fn call(asked: JoinAsk, channel: &'static str, arg: Value, out: &dyn Fn(Out)) {
    out(Out::Call(Tag::Chat(Asked::Join(asked)), channel, Some(arg)));
}

pub(crate) fn read<T: DeserializeOwned>(reply: Result<Value, String>) -> Result<T, String> {
    reply.and_then(|v| serde_json::from_value(v).map_err(|e| e.to_string()))
}

/// The rows of a QR code as a picture, black on white whatever the theme, so that cameras read it.
fn drawn(rows: &[Key]) -> Option<Image> {
    /// Pixels for a square of the code.
    const EACH: usize = 12;
    let side = rows.len() * EACH;
    let square = |i: usize| {
        let (x, y) = (i % side / EACH, i / side / EACH);
        let dark = rows[y].0.as_bytes().get(x) == Some(&b'1');
        let ink = if dark { 0 } else { 255 };
        [ink, ink, ink, 255]
    };
    let side_of = u32::try_from(side).ok()?;
    Image::from_rgba(side_of, side_of, (0..side * side).flat_map(square).collect())
}

impl Joins {
    /// A section is open, or something in it changed on its own.
    pub fn load(&mut self, section: Section, out: &dyn Fn(Out)) {
        match section {
            // They bring themes, and one may have been turned on or off in Code.
            Section::Appearance => Plugged::load(out),
            Section::Code => {
                Plugged::load(out);
                self.browser.load(out);
                tell(JoinAsk::Phones, ChatCommand::CodePhones, out);
            }
            Section::Models => {
                Plan::load(out);
                tell(JoinAsk::Anywhere, ChatCommand::Anywhere, out);
            }
            _ => {}
        }
    }

    pub fn told(&mut self, channel: &str, data: &Value, open: Option<Section>, out: &dyn Fn(Out)) {
        match (channel, open) {
            (CHANGED, Some(Section::Code)) => tell(JoinAsk::Phones, ChatCommand::CodePhones, out),
            (CHANGED, Some(Section::Models)) => tell(JoinAsk::Anywhere, ChatCommand::Anywhere, out),
            (PLAN, _) => self.plan.told(data.clone(), out),
            (PAIRED, _) => {
                if let Pairing::Showing(whom, ..) = &self.pairing {
                    let word = |name: &str| data[name].as_str().map(str::to_owned);
                    self.pairing = match word("error") {
                        Some(error) => Pairing::Failed(whom.clone(), Some(error)),
                        None => Pairing::Paired(whom.clone(), word("name").unwrap_or_else(|| "Phone".to_owned())),
                    };
                }
            }
            _ => {}
        }
    }

    pub fn act(&mut self, what: Join, state: &ChatState, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        match what {
            Join::Plugin(what) => self.plugins.act(what, out),
            Join::Browser(what) => self.browser.act(what, out),
            Join::Phone(what) => self.phones.act(what, out),
            Join::Reach(what) => self.sharing.act(what, out, cx),
            Join::Plan(channel) => self.plan.act(channel, out),
            Join::Shares(what) => self.shares.act(what, out, cx),
            Join::Computer(what) => self.computers.act(what, state, out, cx),
            Join::Pair(whom) => {
                if matches!(self.pairing, Pairing::Starting(_) | Pairing::Showing(..)) {
                    return;
                }
                self.tries += 1;
                let (relay, access, guest) = match whom.clone() {
                    For::Code(relay, access) => (relay, Some(access), None),
                    For::Own(relay) => (relay, None, None),
                    For::Guest(relay, invite) => (relay, None, Some(invite)),
                };
                self.pairing = Pairing::Starting(whom);
                tell(JoinAsk::Pair(self.tries), ChatCommand::Pair { relay, access, guest }, out);
            }
            Join::Expired(at) => {
                if let (true, Pairing::Showing(whom, ..)) = (at == self.tries, &self.pairing) {
                    self.pairing = Pairing::Failed(whom.clone(), None);
                    call(JoinAsk::Nothing, "phone:cancel", Value::Null, out);
                }
            }
            Join::ClosePair => self.close(out),
        }
    }

    /// Closing the dialog, or Settings with it, takes the link back.
    pub fn close(&mut self, out: &dyn Fn(Out)) {
        if matches!(std::mem::take(&mut self.pairing), Pairing::Starting(_) | Pairing::Showing(..)) {
            call(JoinAsk::Nothing, "phone:cancel", Value::Null, out);
        }
    }

    /// What was typed is saved, as leaving a field on the website does.
    pub fn keep_typed(&mut self, out: &dyn Fn(Out)) {
        self.sharing.keep_typed(out);
        self.shares.keep_typed(out);
    }

    pub fn replied(&mut self, asked: &JoinAsk, reply: Result<Value, String>, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        match asked {
            JoinAsk::Plugin(asked) => self.plugins.replied(asked, reply, out),
            JoinAsk::Browser(round) => self.browser.replied(*round, reply, cx),
            JoinAsk::Phones | JoinAsk::Phone => self.phones.replied(asked, reply),
            JoinAsk::Anywhere | JoinAsk::Reach => self.sharing.replied(asked, reply, out),
            JoinAsk::Plan => self.plan.replied(reply, out),
            JoinAsk::Computers | JoinAsk::Computer => self.computers.replied(asked, reply),
            JoinAsk::Shares(made) => self.shares.replied(*made, reply),
            JoinAsk::Pair(at) => {
                let Pairing::Starting(whom) = &self.pairing else { return };
                if *at != self.tries {
                    return;
                }
                let whom = whom.clone();
                self.pairing = match read::<PairLink>(reply) {
                    Ok(made) => {
                        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
                        let left = made.expires_at - now.map_or(0, |d| d.as_millis() as i64);
                        cx.after(left.max(0) as f64 / 1000.0, go(Join::Expired(*at)));
                        Pairing::Showing(whom, made.link, drawn(&made.code))
                    }
                    Err(error) => Pairing::Failed(whom, Some(error)),
                };
            }
            JoinAsk::Nothing => {}
        }
    }
}

impl Page<'_> {
    /// `CopyButton` with its words, which say so for a moment once it is copied.
    pub(crate) fn copy_link(&self, id: &str, link: &str, words: String) -> El<Msg> {
        let done = self.on().api.copied.as_deref() == Some(id);
        let (p, words) = if done {
            (Pic::Check, self.word("ui.copyButton.copied"))
        } else {
            (Pic::Copy, words)
        };
        row()
            .key(format!("copy-{id}"))
            .gap(6.0)
            .min_h(24.0)
            .target()
            .on_press(copy(id, link))
            .child(pic(p, 15.0))
            .child(say(words).font_size(16.0))
    }

    pub(crate) fn joins(&self) -> &Joins {
        &self.setup().joins
    }

    pub(crate) fn pair_dialog(&self) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let phones = |key: &str| self.word(&format!("settings.phones.{key}"));
        let (whom, inside) = match &self.joins().pairing {
            Pairing::None => return None,
            Pairing::Starting(whom) => (whom, say(phones("connectingToTheRelay")).color(t.muted).role(Role::Status)),
            Pairing::Showing(whom, link, code) => {
                let words = match whom {
                    For::Code(..) => phones("scanThisWithYour"),
                    For::Own(_) => self.word("anywhere.share.scan"),
                    For::Guest(_, who) => w.say("anywhere.guests.send", &[("name", (&who.label).into())]),
                };
                let code = code.as_ref().map(|p| {
                    let picture = image(p).fit(Fit::Contain).size(224.0, 224.0).radius(8.0);
                    picture.key("pair-code").role(Role::Image).label(phones("pairingCode"))
                });
                let copy_it = self.copy_link("pair-link", &link.0, phones("copyLink"));
                let words = row()
                    .align(Align::Start)
                    .w_full()
                    .child(say(words).line_height(24.0 / 14.0).color(t.muted).share(1.0));
                (whom, col().align(Align::Center).gap(16.0).child(words).maybe(code).child(copy_it))
            }
            Pairing::Paired(whom, name) => {
                let key = match whom {
                    For::Code(..) => "settings.phones.pairedWithItShows",
                    For::Own(_) => "anywhere.share.paired",
                    For::Guest(..) => "anywhere.guests.joined",
                };
                (
                    whom,
                    say(w.say(key, &[("name", name.into())]))
                        .line_height(24.0 / 14.0)
                        .role(Role::Status),
                )
            }
            Pairing::Failed(whom, error) => {
                let words = error.clone().unwrap_or_else(|| phones("expired"));
                (whom, say(words).line_height(24.0 / 14.0).color(t.danger).role(Role::Alert))
            }
        };
        let title = match whom {
            For::Code(..) => phones("pairADevice"),
            For::Own(_) => self.word("anywhere.share.connect"),
            For::Guest(_, who) => w.say("anywhere.guests.inviteTitle", &[("name", (&who.label).into())]),
        };
        let frame = Frame {
            key: "pair",
            title,
            wide: 416.0,
            close: go(Join::ClosePair),
            size: self.size,
            t,
            w,
        };
        let inside = col().align(Align::Stretch).px(24.0).pt(8.0).pb(24.0).child(inside);
        Some(frame.around(inside, None))
    }
}
