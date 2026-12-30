//! The menu bar, as `desktop/src/menu.ts` has it: the same menus, items, words and keys. An item does what its key does
//! ([`Desk::does`]), in the chats or in Code, whichever is in front; one that has nothing to do now is grey. On Windows and Linux,
//! where the Electron app shows none, it stays away until Alt is pressed.
//!
//! Not here: what Chromium does to a page (its zoom, pasting without style, speech).

use everglass::prelude::*;
use ngtr_chat::ChatCommand;
use ngtr_session::TabsEvent;

use crate::browser::Browse;
use crate::chats::{Act, Chats};
use crate::chats_settings::{Section, Setting};
use crate::desk::{Desk, Msg};
use crate::windows::{Go, Zoom};

/// `mod+shift+k` as Everglass writes it.
fn keys(combo: &str) -> String {
    combo.replace("mod+", "primary+")
}

impl Chats {
    /// What an action does here, by its id in `web/src/lib/shortcuts.ts` or the menu's own.
    pub fn does(&self, action: &str, sidebar: bool) -> Option<Msg> {
        let state = self.state.as_ref()?;
        let run = |command| Some(Msg::Chat(Act::Do(command)));
        let settings = |section| Some(Msg::Chat(Act::Setting(Setting::Open(Some(section)))));
        match action {
            "newChat" => run(ChatCommand::New { project: None }),
            "privateChat" => {
                let on = state.open.as_ref().and_then(|id| state.chats.get(id)).is_some_and(|c| c.private);
                run(ChatCommand::Private { on: !on })
            }
            "searchChats" => Some(Msg::Chat(Act::Find(self.find.is_none().then(String::new)))),
            "sidebar" => Some(Msg::Sidebar(!sidebar)),
            "shortcuts" => settings(Section::Shortcuts),
            "settings" => settings(Section::General),
            "about" => settings(Section::About),
            "updates" => Some(Msg::CheckUpdates),
            "code" => Some(Msg::Chat(Act::Show(false))),
            // Tabs are Code's, so it is the window's.
            "closeTab" => Some(Msg::CloseWindow),
            _ => None,
        }
    }
}

impl Desk {
    /// The same in what is in front.
    pub(crate) fn does(&self, action: &str) -> Option<Msg> {
        if self.chats.shown() {
            return self.chats.does(action, self.sidebar_shown());
        }
        if self.arrives() {
            return (action == "closeTab").then_some(Msg::CloseWindow);
        }
        match action {
            "newChat" => Some(Msg::NewHere),
            "searchChats" => Some(Msg::Search(Some(self.search.clone().unwrap_or_default()))),
            "sidebar" => Some(Msg::Sidebar(!self.sidebar_shown())),
            "nextTab" => Some(Msg::Tab(TabsEvent::Next)),
            "previousTab" => Some(Msg::Tab(TabsEvent::Previous)),
            // Not from behind a dialog, where nobody would see it.
            "newTab" if self.covered.get() => None,
            "newTab" if self.tab_typed_in().is_some() => Some(Msg::Browse(Browse::New)),
            "newTab" => Some(Msg::NewHere),
            "closeTab" if let Some(tab) = self.tab_typed_in() => Some(Msg::Browse(Browse::Close(tab.to_owned()))),
            "closeTab" => Some(self.open.clone().map_or(Msg::CloseWindow, |id| Msg::Tab(TabsEvent::Close(id)))),
            "reopenTab" => Some(Msg::Tab(TabsEvent::Reopen)),
            // A private chat is one of the chats.
            "privateChat" => Some(Msg::InChats(Box::new(self.chats.does(action, self.sidebar_shown())?))),
            "shortcuts" | "settings" | "about" | "updates" => self.chats.does(action, self.sidebar_shown()),
            _ => None,
        }
    }

    /// An item that does this action, with the user's own keys or the ones it always has.
    fn action(&self, label: &str, action: &str, always: Option<&str>) -> Item<Msg> {
        let message = self.does(action);
        let known = self.chats.state.as_ref().map(|s| &s.shortcuts);
        let own = known.and_then(|k| k.list.iter().find(|s| s.id == action)?.keys.as_deref());
        let item = Item::new(self.words.t(label), message.clone().unwrap_or(Msg::Quiet)).enabled(message.is_some());
        match always.or(own) {
            // The menu gets keys before the window does, which may be waiting for new ones.
            Some(combo) if !self.chats.setup.keys.listening() => item.keys(keys(combo)),
            _ => item,
        }
    }

    /// The items in the menu with the app's name, which only a Mac has, and that menu's words.
    pub(crate) fn own_menu(&self, mac: bool) -> AppMenu<Msg> {
        let w = |key| self.words.t(key);
        let items = vec![
            self.action("desktop.menu.checkUpdates", "updates", None),
            Item::Line,
            self.action("desktop.menu.settings", "settings", Some("mod+,")),
        ];
        AppMenu {
            items: if mac { items } else { Vec::new() },
            about: w("desktop.menu.about"),
            services: w("desktop.menu.services"),
            hide: w("desktop.menu.hide"),
            hide_others: w("desktop.menu.hideOthers"),
            show_all: w("desktop.menu.showAll"),
            quit: w("desktop.app.quit"),
            ..AppMenu::default()
        }
    }

    pub(crate) fn menu_bar(&self, mac: bool) -> Vec<Menu<Msg>> {
        let item = |label, action, always| self.action(label, action, always);
        let does = |what, label| Item::does(what, self.words.t(label));
        let trouble = |label, what| Item::new(self.words.t(label), Msg::Troubleshoot(what));
        let menu = |title| Menu::new(self.words.t(title));

        let mut file = menu("desktop.menu.file")
            .item(item("desktop.menu.newChat", "newChat", Some("mod+n")))
            .item(Item::new(self.words.t("desktop.menu.newWindow"), Msg::Windows(Go::New(None))).keys("primary+shift+n"))
            .item(item("desktop.menu.newPrivateChat", "privateChat", None))
            .line()
            .item(item("desktop.menu.searchChats", "searchChats", None))
            .line()
            .item(item("desktop.menu.openCode", "code", Some("mod+shift+c")))
            .line()
            .item(item("desktop.menu.newTab", "newTab", None))
            .item(item("desktop.menu.closeTab", "closeTab", None))
            .item(item("desktop.menu.reopenTab", "reopenTab", None))
            .item(Item::new(self.words.t("desktop.menu.closeWindow"), Msg::CloseWindow).keys("primary+shift+w"));
        let mut window = menu("desktop.menu.window")
            .item(does(Does::Minimize, "desktop.menu.minimize"))
            .item(does(Does::Zoom, "desktop.menu.zoom"))
            .line()
            .item(item("desktop.menu.nextTab", "nextTab", None))
            .item(item("desktop.menu.previousTab", "previousTab", None));
        let mut help = menu("desktop.menu.help")
            .item(item("desktop.menu.shortcuts", "shortcuts", None))
            .line()
            .more(
                menu("desktop.menu.troubleshooting")
                    .item(trouble("desktop.troubleshooting.showLogs", "logs"))
                    .item(trouble("desktop.troubleshooting.saveBugReport", "report"))
                    .line()
                    .item(trouble("desktop.troubleshooting.profileMenu", "profile"))
                    .item(trouble("desktop.troubleshooting.heapMenu", "heap")),
            );
        if mac {
            window = window.line().item(does(Does::AllToFront, "desktop.menu.allToFront"));
        } else {
            file = file
                .line()
                .item(item("desktop.menu.settings", "settings", Some("mod+,")))
                .item(item("desktop.menu.checkUpdates", "updates", None))
                .item(does(Does::Quit, "desktop.app.quit"));
            help = help.line().item(item("desktop.menu.about", "about", None));
        }
        let mut edit = menu("desktop.menu.edit")
            .item(does(Does::Undo, "desktop.menu.undo"))
            .item(does(Does::Redo, "desktop.menu.redo"))
            .line()
            .item(does(Does::Cut, "desktop.menu.cut"))
            .item(does(Does::Copy, "desktop.menu.copy"))
            .item(does(Does::Paste, "desktop.menu.paste"))
            .item(does(Does::PastePlain, "desktop.menu.pasteMatchStyle"))
            .item(does(Does::Delete, "desktop.menu.delete"))
            .item(does(Does::SelectAll, "desktop.menu.selectAll"));
        // Only macOS reads a text aloud.
        if mac {
            let speech = menu("desktop.menu.speech")
                .item(does(Does::Speak, "desktop.menu.startSpeaking"))
                .item(does(Does::StopSpeaking, "desktop.menu.stopSpeaking"));
            edit = edit.line().more(speech);
        }
        let zoom = |label, to, keys| Item::new(self.words.t(label), Msg::Zoom(to)).keys(keys);
        let view = menu("desktop.menu.view")
            .item(item("desktop.menu.toggleSidebar", "sidebar", None))
            .line()
            .item(zoom("desktop.menu.actualSize", Zoom::Usual, "primary+0"))
            .item(zoom("desktop.menu.zoomIn", Zoom::In, "primary++"))
            .item(zoom("desktop.menu.zoomOut", Zoom::Out, "primary+-"))
            .line()
            .item(does(Does::FullScreen, "desktop.menu.fullScreen"));
        vec![file, edit, view, window, help]
    }
}
