//! The session tabs of a window (`web/src/lib/agent/session-tabs.ts`): which sessions are open, in what order, which one
//! is shown, and the ones closed lately.

use std::collections::HashSet;
use std::sync::Arc;

/// More open tabs than this and the first one closes.
pub const MAX_TABS: usize = 30;
const MAX_CLOSED: usize = 20;

type Id = Arc<str>;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Tabs {
    pub tabs: Vec<Id>,
    /// The one shown; none only when there are no tabs.
    pub active: Option<Id>,
    /// Closed ones and where they were, the latest last.
    pub closed: Vec<(Id, usize)>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TabsEvent {
    /// Shows a session, in a new tab after the shown one unless it has a tab.
    Open(Id),
    Close(Id),
    CloseOthers(Id),
    /// Puts a tab at this place of the list as it will be.
    Move(Id, usize),
    Reopen,
    Next,
    Previous,
    /// The sessions there are: tabs of deleted ones go, and can't be reopened.
    Sessions(HashSet<Id>),
}

impl Tabs {
    pub fn place(&self, id: &str) -> Option<usize> {
        self.tabs.iter().position(|t| **t == *id)
    }

    fn close(mut self, id: &str) -> Tabs {
        let Some(at) = self.place(id) else { return self };
        let id = self.tabs.remove(at);
        // The tab that takes its place is shown, or the new last one.
        if self.active.as_ref() == Some(&id) {
            self.active = self.tabs.get(at).or(self.tabs.last()).cloned();
        }
        self.closed.retain(|c| c.0 != id);
        self.closed.push((id, at));
        self.closed.drain(..self.closed.len().saturating_sub(MAX_CLOSED));
        self
    }

    fn insert(mut self, id: Id, at: usize) -> Tabs {
        self.closed.retain(|c| c.0 != id);
        self.tabs.insert(at, id.clone());
        self.active = Some(id.clone());
        let first = self.tabs.iter().find(|t| **t != id).cloned();
        match first {
            Some(first) if self.tabs.len() > MAX_TABS => self.close(&first),
            _ => self,
        }
    }

    fn step(mut self, by: usize) -> Tabs {
        let at = self.active.as_deref().and_then(|a| self.place(a));
        if let Some(at) = at.filter(|_| self.tabs.len() > 1) {
            self.active = Some(self.tabs[(at + by) % self.tabs.len()].clone());
        }
        self
    }

    pub fn next(self, event: TabsEvent) -> Tabs {
        match event {
            TabsEvent::Open(id) if self.place(&id).is_some() => Tabs { active: Some(id), ..self },
            TabsEvent::Open(id) => {
                let at = self
                    .active
                    .as_deref()
                    .and_then(|a| self.place(a))
                    .map_or(self.tabs.len(), |at| at + 1);
                self.insert(id, at)
            }
            TabsEvent::Close(id) => self.close(&id),
            TabsEvent::CloseOthers(id) => {
                if self.place(&id).is_none() {
                    return self;
                }
                let others: Vec<Id> = self.tabs.iter().filter(|t| **t != id).cloned().collect();
                let mine = Tabs { active: Some(id), ..self };
                others.iter().fold(mine, |s, id| s.close(id))
            }
            TabsEvent::Move(id, to) => {
                let Some(from) = self.place(&id) else { return self };
                let mut next = self;
                let id = next.tabs.remove(from);
                next.tabs.insert(to.min(next.tabs.len()), id);
                next
            }
            TabsEvent::Reopen => match self.closed.last().cloned() {
                Some((id, at)) => {
                    let at = at.min(self.tabs.len());
                    self.insert(id, at)
                }
                None => self,
            },
            TabsEvent::Next => self.step(1),
            TabsEvent::Previous => {
                let back = self.tabs.len().saturating_sub(1);
                self.step(back)
            }
            TabsEvent::Sessions(ids) => {
                let gone: Vec<Id> = self.tabs.iter().filter(|t| !ids.contains(*t)).cloned().collect();
                let mut next = gone.iter().fold(self, |s, id| s.close(id));
                next.closed.retain(|c| ids.contains(&c.0));
                next
            }
        }
    }
}
