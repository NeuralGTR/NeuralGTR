//! Chromium's other processes (pages, graphics, network). Each locks itself into its sandbox before anything else: on macOS
//! here, on Linux in Chromium. Windows has no such program, the engine's own is started again (`windows.rs`).
#[cfg(not(windows))]
fn main() {
    use cef::{args::Args, *};
    let args = Args::new();
    #[cfg(target_os = "macos")]
    {
        ngtr_browser::lock::other();
        let here = std::env::current_exe().expect("the program's own path");
        let loader = library_loader::LibraryLoader::new(&here, true);
        assert!(loader.load(), "Chromium isn't where it belongs");
        // It stays until the process ends.
        std::mem::forget(loader);
    }
    let _ = api_hash(sys::CEF_API_VERSION_LAST, 0);
    std::process::exit(execute_process(
        Some(args.as_main_args()),
        Some(&mut ngtr_browser::Inside::new()),
        std::ptr::null_mut(),
    ));
}

#[cfg(windows)]
fn main() {
    std::process::exit(2);
}
