//! ngtr-sandbox: NeuralGTR Code's command sandbox on Windows (docs/product/desktop.md#the-sandbox-on-windows).
//!
//! The desktop app runs a sandboxed command as `ngtr-sandbox [--write DIR]... [--read DIR]... [--read-file FILE]...
//! -- PROGRAM ARGS...`, the way it runs bubblewrap on Linux. The command runs with a restricted, low-integrity copy of
//! the user's own sign-in: it can read what every user may read (the system and Program Files) plus the `--read`
//! paths, write only the `--write` folders and its temp folder, and every process it starts ends with it (a job
//! object). It keeps the network: Windows has no way to take that away without administrator rights. The policy
//! itself is decided in the app (`windowsSandboxArgs` in
//! desktop/src/code/rules.ts); this program only applies it.

mod cli;
#[cfg(windows)]
mod windows;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let policy = match cli::parse(&args) {
        Ok(p) => p,
        Err(e) => {
            eprintln!("ngtr-sandbox: {e}\n{}", cli::USAGE);
            std::process::exit(125);
        }
    };
    #[cfg(windows)]
    match windows::run(&policy) {
        Ok(code) => std::process::exit(code as i32),
        Err(e) => {
            eprintln!("ngtr-sandbox: {e}");
            std::process::exit(125);
        }
    }
    #[cfg(not(windows))]
    {
        let _ = policy;
        eprintln!("ngtr-sandbox: this sandbox is for Windows (macOS uses sandbox-exec, Linux bubblewrap)");
        std::process::exit(125);
    }
}
