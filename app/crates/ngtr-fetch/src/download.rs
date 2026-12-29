//! One file from the server. What came is kept when the connection is cut, and the rest is asked for. Nothing is made of it before
//! its size and SHA-256 are the pinned ones; what isn't so is deleted.

use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::Path;
use std::sync::mpsc::{Receiver, RecvTimeoutError, SyncSender, sync_channel};
use std::time::{Duration, Instant};

use aws_lc_rs::digest::Context;
use ureq::Agent;

use crate::files::{hex, new_file, summed};
use crate::{Error, Part, Wait};

/// A server that says nothing for so long has gone.
const QUIET: Duration = Duration::from_secs(30);
/// How often cancelling is looked for.
const LOOK: Duration = Duration::from_millis(200);
/// One that gives less than this in that time is as good as gone.
const LEAST: u64 = 64 << 10;
/// How long it waits before it asks again. Tries that brought `WORTH` begin them anew.
const AGAIN: [Duration; 2] = [Duration::from_secs(1), Duration::from_secs(3)];
const WORTH: u64 = 1 << 20;

/// What a download asks of the one who wants it.
pub trait Turn {
    /// An error when it was cancelled.
    fn go_on(&self) -> Result<(), Error>;
    /// Why it should wait now, if it should.
    fn waits(&self) -> Option<Wait>;
    /// Returns when it may go on.
    fn wait(&self, why: Wait) -> Result<(), Error>;
    /// So much of the file is there.
    fn got(&self, bytes: u64);
}

/// How a try ended without the whole file.
enum Cut {
    Wait(Wait),
    /// The rest can be asked for.
    Off(Error),
    Final(Error),
}

impl From<Error> for Cut {
    fn from(e: Error) -> Self {
        Cut::Final(e)
    }
}
impl From<std::io::Error> for Cut {
    fn from(e: std::io::Error) -> Self {
        Cut::Final(e.into())
    }
}

/// `file`: where what came is kept, also from an earlier run.
pub fn download(http: &Agent, url: &str, part: &Part, file: &Path, turn: &dyn Turn) -> Result<(), Error> {
    let (mut tries, mut before) = (0, there(file)?);
    // Something wrong may have been kept from another time, which is worth one more try from the start.
    let mut kept = before > 0;
    loop {
        let cut = match one(http, url, part, file, turn) {
            Ok(()) => return Ok(()),
            Err(cut) => cut,
        };
        let why = match cut {
            Cut::Wait(why) => {
                turn.wait(why)?;
                continue;
            }
            Cut::Final(Error::Changed) => {
                fs::remove_file(file)?;
                if !std::mem::take(&mut kept) {
                    return Err(Error::Changed);
                }
                before = 0;
                continue;
            }
            Cut::Final(e) => return Err(e),
            Cut::Off(e) => e,
        };
        let now = there(file)?;
        if now >= before + WORTH {
            (tries, before) = (0, now);
        }
        let Some(pause) = AGAIN.get(tries) else { return Err(why) };
        tries += 1;
        let since = Instant::now();
        while since.elapsed() < *pause {
            turn.go_on()?;
            std::thread::sleep(LOOK);
        }
    }
}

/// How much of it is there. What isn't a plain file is taken away.
pub fn there(file: &Path) -> Result<u64, Error> {
    match fs::symlink_metadata(file) {
        Ok(is) if is.is_file() => Ok(is.len()),
        Ok(_) => Err(Error::NotOurs(file.display().to_string())),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(0),
        Err(e) => Err(e.into()),
    }
}

fn one(http: &Agent, url: &str, part: &Part, file: &Path, turn: &dyn Turn) -> Result<(), Cut> {
    turn.go_on()?;
    if there(file)? > part.size {
        return Err(Error::Changed.into());
    }
    let (mut to, mut sum, mut size) = match OpenOptions::new().read(true).append(true).open(file) {
        Ok(mut file) => {
            let (sum, size) = summed(&mut file)?;
            (file, sum, size)
        }
        Err(e) if e.kind() == ErrorKind::NotFound => (new_file(file, false)?, Context::new(&aws_lc_rs::digest::SHA256), 0),
        Err(e) => return Err(e.into()),
    };
    if size < part.size {
        turn.got(size);
        if let Some(why) = turn.waits() {
            return Err(Cut::Wait(why));
        }
        let heard = ask(http.clone(), url.to_owned(), size);
        match next(&heard, turn)? {
            Heard::Rest => {}
            // It gives all of it, not the rest.
            Heard::All => {
                drop(to);
                fs::remove_file(file)?;
                (to, sum, size) = (new_file(file, false)?, Context::new(&aws_lc_rs::digest::SHA256), 0);
            }
            _ => return Err(Cut::Off(Error::Network("an answer without a beginning".into()))),
        }
        receive(&heard, part, turn, &mut to, &mut sum, &mut size)?;
    }
    if size == part.size && hex(sum) == part.sha256 {
        Ok(())
    } else {
        Err(Error::Changed.into())
    }
}

fn receive(heard: &Receiver<Heard>, part: &Part, turn: &dyn Turn, to: &mut File, sum: &mut Context, size: &mut u64) -> Result<(), Cut> {
    let mut last = (Instant::now(), *size);
    while *size < part.size {
        if last.0.elapsed() >= QUIET {
            if *size - last.1 < LEAST {
                return Err(Cut::Off(Error::Network("the server is too slow".into())));
            }
            last = (Instant::now(), *size);
        }
        match next(heard, turn)? {
            Heard::Bytes(bytes) => {
                if *size + bytes.len() as u64 > part.size {
                    return Err(Error::Changed.into());
                }
                to.write_all(&bytes)?;
                sum.update(&bytes);
                *size += bytes.len() as u64;
                turn.got(*size);
            }
            _ => return Err(Cut::Off(Error::Network("the connection was cut".into()))),
        }
        if let Some(why) = turn.waits().filter(|_| *size < part.size) {
            return Err(Cut::Wait(why));
        }
    }
    Ok(())
}

enum Heard {
    /// What comes is what was asked for, or the file from its start.
    Rest,
    All,
    Bytes(Vec<u8>),
    End,
    Broken(Error),
}

/// The next thing from the server, unless it is cancelled or the server has gone quiet.
fn next(heard: &Receiver<Heard>, turn: &dyn Turn) -> Result<Heard, Cut> {
    let since = Instant::now();
    loop {
        turn.go_on()?;
        match heard.recv_timeout(LOOK) {
            Ok(Heard::Broken(e @ Error::Network(_))) => return Err(Cut::Off(e)),
            Ok(Heard::Broken(e)) => return Err(Cut::Final(e)),
            Ok(one) => return Ok(one),
            Err(RecvTimeoutError::Timeout) if since.elapsed() < QUIET => {}
            Err(_) => return Err(Cut::Off(Error::Network("the server went quiet".into()))),
        }
    }
}

/// Asks for the file from this byte on, on a thread of its own, as reading from a server that went quiet can't be ended.
fn ask(http: Agent, url: String, from: u64) -> Receiver<Heard> {
    let (say, heard) = sync_channel(4);
    std::thread::spawn(move || {
        if let Err(e) = answer(&http, &url, from, &say) {
            let _ = say.send(Heard::Broken(e));
        }
    });
    heard
}

fn answer(http: &Agent, url: &str, from: u64, say: &SyncSender<Heard>) -> Result<(), Error> {
    let network = |e: &dyn std::fmt::Display| Error::Network(e.to_string());
    let mut asked = http.get(url);
    if from > 0 {
        asked = asked.header("Range", format!("bytes={from}-"));
    }
    let got = asked.call().map_err(|e| network(&e))?;
    let begins = |h: &str| h.strip_prefix("bytes ")?.split('-').next()?.parse::<u64>().ok();
    let range = got.headers().get("Content-Range").and_then(|h| h.to_str().ok()).and_then(begins);
    let first = match got.status().as_u16() {
        200 => Heard::All,
        206 if range == Some(from) => Heard::Rest,
        // Another file is there than the one this began with.
        206 | 416 => return Err(Error::Changed),
        // It may be over soon.
        408 | 429 | 500..=599 => return Err(network(&got.status())),
        other => return Err(Error::Missing(other)),
    };
    let mut body = got.into_body().into_reader();
    // Nobody listens any more: that ends it.
    if say.send(first).is_err() {
        return Ok(());
    }
    loop {
        let mut bytes = vec![0; 1 << 17];
        let n = match body.read(&mut bytes) {
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            other => other.map_err(|e| network(&e))?,
        };
        bytes.truncate(n);
        let last = n == 0;
        if say.send(if last { Heard::End } else { Heard::Bytes(bytes) }).is_err() || last {
            return Ok(());
        }
    }
}
