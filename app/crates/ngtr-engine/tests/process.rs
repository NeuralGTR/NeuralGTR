//! The engine's process, with a stand-in for it: this program again. What starts it gives it no environment, which tells the two
//! apart. The real engine is tried in `app/browser/test`.

use std::io::{BufRead, Write, stdin, stdout};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, channel};
use std::time::{Duration, Instant};

use ngtr_engine::{Certificates, Engine, Heard};
use serde_json::{Value, json};

fn say(said: &Value) {
    let body = said.to_string();
    let mut out = stdout().lock();
    out.write_all(&[&b"s\0\0\0\0"[..], &(body.len() as u32).to_le_bytes(), body.as_bytes()].concat())
        .unwrap();
    out.flush().unwrap();
}

/// Does what the first line says its pages are.
fn played() {
    let mut lines = stdin().lock().lines().map(|l| serde_json::from_str::<Value>(&l.unwrap()).unwrap());
    let start = lines.next().unwrap();
    std::fs::write("left", "there").unwrap();
    match start["pages"].as_str().unwrap() {
        "repeats" => {
            let here = std::env::current_dir().unwrap();
            let mut names: Vec<_> = std::env::vars_os().map(|(name, _)| name.display().to_string()).collect();
            names.sort();
            say(&json!({ "start": start, "here": here, "environment": names }));
            lines.for_each(|order| say(&order));
        }
        "nonsense" => {
            stdout().write_all(b"Chromium says hello").unwrap();
            stdout().flush().unwrap();
            std::thread::sleep(Duration::from_secs(60));
        }
        "deaf" => {
            say(&json!({}));
            std::thread::sleep(Duration::from_secs(60));
        }
        // A crash in which another process still has the pipe. It isn't held, so no system ends it.
        #[cfg(unix)]
        "leaves" => {
            let mut one = std::process::Command::new("/bin/sleep").arg("60").spawn().unwrap();
            say(&json!({ "held": one.id() }));
            rustix::process::kill_process(rustix::process::getpid(), rustix::process::Signal::KILL).unwrap();
            one.wait().unwrap();
        }
        // Until it is killed, as when it and the app crash together.
        "stays" => {
            say(&json!({ "folder": start["folder"] }));
            // Ends when the app is gone, without a word to its folder.
            lines.for_each(drop);
        }
        #[cfg(unix)]
        "orphan" => {
            say(&json!({ "parent": std::os::unix::process::parent_id(), "engine": std::process::id() }));
            lines.for_each(drop);
        }
        // It has a process that is held, and hears no more.
        #[cfg(unix)]
        "stuck" => {
            use rustix::process::{Pid, Signal, getpid, kill_process};
            let mut one = std::process::Command::new("/bin/sleep").arg("60").spawn().unwrap();
            kill_process(Pid::from_child(&one), Signal::STOP).unwrap();
            say(&json!({ "held": one.id(), "engine": getpid().as_raw_nonzero().get(), "folder": start["folder"] }));
            one.wait().unwrap();
        }
        #[cfg(unix)]
        "holds" => {
            use rustix::process::{Pid, Signal, kill_process};
            let mut one = std::process::Command::new("/bin/sleep").arg("60").spawn().unwrap();
            kill_process(Pid::from_child(&one), Signal::STOP).unwrap();
            say(&json!({ "held": one.id() }));
            // As in a crash.
            kill_process(rustix::process::getpid(), Signal::KILL).unwrap();
            one.wait().unwrap();
        }
        _ => {}
    }
}

/// What was said, and none for the end.
type All = Receiver<Option<Value>>;

/// `starter`: where it lies, beside a stand-in for the engine.
fn start(starter: Option<&Path>, pages: &str) -> (Engine, All) {
    let (heard, all) = channel();
    let heard = move |h: Heard| {
        let said = match h {
            Heard::Said(0, said) => Some(said),
            Heard::Ended { unloaded: false } => None,
            other => panic!("{other:?}"),
        };
        heard.send(said).unwrap();
    };
    let (first, certificates) = (json!({ "pages": pages, "certificates": "given" }), Certificates::read().unwrap());
    let engine = match starter {
        #[cfg(unix)]
        Some(starter) => Engine::start_through(std::process::Command::new(starter), first, certificates, heard),
        _ => Engine::start(&std::env::current_exe().unwrap(), first, certificates, heard),
    };
    (engine.unwrap(), all)
}

fn next(all: &All) -> Option<Value> {
    all.recv_timeout(Duration::from_secs(20)).expect("nothing was heard for 20 seconds")
}

fn it_gets_its_orders_and_nothing_else_and_leaves_nothing(starter: Option<&Path>) {
    let (engine, all) = start(starter, "repeats");
    let first = next(&all).unwrap();
    let folder = PathBuf::from(first["start"]["folder"].as_str().unwrap());
    assert!(folder.is_absolute());
    assert_eq!(
        Path::new(first["here"].as_str().unwrap()).canonicalize().unwrap(),
        folder.canonicalize().unwrap()
    );
    // Only a yes or no: what this computer trusts is nobody's business.
    let certificates = &first["start"]["certificates"];
    let lists = certificates["trusted"].is_array() && certificates["distrusted"].is_array();
    assert!(lists, "they are the computer's, not the caller's");
    let names: Vec<&str> = first["environment"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    match std::env::consts::OS {
        "windows" => assert_eq!(names, ["SystemRoot", "TEMP", "TMP"]),
        "linux" => assert_eq!(names, ["CHROME_LOG_FILE", "HOME"]),
        // macOS may put one of its own there.
        _ => assert!(names.iter().all(|n| *n == "__CF_USER_TEXT_ENCODING"), "{names:?}"),
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            folder.metadata().unwrap().permissions().mode() & 0o777,
            0o700,
            "nobody else may look there"
        );
    }
    for n in 0..100 {
        engine.tell(&json!({ "n": n }));
    }
    for n in 0..100 {
        assert_eq!(next(&all), Some(json!({ "n": n })));
    }
    engine.close();
    assert_eq!(next(&all), None);
    assert!(!folder.exists());
    // Too late, and no harm.
    engine.tell(&json!({}));
    engine.close();
    assert!(all.recv().is_err());
}

fn one_that_ends_is_said_to_have_ended(starter: Option<&Path>) {
    let (_engine, all) = start(starter, "nothing");
    assert_eq!(next(&all), None);
}

fn one_that_talks_nonsense_or_does_not_listen_is_ended(starter: Option<&Path>) {
    let since = Instant::now();
    let (_engine, all) = start(starter, "nonsense");
    assert_eq!(next(&all), None);
    let (engine, all) = start(starter, "deaf");
    assert_eq!(next(&all), Some(json!({})));
    let long = "x".repeat(1000);
    for _ in 0..11_000 {
        engine.tell(&json!(long));
    }
    assert_eq!(next(&all), None);
    assert!(since.elapsed() < Duration::from_secs(5), "it doesn't wait for them");
}

/// A process that is held can't see that the engine is gone, so it would stay until the computer is turned off.
#[cfg(unix)]
fn what_it_held_goes_with_it_in_a_crash(starter: Option<&Path>) {
    for how in ["holds", "leaves"] {
        let since = Instant::now();
        let (_engine, all) = start(starter, how);
        let held = next(&all).unwrap()["held"].as_i64().unwrap();
        println!("  {how}: it started one and crashed");
        assert_eq!(next(&all), None);
        println!("  {how}: the end was heard");
        goes(held, since + Duration::from_secs(5));
    }
}

#[cfg(unix)]
fn goes(process: i64, until: Instant) {
    use rustix::process::{Pid, test_kill_process};
    while test_kill_process(Pid::from_raw(process as i32).unwrap()).is_ok() {
        assert!(Instant::now() < until, "{process} is still there");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// The app is killed while its engine doesn't listen and holds a process. Only the starter is there then.
#[cfg(unix)]
fn the_starter_ends_it_all_when_the_app_is_gone(starter: Option<&Path>) {
    // Of its own, as every app that starts clears what others left in the usual one.
    let within = tempfile::tempdir().unwrap();
    let mut app = std::process::Command::new(std::env::current_exe().unwrap())
        .env("ENGINE_TEST_APP", "stuck")
        .env("ENGINE_TEST_STARTER", starter.unwrap())
        .env("TMPDIR", within.path())
        .stdout(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    let mut line = String::new();
    std::io::BufReader::new(app.stdout.take().unwrap()).read_line(&mut line).unwrap();
    let all: Value = serde_json::from_str(&line).unwrap();
    app.kill().unwrap();
    app.wait().unwrap();
    // It has six seconds to end by itself.
    let until = Instant::now() + Duration::from_secs(9);
    for name in ["held", "engine"] {
        goes(all[name].as_i64().unwrap(), until);
    }
    assert!(
        Path::new(all["folder"].as_str().unwrap()).is_dir(),
        "what is left is for the next start to clear"
    );
}

/// Nobody can end it then, so it is told by its input.
#[cfg(unix)]
fn an_engine_ends_without_its_starter(starter: Option<&Path>) {
    use rustix::process::{Pid, Signal, kill_process};
    let (_engine, all) = start(starter, "orphan");
    let said = next(&all).unwrap();
    let parent = Pid::from_raw(said["parent"].as_i64().unwrap() as i32).unwrap();
    kill_process(parent, Signal::KILL).unwrap();
    assert_eq!(next(&all), None);
    goes(said["engine"].as_i64().unwrap(), Instant::now() + Duration::from_secs(5));
}

/// The starter takes nothing from whoever starts it, and an engine that the system can't load is told apart.
#[cfg(unix)]
fn one_that_cannot_be_loaded_is_told_apart(starter: Option<&Path>) {
    use std::os::unix::fs::PermissionsExt;
    let starter = starter.unwrap();
    let ran = std::process::Command::new(starter).arg("/bin/sh").status().unwrap();
    assert_eq!(ran.code(), Some(2));
    let folder = tempfile::tempdir().unwrap();
    let (engine, beside) = (folder.path().join("ngtr-browser"), folder.path().join("starter"));
    std::fs::copy(starter, &beside).unwrap();
    // As the loader ends it when a library is missing.
    std::fs::write(&engine, "#!/bin/sh\nexit 127\n").unwrap();
    std::fs::set_permissions(&engine, PermissionsExt::from_mode(0o755)).unwrap();
    for through in [false, true] {
        let (heard, all) = channel();
        let heard = move |h: Heard| heard.send(matches!(h, Heard::Ended { unloaded: true })).unwrap();
        let certificates = Certificates::read().unwrap();
        let _engine = if through {
            Engine::start_through(std::process::Command::new(&beside), json!({}), certificates, heard)
        } else {
            Engine::start(&engine, json!({}), certificates, heard)
        };
        assert_eq!(all.recv_timeout(Duration::from_secs(20)), Ok(true));
    }
}

/// This program once more is the app, which is killed with its engine while that has a file open.
fn what_a_crash_of_both_left_is_cleared_at_the_next_start(_: Option<&Path>) {
    let within = tempfile::tempdir().unwrap();
    let mut app = std::process::Command::new(std::env::current_exe().unwrap())
        .env("ENGINE_TEST_APP", "1")
        .envs(["TMPDIR", "TEMP", "TMP"].map(|name| (name, within.path())))
        .stdout(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    let mut line = String::new();
    std::io::BufReader::new(app.stdout.take().unwrap()).read_line(&mut line).unwrap();
    let folder = PathBuf::from(line.trim());
    assert!(folder.join("left").exists(), "{line}");
    ngtr_engine::clear_left(within.path());
    assert!(folder.exists(), "it was cleared while it is used");
    app.kill().unwrap();
    app.wait().unwrap();
    println!("  the app is gone");
    // The stand-in ends too, and leaves its folder. Until then it has that open, which on Windows keeps it.
    let since = Instant::now();
    while std::fs::read_dir(within.path()).unwrap().count() > 0 {
        assert!(since.elapsed() < Duration::from_secs(20), "{} is still there", folder.display());
        ngtr_engine::clear_left(within.path());
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn app() {
    let starter = std::env::var_os("ENGINE_TEST_STARTER").map(PathBuf::from);
    let (_engine, all) = start(starter.as_deref(), if starter.is_some() { "stuck" } else { "stays" });
    let said = next(&all).unwrap();
    match starter {
        Some(_) => println!("{said}"),
        None => println!("{}", said["folder"].as_str().unwrap()),
    }
    std::thread::sleep(Duration::from_secs(60));
}

fn one_that_is_not_there_is_an_error(_: Option<&Path>) {
    assert!(Engine::start(Path::new("/nothing/here"), json!({}), Certificates::read().unwrap(), |_| ()).is_err());
}

type Test = (&'static str, fn(Option<&Path>));

/// A copy of this program by the engine's name is always the engine that is played. With the user's environment it was started wrongly, and ends:
/// it must never run the tests, which would copy and start it again without end.
fn is_engine() -> bool {
    let bare = std::env::var_os("PATH").is_none();
    if std::env::current_exe()
        .unwrap()
        .file_stem()
        .is_some_and(|name| name == "ngtr-browser")
        && !bare
    {
        eprintln!("The engine got the whole environment.");
        std::process::exit(1);
    }
    bare
}

fn main() {
    if is_engine() {
        return played();
    }
    if std::env::var_os("ENGINE_TEST_APP").is_some() {
        return app();
    }
    let all: &[Test] = &[
        ("orders and folder", it_gets_its_orders_and_nothing_else_and_leaves_nothing),
        ("one that ends", one_that_ends_is_said_to_have_ended),
        ("nonsense and deaf", one_that_talks_nonsense_or_does_not_listen_is_ended),
        #[cfg(unix)]
        ("a crash", what_it_held_goes_with_it_in_a_crash),
        ("a crash of both", what_a_crash_of_both_left_is_cleared_at_the_next_start),
        ("not there", one_that_is_not_there_is_an_error),
    ];
    for (name, test) in all {
        println!("{name}");
        test(None);
    }
    #[cfg(unix)]
    {
        let folder = tempfile::tempdir().unwrap();
        let starter = folder.path().join("ngtr-engine-starter");
        std::fs::copy(env!("CARGO_BIN_EXE_ngtr-engine-starter"), &starter).unwrap();
        std::fs::copy(std::env::current_exe().unwrap(), folder.path().join("ngtr-browser")).unwrap();
        let only: &[Test] = &[
            ("the app is gone", the_starter_ends_it_all_when_the_app_is_gone),
            ("the starter is gone", an_engine_ends_without_its_starter),
            ("not loaded", one_that_cannot_be_loaded_is_told_apart),
        ];
        for (name, test) in all[..4].iter().chain(only) {
            println!("by the starter: {name}");
            test(Some(&starter));
        }
    }
    println!("The engine's process: all tests passed");
}
