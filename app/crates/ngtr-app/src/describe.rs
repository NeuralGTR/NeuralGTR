//! A tool call as one line of the transcript, and a run of them (`describeCall` in `web/src/lib/agent/tools.ts`,
//! `lookupsSummary` in `transcript.ts`). They are English in every language, as in the web app: the same lines are what the
//! model reads in a side question.

use ngtr_protocol::{Extra, ToolItem};
use serde_json::Value;

use crate::words::Words;

/// What JavaScript's `String()` makes of an argument, and nothing for a missing one.
fn words_of(args: &Extra, key: &str) -> String {
    match args.get(key) {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(other) => other.to_string(),
    }
}

/// Whether a tool acts on the computer outside the project, which the host asks about in a dialog of its own
/// (`isComputerTool` in `web/src/lib/desktop/computer.ts`).
pub(crate) fn asks_in_a_dialog(name: &str) -> bool {
    matches!(
        name,
        "run_terminal"
            | "read_computer_file"
            | "list_computer_dir"
            | "write_computer_file"
            | "open_url"
            | "read_clipboard"
            | "write_clipboard"
            | "take_screenshot"
            | "notify"
            | "app_list"
            | "app_open"
            | "app_screenshot"
            | "app_click"
            | "app_scroll"
            | "app_type"
            | "app_key"
            | "screen_screenshot"
            | "screen_click"
            | "screen_scroll"
            | "screen_type"
            | "screen_key"
    )
}

/// Whether JavaScript takes the argument for a yes.
fn given(args: &Extra, key: &str) -> bool {
    match args.get(key) {
        None | Some(Value::Null | Value::Bool(false)) => false,
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Number(n)) => n.as_f64() != Some(0.0),
        Some(_) => true,
    }
}

fn or(s: String, other: &str) -> String {
    if s.is_empty() { other.to_owned() } else { s }
}

fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The files a `read_files` call names.
fn files(args: &Extra) -> Vec<String> {
    let all = args.get("files").and_then(Value::as_array).into_iter().flatten();
    all.filter_map(|f| f.get("path").and_then(Value::as_str))
        .filter(|p| !p.is_empty())
        .map(str::to_owned)
        .collect()
}

/// The files a patch names, in either of its two forms (`patchPaths`).
fn patch_paths(patch: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut add = |p: &str| {
        let p = p.trim();
        if !p.is_empty() && !out.iter().any(|o| o == p) {
            out.push(p.to_owned());
        }
    };
    for line in patch.lines() {
        let named = line.strip_prefix("*** ").and_then(|l| {
            ["Add File: ", "Update File: ", "Delete File: ", "Move to: "]
                .iter()
                .find_map(|k| l.strip_prefix(k))
        });
        if let Some(path) = named {
            add(path);
        }
    }
    if out.is_empty() {
        let mut add = |p: &str| {
            if !p.is_empty() && p != "/dev/null" && !out.iter().any(|o| o == p) {
                out.push(p.to_owned());
            }
        };
        for line in patch.lines() {
            if let Some(path) = line.strip_prefix("+++ ").or_else(|| line.strip_prefix("--- ")) {
                let path = path.strip_prefix("a/").or_else(|| path.strip_prefix("b/")).unwrap_or(path);
                add(path.split('\t').next().unwrap_or_default().trim());
            }
        }
    }
    out
}

/// Text as the user is asked about it: line breaks and tabs stay, what moves the cursor, turns the writing direction
/// round or can't be seen is written out as its code (`visible` in `web/src/lib/agent/visible.ts`).
pub fn visible(words: &str) -> String {
    let mut out = String::with_capacity(words.len());
    for c in words.replace("\r\n", "\n").chars() {
        let unseen = matches!(c, '\u{ad}' | '\u{61c}' | '\u{200b}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}'
            | '\u{2060}'..='\u{206f}' | '\u{feff}' | '\u{e0000}'..='\u{e007f}');
        if unseen || c.is_control() && !matches!(c, '\n' | '\t') {
            out.push_str(&format!("<U+{:04X}>", u32::from(c)));
        } else {
            out.push(c);
        }
    }
    out
}

/// What a call did: "Read src/app.ts", "Edited a.ts", a command as it is, with nothing in it that hides what it says.
pub fn describe(w: &Words, name: &str, args: &Extra) -> String {
    visible(&described(w, name, args))
}

fn described(w: &Words, name: &str, args: &Extra) -> String {
    let s = |k: &str| words_of(args, k);
    let at = |k: &str| if given(args, k) { format!("/{}", s(k)) } else { String::new() };
    let is = |k: &str, v: &str| args.get(k).and_then(Value::as_str) == Some(v);
    match name {
        "read_file" | "read_computer_file" => format!("Read {}", s("path")),
        "read_files" => match &files(args)[..] {
            [only] => format!("Read {only}"),
            all => format!("Read {} files", all.len()),
        },
        "outline" => format!("Outlined {}", s("path")),
        "generate_image" | "generate_video" => {
            let what = one_line(&s("prompt"));
            let short = if what.chars().count() > 60 {
                what.chars().take(59).chain(['…']).collect()
            } else {
                what
            };
            let kind = if name == "generate_image" { "image" } else { "video" };
            let mut with = vec![("kind", kind.into()), ("running", "false".into())];
            if short.is_empty() {
                w.say("chat.media.call", &with)
            } else {
                with.push(("prompt", short.as_str().into()));
                w.say("chat.media.callWith", &with)
            }
        }
        "show_artifact" if !s("title").is_empty() => format!("Shared {} ({})", s("title"), s("path")),
        "show_artifact" => format!("Shared {}", s("path")),
        "list_dir" => format!("Listed {}", or(s("path"), "the project")),
        "list_computer_dir" => format!("Listed {}", s("path")),
        "glob" => format!("Found files {}", s("pattern")),
        "grep" => format!("Searched for {}", s("pattern")),
        "git_status" => "Checked git status".to_owned(),
        "git_diff" => "Read the diff".to_owned(),
        "edit_file" | "multi_edit" => format!("Edited {}", s("path")),
        "write_file" | "write_computer_file" => format!("Wrote {}", s("path")),
        "run_command" => s("command"),
        "update_todos" => "Updated the task list".to_owned(),
        "propose_plan" => "Proposed a plan".to_owned(),
        "search_sessions" => format!("Searched earlier sessions for “{}”", s("query")),
        "task" if args.get("edit") == Some(&Value::Bool(true)) => {
            format!("Subagent in its own worktree: {}", or(s("description"), "changes"))
        }
        "task" => format!("Subagent: {}", or(s("description"), "research")),
        "team_board" => "Looked at the project's sessions".to_owned(),
        "message_session" => format!("Message to {}", s("to")),
        "wait_for_sessions" => "Waited for other sessions".to_owned(),
        "start_helper" => format!("Helper session: {}", or(s("description"), "a part of the task")),
        "merge_helper" => format!("Merged the helper {}", s("session")),
        "rename_session" => format!("Renamed the session “{}”", s("title")),
        "list_worktrees" => "Listed the worktrees".to_owned(),
        "create_worktree" if args.get("move") == Some(&Value::Bool(true)) => "Made a worktree and moved into it".to_owned(),
        "create_worktree" => "Made a worktree".to_owned(),
        "move_to_worktree" => format!("Moved into the worktree {}", s("worktree")),
        "remove_worktree" => format!("Removed the worktree {}", s("worktree")),
        "run_script" => "Ran a script of tool calls".to_owned(),
        "apply_patch" => match &patch_paths(&s("patch"))[..] {
            [] => "Applied a patch".to_owned(),
            [only] => format!("Patched {only}"),
            all => format!("Patched {} files", all.len()),
        },
        "move_file" => format!("Moved {} to {}", s("from"), s("to")),
        "delete_file" => format!("Deleted {}", s("path")),
        "git_log" => "Read the git log".to_owned(),
        "git_blame" if given(args, "start") => format!("Blamed {}:{}", s("path"), s("start")),
        "git_blame" => format!("Blamed {}", s("path")),
        "reference" if given(args, "pattern") => format!("Searched {}{} for {}", s("name"), at("path"), s("pattern")),
        "reference" => format!("Read {}{}", s("name"), at("path")),
        "skill" if given(args, "file") => format!("Read {} from the skill {}", s("file"), s("name")),
        "skill" => format!("Loaded the skill {}", s("name")),
        "git_branch" if given(args, "name") => {
            let did = if given(args, "create") { "Created" } else { "Switched to" };
            format!("{did} branch {}", s("name"))
        }
        "git_branch" => "Listed branches".to_owned(),
        "git_commit" => format!("Commit: {}", s("message").split('\n').next().unwrap_or_default()),
        "start_background" => format!("Started in background: {}", s("command")),
        "read_background" => format!("Read output of {}", s("id")),
        "stop_background" => format!("Stopped {}", s("id")),
        "read_terminal" => "Read your terminal".to_owned(),
        "request_secret" => format!("Asked for the secret {}", s("name")),
        "ask_user" => or(s("question"), "Asked you a question"),
        "browser_open" => format!("Opened {} in the agent's browser", s("url")),
        "browser_tabs" if is("action", "show") => "Showed a browser tab".to_owned(),
        "browser_tabs" if is("action", "close") => "Closed a browser tab".to_owned(),
        "browser_tabs" => "Listed the browser's tabs".to_owned(),
        "browser_read" => "Read the page".to_owned(),
        "browser_screenshot" => "Took a screenshot of the page".to_owned(),
        "browser_snapshot" => "Took a snapshot of the page".to_owned(),
        "browser_eval" => format!("Ran in the page: {}", s("script")),
        "browser_console" => "Read the page's console".to_owned(),
        "browser_network" if args.contains_key("id") => format!("Read request {}", s("id")),
        "browser_network" => "Read the page's network requests".to_owned(),
        "browser_performance" => "Profiled the page".to_owned(),
        "browser_heap" => "Inspected the page's memory".to_owned(),
        "browser_audit" => "Audited the page".to_owned(),
        "browser_click" if given(args, "text") => format!("Clicked {}", s("text")),
        "browser_click" => format!("Clicked {}", element(args)),
        "browser_type" => format!("Typed into {}", element(args)),
        "web_search" => format!("Searched the web: {}", s("query")),
        "fetch_url" => format!("Read {}", s("url")),
        "run_terminal" => format!("Ran in Terminal: {}", s("command")),
        "open_url" => format!("Opened {}", s("url")),
        "read_clipboard" => "Read the clipboard".to_owned(),
        "write_clipboard" => "Copied to the clipboard".to_owned(),
        "take_screenshot" => "Took a screenshot".to_owned(),
        "notify" => format!("Notified: {}", s("title")),
        _ if name.starts_with("mcp__") => {
            let mut parts = name.split("__").skip(1);
            let server = parts.next().unwrap_or_default();
            format!("{} ({server})", parts.next().unwrap_or(name))
        }
        _ if name.starts_with("user_browser_") => users_browser(name, args),
        _ => screen(name, args),
    }
}

/// What a click or typing in the agent's browser was on.
fn element(args: &Extra) -> String {
    if args.contains_key("ref") {
        format!("element {}", words_of(args, "ref"))
    } else {
        words_of(args, "selector")
    }
}

/// `describeScreenCall` in `web/src/lib/desktop/screen.ts`.
fn screen(name: &str, args: &Extra) -> String {
    let s = |k: &str| words_of(args, k);
    let app = args.get("app").and_then(Value::as_str).filter(|a| !a.is_empty());
    let in_app = app.map_or_else(String::new, |a| format!(" in {a}"));
    let is_number = |k: &str| args.get(k).is_some_and(Value::is_number);
    let at = if is_number("x") && is_number("y") {
        format!(" at ({}, {})", s("x"), s("y"))
    } else {
        String::new()
    };
    let click = || match (
        args.get("clicks").and_then(Value::as_i64),
        args.get("button").and_then(Value::as_str),
    ) {
        (Some(2), _) => "Double-clicked",
        (Some(3), _) => "Triple-clicked",
        (_, Some("right")) => "Right-clicked",
        _ => "Clicked",
    };
    let typed = || {
        let words = one_line_kept(&s("text"));
        if words.chars().count() > 60 {
            words.chars().take(60).chain(['…']).collect()
        } else {
            words
        }
    };
    match name {
        "app_list" => "Listed open apps".to_owned(),
        "app_open" => format!("Opened {}", app.unwrap_or("an app")),
        "app_screenshot" => format!("Looked at {}", app.unwrap_or("an app")),
        "app_click" => format!("{}{in_app}", click()),
        "app_scroll" => format!("Scrolled {}{in_app}", s("direction")),
        "app_type" => format!("Typed{in_app}: {}", typed()),
        "app_key" => format!("Pressed {}{in_app}", s("keys")),
        "screen_screenshot" => "Looked at the screen".to_owned(),
        "screen_click" => format!("{}{at}", click()),
        "screen_scroll" => format!("Scrolled {}{at}", s("direction")),
        "screen_type" => format!("Typed: {}", typed()),
        "screen_key" => format!("Pressed {}", s("keys")),
        _ => name.to_owned(),
    }
}

/// Each run of blanks as one space, those at the ends too.
fn one_line_kept(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c.is_whitespace() {
            true if out.ends_with(' ') => {}
            true => out.push(' '),
            false => out.push(c),
        }
    }
    out
}

/// `describeBrowserCall` in `web/src/lib/browser/tools.ts`: the user's own browser.
fn users_browser(name: &str, args: &Extra) -> String {
    let s = |k: &str| words_of(args, k);
    let host = |u: String| {
        let rest = u.split_once("://").map(|(_, r)| r);
        let host = rest.and_then(|r| r.split(['/', '?', '#']).next()).filter(|h| !h.is_empty());
        host.map(str::to_owned).unwrap_or(u)
    };
    match name {
        "user_browser_tabs" => match s("action").as_str() {
            "open" => format!("Opened {}", host(s("url"))),
            "close" => "Closed a tab".to_owned(),
            "focus" => "Showed a tab".to_owned(),
            _ => "Looked at the tabs".to_owned(),
        },
        "user_browser_navigate" if given(args, "url") => format!("Went to {}", host(s("url"))),
        "user_browser_navigate" => format!("Went {}", or(s("action"), "back")),
        "user_browser_snapshot" => "Read the page".to_owned(),
        "user_browser_find" => format!("Found “{}”", s("query")),
        "user_browser_read" => "Read the page's text".to_owned(),
        "user_browser_screenshot" => "Took a screenshot".to_owned(),
        "user_browser_click" if given(args, "ref") => format!("Clicked {}", s("ref")),
        "user_browser_click" => format!("Clicked {}, {}", s("x"), s("y")),
        "user_browser_type" => format!("Typed into {}", s("ref")),
        "user_browser_select" => format!("Chose “{}”", s("value")),
        "user_browser_press" => format!("Pressed {}", s("keys")),
        "user_browser_scroll" => "Scrolled".to_owned(),
        "user_browser_hover" => format!("Pointed at {}", s("ref")),
        "user_browser_wait" if given(args, "text") => format!("Waited for “{}”", s("text")),
        "user_browser_wait" => "Waited".to_owned(),
        "user_browser_eval" => "Ran a script in the page".to_owned(),
        "user_browser_console" => "Read the console".to_owned(),
        "user_browser_network" => "Read the network log".to_owned(),
        _ => name.to_owned(),
    }
}

/// What "always" would cover for a command, as the host works it out (`commandRule` in tools.ts): the program and its first
/// argument. None for commands that chain or redirect: those are asked about every time.
pub fn command_rule(command: &str) -> Option<String> {
    let c = command.trim();
    if c.is_empty() || c.contains([';', '&', '|', '`', '$', '<', '>', '(', ')', '{', '}', '\n']) {
        return None;
    }
    let mut words = c.split_whitespace();
    let program = words.next()?;
    Some(match words.next() {
        Some(first) if !first.starts_with('-') => format!("{program} {first}"),
        _ => program.to_owned(),
    })
}

/// The folded line: "Ran 4 commands, read 3 files, searched twice", or a lone call's own.
pub fn summary(w: &Words, tools: &[&ToolItem]) -> String {
    if let [only] = tools {
        return describe(w, &only.name, &only.args);
    }
    let n = |names: &[&str]| tools.iter().filter(|t| names.contains(&t.name.as_str())).count();
    let listed = |t: &&ToolItem| t.args.get("files").and_then(Value::as_array).map_or(0, Vec::len);
    let in_lists: usize = tools.iter().filter(|t| t.name == "read_files").map(listed).sum();
    let parts = [
        (n(&["run_command"]), "ran", "command", "commands"),
        (
            n(&["read_file", "read_computer_file", "outline"]) + in_lists,
            "read",
            "file",
            "files",
        ),
        (n(&["grep", "glob", "search_sessions"]), "searched", "time", "times"),
        (n(&["list_dir", "list_computer_dir"]), "listed", "folder", "folders"),
        (n(&["web_search"]), "searched the web", "time", "times"),
        (n(&["fetch_url"]), "read", "page", "pages"),
        (
            n(&["git_status", "git_diff", "git_log", "git_blame"]),
            "checked git",
            "time",
            "times",
        ),
        (n(&["read_output", "read_background", "read_terminal"]), "read", "output", "outputs"),
        (n(&["skill"]), "loaded", "skill", "skills"),
        (n(&["update_todos"]), "updated the task list", "time", "times"),
    ];
    let said = parts.into_iter().filter(|p| p.0 > 0).map(|(k, verb, one, many)| match (k, one) {
        (1, "time") => format!("{verb} once"),
        (2, "time") => format!("{verb} twice"),
        (1, _) => format!("{verb} 1 {one}"),
        _ => format!("{verb} {k} {many}"),
    });
    let line = said.collect::<Vec<_>>().join(", ");
    let mut letters = line.chars();
    letters
        .next()
        .map_or_else(String::new, |c| c.to_uppercase().chain(letters).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    /// What the web app's code said about the same calls (`web/src/lib/agent/app-fixtures.test.ts`).
    #[test]
    fn calls_read_as_in_the_web_app() {
        #[derive(Deserialize)]
        struct Case {
            calls: Vec<ToolItem>,
            each: Vec<String>,
            dialogs: Vec<bool>,
            summary: String,
            rule: Option<String>,
        }
        let w = Words::new("en");
        let cases: Vec<Case> = serde_json::from_str(include_str!("../../../fixtures/calls.json")).unwrap();
        assert!(cases.len() > 5);
        for case in cases {
            let each: Vec<_> = case.calls.iter().map(|t| describe(&w, &t.name, &t.args)).collect();
            pretty_assertions::assert_eq!(each, case.each);
            let dialogs: Vec<_> = case.calls.iter().map(|t| asks_in_a_dialog(&t.name)).collect();
            assert_eq!(dialogs, case.dialogs, "{each:?}");
            let all: Vec<_> = case.calls.iter().collect();
            pretty_assertions::assert_eq!(summary(&w, &all), case.summary);
            let command = all[0].args.get("command").and_then(Value::as_str);
            assert_eq!(command.and_then(command_rule), case.rule);
        }
    }
}
