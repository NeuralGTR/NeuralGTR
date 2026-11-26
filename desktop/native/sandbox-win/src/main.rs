//! ngtr-sandbox: NeuralGTR Code's command sandbox on Windows (docs/product/desktop.md#the-sandbox-on-windows).
//!
//! The desktop app runs a sandboxed command as `ngtr-sandbox [--write DIR]... [--read DIR]... [--read-file FILE]...
//! -- PROGRAM ARGS...`, the way it runs bubblewrap on Linux. The command runs with a restricted, low-integrity copy of
//! the user's own sign-in: it can read what every user may read (the system and Program Files) plus the `--read`
//! paths, write only the `--write` folders and its temp folder, and every process it starts ends with it (a job
//! object). With `--no-network` it runs as a hidden sandbox account whose network a firewall rule blocks; an
//! administrator makes both once (`--setup`; `--remove` undoes it, `--status` says whether it is there). The policy
//! itself is decided in the app (`windowsSandboxArgs` in
//! desktop/src/code/rules.ts); this program only applies it.

#[cfg(windows)]
mod account;
mod cli;
#[cfg(windows)]
mod windows;

use cli::Request;

fn fail(e: &str) -> ! {
    eprintln!("ngtr-sandbox: {e}");
    std::process::exit(125);
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let request = match cli::parse(&args) {
        Ok(r) => r,
        Err(e) => fail(&format!("{e}\n{}", cli::USAGE)),
    };
    #[cfg(windows)]
    {
        let done = |r: Result<(), String>| match r {
            Ok(()) => std::process::exit(0),
            Err(e) => fail(&e),
        };
        // The administrator half reports into its file: its own output goes nowhere.
        let report = |file: &str, r: Result<(), String>| {
            if let Err(e) = &r {
                let _ = std::fs::write(file, e);
            }
            done(r)
        };
        match request {
            Request::Run(policy) => match windows::run(&policy) {
                Ok(code) => std::process::exit(code as i32),
                Err(e) => fail(&e),
            },
            Request::Status => match account::status() {
                Ok(()) => println!("ready"),
                Err(e) => {
                    println!("{e}");
                    std::process::exit(1);
                }
            },
            Request::Setup => done(account::setup()),
            Request::Remove => done(account::remove()),
            Request::SetupElevated(f) => report(&f, account::setup_elevated(&f)),
            Request::RemoveElevated(f) => report(&f, account::remove_elevated(&f)),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = request;
        fail("this sandbox is for Windows (macOS uses sandbox-exec, Linux bubblewrap)");
    }
}
