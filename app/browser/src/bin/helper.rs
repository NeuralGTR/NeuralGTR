//! Chromium's other processes (pages, graphics, network). Each locks itself into its sandbox before anything else.
use cef::{args::Args, *};

fn main() {
    let args = Args::new();
    let mut sandbox = cef::sandbox::Sandbox::new();
    sandbox.initialize(args.as_main_args());
    let here = std::env::current_exe().expect("the program's own path");
    let loader = library_loader::LibraryLoader::new(&here, true);
    assert!(loader.load(), "Chromium isn't where it belongs");
    let _ = api_hash(sys::CEF_API_VERSION_LAST, 0);
    std::process::exit(execute_process(Some(args.as_main_args()), None::<&mut App>, std::ptr::null_mut()));
}
