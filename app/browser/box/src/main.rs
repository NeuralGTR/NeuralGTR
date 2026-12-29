//! Starts the browser engine that lies beside it in a container, and passes on what the app and the engine say (docs/product/engine-extensions.md).
//! It takes no arguments. When Windows doesn't lock the engine in, it says why, ends with 125, and starts nothing.
#![cfg_attr(windows, windows_subsystem = "windows")]

use std::process::ExitCode;

#[cfg(windows)]
const REFUSED: u8 = 125;
/// All that the engine may know of the environment, as Chromium reads options there.
#[cfg(windows)]
const KNOWN: [&str; 3] = ["SystemRoot", "TEMP", "TMP"];

#[cfg(windows)]
fn main() -> ExitCode {
    if std::env::args_os().count() > 1 {
        return ExitCode::from(2);
    }
    match run() {
        // Only a refusal has that one.
        Ok(code) => ExitCode::from(u8::try_from(code).ok().filter(|c| *c != REFUSED).unwrap_or(1)),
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
    // Windows looks for libraries in the current folder too, and the engine may write into its own.
    std::env::set_current_dir(engine.parent().unwrap_or(&engine)).map_err(no)?;
    let env: Vec<_> = KNOWN.iter().filter_map(|n| Some(((*n).into(), std::env::var_os(n)?))).collect();
    let container = Container::enter("NeuralGTR.Browser")?;
    container.give(&folder)?;
    pass(container.start(&engine, &[], &folder, &env)?).map_err(Refused::Start)
}

#[cfg(not(windows))]
fn main() -> ExitCode {
    eprintln!("Only Windows has these containers.");
    ExitCode::from(2)
}
