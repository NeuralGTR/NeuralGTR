//! macOS lets an app that is opened from the Finder have 256 files open, fewer than the engine has. It has a program of its own, as the
//! limit is the whole process's.
#![cfg(unix)]

use std::fs;
use std::os::unix::fs::PermissionsExt;

use aws_lc_rs::digest::{SHA256, digest};
use ngtr_fetch::Packed;
use rustix::process::{Resource, Rlimit, getrlimit, setrlimit};

fn sum(bytes: &[u8]) -> String {
    digest(&SHA256, bytes).as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

#[test]
fn an_engine_of_more_files_than_may_be_open_is_started() {
    let dir = tempfile::tempdir().unwrap();
    let program = if cfg!(target_os = "macos") {
        "ngtr-browser.app/Contents/MacOS/ngtr-browser"
    } else {
        "ngtr-browser/ngtr-browser"
    };
    let mut list = String::new();
    for path in std::iter::once(program.to_owned()).chain((0..300).map(|n| format!("licenses/{n}.txt"))) {
        let file = dir.path().join(&path);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, &path).unwrap();
        let runs = path == program;
        fs::set_permissions(&file, fs::Permissions::from_mode(if runs { 0o700 } else { 0o600 })).unwrap();
        let sum = sum(path.as_bytes());
        list += &format!("{sum} {} {} {path}\n", path.len(), if runs { "x" } else { "-" });
    }
    fs::write(dir.path().join("files.txt"), &list).unwrap();
    let limit = Rlimit {
        current: Some(256),
        ..getrlimit(Resource::Nofile)
    };
    setrlimit(Resource::Nofile, limit).unwrap();

    let packed = Packed::new(dir.path().to_owned(), &sum(list.as_bytes()));
    // Twice, as after a crash, while the one before is still held.
    let first = packed.get().unwrap();
    assert_eq!(packed.get().unwrap().path, first.path);
}
