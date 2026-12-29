//! Starts, watches and stops the TypeScript agent host, a Node program that speaks `agent-protocol/v1` on its stdin and
//! stdout, one message per line (the app's own host, `ngtr host`; docs/product/desktop-core.md#the-host-process).
//!
//! [`HostProcess`] is a [`Connector`]: each attempt starts a new process, so [`Client`](ngtr_client::Client) restarts a
//! host that crashed, by [`HostProcess::retry`]'s rules, and its state says what went wrong ([`LinkError`]).

mod app;
mod own;

pub use app::AppHost;
pub use own::Own;

use std::collections::VecDeque;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use ngtr_client::{Connector, Link, LinkError, Retry};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::mpsc;
use tokio::time::{sleep, timeout};

/// How long a host may take to end once its stdin closed. It saves a session up to 600 ms after a change.
const GRACE: Duration = Duration::from_secs(5);
const LAST_WORDS: Duration = Duration::from_secs(1);
/// The end of stderr kept for the error: enough for a stack trace.
const LOG_LINES: usize = 40;
const LOG_LINE: usize = 500;

/// How to start the host.
#[derive(Debug, Clone)]
pub struct HostProcess {
    /// The program that runs it: Node, by its full path (never looked up in `PATH`, where a project could put its own).
    pub runtime: PathBuf,
    /// Its own options, before the script.
    pub options: Vec<OsString>,
    /// The host's own file, given to the runtime first; none when `runtime` is the host itself.
    pub script: Option<PathBuf>,
    pub args: Vec<OsString>,
    /// Everything of the environment it gets: the app's own is never passed on by itself.
    pub env: Vec<(OsString, OsString)>,
    pub folder: PathBuf,
    /// The Apple team whose Node it has to be, by the signature of the running process.
    pub team: Option<String>,
}

impl HostProcess {
    /// Three tries in a row, then it counts as failed; one that ran for a minute starts the count again.
    pub fn retry() -> Retry {
        Retry {
            first: Duration::from_millis(500),
            longest: Duration::from_secs(5),
            limit: Some(3),
            steady: Duration::from_secs(60),
        }
    }

    fn start(&self) -> Result<Child, LinkError> {
        if !self.runtime.is_file() {
            return Err(LinkError::MissingRuntime(self.runtime.clone()));
        }
        if let Some(script) = self.script.as_deref().filter(|s| !Path::is_file(s)) {
            return Err(LinkError::MissingHost(script.to_owned()));
        }
        let mut command = Command::new(&self.runtime);
        command
            .args(&self.options)
            .args(&self.script)
            .args(&self.args)
            .env_clear()
            .envs(self.env.iter().map(|(k, v)| (k, v)))
            .current_dir(&self.folder)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            // Only if the task that ends it is dropped with the whole runtime.
            .kill_on_drop(true);
        // No console window of its own.
        #[cfg(windows)]
        command.creation_flags(0x0800_0000);
        command.spawn().map_err(|e| LinkError::CantStart(e.to_string()))
    }
}

impl Connector for HostProcess {
    async fn connect(&mut self) -> Result<Link, LinkError> {
        let mut child = self.start()?;
        if let Some(team) = &self.team
            && !own::is_teams_node(&child, team).await
        {
            let _ = child.kill().await;
            return Err(LinkError::CantStart(
                "its Node isn't the app's own. Install the app again".to_owned(),
            ));
        }
        let (Some(stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
            return Err(LinkError::CantStart("it has no input and output".to_owned()));
        };
        let (link, from_client, to_client, end) = Link::new(true);
        tokio::spawn(async move {
            let log = tokio::spawn(last_lines(stderr));
            // Two tasks: a host that waits for its output to be read isn't reading its input.
            let mut writing = tokio::spawn(write(stdin, from_client));
            let mut reading = tokio::spawn(read(stdout, to_client));
            let ending = async {
                // The client is done with it, or it stopped talking while it still runs.
                tokio::select! {
                    _ = &mut writing => {}
                    _ = &mut reading => writing.abort(),
                }
                sleep(GRACE).await;
            };
            let exited = tokio::select! {
                status = child.wait() => status.ok(),
                () = ending => None,
            };
            let status = match exited {
                Some(status) => Some(status),
                None => {
                    let _ = child.kill().await;
                    child.wait().await.ok()
                }
            };
            // What it said last. Something it started may hold its output open for longer.
            if !reading.is_finished() && timeout(LAST_WORDS, &mut reading).await.is_err() {
                reading.abort();
            }
            let log = timeout(LAST_WORDS, log).await.ok().and_then(Result::ok).unwrap_or_default();
            let _ = end.send(LinkError::Exited {
                code: status.and_then(|s| s.code()),
                log,
            });
        });
        Ok(link)
    }
}

/// Passes messages on until the client is done with the link; then stdin closes, which ends the host.
async fn write(mut stdin: ChildStdin, mut from_client: mpsc::UnboundedReceiver<String>) {
    while let Some(mut text) = from_client.recv().await {
        text.push('\n');
        if stdin.write_all(text.as_bytes()).await.is_err() {
            return;
        }
    }
}

async fn read(stdout: ChildStdout, to_client: mpsc::Sender<String>) {
    let mut stdout = BufReader::with_capacity(1 << 16, stdout);
    let mut line = Vec::new();
    while matches!(stdout.read_until(b'\n', &mut line).await, Ok(n) if n > 0) {
        if to_client.send(String::from_utf8_lossy(&line).trim_end().to_owned()).await.is_err() {
            return;
        }
        line.clear();
    }
}

/// The end of what the host wrote to stderr.
async fn last_lines(stderr: impl AsyncRead + Unpin) -> String {
    let mut stderr = BufReader::new(stderr);
    let mut kept = VecDeque::new();
    let mut line = Vec::new();
    while matches!(stderr.read_until(b'\n', &mut line).await, Ok(n) if n > 0) {
        if kept.len() == LOG_LINES {
            kept.pop_front();
        }
        kept.push_back(String::from_utf8_lossy(&line).trim_end().chars().take(LOG_LINE).collect::<String>());
        line.clear();
    }
    Vec::from(kept).join("\n")
}
