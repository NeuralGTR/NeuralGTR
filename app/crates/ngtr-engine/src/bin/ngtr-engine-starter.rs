//! `starter.rs`.

fn main() -> std::process::ExitCode {
    #[cfg(unix)]
    return ngtr_engine::starter();
    #[cfg(not(unix))]
    std::process::ExitCode::FAILURE
}
