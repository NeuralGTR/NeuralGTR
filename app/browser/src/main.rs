//! The engine's program. On Windows it is Chromium's own starter instead, which hands `windows.rs` the sandbox.
fn main() -> std::process::ExitCode {
    #[cfg(windows)]
    let code = {
        eprintln!("On Windows the engine is started by Chromium's own starter (scripts/build.mjs).");
        2
    };
    #[cfg(not(windows))]
    let code = ngtr_browser::run(std::ptr::null_mut());
    code.into()
}
