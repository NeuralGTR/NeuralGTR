//! The service's state: one real terminal (a PTY, ConPTY on Windows) per project, each with a screen parser and the
//! tail of its output, and the clients that follow them. Clients speak JSON lines (docs/product/desktop.md#terminal):
//! a request carries `seq` and gets one reply with the same `seq`; output and state changes of the terminals a client
//! attached to arrive as events (`ev`).

use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::num::NonZeroU16;
use std::sync::mpsc::{SyncSender, TrySendError};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::marks::{Mark, Scanner};

/// How much output a terminal keeps for a client that attaches later (the panel shows the last 200 KB).
pub const HISTORY_BYTES: usize = 200_000;
const SCROLLBACK_ROWS: usize = 2000;
/// A client that falls this many events behind stops getting them (it reconnects and attaches again).
pub const CLIENT_QUEUE: usize = 4096;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Request {
    Open {
        id: String,
        cwd: String,
        argv: Vec<String>,
        env: HashMap<String, String>,
        cols: u16,
        rows: u16,
        network: bool,
    },
    Attach {
        id: String,
    },
    Input {
        id: String,
        data: String,
    },
    Interrupt {
        id: String,
    },
    Resize {
        id: String,
        cols: u16,
        rows: u16,
    },
    Clear {
        id: String,
    },
    Close {
        id: String,
    },
    List,
    /// Ends the service unless a terminal is still running (a newer app build replacing an older service).
    Quit,
}

#[derive(Deserialize)]
pub struct Line {
    pub seq: u64,
    #[serde(flatten)]
    pub req: Request,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Screen {
    pub lines: Vec<String>,
    pub cursor: [u16; 2],
    pub cols: u16,
    pub rows: u16,
}

#[derive(Serialize, Clone, Debug)]
pub struct State {
    pub busy: bool,
    pub alive: bool,
    pub cwd: String,
    pub code: Option<i32>,
    pub network: bool,
    /// A full-screen program (vim, top, less) is showing: `screen` is what to draw.
    pub alt: bool,
}

/// The tail of a terminal's output, at most `cap` bytes.
pub struct History {
    buf: VecDeque<u8>,
    cap: usize,
}

impl History {
    pub fn new(cap: usize) -> Self {
        History { buf: VecDeque::new(), cap }
    }
    pub fn push(&mut self, data: &[u8]) {
        self.buf.extend(data);
        let over = self.buf.len().saturating_sub(self.cap);
        self.buf.drain(..over);
    }
    pub fn clear(&mut self) {
        self.buf.clear();
    }
    /// As text, starting at a whole character (the cut may have split one).
    pub fn text(&self) -> String {
        let bytes: Vec<u8> = self.buf.iter().copied().collect();
        let start = bytes.iter().position(|b| (b & 0xc0) != 0x80).unwrap_or(bytes.len());
        String::from_utf8_lossy(&bytes[start..]).into_owned()
    }
}

struct Term {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    parser: vt100::Parser,
    history: History,
    marks: Scanner,
    /// The last bytes of output, so a cursor-position query split across reads is still seen.
    tail: Vec<u8>,
    state: State,
}

impl Term {
    fn screen(&self) -> Screen {
        let s = self.parser.screen();
        let (rows, cols) = s.size();
        let (r, c) = s.cursor_position();
        Screen {
            lines: s.rows(0, cols.get()).collect(),
            cursor: [r, c],
            cols: cols.get(),
            rows: rows.get(),
        }
    }
}

pub struct Client {
    pub tx: SyncSender<String>,
    /// Terminals this client gets events for.
    pub follows: Vec<String>,
}

#[derive(Default)]
pub struct Inner {
    terms: HashMap<String, Term>,
    clients: HashMap<u64, Client>,
    next_client: u64,
}

pub struct Service {
    pub inner: Mutex<Inner>,
    pub last_activity: Mutex<Instant>,
}

fn size(cols: u16, rows: u16) -> (u16, u16) {
    (cols.clamp(10, 500), rows.clamp(3, 300))
}

fn nz(n: u16) -> NonZeroU16 {
    NonZeroU16::new(n).unwrap_or(NonZeroU16::MIN)
}

impl Service {
    pub fn new() -> Arc<Self> {
        Arc::new(Service {
            inner: Mutex::new(Inner::default()),
            last_activity: Mutex::new(Instant::now()),
        })
    }

    pub fn add_client(&self, tx: SyncSender<String>) -> u64 {
        let mut g = self.inner.lock().unwrap();
        g.next_client += 1;
        let id = g.next_client;
        g.clients.insert(id, Client { tx, follows: Vec::new() });
        id
    }

    pub fn remove_client(&self, id: u64) {
        self.inner.lock().unwrap().clients.remove(&id);
        *self.last_activity.lock().unwrap() = Instant::now();
    }

    /// Whether the service has nothing to keep it running: no client and no live terminal.
    pub fn idle(&self) -> bool {
        let g = self.inner.lock().unwrap();
        g.clients.is_empty() && g.terms.values().all(|t| !t.state.alive)
    }

    /// Runs `exit`, which ends the process, unless a terminal is still running; returns only the refusal. The lock is
    /// held throughout, so no terminal opens in between.
    pub fn quit(&self, exit: impl FnOnce()) -> String {
        let g = self.inner.lock().unwrap();
        if g.terms.values().any(|t| t.state.alive) {
            return "The terminal service still has open terminals.".into();
        }
        exit();
        unreachable!("exit ends the process")
    }

    /// One request from client `client`: the reply's `result`, or an error message.
    pub fn handle(self: &Arc<Self>, client: u64, req: Request) -> Result<Value, String> {
        *self.last_activity.lock().unwrap() = Instant::now();
        match req {
            Request::Open {
                id,
                cwd,
                argv,
                env,
                cols,
                rows,
                network,
            } => {
                {
                    let mut g = self.inner.lock().unwrap();
                    if g.terms.get(&id).is_some_and(|t| t.state.alive) {
                        follow(&mut g, client, &id);
                        return Ok(snapshot(&g, &id));
                    }
                    g.terms.remove(&id);
                }
                let term = spawn(&argv, &cwd, &env, cols, rows, network)?;
                let mut g = self.inner.lock().unwrap();
                g.terms.insert(id.clone(), term.0);
                follow(&mut g, client, &id);
                let out = snapshot(&g, &id);
                drop(g);
                self.watch(id, term.1, term.2);
                Ok(out)
            }
            Request::Attach { id } => {
                let mut g = self.inner.lock().unwrap();
                if !g.terms.contains_key(&id) {
                    return Ok(Value::Null);
                }
                follow(&mut g, client, &id);
                Ok(snapshot(&g, &id))
            }
            Request::Input { id, data } => {
                let mut g = self.inner.lock().unwrap();
                let t = live(&mut g, &id)?;
                if !t.state.busy && !t.state.alt && data.contains(['\r', '\n']) {
                    t.state.busy = true;
                }
                t.writer
                    .write_all(data.as_bytes())
                    .and_then(|_| t.writer.flush())
                    .map_err(|e| format!("The terminal didn't take the input: {e}"))?;
                Ok(Value::Bool(true))
            }
            Request::Interrupt { id } => {
                let mut g = self.inner.lock().unwrap();
                let t = live(&mut g, &id)?;
                // Ctrl+C as the terminal sends it: the system turns it into an interrupt for the running program.
                t.writer
                    .write_all(b"\x03")
                    .and_then(|_| t.writer.flush())
                    .map_err(|e| e.to_string())?;
                Ok(Value::Bool(true))
            }
            Request::Resize { id, cols, rows } => {
                let mut g = self.inner.lock().unwrap();
                let t = live(&mut g, &id)?;
                let (cols, rows) = size(cols, rows);
                t.master
                    .resize(PtySize {
                        rows,
                        cols,
                        pixel_width: 0,
                        pixel_height: 0,
                    })
                    .map_err(|e| e.to_string())?;
                t.parser.screen_mut().set_size(nz(rows), nz(cols));
                Ok(Value::Bool(true))
            }
            Request::Clear { id } => {
                let mut g = self.inner.lock().unwrap();
                if let Some(t) = g.terms.get_mut(&id) {
                    t.history.clear();
                }
                Ok(Value::Bool(true))
            }
            Request::Close { id } => {
                let mut g = self.inner.lock().unwrap();
                if let Some(mut t) = g.terms.remove(&id) {
                    let _ = t.killer.kill();
                    t.state.alive = false;
                    t.state.busy = false;
                    let ev = json!({ "ev": "state", "id": id, "state": t.state }).to_string();
                    broadcast(&mut g, &id, &ev);
                }
                Ok(Value::Bool(true))
            }
            // The connection's loop answers it (`quit`), since it ends the process.
            Request::Quit => Err("quit is answered by the connection".into()),
            Request::List => {
                let g = self.inner.lock().unwrap();
                Ok(json!(
                    g.terms
                        .iter()
                        .map(|(id, t)| json!({ "id": id, "alive": t.state.alive }))
                        .collect::<Vec<_>>()
                ))
            }
        }
    }

    /// Reads a terminal's output until it ends, and waits for its shell to exit.
    fn watch(self: &Arc<Self>, id: String, mut reader: Box<dyn Read + Send>, mut child: Box<dyn portable_pty::Child + Send + Sync>) {
        let svc = Arc::clone(self);
        let rid = id.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 16384];
            loop {
                let n = match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => n,
                };
                svc.output(&rid, &buf[..n]);
            }
        });
        let svc = Arc::clone(self);
        std::thread::spawn(move || {
            let code = child.wait().ok().map(|s| s.exit_code() as i32);
            let mut g = svc.inner.lock().unwrap();
            let Some(t) = g.terms.get_mut(&id) else { return };
            t.state.alive = false;
            t.state.busy = false;
            t.state.alt = false;
            if code.is_some() {
                t.state.code = code;
            }
            t.history.push(b"\r\n[shell ended]\r\n");
            let ev = json!({ "ev": "output", "id": id, "data": "\r\n[shell ended]\r\n", "state": t.state }).to_string();
            broadcast(&mut g, &id, &ev);
            *svc.last_activity.lock().unwrap() = Instant::now();
        });
    }

    fn output(&self, id: &str, data: &[u8]) {
        let mut g = self.inner.lock().unwrap();
        let Some(t) = g.terms.get_mut(id) else { return };
        t.parser.process(data);
        t.history.push(data);
        // A program (and ConPTY itself, before it draws anything) asks where the cursor is and waits for the answer,
        // as a real terminal gives it.
        for _ in 0..cursor_queries(&mut t.tail, data) {
            let (r, c) = t.parser.screen().cursor_position();
            let _ = t
                .writer
                .write_all(format!("\x1b[{};{}R", r + 1, c + 1).as_bytes())
                .and_then(|_| t.writer.flush());
        }
        for m in t.marks.feed(data) {
            match m {
                Mark::Prompt(code) => {
                    t.state.busy = false;
                    t.state.code = Some(code);
                }
                Mark::Cwd(cwd) => t.state.cwd = cwd,
            }
        }
        t.state.alt = t.parser.screen().alternate_screen();
        let screen = t.state.alt.then(|| t.screen());
        let ev = json!({ "ev": "output", "id": id, "data": String::from_utf8_lossy(data), "state": t.state, "screen": screen }).to_string();
        broadcast(&mut g, id, &ev);
    }
}

const CURSOR_QUERY: &[u8] = b"\x1b[6n";

/// How many cursor-position queries (`ESC [ 6 n`) this output holds, counting one that began in the last read.
fn cursor_queries(tail: &mut Vec<u8>, data: &[u8]) -> usize {
    tail.extend_from_slice(data);
    let n = tail.windows(CURSOR_QUERY.len()).filter(|w| *w == CURSOR_QUERY).count();
    let keep = tail.len().min(CURSOR_QUERY.len() - 1);
    tail.drain(..tail.len() - keep);
    n
}

fn live<'a>(g: &'a mut Inner, id: &str) -> Result<&'a mut Term, String> {
    match g.terms.get_mut(id) {
        Some(t) if t.state.alive => Ok(t),
        _ => Err("The terminal has ended. Start a new one.".into()),
    }
}

fn follow(g: &mut Inner, client: u64, id: &str) {
    if let Some(c) = g.clients.get_mut(&client)
        && !c.follows.iter().any(|f| f == id)
    {
        c.follows.push(id.to_string());
    }
}

fn snapshot(g: &Inner, id: &str) -> Value {
    let t = &g.terms[id];
    json!({ "history": t.history.text(), "screen": t.screen(), "state": t.state })
}

/// Sends an event to every client following `id`; one too far behind stops following (it reconnects).
fn broadcast(g: &mut Inner, id: &str, ev: &str) {
    for c in g.clients.values_mut() {
        if !c.follows.iter().any(|f| f == id) {
            continue;
        }
        if let Err(TrySendError::Full(_) | TrySendError::Disconnected(_)) = c.tx.try_send(ev.to_string()) {
            c.follows.retain(|f| f != id);
        }
    }
}

type Spawned = (Term, Box<dyn Read + Send>, Box<dyn portable_pty::Child + Send + Sync>);

fn spawn(argv: &[String], cwd: &str, env: &HashMap<String, String>, cols: u16, rows: u16, network: bool) -> Result<Spawned, String> {
    let Some(program) = argv.first() else {
        return Err("No shell to start.".into());
    };
    let (cols, rows) = size(cols, rows);
    let pair = native_pty_system()
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("The terminal couldn't start: {e}"))?;
    let mut cmd = CommandBuilder::new(program);
    cmd.args(&argv[1..]);
    cmd.cwd(cwd);
    // Only the environment the app gives (its command environment: no app secrets).
    cmd.env_clear();
    for (k, v) in env {
        cmd.env(k, v);
    }
    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("The terminal couldn't start: {e}"))?;
    drop(pair.slave);
    let reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let term = Term {
        killer: child.clone_killer(),
        master: pair.master,
        writer,
        parser: vt100::Parser::new(nz(rows), nz(cols), SCROLLBACK_ROWS),
        history: History::new(HISTORY_BYTES),
        marks: Scanner::default(),
        tail: Vec::new(),
        state: State {
            busy: true,
            alive: true,
            cwd: cwd.to_string(),
            code: None,
            network,
            alt: false,
        },
    };
    Ok((term, reader, child))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_cursor_queries_also_split_across_reads() {
        let mut tail = Vec::new();
        assert_eq!(cursor_queries(&mut tail, b"\x1b[6n"), 1);
        assert_eq!(cursor_queries(&mut tail, b"x\x1b[6nab\x1b["), 1);
        assert_eq!(cursor_queries(&mut tail, b"6n"), 1);
        assert_eq!(cursor_queries(&mut tail, b"6n\x1b[5n"), 0);
    }

    #[test]
    fn history_keeps_the_tail_from_a_whole_character() {
        let mut h = History::new(5);
        h.push("abcé".as_bytes());
        h.push(b"xy");
        assert_eq!(h.text(), "céxy");
        // 4 bytes of "éé", 3 kept: the first é is cut in half and left out.
        let mut h = History::new(3);
        h.push("éé".as_bytes());
        assert_eq!(h.text(), "é");
        h.clear();
        assert_eq!(h.text(), "");
    }

    #[test]
    fn requests_parse_with_their_seq() {
        let l: Line = serde_json::from_str(r#"{"seq":3,"op":"resize","id":"p1","cols":80,"rows":24}"#).unwrap();
        assert_eq!(l.seq, 3);
        assert!(matches!(l.req, Request::Resize { cols: 80, rows: 24, .. }));
        assert!(serde_json::from_str::<Line>(r#"{"seq":1,"op":"rm_rf"}"#).is_err());
    }
}
