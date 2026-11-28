//! The service itself, started as the app starts it: the hello, a real shell's output and prompt marks, a second
//! client attaching to the same terminal (what the app does after a restart), resize, close, and quitting for a newer
//! build.

use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Arc;
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::time::{Duration, Instant};

use interprocess::local_socket::{Stream, prelude::*};
use serde_json::{Value, json};

struct Svc {
    child: Child,
    dir: PathBuf,
}

impl Drop for Svc {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn start() -> (Svc, Value) {
    // Tests run in parallel in one process, and macOS's clock ticks in microseconds: a counter keeps two that start
    // together out of each other's folder (they would remove each other's socket).
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let tag = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("ngtr-t-{}-{tag}", std::process::id()));
    let child = Command::new(env!("CARGO_BIN_EXE_ngtr-terminal"))
        .args(["serve", "--dir"])
        .arg(&dir)
        .args(["--build", "build-1"])
        .spawn()
        .unwrap();
    let svc = Svc { child, dir };
    let file = svc.dir.join("service.json");
    let until = Instant::now() + Duration::from_secs(10);
    while !file.exists() {
        assert!(Instant::now() < until, "the service didn't start");
        std::thread::sleep(Duration::from_millis(20));
    }
    let info: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
    (svc, info)
}

/// How long any one reply or event may take before the test fails (instead of hanging on a read).
const WAIT: Duration = Duration::from_secs(20);

struct Conn {
    stream: Arc<Stream>,
    /// Lines from the service, read on a thread of their own so a missing reply times out.
    lines: Receiver<Option<Value>>,
    seq: u64,
    /// Everything the terminal printed so far, for the failure message.
    seen: String,
}

/// `&Stream` reads and writes; this owns a share of it so the reader can live beside the writer.
struct StreamRef(Arc<Stream>);
impl std::io::Read for StreamRef {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        (&*self.0).read(buf)
    }
}

fn connect(info: &Value, token: &str) -> Conn {
    let ep = info["endpoint"].as_str().unwrap();
    #[cfg(unix)]
    let name = {
        use interprocess::local_socket::GenericFilePath;
        ep.to_fs_name::<GenericFilePath>().unwrap()
    };
    #[cfg(windows)]
    let name = {
        use interprocess::local_socket::GenericNamespaced;
        ep.trim_start_matches(r"\\.\pipe\").to_ns_name::<GenericNamespaced>().unwrap()
    };
    let stream = Arc::new(Stream::connect(name).unwrap());
    let (tx, rx) = channel();
    let mut reader = BufReader::new(StreamRef(Arc::clone(&stream)));
    std::thread::spawn(move || {
        loop {
            let mut l = String::new();
            let v = match reader.read_line(&mut l) {
                Ok(0) | Err(_) => None,
                Ok(_) => Some(serde_json::from_str(&l).unwrap()),
            };
            let end = v.is_none();
            if tx.send(v).is_err() || end {
                break;
            }
        }
    });
    let mut c = Conn {
        lines: rx,
        stream,
        seq: 0,
        seen: String::new(),
    };
    c.send(&json!({ "hello": token }));
    c
}

impl Conn {
    fn send(&mut self, v: &Value) {
        let mut w: &Stream = &self.stream;
        w.write_all(format!("{v}\n").as_bytes()).unwrap();
    }
    fn next(&mut self) -> Option<Value> {
        match self.lines.recv_timeout(WAIT) {
            Ok(v) => {
                if let Some(d) = v.as_ref().and_then(|v| v["data"].as_str()) {
                    self.seen.push_str(d);
                }
                v
            }
            Err(RecvTimeoutError::Disconnected) => None,
            Err(RecvTimeoutError::Timeout) => panic!("nothing from the service for {WAIT:?}; the terminal printed: {:?}", self.seen),
        }
    }
    /// Sends a request and returns its reply; events that arrive meanwhile are kept in `events`.
    fn call(&mut self, mut req: Value, events: &mut Vec<Value>) -> Value {
        self.seq += 1;
        req["seq"] = json!(self.seq);
        self.send(&req);
        loop {
            let v = self.next().expect("the service hung up");
            if v["seq"] == json!(self.seq) {
                return v;
            }
            events.push(v);
        }
    }
    /// Reads events until `want` holds for the output so far and the latest state.
    fn wait_for(&mut self, events: &mut Vec<Value>, want: impl Fn(&str, &Value) -> bool) -> (String, Value) {
        let until = Instant::now() + WAIT;
        let mut text: String = events.iter().filter_map(|e| e["data"].as_str()).collect();
        let mut state = events.iter().rev().find_map(|e| e.get("state").cloned()).unwrap_or(Value::Null);
        while !want(&text, &state) {
            assert!(Instant::now() < until, "timed out; output so far: {text:?}");
            let e = self.next().expect("the service hung up");
            if let Some(d) = e["data"].as_str() {
                text.push_str(d);
            }
            if let Some(s) = e.get("state") {
                state = s.clone();
            }
        }
        events.clear();
        (text, state)
    }
}

fn shell() -> (Vec<String>, Vec<(String, String)>) {
    #[cfg(unix)]
    return (
        vec!["/bin/sh".into(), "-i".into()],
        vec![
            ("PATH".into(), "/usr/bin:/bin".into()),
            ("PS1".into(), "\x1b]133;D;0\x07$ ".into()),
            ("TERM".into(), "xterm-256color".into()),
        ],
    );
    #[cfg(windows)]
    return (
        vec!["cmd.exe".into(), "/Q".into(), "/K".into(), "prompt $E]133;D;0$E\\$G".into()],
        vec![
            ("SystemRoot".into(), std::env::var("SystemRoot").unwrap()),
            ("PATH".into(), std::env::var("PATH").unwrap()),
        ],
    );
}

#[test]
fn refuses_a_client_without_the_token() {
    let (_svc, info) = start();
    let mut c = connect(&info, "wrong");
    assert_eq!(c.next().unwrap()["error"], "not allowed");
    assert!(c.next().is_none());
}

#[test]
fn runs_a_shell_that_a_second_client_picks_up() {
    let (_svc, info) = start();
    let token = info["token"].as_str().unwrap().to_string();
    let mut a = connect(&info, &token);
    assert_eq!(a.next().unwrap()["ready"], true);
    let mut ev = Vec::new();
    let (argv, env) = shell();
    let env: serde_json::Map<String, Value> = env.into_iter().map(|(k, v)| (k, json!(v))).collect();
    let cwd = std::env::temp_dir().to_string_lossy().into_owned();
    let open = a.call(
        json!({ "op": "open", "id": "p1", "cwd": cwd, "argv": argv, "env": env, "cols": 80, "rows": 24, "network": false }),
        &mut ev,
    );
    assert_eq!(open["ok"], true, "{open}");
    assert_eq!(open["result"]["state"]["alive"], true);
    // The prompt mark says the shell is ready (not busy).
    a.wait_for(&mut ev, |_, s| s["busy"] == false);

    assert_eq!(
        a.call(json!({ "op": "input", "id": "p1", "data": "echo ngtr-$((40+2))\r" }), &mut ev)["ok"],
        true
    );
    #[cfg(windows)]
    assert_eq!(
        a.call(json!({ "op": "input", "id": "p1", "data": "echo ngtr-42\r" }), &mut ev)["ok"],
        true
    );
    let (out, state) = a.wait_for(&mut ev, |t, s| t.contains("ngtr-42") && s["busy"] == false);
    assert!(out.contains("ngtr-42"));
    assert_eq!(state["code"], 0);

    // The app restarted: a new client attaches and gets the screen and the output so far.
    let mut b = connect(&info, &token);
    b.next();
    let snap = b.call(json!({ "op": "attach", "id": "p1" }), &mut Vec::new());
    assert!(snap["result"]["history"].as_str().unwrap().contains("ngtr-42"));
    assert_eq!(snap["result"]["screen"]["cols"], 80);
    assert!(b.call(json!({ "op": "attach", "id": "nope" }), &mut Vec::new())["result"].is_null());

    assert_eq!(
        b.call(json!({ "op": "resize", "id": "p1", "cols": 100, "rows": 30 }), &mut Vec::new())["ok"],
        true
    );
    assert_eq!(
        b.call(json!({ "op": "attach", "id": "p1" }), &mut Vec::new())["result"]["screen"]["cols"],
        100
    );

    assert_eq!(b.call(json!({ "op": "close", "id": "p1" }), &mut Vec::new())["ok"], true);
    let gone = b.call(json!({ "op": "input", "id": "p1", "data": "x" }), &mut Vec::new());
    assert_eq!(gone["ok"], false);
    assert!(gone["error"].as_str().unwrap().contains("ended"));
    assert_eq!(b.call(json!({ "op": "list" }), &mut Vec::new())["result"], json!([]));
    let bad = b.call(json!({ "op": "format_disk" }), &mut Vec::new());
    assert_eq!(bad["ok"], false);
}

#[test]
fn quits_for_a_newer_build_only_once_no_terminal_runs() {
    let (mut svc, info) = start();
    assert_eq!(info["build"], "build-1");
    let token = info["token"].as_str().unwrap().to_string();
    let mut c = connect(&info, &token);
    c.next();
    let mut ev = Vec::new();
    let (argv, env) = shell();
    let env: serde_json::Map<String, Value> = env.into_iter().map(|(k, v)| (k, json!(v))).collect();
    let cwd = std::env::temp_dir().to_string_lossy().into_owned();
    let open = c.call(
        json!({ "op": "open", "id": "p1", "cwd": cwd, "argv": argv, "env": env, "cols": 80, "rows": 24, "network": false }),
        &mut ev,
    );
    assert_eq!(open["ok"], true, "{open}");

    // A shell is running: the service stays, and says why.
    let refused = c.call(json!({ "op": "quit" }), &mut ev);
    assert_eq!(refused["ok"], false);
    assert!(refused["error"].as_str().unwrap().contains("open terminals"));
    assert!(svc.child.try_wait().unwrap().is_none());

    // Once it's closed, quit ends the service: the connection closes, and the service file goes with it.
    assert_eq!(c.call(json!({ "op": "close", "id": "p1" }), &mut ev)["ok"], true);
    c.seq += 1;
    c.send(&json!({ "op": "quit", "seq": c.seq }));
    while c.next().is_some() {}
    let until = Instant::now() + WAIT;
    while svc.child.try_wait().unwrap().is_none() {
        assert!(Instant::now() < until, "the service didn't end");
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(!svc.dir.join("service.json").exists());
}
