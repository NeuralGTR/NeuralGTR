//! ngtr-sandbox: runs one command in a Windows AppContainer for NeuralGTR Code (docs/product/desktop.md#the-sandbox-on-windows).
//!
//! The desktop app (desktop/src/code/tools.ts, `sandboxArgv`) starts it in place of the command:
//!
//! ```text
//! ngtr-sandbox [--network] [--write DIR]... [--read DIR]... -- PROGRAM [ARGS]...
//! ngtr-sandbox --probe
//! ```
//!
//! The command runs as the app's AppContainer, a low-privilege identity Windows keeps apart from the user: it can read
//! the system's own folders, and only the folders granted here besides (`--write` read and write, `--read` read and
//! run), never the rest of the user's files. Without `--network` it has no network capability, so it can't reach
//! other machines. Its temp folder is the container's own. It and everything it starts run in a job object that ends
//! them all when this launcher ends, so a stop in the app (which ends the launcher) stops the whole tree.
//!
//! Exit codes: the command's own, or 125 when the sandbox couldn't be set up (the message on stderr).

mod cli;
#[cfg(windows)]
mod win;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let request = match cli::parse(&args) {
        Ok(r) => r,
        Err(e) => fail(&format!("{e}\n{}", cli::USAGE)),
    };
    #[cfg(windows)]
    match win::run(request) {
        Ok(code) => std::process::exit(code),
        Err(e) => fail(&e),
    }
    #[cfg(not(windows))]
    {
        let _ = request;
        fail("AppContainers exist only on Windows");
    }
}

fn fail(message: &str) -> ! {
    eprintln!("ngtr-sandbox: {message}");
    std::process::exit(125);
}
