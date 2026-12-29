//! The session list, as the sidebar has it (`code-workspace.tsx`, `teamOrder` in `web/src/lib/agent/team.ts`).

use std::cmp::Reverse;
use std::sync::Arc;

use ngtr_protocol::{HostView, Session};

use crate::{Activity, activity};

#[derive(Debug, Clone, PartialEq)]
pub struct ListedSession {
    pub session: Arc<Session>,
    pub activity: Activity,
    pub running: bool,
    /// A helper listed right below the session that leads it.
    pub helper: bool,
}

/// The sessions of one project (or of all, without one), the latest first and helpers below their lead. The archived
/// ones are their own list.
pub fn session_list(view: &HostView, project: Option<&str>, archived: bool) -> Vec<ListedSession> {
    let mut sessions: Vec<&Arc<Session>> = view
        .sessions
        .values()
        .filter(|s| project.is_none_or(|p| s.project_id == p) && s.archived.unwrap_or(false) == archived)
        .collect();
    sessions.sort_by_key(|s| Reverse(s.updated_at));

    let listed = |s: &Arc<Session>, helper| {
        let run = view.running.get(&s.id);
        ListedSession {
            session: s.clone(),
            activity: activity(s, run.map(|r| &**r)),
            running: run.is_some(),
            helper,
        }
    };
    let led_by = |s: &Session, lead: &Session| s.lead.as_deref() == Some(&*lead.id);
    let mut out = Vec::with_capacity(sessions.len());
    for s in &sessions {
        // Listed with its lead, when that is here too.
        if sessions.iter().any(|lead| led_by(s, lead)) {
            continue;
        }
        out.push(listed(s, false));
        out.extend(sessions.iter().filter(|h| led_by(h, s)).map(|h| listed(h, true)));
    }
    out
}
