//! The supervisor with a stand-in host: this test program again, started with `FAKE_HOST` set. What the test harness prints
//! around it is the noise a runtime may print too.

use std::io::{BufRead, Write};
use std::path::PathBuf;
use std::time::{Duration, Instant};

use ngtr_client::{Client, LinkError, State};
use ngtr_host::{AppHost, HostProcess, Own};
use serde_json::{Value, json};
use tokio::runtime::Handle;

/// How long a program that a host leaves behind keeps the host's output open.
const HELD: Duration = Duration::from_secs(20);

/// Not a test by itself: the stand-in host. It does nothing in a normal run.
#[test]
fn fake_host() {
    let Ok(part) = std::env::var("FAKE_HOST") else { return };
    if part == "left" {
        return std::thread::sleep(HELD);
    }
    let say = |v: Value| {
        // Its own line, whatever the harness had begun.
        println!("\n{v}");
        std::io::stdout().flush().unwrap();
    };
    let protocol = if part == "other-version" {
        "agent-protocol/v2"
    } else {
        "agent-protocol/v1"
    };
    if part == "crash" {
        for i in 0..100 {
            eprintln!("line {i}");
        }
        eprintln!("Error: Cannot find module 'x'");
        std::process::exit(7);
    }
    say(json!({"t": "hello", "protocol": protocol}));
    for line in std::io::stdin().lock().lines() {
        let ask: Value = serde_json::from_str(&line.unwrap()).unwrap();
        if ask["cmd"]["type"] == "session.stop" {
            if part == "leaves" {
                // It has this one's output and errors, as whatever a host starts could.
                let mut left = std::process::Command::new(std::env::current_exe().unwrap());
                left.args(["fake_host", "--exact", "--nocapture"]).env("FAKE_HOST", "left");
                #[expect(clippy::zombie_processes, reason = "this host ends before it, which is what is tried")]
                let _left = left.stdin(std::process::Stdio::null()).spawn().unwrap();
            }
            std::process::exit(3);
        }
        let seen = std::env::vars().map(|(k, _)| k).collect::<Vec<_>>().join(" ");
        let session = json!({"id": "a", "projectId": seen, "title": std::process::id().to_string(), "createdAt": 0, "updatedAt": 0, "items": [], "todos": [], "mode": "ask"});
        say(
            json!({"t": "reply", "id": ask["id"], "ok": true, "value": {"snapshot": {"loaded": true, "seq": ask["since"].as_u64().unwrap() + 1, "running": {}, "automations": [], "sessions": {"a": session}}}}),
        );
    }
    // Its stdin closed: it ends, unless it is one that hangs.
    if part == "deaf" {
        std::thread::sleep(Duration::from_secs(120));
    }
    if let Ok(file) = std::env::var("FAKE_BYE") {
        std::fs::write(file, "bye").unwrap();
    }
}

fn host(part: &str) -> HostProcess {
    let mut env = vec![("FAKE_HOST".into(), part.into())];
    // Windows programs don't start without it.
    env.extend(std::env::var_os("SystemRoot").map(|v| ("SystemRoot".into(), v)));
    HostProcess {
        options: Vec::new(),
        team: None,
        runtime: std::env::current_exe().unwrap(),
        script: None,
        args: ["fake_host", "--exact", "--nocapture"].map(Into::into).to_vec(),
        env,
        folder: std::env::temp_dir(),
    }
}

fn start(host: HostProcess) -> Client {
    let retry = ngtr_client::Retry {
        first: Duration::from_millis(20),
        longest: Duration::from_millis(50),
        ..HostProcess::retry()
    };
    Client::start(host, retry, &Handle::current())
}

async fn until(client: &Client, wanted: impl Fn(&State) -> bool) -> State {
    let mut states = client.watch_state();
    let state = tokio::time::timeout(Duration::from_secs(60), states.wait_for(|s| wanted(s))).await;
    state.expect("the state never came").unwrap().clone()
}

#[tokio::test]
async fn runs_the_host_starts_it_again_after_a_crash_and_lets_it_finish() {
    let bye = std::env::temp_dir().join(format!("ngtr-host-test-{}", std::process::id()));
    let mut process = host("works");
    process.env.push(("FAKE_BYE".into(), bye.clone().into()));
    let client = start(process);
    until(&client, State::is_live).await;
    let first = client.view().sessions["a"].clone();
    // Nothing of this program's own environment reaches it.
    assert!(
        first.project_id.contains("FAKE_HOST") && !first.project_id.contains("CARGO"),
        "{}",
        first.project_id
    );

    assert!(client.stop("a").await.is_err());
    until(&client, |s| matches!(s, State::Live { attempt: 1 })).await;
    // A new process: everything is asked for again.
    assert_ne!(client.view().sessions["a"].title, first.title);
    assert_eq!(client.view().seq, 1);

    client.close().await;
    assert_eq!(
        std::fs::read_to_string(&bye).unwrap(),
        "bye",
        "closing waits for the host to end by itself"
    );
    std::fs::remove_file(bye).unwrap();
}

#[tokio::test]
async fn a_host_that_is_gone_is_heard_of_at_once_though_a_program_it_left_keeps_its_output_open() {
    let client = start(host("leaves"));
    until(&client, State::is_live).await;
    let since = Instant::now();
    assert!(client.stop("a").await.is_err());
    until(&client, |s| matches!(s, State::Live { attempt: 1 })).await;
    let took = since.elapsed();
    assert!(took < HELD / 2, "{took:?}");
    client.close().await;
}

#[tokio::test]
async fn a_host_that_keeps_crashing_is_given_up_on_with_what_it_said() {
    let client = start(host("crash"));
    let State::Failed {
        error: LinkError::Exited { code, log },
    } = until(&client, |s| matches!(s, State::Failed { .. })).await
    else {
        panic!("{:?}", client.state());
    };
    assert_eq!(code, Some(7));
    assert!(
        log.contains("Cannot find module") && log.contains("line 99") && !log.contains("line 5\n"),
        "{log}"
    );
}

#[tokio::test]
async fn what_trying_again_cannot_fix_fails_at_once() {
    let gone = PathBuf::from("no/such/node");
    let client = start(HostProcess {
        runtime: gone.clone(),
        ..host("works")
    });
    assert_eq!(
        until(&client, |s| s.error().is_some()).await,
        State::Failed {
            error: LinkError::MissingRuntime(gone.clone())
        }
    );

    let client = start(HostProcess {
        script: Some(gone.clone()),
        ..host("works")
    });
    assert_eq!(
        until(&client, |s| s.error().is_some()).await,
        State::Failed {
            error: LinkError::MissingHost(gone)
        }
    );

    let client = start(host("other-version"));
    let error = LinkError::WrongProtocol {
        host: "agent-protocol/v2".to_owned(),
    };
    assert_eq!(until(&client, |s| s.error().is_some()).await, State::Failed { error });

    let client = start(HostProcess {
        folder: "no/such/folder".into(),
        ..host("works")
    });
    assert!(matches!(
        until(&client, |s| s.error().is_some()).await.error(),
        Some(LinkError::CantStart(_))
    ));
}

#[tokio::test]
async fn a_host_that_does_not_end_is_ended() {
    let client = start(host("deaf"));
    until(&client, State::is_live).await;
    let begin = Instant::now();
    client.close().await;
    assert!(begin.elapsed() < Duration::from_secs(20));
}

#[test]
fn the_apps_own_host_gets_the_environment_without_what_loads_code() {
    let app = AppHost {
        node: "/app/node".into(),
        script: "/app/host/app-host.js".into(),
        data: "/data".into(),
        logs: "/logs".into(),
        downloads: "/home/downloads".into(),
        resources: None,
        version: "1.2.3".to_owned(),
        languages: vec!["de-DE".to_owned(), "en".to_owned()],
        electron_data: None,
        count_feed: None,
        own: None,
    };
    let env = [
        "PATH",
        "HOME",
        "NODE_ENV",
        "NODE_OPTIONS",
        "node_path",
        "NODE_EXTRA_CA_CERTS",
        "NODE_TLS_REJECT_UNAUTHORIZED",
        "OPENSSL_CONF",
    ]
    .map(|k| (k.into(), "x".into()));
    let host = app.process(env);
    let kept: Vec<_> = host.env.iter().map(|(k, _)| k.to_str().unwrap()).collect();
    assert_eq!(kept, ["PATH", "HOME", "NODE_ENV"]);
    assert_eq!(host.options, ["--disable-sigusr1"]);
    assert_eq!(host.folder, PathBuf::from("/app/host"));
    let args: Vec<_> = host.args.iter().map(|a| a.to_str().unwrap()).collect();
    assert_eq!(
        args,
        [
            "--data",
            "/data",
            "--logs",
            "/logs",
            "--downloads",
            "/home/downloads",
            "--version",
            "1.2.3",
            "--languages",
            "de-DE,en"
        ]
    );
    assert_eq!(
        AppHost {
            resources: Some("/res".into()),
            electron_data: Some("/electron".into()),
            count_feed: Some("https://a.example/d".into()),
            ..app
        }
        .process([])
        .args[6..],
        [
            "--resources",
            "/res",
            "--version",
            "1.2.3",
            "--languages",
            "de-DE,en",
            "--electron-data",
            "/electron",
            "--count-feed",
            "https://a.example/d"
        ]
    );
}

#[test]
fn a_packaged_mac_apps_host_is_told_which_files_and_whose_node_are_its_own() {
    let app = AppHost {
        node: "/app/bin/node".into(),
        script: "/app/host/app-host.js".into(),
        data: "/data".into(),
        logs: "/logs".into(),
        downloads: "/downloads".into(),
        resources: Some("/app".into()),
        version: "1.2.3".to_owned(),
        languages: Vec::new(),
        electron_data: None,
        count_feed: None,
        own: Some(Own {
            list: "abc".to_owned(),
            team: Some("AAAAAAAAAA".to_owned()),
        }),
    };
    let host = app.process([]);
    assert_eq!(host.team.as_deref(), Some("AAAAAAAAAA"));
    assert!(host.args.ends_with(&["--node-team".into(), "AAAAAAAAAA".into()]));
    // The checker comes before the script, which is the first file to be checked.
    assert_eq!(host.options[..2], ["--disable-sigusr1", "--import"]);
    assert!(host.options[2].to_str().unwrap().starts_with("data:text/javascript;base64,"));
}
