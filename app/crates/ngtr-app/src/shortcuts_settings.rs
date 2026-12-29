//! Settings, Keyboard shortcuts (`web/src/components/chat/shortcuts-settings.tsx`). Which keys an action has, and which it
//! can have, is the host's to say (`web/src/lib/shortcuts.ts`); here are the keys pressed and the question being asked.

use everglass::prelude::*;
use ngtr_chat::{ChatCommand, KeysGiven, Shortcuts};
use serde_json::Value;

use crate::chats::{Act, Asked};
use crate::chats_settings::{Setting, ask};
use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out};
use crate::knowledge_settings::small;
use crate::style::{Pic, ROUND, hover, pic};
use crate::view::round;

#[derive(Debug, Clone)]
pub enum Keys {
    /// Waits for the keys of this action, or stops waiting.
    Record(String),
    Cancel,
    /// These were pressed.
    Pressed(String),
    /// Also though another action has them.
    Take,
    /// None from now on.
    Clear(String),
    /// Back to the default ones, of one or of all.
    Reset(Option<String>),
}

/// What is asked about an action's keys.
#[derive(Default, PartialEq)]
enum Asking {
    #[default]
    Nothing,
    /// Waits for keys; the ones before couldn't be used.
    Listening { id: String, refused: Option<KeysGiven> },
    /// They are on their way to the host.
    Tried { id: String, keys: String },
    /// They are another action's.
    Conflict { id: String, keys: String, given: KeysGiven },
    /// Its default keys are another action's now.
    Default { id: String, other: String },
}

#[derive(Default)]
pub(crate) struct Recorder {
    asking: Asking,
}

fn go(what: Keys) -> Msg {
    Msg::Chat(Act::Setting(Setting::Keys(what)))
}

/// Keys as `web/src/lib/shortcuts.ts` writes them; none for one that no shortcut has.
pub(crate) fn combo(key: &Key, mods: Mods) -> Option<String> {
    let mac = cfg!(target_os = "macos");
    // The Windows key is the system's.
    if mods.meta && !mac {
        return None;
    }
    let key = match key {
        Key::Char(' ') => "space".to_owned(),
        Key::Char(c) => c.to_lowercase().collect(),
        Key::F(n) => format!("f{n}"),
        Key::Left | Key::Right | Key::Up | Key::Down => format!("arrow{key:?}").to_lowercase(),
        key => format!("{key:?}").to_lowercase(),
    };
    let held = [
        (mods.primary(), "mod+"),
        (mac && mods.ctrl, "ctrl+"),
        (mods.alt, "alt+"),
        (mods.shift, "shift+"),
    ];
    let held: String = held.iter().filter(|h| h.0).map(|h| h.1).collect();
    Some(held + &key)
}

/// The action these keys are for.
pub(crate) fn action<'a>(known: &'a Shortcuts, key: &Key, mods: Mods) -> Option<&'a str> {
    let pressed = combo(key, mods)?;
    // Written by what they type on the website; a key is known here by its place, without its Shift.
    let typed = (pressed == "mod+shift+/").then_some("mod+?");
    let same = |keys: &String| *keys == pressed || typed == Some(keys);
    let main = known.list.iter().find(|s| s.keys.as_ref().is_some_and(same));
    let found = main.or_else(|| known.list.iter().find(|s| s.also.iter().any(same)))?;
    Some(&found.id)
}

impl Recorder {
    pub fn listening(&self) -> bool {
        matches!(self.asking, Asking::Listening { .. })
    }

    /// Every key is an answer while it listens; plain Tab and Esc end it.
    pub fn pressed(key: &Key, mods: Mods) -> Option<Msg> {
        let plain = mods == Mods::default();
        Some(go(match key {
            Key::Tab | Key::Escape if plain => Keys::Cancel,
            _ => Keys::Pressed(combo(key, mods)?),
        }))
    }

    pub fn act(&mut self, what: Keys, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let set = |id: &str, keys: Option<&String>, take| {
            let command = ChatCommand::ShortcutSet {
                id: id.to_owned(),
                keys: keys.cloned(),
                take,
            };
            ask(Asked::Keys(id.to_owned()), command, out);
        };
        match (what, std::mem::take(&mut self.asking)) {
            (Keys::Record(id), _) => {
                cx.focus(format!("keys-{id}"));
                self.asking = Asking::Listening { id, refused: None };
            }
            (Keys::Pressed(keys), Asking::Listening { id, .. }) => {
                set(&id, Some(&keys), false);
                self.asking = Asking::Tried { id, keys };
            }
            (Keys::Pressed(_), was) => self.asking = was,
            (Keys::Take, Asking::Conflict { id, keys, .. }) => set(&id, Some(&keys), true),
            (Keys::Clear(id), _) => set(&id, None, false),
            (Keys::Reset(id), _) => ask(Asked::Keys(id.clone().unwrap_or_default()), ChatCommand::ShortcutReset { id }, out),
            (Keys::Cancel | Keys::Take, _) => {}
        }
    }

    /// The host's answer about this action. Gives what couldn't be done.
    pub fn replied(&mut self, about: &str, reply: Result<Value, String>) -> Option<String> {
        let given = match reply {
            Ok(v) => serde_json::from_value::<Option<KeysGiven>>(v).ok().flatten().unwrap_or_default(),
            Err(error) => {
                self.asking = Asking::Nothing;
                return Some(error);
            }
        };
        self.asking = match std::mem::take(&mut self.asking) {
            Asking::Tried { id, .. } if id == about && given.refused.is_some() => Asking::Listening { id, refused: Some(given) },
            Asking::Tried { id, keys } if id == about && given.other.is_some() => Asking::Conflict { id, keys, given },
            Asking::Tried { id, .. } if id == about => Asking::Nothing,
            Asking::Nothing => match given.other {
                Some(other) => Asking::Default {
                    id: about.to_owned(),
                    other,
                },
                None => Asking::Nothing,
            },
            // The user went on to another one meanwhile.
            now => now,
        };
        None
    }
}

impl Page<'_> {
    pub(crate) fn shortcuts(&self) -> Vec<El<Msg>> {
        let t = self.t;
        let known = &self.s.shortcuts;
        let mut lines: Vec<El<Msg>> = known.list.iter().map(|s| self.shortcut(s)).collect();
        let key = |id: &str| self.word(&format!("shortcuts.keys.{id}"));
        let shift = if known.mac { "\u{21e7}".to_owned() } else { key("shift") };
        let fixed = [
            ("send", vec![key("enter")]),
            ("newLine", vec![shift, key("enter")]),
            ("stop", vec![key("esc")]),
        ];
        lines.extend(fixed.iter().map(|(id, keys)| {
            row()
                .min_h(47.0)
                .gap(16.0)
                .py(8.0)
                .pe(8.0)
                .justify(Justify::Between)
                .child(say(self.action_name(id)).grow())
                .child(self.caps(keys))
        }));
        let last = lines.len().saturating_sub(1);
        let list = col()
            .align(Align::Stretch)
            .role(Role::List)
            .children(lines.into_iter().enumerate().map(|(i, line)| {
                let edge = (i < last).then(|| ui::divider(t));
                col().align(Align::Stretch).role(Role::ListItem).child(line).maybe(edge)
            }));
        let reset = known.list.iter().any(|s| s.own).then(|| {
            let reset = self
                .small_button("shortcuts.resetAll", Keys::Reset(None))
                .key("keys-reset")
                .px(16.0);
            row().pt(12.0).child(reset)
        });
        vec![col().align(Align::Stretch).child(list).maybe(reset)]
    }

    fn action_name(&self, id: &str) -> String {
        self.word(&format!("shortcuts.items.{id}"))
    }

    fn caps(&self, keys: &[String]) -> El<Msg> {
        let t = self.t;
        row().fixed().gap(4.0).children(keys.iter().map(|k| {
            row()
                .fixed()
                .center()
                .min_w(28.0)
                .px(6.0)
                .py(2.0)
                .radius(8.0)
                .border(1.0, t.border)
                .fill(t.surface)
                .color(t.muted)
                .child(if k == "\u{21e5}" {
                    row().center().h(16.0).child(pic(Pic::TabKey, 12.0))
                } else {
                    small(t, k.clone())
                })
        }))
    }

    /// `smallBtn`
    fn small_button(&self, key: &str, press: Keys) -> El<Msg> {
        let t = self.t;
        row()
            .fixed()
            .center()
            .min_h(36.0)
            .px(12.0)
            .radius(ROUND)
            .border(1.0, t.border)
            .hover_fill(hover(t))
            .target()
            .on_press(go(press))
            .child(text(self.word(key)).font_size(12.0).weight(500.0))
    }

    fn shortcut(&self, s: &ngtr_chat::Shortcut) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let name = self.action_name(&s.id);
        let named = |key: &str| w.say(key, &[("name", (&name).into())]);
        let asking = &self.setup().keys.asking;
        let of = |id: &String| *id == s.id;
        let listening = matches!(asking, Asking::Listening { id, .. } | Asking::Tried { id, .. } if of(id));
        let conflict = match asking {
            Asking::Conflict { id, given, .. } if of(id) => Some(given),
            _ => None,
        };
        let active = listening || conflict.is_some();
        let icon = |p, key: &str, title: &str, press| {
            let size = if self.narrow { 36.0 } else { 32.0 };
            round(t, p, 14.0, named(key), go(press)).size(size, size).tooltip(self.word(title))
        };
        let reset = (s.own && !active).then(|| {
            let press = Keys::Reset(Some(s.id.clone()));
            icon(Pic::Refresh, "shortcuts.reset", "shortcuts.resetTitle", press).key(format!("reset-{}", s.id))
        });
        let clear = (!s.shown.is_empty() && !active).then(|| {
            let press = Keys::Clear(s.id.clone());
            icon(Pic::Close, "shortcuts.clear", "shortcuts.clearTitle", press).key(format!("clear-{}", s.id))
        });
        let has = if s.shown.is_empty() {
            self.word("shortcuts.none")
        } else {
            s.shown.join(" ")
        };
        let inside = if listening {
            row()
                .px(4.0)
                .child(text(self.word("shortcuts.press")).font_size(12.0).line_height(16.0 / 12.0))
        } else if let Some(given) = conflict {
            self.caps(&given.shown)
        } else if s.shown.is_empty() {
            row().px(4.0).child(small(t, has.clone()))
        } else {
            self.caps(&s.shown)
        };
        let press = if active { Keys::Cancel } else { Keys::Record(s.id.clone()) };
        let keys = row()
            .key(format!("keys-{}", s.id))
            .fixed()
            .min_h(36.0)
            .px(8.0)
            .radius(12.0)
            .border(1.0, if active { t.text } else { t.border.with_alpha(0.0) })
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(w.say("shortcuts.change", &[("name", (&name).into()), ("keys", (&has).into())]))
            .checked(listening)
            .tooltip(self.word("shortcuts.changeTitle"))
            .on_press(go(press))
            .when(listening, |r| r.on_key(Recorder::pressed))
            .child(inside);
        let note = match asking {
            Asking::Listening { id, refused: Some(r) } if of(id) => {
                let words = if r.refused.as_deref() == Some("reserved") {
                    w.say("shortcuts.reserved", &[("keys", (&r.shown.join(" ")).into())])
                } else {
                    w.say(
                        "shortcuts.needsModifier",
                        &[("mac", self.s.shortcuts.mac.to_string().as_str().into())],
                    )
                };
                Some(small(t, words).color(t.danger))
            }
            Asking::Conflict { id, given, .. } if of(id) => {
                let other = self.action_name(given.other.as_deref().unwrap_or_default());
                let words = small(t, w.say("shortcuts.conflict", &[("name", (&other).into())]));
                let ends = row()
                    .fixed()
                    .gap(8.0)
                    .child(self.small_button("shortcuts.keep", Keys::Cancel).key("keys-keep"))
                    .child(self.small_button("shortcuts.take", Keys::Take).key("keys-take"));
                Some(if self.narrow {
                    col().align(Align::Stretch).gap(8.0).child(words).child(ends)
                } else {
                    row().gap(8.0).child(words.grow()).child(ends)
                })
            }
            Asking::Default { id, other } if of(id) => Some(small(
                t,
                w.say("shortcuts.defaultUsed", &[("name", (&self.action_name(other)).into())]),
            )),
            _ => None,
        };
        col()
            .align(Align::Stretch)
            .py(6.0)
            .child(
                row()
                    .min_h(40.0)
                    .gap(8.0)
                    .child(say(name.clone()).grow())
                    .maybe(reset)
                    .maybe(clear)
                    .child(keys),
            )
            .maybe(note.map(|n| col().align(Align::Stretch).pb(8.0).role(Role::Status).child(n)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_written_as_the_website_writes_them() {
        let primary = if cfg!(target_os = "macos") { "meta" } else { "ctrl" };
        let of = |keys: &str| {
            let (key, mods) = Key::parse(&keys.replace("mod", primary)).unwrap();
            combo(&key, mods)
        };
        for keys in [
            "mod+k",
            "mod+shift+p",
            "mod+alt+arrowleft",
            "f5",
            "mod+tab",
            "mod+`",
            "mod+pagedown",
            "mod+space",
        ] {
            let pressed = keys.replace("arrow", "").replace("space", " ");
            let (key, mods) = match pressed.strip_suffix(' ') {
                Some(_) => (Key::Char(' '), Key::parse(&format!("{primary}+k")).unwrap().1),
                None => Key::parse(&pressed.replace("mod", primary)).unwrap(),
            };
            assert_eq!(combo(&key, mods).as_deref(), Some(keys));
        }
        assert_eq!(of("mod+K").as_deref().map(str::to_lowercase), Some("mod+k".into()));
    }
}
