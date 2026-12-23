//! The Mac's menu bar, as `desktop/src/menu.ts` has it: the same menus, items, words and keys. An item does what its key does
//! ([`Desk::does`]), in the chats or in Code, whichever is in front; one that has nothing to do now is grey.
//!
//! Not here yet, since Everglass has no items that the system does itself, and none of ours in the menu with the app's name:
//! Edit, zoom, full screen, minimize, Settings and Check for Updates. Windows and Linux show no menu bar.

use everglass::prelude::*;
use ngtr_chat::ChatCommand;
use ngtr_session::TabsEvent;

use crate::chats::{Act, Chats};
use crate::chats_settings::{Section, Setting};
use crate::desk::{Desk, Msg};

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
            "code" => Some(Msg::Chat(Act::Show(false))),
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
        match action {
            "newChat" => Some(Msg::NewHere),
            "searchChats" => Some(Msg::Search(Some(self.search.clone().unwrap_or_default()))),
            "sidebar" => Some(Msg::Sidebar(!self.sidebar_shown())),
            "nextTab" => Some(Msg::Tab(TabsEvent::Next)),
            "previousTab" => Some(Msg::Tab(TabsEvent::Previous)),
            "closeTab" => self.open.clone().map(|id| Msg::Tab(TabsEvent::Close(id))),
            "reopenTab" => Some(Msg::Tab(TabsEvent::Reopen)),
            // A private chat is one of the chats.
            "privateChat" => Some(Msg::InChats(Box::new(self.chats.does(action, self.sidebar_shown())?))),
            "shortcuts" | "settings" => self.chats.does(action, self.sidebar_shown()),
            _ => None,
        }
    }

    pub(crate) fn menu_bar(&self) -> Vec<Menu<Msg>> {
        let known = self.chats.state.as_ref().map(|s| &s.shortcuts);
        let listening = self.chats.setup.keys.listening();
        let item = |label: &str, action: &str, always: Option<&str>| {
            let message = self.does(action);
            let own = known.and_then(|k| k.list.iter().find(|s| s.id == action)?.keys.as_deref());
            let item = Item::new(self.words.t(label), message.clone().unwrap_or(Msg::Quiet)).enabled(message.is_some());
            match always.or(own) {
                // The menu gets keys before the window does, which may be waiting for new ones.
                Some(combo) if !listening => item.keys(keys(combo)),
                _ => item,
            }
        };
        let trouble = |label: &str, what| Item::new(self.words.t(label), Msg::Troubleshoot(what));
        let menu = |title: &str| Menu::new(self.words.t(title));
        vec![
            menu("desktop.menu.file")
                .item(item("desktop.menu.newChat", "newChat", Some("mod+n")))
                .item(item("desktop.menu.newPrivateChat", "privateChat", None))
                .line()
                .item(item("desktop.menu.searchChats", "searchChats", None))
                .line()
                .item(item("desktop.menu.openCode", "code", Some("mod+shift+c")))
                .line()
                .item(item("desktop.menu.closeTab", "closeTab", None))
                .item(item("desktop.menu.reopenTab", "reopenTab", None)),
            menu("desktop.menu.view").item(item("desktop.menu.toggleSidebar", "sidebar", None)),
            menu("desktop.menu.window")
                .item(item("desktop.menu.nextTab", "nextTab", None))
                .item(item("desktop.menu.previousTab", "previousTab", None)),
            menu("desktop.menu.help")
                .item(item("desktop.menu.shortcuts", "shortcuts", None))
                .line()
                .more(
                    menu("desktop.menu.troubleshooting")
                        .item(trouble("desktop.troubleshooting.showLogs", "logs"))
                        .item(trouble("desktop.troubleshooting.saveBugReport", "report"))
                        .line()
                        .item(trouble("desktop.troubleshooting.profileMenu", "profile"))
                        .item(trouble("desktop.troubleshooting.heapMenu", "heap")),
                ),
        ]
    }
}
