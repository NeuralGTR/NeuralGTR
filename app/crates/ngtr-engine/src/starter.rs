//! The program `ngtr-engine-starter`: it lies beside the engine and starts it for an app that is in a sandbox of its own, as in a
//! Flatpak (docs/product/desktop-core.md#starting-the-engine-from-a-sandbox). There the app has neither the engine's process nor its group, so it
//! can't end them. It takes no arguments, and starts nothing but the engine beside it.

use std::fs::File;
use std::io::{self, Read};
use std::os::fd::AsFd;
use std::process::{Command, ExitCode, Stdio};
use std::sync::mpsc::channel;
use std::sync::{Arc, Mutex};

use signal_hook::consts::{SIGHUP, SIGINT, SIGTERM};
use signal_hook::iterator::Signals;

use crate::{GRACE, Program, end, environment, held, when_gone};

enum Word {
    /// It may end by itself.
    Close,
    Kill,
    Gone,
}

/// Runs until the engine is gone, and ends as it did. What takes the place of its errors is the app's pipe, which it reads.
pub fn starter() -> ExitCode {
    match run() {
        Ok(code) => code,
        Err(_) => ExitCode::from(126),
    }
}

fn run() -> io::Result<ExitCode> {
    if std::env::args_os().count() > 1 {
        return Ok(ExitCode::from(2));
    }
    let mut pipe = File::from(io::stderr().as_fd().try_clone_to_owned()?);
    // Handled and not ignored, as the engine would ignore it too. Flatpak sends the first when the app is gone.
    let mut signals = Signals::new([SIGINT, SIGTERM, SIGHUP])?;
    let mut command = Command::new(std::env::current_exe()?.with_file_name("ngtr-browser"));
    // Its input and output are the app's own. Whoever started this may have a whole environment.
    command
        .env_clear()
        .envs(environment(std::env::consts::OS, &std::env::current_dir()?, None))
        .stderr(Stdio::null());
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    let engine = Arc::new(Mutex::new(Program {
        child: command.spawn()?,
        over: false,
        how: None,
        pipe: None,
    }));
    let (say, said) = channel();
    let to = say.clone();
    when_gone(&engine, move || drop(to.send(Word::Gone)));
    let to = say.clone();
    std::thread::spawn(move || {
        for _ in signals.forever() {
            let _ = to.send(Word::Close);
        }
    });
    std::thread::spawn(move || {
        let kill = matches!(pipe.read(&mut [0]), Ok(1));
        let _ = say.send(if kill { Word::Kill } else { Word::Close });
    });
    for word in said {
        match word {
            Word::Close => {
                let engine = engine.clone();
                std::thread::spawn(move || end(&engine, GRACE));
            }
            Word::Kill => drop(held(&engine).end()),
            Word::Gone => break,
        }
    }
    let code = held(&engine).how.and_then(|h| h.code()).and_then(|c| u8::try_from(c).ok());
    Ok(ExitCode::from(code.unwrap_or(1)))
}
