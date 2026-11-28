//! `ngtr-terminal`: NeuralGTR Code's terminal service (docs/product/desktop.md#terminal). It owns the projects' real
//! terminals (a PTY on macOS and Linux, ConPTY on Windows), keeps their screen and recent output, and runs on its
//! own, so the terminals survive the app quitting or restarting. The app starts it when a terminal is first needed
//! and talks to it over a local socket only this user can reach, after a hello with the token from the service file.
//!
//! `ngtr-terminal serve --dir <folder> [--build <id>]`: writes `<folder>/service.json` ({pid, endpoint, token, build})
//! once it listens, and exits when it has had no client and no live terminal for a minute. `build` names the app build
//! that started it, so a newer build can tell the service is an older one and replace it (`quit`, refused while a
//! terminal is open).

mod marks;
mod service;

use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::mpsc::sync_channel;
use std::time::Duration;

use interprocess::local_socket::{ListenerOptions, Stream, prelude::*};
use serde_json::{Value, json};

use service::{CLIENT_QUEUE, Line, Request, Service};

const IDLE: Duration = Duration::from_secs(60);
/// A request line longer than this is refused (the app's longest is a terminal's environment).
const MAX_LINE: usize = 1_000_000;

/// `serve --dir <folder> [--build <id>]`: the folder and the build.
fn parse(args: &[String]) -> Option<(PathBuf, String)> {
    let mut it = args.iter().skip(1);
    if it.next()? != "serve" {
        return None;
    }
    let (mut dir, mut build) = (None, String::new());
    while let Some(a) = it.next() {
        match a.as_str() {
            "--dir" => dir = Some(PathBuf::from(it.next()?)),
            "--build" => build = it.next()?.clone(),
            _ => return None,
        }
    }
    Some((dir?, build))
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let Some((dir, build)) = parse(&args) else {
        eprintln!("usage: ngtr-terminal serve --dir <folder> [--build <id>]");
        std::process::exit(2);
    };
    if let Err(e) = serve(&dir, &build) {
        eprintln!("ngtr-terminal: {e}");
        std::process::exit(1);
    }
}

fn token() -> std::io::Result<String> {
    let mut b = [0u8; 32];
    getrandom::fill(&mut b).map_err(std::io::Error::other)?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// Writes a file only this user can read (on Windows the folder is already the user's own temp folder).
fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    o.open(&tmp)?.write_all(text.as_bytes())?;
    std::fs::rename(tmp, path)
}

/// Removes the service file if it is still ours (a newer service may have replaced it), then ends the process.
fn leave(file: &Path) -> ! {
    if std::fs::read_to_string(file).is_ok_and(|s| s.contains(&format!("\"pid\":{}", std::process::id()))) {
        let _ = std::fs::remove_file(file);
    }
    std::process::exit(0)
}

fn serve(dir: &Path, build: &str) -> std::io::Result<()> {
    let mut b = std::fs::DirBuilder::new();
    b.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
    b.create(dir)?;
    let token = token()?;
    #[cfg(unix)]
    let (listener, endpoint) = {
        use interprocess::local_socket::GenericFilePath;
        let path = dir.join("sock");
        let name = path.as_path().to_fs_name::<GenericFilePath>()?;
        (
            ListenerOptions::new().name(name).try_overwrite(true).create_sync()?,
            path.to_string_lossy().into_owned(),
        )
    };
    #[cfg(windows)]
    let (listener, endpoint) = {
        use interprocess::local_socket::GenericNamespaced;
        let name = format!("ngtr-terminal-{}", &token[..16]);
        let ns = name.as_str().to_ns_name::<GenericNamespaced>()?;
        (ListenerOptions::new().name(ns).create_sync()?, format!(r"\\.\pipe\{name}"))
    };
    let info = json!({ "pid": std::process::id(), "endpoint": endpoint, "token": token, "version": 1, "build": build });
    let file = dir.join("service.json");
    write_private(&file, &info.to_string())?;

    let svc = Service::new();
    {
        let svc = Arc::clone(&svc);
        let file = file.clone();
        std::thread::spawn(move || {
            loop {
                std::thread::sleep(Duration::from_secs(5));
                if svc.idle() && svc.last_activity.lock().unwrap().elapsed() > IDLE {
                    leave(&file);
                }
            }
        });
    }
    let file = Arc::new(file);
    for conn in listener.incoming().filter_map(Result::ok) {
        let svc = Arc::clone(&svc);
        let token = token.clone();
        let file = Arc::clone(&file);
        std::thread::spawn(move || client(svc, conn, &token, &file));
    }
    Ok(())
}

/// One client: the hello with the token first, then requests; events go out through a queue so a slow client never
/// holds up a terminal.
fn client(svc: Arc<Service>, conn: Stream, token: &str, file: &Path) {
    let conn = Arc::new(conn);
    let mut send: &Stream = &conn;
    let mut lines = BufReader::new(&*conn);
    let mut first = String::new();
    if lines.read_line(&mut first).is_err()
        || serde_json::from_str::<Value>(&first)
            .ok()
            .and_then(|v| v["hello"].as_str().map(|t| t == token))
            != Some(true)
    {
        let _ = send.write_all(b"{\"error\":\"not allowed\"}\n");
        return;
    }
    let (tx, rx) = sync_channel::<String>(CLIENT_QUEUE);
    let id = svc.add_client(tx.clone());
    let out = Arc::clone(&conn);
    std::thread::spawn(move || {
        let mut send: &Stream = &out;
        for msg in rx {
            if send.write_all(msg.as_bytes()).and_then(|_| send.write_all(b"\n")).is_err() {
                break;
            }
        }
    });
    let _ = tx.send(json!({ "ready": true, "version": 1 }).to_string());
    let mut line = String::new();
    loop {
        line.clear();
        match Read::take(&mut lines, MAX_LINE as u64).read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        if !line.ends_with('\n') {
            break;
        }
        let reply = match serde_json::from_str::<Line>(&line) {
            // Ends the process when it succeeds: the client sees the connection close instead of a reply.
            Ok(Line { seq, req: Request::Quit }) => json!({ "seq": seq, "ok": false, "error": svc.quit(|| leave(file)) }),
            Ok(l) => match svc.handle(id, l.req) {
                Ok(result) => json!({ "seq": l.seq, "ok": true, "result": result }),
                Err(error) => json!({ "seq": l.seq, "ok": false, "error": error }),
            },
            Err(e) => {
                json!({ "seq": serde_json::from_str::<Value>(&line).ok().and_then(|v| v["seq"].as_u64()), "ok": false, "error": format!("Bad request: {e}") })
            }
        };
        if tx.send(reply.to_string()).is_err() {
            break;
        }
    }
    svc.remove_client(id);
}

#[cfg(test)]
mod tests {
    use super::parse;

    fn args(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn parses_the_folder_and_an_optional_build() {
        let p = parse(&args(&["ngtr-terminal", "serve", "--dir", "/d", "--build", "b1"]));
        assert_eq!(p, Some(("/d".into(), "b1".into())));
        assert_eq!(
            parse(&args(&["ngtr-terminal", "serve", "--dir", "/d"])),
            Some(("/d".into(), String::new()))
        );
        assert_eq!(parse(&args(&["ngtr-terminal", "serve", "--build", "b1"])), None);
        assert_eq!(parse(&args(&["ngtr-terminal", "serve", "--dir", "/d", "--other"])), None);
        assert_eq!(parse(&args(&["ngtr-terminal", "run"])), None);
    }
}
