//! Chromium's sandbox on Windows is in a starter of its own, `bootstrap.exe`. It carries our name, loads this as `ngtr-browser.dll`
//! from beside it, and gives it the sandbox. Chromium's other processes are the same program, started again.
use cef::{args::Args, *};
use std::ffi::{c_int, c_void};

/// What the starter calls (`cef_sandbox_win.h`): the program's handle, its command line, how to show a window, the sandbox, and
/// Chromium's version. Only the sandbox is needed.
// SAFETY: no other function has this name, and it has the arguments that the starter gives. None is read here.
#[unsafe(no_mangle)]
#[allow(non_snake_case)]
pub extern "C" fn RunWinMain(_program: *mut c_void, _line: *mut u16, _show: c_int, sandbox: *mut c_void, _version: *mut c_void) -> c_int {
    // Never without it.
    if sandbox.is_null() {
        return 2;
    }
    let _ = api_hash(sys::CEF_API_VERSION_LAST, 0);
    // Doesn't come back in one of the others before that one is done. The engine itself gets -1.
    let code = execute_process(Some(Args::new().as_main_args()), Some(&mut crate::Inside::new()), sandbox.cast());
    if code >= 0 { code } else { crate::run(sandbox.cast()).into() }
}
