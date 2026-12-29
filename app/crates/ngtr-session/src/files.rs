//! The files each turn created or changed (`filesByTurn` in `web/src/lib/agent/files.ts`).

use std::collections::HashSet;
use std::sync::Arc;

use ngtr_protocol::Item;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChangedFile {
    pub path: String,
    /// It didn't exist before the turn.
    pub created: bool,
}

/// A message the user typed starts a turn; what they add while it runs and the app's own notes belong to the turn they join.
fn starts_turn(item: &Item) -> bool {
    matches!(item, Item::User(u) if !u.steer && u.auto.is_none())
}

/// The files of one turn, in the order they were first touched.
fn changed(items: &[Arc<Item>]) -> Vec<ChangedFile> {
    let mut out: Vec<ChangedFile> = Vec::new();
    for item in items {
        let Item::Tool(tool) = &**item else { continue };
        for edit in tool.changed_files() {
            let given = || tool.args.get("path").and_then(|p| p.as_str()).unwrap_or_default();
            let path = if edit.path.is_empty() { given() } else { &edit.path };
            if path.is_empty() || out.iter().any(|f| f.path == path) {
                continue;
            }
            let makes = matches!(tool.name.as_str(), "write_file" | "apply_patch");
            out.push(ChangedFile {
                path: path.to_owned(),
                created: makes && edit.before.is_empty() && !edit.after.is_empty(),
            });
        }
    }
    out
}

/// By the id of the turn's last item, where the list shows. Turns that changed nothing are left out.
pub fn files_by_turn(items: &[Arc<Item>]) -> Vec<(&str, Vec<ChangedFile>)> {
    let mut out = Vec::new();
    let mut start = 0;
    for (i, item) in items.iter().enumerate() {
        if starts_turn(item) {
            start = i;
        }
        if items.get(i + 1).is_none_or(|next| starts_turn(next)) {
            let files = changed(&items[start..=i]);
            if !files.is_empty() {
                out.push((item.id(), files));
            }
        }
    }
    out
}

/// The folders in a list of paths that has some of them on lines of their own (`folderEntries` in files.ts).
pub fn folders(paths: &[String]) -> HashSet<&str> {
    let listed: HashSet<&str> = paths.iter().map(String::as_str).collect();
    let above = paths.iter().flat_map(|p| p.match_indices('/').map(|(i, _)| &p[..i]));
    above.filter(|d| listed.contains(d)).collect()
}
