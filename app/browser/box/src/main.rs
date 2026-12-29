//! Starts the browser engine that lies beside it in a container, and passes on what the app and the engine say (docs/product/engine-extensions.md).
//! It takes no arguments. When Windows doesn't lock the engine in, it says why, ends with 125, and starts nothing.
#![cfg_attr(windows, windows_subsystem = "windows")]

use std::process::ExitCode;

/// The engine never ends with this one.
#[cfg(windows)]
const REFUSED: u8 = 125;

#[cfg(windows)]
fn main() -> ExitCode {
    if std::env::args_os().count() > 1 {
        return ExitCode::from(2);
    }
    match run() {
        Ok(code) => ExitCode::from(u8::try_from(code).unwrap_or(1)),
        Err(why) => {
            use std::io::Write;
            let _ = writeln!(std::io::stderr(), "{why}");
            ExitCode::from(REFUSED)
        }
    }
}

#[cfg(windows)]
fn run() -> Result<u32, ngtr_browser_box::Refused> {
    use ngtr_browser_box::{Container, Refused, pass};
    let no = |e: std::io::Error| Refused::Start(e.to_string());
    let engine = std::env::current_exe().map_err(no)?.with_file_name("ngtr-browser.exe");
    let folder = std::env::current_dir().map_err(no)?;
    // The app gives only what the engine may know.
    let env: Vec<_> = std::env::vars_os()
        .filter(|(name, _)| !name.to_string_lossy().starts_with('='))
        .collect();
    let container = Container::enter("NeuralGTR.Browser")?;
    container.give(&folder)?;
    pass(container.start(&engine, &[], &folder, &env)?).map_err(Refused::Start)
}

#[cfg(not(windows))]
fn main() -> ExitCode {
    eprintln!("Only Windows has these containers.");
    ExitCode::from(2)
}
