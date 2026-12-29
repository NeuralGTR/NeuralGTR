//! Asking one of the system's programs something, for no longer than its answer is worth.

use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::sync::mpsc::channel;
use std::thread;
use std::time::Duration;

/// Longer than anything asked for here.
const MOST: u64 = 1 << 20;

/// What the program says when given `input`. Nothing when it fails, says too much or isn't done after `wait`: then it is ended.
pub fn ask(program: &mut Command, input: Vec<u8>, wait: Duration) -> Option<Vec<u8>> {
    let mut child = program
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let (mut stdin, stdout) = (child.stdin.take()?, child.stdout.take()?);
    // It may read all of it before it answers, or answer without reading.
    thread::spawn(move || stdin.write_all(&input));
    let (done, said) = channel();
    thread::spawn(move || {
        let mut all = Vec::new();
        let read = stdout.take(MOST + 1).read_to_end(&mut all);
        let _ = done.send(read.ok().map(|_| all));
    });
    let all = said.recv_timeout(wait).ok().flatten().filter(|a| a.len() as u64 <= MOST);
    if all.is_none() {
        let _ = child.kill();
    }
    let ended = child.wait().ok()?;
    all.filter(|_| ended.success())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn a_program_that_never_ends_is_ended() {
        let second = Duration::from_secs(1);
        let start = std::time::Instant::now();
        assert_eq!(ask(Command::new("/bin/sh").args(["-c", "exec sleep 60"]), vec![], second), None);
        assert_eq!(ask(Command::new("/bin/sh").args(["-c", "exec yes"]), vec![], second), None);
        assert!(start.elapsed() < Duration::from_secs(20));
        assert_eq!(ask(&mut Command::new("/bin/cat"), b"words".to_vec(), second).unwrap(), b"words");
        assert_eq!(ask(Command::new("/bin/sh").args(["-c", "echo no; exit 1"]), vec![], second), None);
    }
}
