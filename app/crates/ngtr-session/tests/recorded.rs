//! What the window shows, against what the TypeScript code gave for the same sessions
//! (`web/src/lib/agent/app-fixtures.test.ts`).

use std::sync::Arc;

use ngtr_protocol::{HostView, Item, Run, Session};
use ngtr_session::{
    Activity, Row, SubagentNode, TextChange, activity, files_by_turn, first_change, folders, quiet_run, session_list, subagents,
    text_change, transcript, working,
};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

fn read<T: DeserializeOwned>(fixture: &str) -> Vec<T> {
    serde_json::from_str(fixture).unwrap()
}

#[test]
fn a_transcript_folds_into_the_same_rows() {
    #[derive(Deserialize)]
    struct Case {
        items: Vec<Arc<Item>>,
        rows: Vec<Value>,
    }
    for case in read::<Case>(include_str!("../../../fixtures/transcripts.json")) {
        let rows: Vec<Value> = transcript(&case.items)
            .iter()
            .map(|row| match row {
                Row::Item { index, .. } => json!({"item": index}),
                Row::Quiet { calls } => {
                    let working = quiet_run(calls);
                    let ids: Vec<&str> = calls.iter().map(|c| c.id()).collect();
                    json!({"quiet": row.id(), "calls": ids, "failed": working.failed, "running": working.running.is_some()})
                }
            })
            .collect();
        pretty_assertions::assert_eq!(rows, case.rows, "{:?}", case.items);
    }
}

#[test]
fn turns_changed_these_files() {
    #[derive(Deserialize)]
    struct Case {
        items: Vec<Arc<Item>>,
        turns: Vec<Value>,
    }
    for case in read::<Case>(include_str!("../../../fixtures/turn-files.json")) {
        let turns: Vec<Value> = files_by_turn(&case.items)
            .into_iter()
            .map(|(end, files)| {
                let files: Vec<_> = files.iter().map(|f| json!({"path": f.path, "created": f.created})).collect();
                json!({"end": end, "files": files})
            })
            .collect();
        pretty_assertions::assert_eq!(turns, case.turns, "{:?}", case.items);
    }
}

#[test]
fn folders_are_told_from_files() {
    #[derive(Deserialize)]
    struct Case {
        paths: Vec<String>,
        folders: Vec<String>,
    }
    for case in read::<Case>(include_str!("../../../fixtures/folders.json")) {
        let mut found: Vec<_> = folders(&case.paths).into_iter().collect();
        found.sort_unstable();
        assert_eq!(found, case.folders);
    }
}

/// The app's English words, for the few tools the recorded sessions use.
fn words(a: &Activity) -> String {
    let arg = |args: &ngtr_protocol::Extra, name: &str| args[name].as_str().unwrap().to_owned();
    match a {
        Activity::NotStarted => "Not started".to_owned(),
        Activity::WaitingForOk => "Waiting for your OK".to_owned(),
        Activity::Asked => "Asked you a question".to_owned(),
        Activity::PlanReady => "Plan ready for review".to_owned(),
        Activity::Failed(error) => format!("Stopped: {error}"),
        Activity::Paused { open, total } => format!("Paused, {open} of {total} steps left"),
        Activity::Done => "Done".to_owned(),
        Activity::Compacting => "Summarizing earlier work".to_owned(),
        Activity::Tool { name, args, subagent } => {
            let doing = match name.as_str() {
                "run_command" => format!("Running {}", arg(args, "command")),
                "read_file" => format!("Reading {}", arg(args, "path")),
                other => panic!("{other}"),
            };
            if *subagent { format!("Subagent: {doing}") } else { doing }
        }
        Activity::Drafting { path: Some(path), .. } => format!("Writing {path}"),
        Activity::Drafting { tool, path: None } => {
            assert_eq!(tool, "git_commit");
            "Committing".to_owned()
        }
        Activity::Replying => "Writing a reply".to_owned(),
        Activity::Step(step) => step.clone(),
        Activity::Thinking => "Thinking".to_owned(),
    }
}

#[test]
fn a_session_is_doing_the_same_thing() {
    #[derive(Deserialize)]
    struct Case {
        session: Session,
        run: Option<Run>,
        text: String,
        tone: String,
    }
    for case in read::<Case>(include_str!("../../../fixtures/activity.json")) {
        let doing = activity(&case.session, case.run.as_ref());
        assert_eq!(words(&doing), case.text);
        assert_eq!(doing.needs_user(), case.tone == "waiting", "{doing:?}");
    }
}

#[test]
fn sessions_are_listed_in_the_same_order() {
    #[derive(Deserialize)]
    struct Case {
        sessions: Vec<Arc<Session>>,
        project: String,
        open: Vec<String>,
        archived: Vec<String>,
    }
    for case in read::<Case>(include_str!("../../../fixtures/lists.json")) {
        let view = HostView {
            sessions: case.sessions.iter().map(|s| (s.id.clone(), s.clone())).collect(),
            ..HostView::default()
        };
        for (archived, wanted) in [(false, &case.open), (true, &case.archived)] {
            let listed = session_list(&view, Some(&case.project), archived);
            assert_eq!(&listed.iter().map(|l| l.session.id.to_string()).collect::<Vec<_>>(), wanted);
            for l in listed {
                assert_eq!(l.helper, l.session.lead.as_deref() == Some("a"), "{}", l.session.id);
            }
        }
        assert_eq!(session_list(&view, None, false).len(), case.open.len() + 1, "every project's");
    }
}

#[test]
fn finds_where_a_transcript_and_a_text_went_on() {
    let item =
        |id: &str| -> Arc<Item> { Arc::new(serde_json::from_value(json!({"kind": "user", "id": id, "text": "", "at": 0})).unwrap()) };
    let before = vec![item("a"), item("b")];
    let mut after = before.clone();
    after.push(item("c"));
    assert_eq!(first_change(&before, &after), 2);
    after[1] = item("b");
    assert_eq!(first_change(&before, &after), 1);
    assert_eq!(first_change(&before, &before[..1]), 1);

    assert_eq!(text_change("Hé", "Hé"), TextChange::Same);
    assert_eq!(text_change("Hé", "Héllo"), TextChange::Added("llo"));
    assert_eq!(text_change("Héllo", "Hé"), TextChange::Replaced);
}

#[test]
fn a_sessions_figures_are_the_web_apps() {
    #[derive(Deserialize)]
    struct Case {
        items: Vec<Arc<Item>>,
        stats: Value,
        parts: Value,
    }
    for case in read::<Case>(include_str!("../../../fixtures/stats.json")) {
        let s = ngtr_session::stats(&case.items);
        let ours = json!({
            "turns": s.turns, "toolCalls": s.tool_calls, "reads": s.reads, "edits": s.edits, "filesChanged": s.files_changed,
            "commands": s.commands, "failedCommands": s.failed_commands, "subagents": s.subagents, "errors": s.errors,
            "startedAt": s.started_at, "subagentTokens": s.subagent_tokens, "tokens": s.tokens(),
            "usage": { "input": s.input, "output": s.output, "cached": s.cached },
        });
        pretty_assertions::assert_eq!(ours, case.stats);
        let parts: Vec<Value> = s
            .parts
            .iter()
            .map(|(part, tokens)| json!({ "part": part, "tokens": tokens }))
            .collect();
        pretty_assertions::assert_eq!(Value::from(parts), case.parts);
    }
}

#[test]
fn the_tree_of_subagents_is_the_same() {
    #[derive(Deserialize)]
    struct Case {
        items: Vec<Arc<Item>>,
        nodes: Value,
        working: usize,
    }
    fn ours(nodes: &[SubagentNode]) -> Value {
        let one = |n: &SubagentNode| {
            json!({
                "id": n.id, "title": n.title, "agent": n.agent, "state": n.state.name(), "background": n.background,
                "doing": n.doing.is_some(), "steps": n.steps, "tokens": n.tokens, "children": ours(&n.children),
            })
        };
        nodes.iter().map(one).collect()
    }
    /// The words for what one does are the window's.
    fn without_words(nodes: &mut Value) {
        for n in nodes.as_array_mut().unwrap() {
            n["doing"] = json!(!n["doing"].is_null());
            without_words(&mut n["children"]);
        }
    }
    let mut most = 0;
    for mut case in read::<Case>(include_str!("../../../fixtures/subagents.json")) {
        let nodes = subagents(&case.items);
        without_words(&mut case.nodes);
        pretty_assertions::assert_eq!(ours(&nodes), case.nodes);
        assert_eq!(working(&nodes), case.working);
        most = most.max(case.working);
    }
    assert_eq!(most, 4, "every level is counted");
}
