//! A session on a cloud computer: the choice, its notice and the line above the message box
//! (docs/product/cloud-coding.md#sessions-on-the-cloud-computer).

use std::sync::Arc;

use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{CloudAsk, Msg, Out, Tag};
use ngtr_protocol::HostCommand;
use serde_json::{Value, json};

const REPO: &str = "https://github.com/owner/project";
const COMMIT: &str = "0123456789abcdef0123456789abcdef01234567";

fn view(cloud: bool) -> Value {
    let mut view = sample::view();
    if cloud {
        view["sessions"]["s4"]["cloud"] = json!({ "repo": REPO, "commit": COMMIT });
    }
    view
}

/// The new session of the sample, which has no message yet.
fn fresh(cloud: bool) -> (Session, Stage) {
    let (desk, stage) = sample::desk("en", view(cloud));
    let mut s = everglass::test(desk);
    s.wait(0.1);
    s.settle();
    stage.take();
    s.click("list-item \"New session\"").unwrap();
    s.settle();
    (s, stage)
}

fn asks(stage: &Stage) -> Vec<(CloudAsk, &'static str, Value)> {
    let of = |o| match o {
        Out::Call(Tag::Cloud(ask), channel, arg) => Some((ask, channel, arg.unwrap_or_default())),
        _ => None,
    };
    stage.take().into_iter().filter_map(of).collect()
}

fn reply(s: &mut Session, stage: &Stage, ask: CloudAsk, answer: Result<Value, String>) {
    stage.say(Msg::Reply(Tag::Cloud(ask), answer));
    s.settle();
}

fn offered() -> Value {
    json!({ "offered": true, "provider": "Example Cloud", "relay": true, "minutes": 30, "sessions": {}, "open": [] })
}

/// The notice, as it opens.
fn notice(s: &mut Session, stage: &Stage) -> u64 {
    s.click("#runs-where").unwrap();
    s.click("list-box-option \"Cloud\"").unwrap();
    s.settle();
    let asked = asks(stage);
    let [
        (CloudAsk::Status, "code:cloud-status", _),
        (CloudAsk::Source(n), "code:cloud-source", source),
    ] = &asked[..]
    else {
        panic!("{asked:?}");
    };
    assert_eq!(source, &json!({ "project": "p2" }));
    *n
}

fn told(s: &mut Session, stage: &Stage, state: Value) {
    let data = json!({ "session": "s4", "state": state });
    stage.say(Msg::Notice("code:cloud-changed".into(), data));
    s.settle();
}

fn fits(s: &mut Session, what: &str) {
    for size in ["size 1200x800", "size 375x812, dark", "size 375x700, text 1.5"] {
        s.set(size).unwrap();
        s.settle();
        let found = s.audit_everywhere();
        assert!(found.is_empty(), "{what}, {size}: {found:#?}");
    }
    s.set("size 1200x800, no dark, text 1").unwrap();
    s.settle();
}

#[test]
fn a_new_session_goes_to_the_cloud_after_the_notice() {
    let (mut s, stage) = fresh(false);
    let n = notice(&mut s, &stage);
    assert!(s.look().contains("Reading the project's repository"));
    reply(&mut s, &stage, CloudAsk::Status, Ok(offered()));
    let source = json!({ "repo": REPO, "commit": COMMIT, "pushed": false });
    reply(&mut s, &stage, CloudAsk::Source(n), Ok(source));
    let look = s.look();
    assert!(look.contains("Example Cloud gets a copy"), "{look}");
    assert!(look.contains("isn't on any branch"), "{look}");
    fits(&mut s, "the notice");
    // Nothing was asked for by looking at it.
    assert!(asks(&stage).is_empty());
    s.click("#cloud-start").unwrap();
    s.settle();
    let asked = asks(&stage);
    let [(CloudAsk::Start(m), "code:cloud-start", arg)] = &asked[..] else {
        panic!("{asked:?}");
    };
    assert_eq!((m, arg), (&n, &json!({ "session": "s4", "repo": REPO, "commit": COMMIT })));
    // While it starts, neither a second press nor Escape does anything.
    let _ = s.click("#cloud-start");
    s.key("Escape").unwrap();
    s.settle();
    assert!(asks(&stage).is_empty());
    assert!(s.find("#cloud-dialog").is_ok());
    // The session is a cloud one only once the host took it.
    reply(&mut s, &stage, CloudAsk::Start(n), Ok(json!({ "status": "starting" })));
    assert!(s.find("#cloud-dialog").is_err());
    let sent = stage.take();
    let [Out::Command(HostCommand::Cloud { id, cloud })] = &sent[..] else {
        panic!("{sent:?}");
    };
    assert_eq!((&**id, &*cloud.repo, &*cloud.commit), ("s4", REPO, COMMIT));
}

#[test]
fn only_an_https_address_and_a_whole_commit_can_start() {
    let (mut s, stage) = fresh(false);
    let n = notice(&mut s, &stage);
    reply(&mut s, &stage, CloudAsk::Status, Ok(offered()));
    reply(&mut s, &stage, CloudAsk::Source(n), Err("no remote".into()));
    for (repo, commit, fine) in [
        ("", "", false),
        ("git@github.com:owner/project", COMMIT, false),
        ("http://github.com/owner/project", COMMIT, false),
        (REPO, &COMMIT[..39], false),
        (REPO, &COMMIT.to_uppercase(), false),
        (REPO, COMMIT, true),
    ] {
        s.fill("#cloud-repo", repo).unwrap();
        s.fill("#cloud-commit", commit).unwrap();
        s.key("Enter").unwrap();
        s.settle();
        assert_eq!(asks(&stage).len(), usize::from(fine), "{repo} {commit}");
    }
    // One that didn't start says why, and can be tried again.
    reply(&mut s, &stage, CloudAsk::Start(n), Err("Only one runs at a time.".into()));
    assert!(s.look().contains("Only one runs at a time."));
    assert!(stage.take().iter().all(|o| !matches!(o, Out::Command(_))));
    s.click("#cloud-cancel").unwrap();
    s.settle();
    // An answer that comes after the notice was closed changes nothing.
    reply(&mut s, &stage, CloudAsk::Start(n), Ok(Value::Null));
    assert!(stage.take().iter().all(|o| !matches!(o, Out::Command(_))));
}

#[test]
fn where_it_cant_be_used_the_notice_says_why() {
    for (status, says) in [
        (Ok(json!({ "offered": false, "reason": "off" })), "isn't switched on"),
        (
            Ok(json!({ "offered": false, "reason": "signedOut" })),
            "Sign in to your NeuralGTR account",
        ),
        (Err("gone".to_owned()), "aren't set up on your account's server"),
        (
            Ok(json!({ "offered": true, "provider": null, "relay": true })),
            "aren't set up on your account's server",
        ),
    ] {
        let (mut s, stage) = fresh(false);
        let n = notice(&mut s, &stage);
        reply(&mut s, &stage, CloudAsk::Status, status);
        reply(
            &mut s,
            &stage,
            CloudAsk::Source(n),
            Ok(json!({ "repo": REPO, "commit": COMMIT, "pushed": true })),
        );
        let look = s.look();
        assert!(look.contains(says), "{says}: {look}");
        assert!(s.find("#cloud-start").is_err());
    }
}

#[test]
fn a_cloud_session_says_how_its_computer_is() {
    let (mut s, stage) = fresh(true);
    // It is asked about once, when the session opens.
    s.click("list-item \"Search in notes\"").unwrap();
    s.settle();
    stage.take();
    s.click("list-item \"New session\"").unwrap();
    s.settle();
    reply(&mut s, &stage, CloudAsk::Status, Ok(offered()));
    let look = s.look();
    assert!(look.contains("Nothing runs on this computer instead."), "{look}");
    assert!(look.contains("github.com/owner/project at 0123456"), "{look}");
    let ends = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
        + 29 * 60_000
        + 30_000;
    let live = |link: &str| json!({ "status": "live", "attempt": 1, "run": { "id": "r1", "expiresAt": ends }, "link": link });
    for (state, says, stop, again) in [
        (json!({ "status": "starting" }), "Starting the cloud computer", false, false),
        (live("waiting"), "Waiting for the cloud computer to connect", true, false),
        (live("connected"), "At Example Cloud · 30 minutes left", true, false),
        (live("away"), "isn't answering", true, false),
        (
            json!({ "status": "stopping", "runId": "r1", "why": "stopped" }),
            "Stopping and deleting",
            false,
            false,
        ),
        (
            json!({ "status": "ended", "why": "failed", "runId": null, "cleaned": true, "error": "No room." }),
            "It couldn't start: No room.",
            false,
            true,
        ),
        (
            json!({ "status": "ended", "why": "stopped", "runId": "r1", "cleaned": false, "error": "Away." }),
            "couldn't be stopped from here (Away.)",
            true,
            true,
        ),
        (
            json!({ "status": "ended", "why": "stopped", "runId": "r1", "cleaned": false, "error": null }),
            "isn't confirmed yet",
            true,
            true,
        ),
        (
            json!({ "status": "ended", "why": "expired", "runId": "r1", "cleaned": true, "error": null }),
            "Its time ran out",
            false,
            true,
        ),
        (
            json!({ "status": "ended", "why": "refused", "runId": "r1", "cleaned": true, "error": null }),
            "wasn't the one this run started",
            false,
            true,
        ),
        (
            json!({ "status": "ended", "why": "stopped", "runId": "r1", "cleaned": true, "error": null }),
            "Stopped and deleted",
            false,
            true,
        ),
    ] {
        told(&mut s, &stage, state);
        let look = s.look();
        assert!(look.contains(says), "{says}: {look}");
        assert_eq!(
            (s.find("#cloud-stop").is_ok(), s.find("#cloud-again").is_ok()),
            (stop, again),
            "{says}"
        );
    }
    told(&mut s, &stage, live("connected"));
    fits(&mut s, "the line");
    stage.take();
    s.click("#cloud-stop").unwrap();
    s.settle();
    assert!(matches!(&asks(&stage)[..], [(CloudAsk::Stop, "code:cloud-stop", a)] if a == &json!({ "session": "s4" })));
}

#[test]
fn a_cloud_session_starts_again_on_the_same_copy() {
    let (mut s, stage) = fresh(true);
    reply(&mut s, &stage, CloudAsk::Status, Ok(offered()));
    stage.take();
    s.click("#cloud-again").unwrap();
    s.settle();
    // Its own copy: the project isn't asked for another.
    let asked = asks(&stage);
    assert!(matches!(&asked[..], [(CloudAsk::Status, _, _)]), "{asked:?}");
    s.click("#cloud-start").unwrap();
    s.settle();
    let asked = asks(&stage);
    let [(CloudAsk::Start(n), _, arg)] = &asked[..] else {
        panic!("{asked:?}");
    };
    assert_eq!(arg, &json!({ "session": "s4", "repo": REPO, "commit": COMMIT }));
    reply(&mut s, &stage, CloudAsk::Start(*n), Ok(Value::Null));
    assert!(stage.take().iter().all(|o| !matches!(o, Out::Command(_))));
    // It can't be brought back to this computer.
    assert!(s.find("#runs-where").is_err());
    s.click("#where-it-runs").unwrap();
    s.settle();
    s.find("dialog \"Runs in the cloud\"").unwrap();
    s.find("label \"Picked before a session's first message. Start a new session to change it.\"")
        .unwrap();
}

#[test]
fn a_started_session_stays_where_it_is() {
    let (mut s, stage) = fresh(false);
    assert!(s.find("#runs-where").is_ok());
    let mut view = view(false);
    view["sessions"]["s4"]["items"] = view["sessions"]["s1"]["items"].clone();
    stage.say(Msg::View(Arc::new(serde_json::from_value(view).unwrap())));
    s.settle();
    assert!(s.find("#runs-where").is_err());
    assert!(s.find("#where-it-runs").is_ok());
}
