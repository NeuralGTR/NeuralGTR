//! The open sessions as tabs across the top of Code, as `session-tabs.tsx` draws them.

use std::collections::HashSet;
use std::sync::Arc;

use everglass::prelude::*;
use ngtr_session::TabsEvent;

use crate::desk::{Desk, Msg};
use crate::sidebar::{Entry, menu};
use crate::style::{self, Pic, ROUND, hover, pic};
use crate::view::{round, top};
use crate::windows::Go;

pub(crate) const STRIP: f32 = 50.0;
const TALL: f32 = 36.0;

/// The number of the tab a key goes to.
fn goes(key: &Key, at: usize, tabs: usize) -> Option<usize> {
    let to = match key {
        Key::Right => at + 1,
        Key::Left => at.checked_sub(1)?,
        Key::Home => 0,
        Key::End => tabs.checked_sub(1)?,
        _ => return None,
    };
    (to < tabs).then_some(to)
}

impl Desk {
    /// The tabs change, and the session they show with them.
    pub(crate) fn tab(&mut self, event: TabsEvent, cx: &mut Cx<Msg>) {
        self.tabs = std::mem::take(&mut self.tabs).next(event);
        if self.tabs.active != self.open {
            self.shown(cx);
            // With many of them it may be scrolled out of sight.
            if let Some(id) = &self.open {
                cx.reveal(format!("tab-{id}"));
            }
        }
    }

    /// Tabs of sessions that are gone go too.
    pub(crate) fn keep_tabs(&mut self, cx: &mut Cx<Msg>) {
        if self.view.loaded {
            let ids: HashSet<Arc<str>> = self.view.sessions.keys().cloned().collect();
            self.tab(TabsEvent::Sessions(ids), cx);
        }
    }

    pub(crate) fn strip(&self, env: &Env, phone: bool) -> El<Msg> {
        let t = &env.theme;
        let w = &self.words;
        let side = phone || !self.beside;
        let button = |p: Pic, size: f32, name: String, press: Msg| round(t, p, size, name, press).size(36.0, 36.0);
        let menu_button =
            side.then(|| button(Pic::Sidebar, 18.0, w.t("code.sessionTabs.openSidebar"), Msg::Sidebar(true)).key("open-sidebar"));
        let tabs = row()
            .key("tabs")
            .h(TALL)
            .scroll_x()
            .role(Role::TabList)
            .label(w.t("code.sessionTabs.label"))
            .children(self.tabs.tabs.iter().enumerate().filter_map(|(i, id)| self.one_tab(env, i, id)));
        let start = if side {
            top(env, STRIP)
        } else {
            row().fixed().h(STRIP).moves_window()
        };
        let new = w.say(
            "code.sessionTabs.withKeys",
            &[
                ("label", (&w.t("code.sessionTabs.new")).into()),
                ("keys", (&self.keys_of("newTab", "primary+t")).into()),
            ],
        );
        let options = self.tabs.active.as_ref().map(|id| {
            let (theme, lines) = (*t, self.tab_menu(id));
            row()
                .key("tab-options")
                .fixed()
                .center()
                .size(36.0, 36.0)
                .radius(ROUND)
                .color(t.muted)
                .hover_color(t.text)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(w.t("code.sessionTabs.options"))
                .tooltip(w.t("code.sessionTabs.options"))
                .popup(Side::Below, move || menu(&theme, 256.0, &lines))
                .popup_at_end()
                .child(pic(Pic::Dots, 17.0))
        });
        let away = self.tabs.active.clone().filter(|_| !phone).map(|id| {
            let press = Msg::Windows(Go::New(Some(id)));
            button(Pic::Away, 16.0, w.t("code.sessionTabs.newWindow"), press).key("tab-away")
        });
        let line = start
            .w_full()
            .px(8.0)
            .gap(4.0)
            .align(Align::End)
            .maybe(menu_button.map(|b| b.margin(0.0, 0.0, 2.0, 0.0)))
            .child(tabs)
            .child(button(Pic::Plus, 16.0, new, Msg::NewHere).key("new-tab").margin(0.0, 0.0, 2.0, 0.0))
            .child(spacer())
            .maybe(away.map(|b| b.margin(0.0, 0.0, 2.0, 0.0)))
            .maybe(options.map(|b| b.margin(0.0, 0.0, 2.0, 0.0)))
            .maybe(crate::view::corner(env).filter(|_| self.panel_beside(env).is_none()));
        stack()
            .fixed()
            .w_full()
            .h(STRIP)
            .fill(style::strip(t))
            .child(row().absolute(None, Some(0.0), Some(0.0), Some(0.0)).h(1.0).fill(t.border))
            .child(line)
    }

    fn one_tab(&self, env: &Env, i: usize, id: &Arc<str>) -> Option<El<Msg>> {
        let t = &env.theme;
        let w = &self.words;
        let s = self.view.sessions.get(id)?;
        let on = self.tabs.active.as_ref() == Some(id);
        let run = self.view.running.get(id);
        let waits = run.is_some_and(|r| r.pending.is_some());
        let unread = s.unread == Some(true) && !on && run.is_none();
        let status = match (waits, run.is_some(), unread) {
            (true, ..) => Some("waiting"),
            (_, true, _) => Some("working"),
            (.., true) => Some("unread"),
            _ => None,
        };
        let title = self.title(&s.title);
        let said = status.map(|s| w.say("code.sessionTabs.status", &[("status", s.into())]));
        let name = said.map_or_else(|| title.clone(), |said| format!("{title}, {said}"));
        let key = format!("tab-{id}");
        let close = round(
            t,
            Pic::Close,
            13.0,
            w.say("code.sessionTabs.closeNamed", &[("title", (&title).into())]),
            Msg::Tab(TabsEvent::Close(id.clone())),
        )
        .focusable(false)
        .size(24.0, 24.0)
        .radius(6.0)
        .when(!on, El::on_approach);
        let all = self.tabs.tabs.clone();
        let (theme, lines, over, mine) = (*t, self.tab_menu(id), key.clone(), id.clone());
        // Round at the top and open at the bottom: the lower corners are below what is seen.
        let shape = row()
            .absolute(Some(0.0), Some(0.0), Some(-16.0), Some(0.0))
            .radius(12.0)
            .when(on, |r| r.fill(t.background).border(1.0, t.border))
            .when(!on && self.over.as_ref() == Some(&key), |r| r.fill(hover(t)));
        let inside = row()
            .w_full()
            .h_full()
            .ps(13.0)
            .pe(7.0)
            .maybe(style::dot(t, waits, run.is_some(), unread).map(|d| d.margin(0.0, 8.0, 0.0, 0.0)))
            .child(
                text(title)
                    .font_size(13.0)
                    .line_height(1.5)
                    .weight(if on || unread { 500.0 } else { 400.0 })
                    .truncate()
                    .grow(),
            )
            .child(close);
        Some(
            stack()
                .key(key)
                .h(TALL)
                .w(176.0)
                .min_w(112.0)
                .clip()
                .color(if on { t.text } else { t.muted })
                .hover_color(t.text)
                .target()
                .role(Role::Tab)
                .label(name)
                .checked(on)
                .tooltip(s.title.clone())
                .on_press(Msg::Walk(id.clone()))
                .on_middle_press(Msg::Tab(TabsEvent::Close(id.clone())))
                .group()
                .on_hover(move |on| Msg::Over(over.clone(), on))
                .on_key(move |key, mods| {
                    if mods != Mods::default() {
                        return None;
                    }
                    if *key == Key::Delete {
                        return Some(Msg::Tab(TabsEvent::Close(mine.clone())));
                    }
                    goes(key, i, all.len()).map(|to| Msg::Walk(all[to].clone()))
                })
                .context_menu(move || menu(&theme, 256.0, &lines))
                .carries(id.to_string())
                .takes(move |c| Some(Msg::Tab(TabsEvent::Move(Arc::from(c.what.as_str()), i))))
                .child(shape)
                .child(inside),
        )
    }

    fn tab_menu(&self, id: &Arc<str>) -> Vec<Entry> {
        let say = |key: &str| self.words.t(&format!("code.sessionTabs.{key}"));
        let does = |e: TabsEvent| Msg::Tab(e);
        let at = self.tabs.place(id).unwrap_or(0);
        let mine = self.tabs.active.as_ref() == Some(id);
        let to = |go: Go, words: String, pic: Option<Pic>| Entry::new(pic, words, Msg::Windows(go));
        let mut all = vec![to(Go::New(Some(id.clone())), say("newWindow"), Some(Pic::Away))];
        for other in &self.others {
            let shows = other.shows.as_ref().and_then(|s| self.view.sessions.get(s));
            let words = match shows {
                _ if other.key.is_empty() => say("moveToMain"),
                Some(s) => self
                    .words
                    .say("code.sessionTabs.moveTo", &[("title", (&self.title(&s.title)).into())]),
                None => say("moveToEmpty"),
            };
            all.push(to(Go::To(id.clone(), other.key.clone()), words, None));
        }
        let mut left = Entry::new(Pic::Back, say("moveLeft"), does(TabsEvent::Move(id.clone(), at.saturating_sub(1))));
        left.off = at == 0;
        left.line = true;
        let mut right = Entry::new(Pic::Forward, say("moveRight"), does(TabsEvent::Move(id.clone(), at + 1)));
        right.off = at + 1 >= self.tabs.tabs.len();
        let mut close = Entry::new(Pic::Close, say("close"), does(TabsEvent::Close(id.clone())));
        close.line = true;
        close.keys = mine.then(|| self.keys_of("closeTab", "primary+w"));
        let mut others = Entry::new(None, say("closeOthers"), does(TabsEvent::CloseOthers(id.clone())));
        others.off = self.tabs.tabs.len() < 2;
        let mut reopen = Entry::new(Pic::Undo, say("reopen"), does(TabsEvent::Reopen));
        reopen.off = self.tabs.closed.is_empty();
        reopen.keys = Some(self.keys_of("reopenTab", "primary+shift+t"));
        all.extend([left, right, close, others, reopen]);
        for entry in &mut all {
            entry.quiet = true;
        }
        all
    }

    /// The keys an action has, as they are shown; "none" without any. `first`: what it starts with.
    pub(crate) fn keys_of(&self, id: &str, first: &str) -> String {
        let Some(state) = &self.chats.state else {
            return ui::keys_shown(first);
        };
        let known = &state.shortcuts;
        let shown = known.list.iter().find(|s| s.id == id).filter(|s| !s.shown.is_empty());
        shown.map_or_else(|| "none".to_owned(), |s| s.shown.join(if known.mac { "" } else { "+" }))
    }
}
