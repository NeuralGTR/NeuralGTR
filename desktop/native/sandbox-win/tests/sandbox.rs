//! The sandbox on a real Windows machine (CI's Windows job): what a command may write, read and reach, through the
//! built helper exactly as the app starts it.
#![cfg(windows)]

use std::path::{Path, PathBuf};
use std::process::Command;

fn helper() -> Command {
    Command::new(env!("CARGO_BIN_EXE_ngtr-sandbox"))
}

/// A fresh folder for one test, outside every other test's.
fn folder(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("ngtr-sandbox-test-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn cmd(project: &Path, policy: &[&str], command: &str) -> std::process::Output {
    let mut c = helper();
    c.args(policy)
        .args(["--", "cmd.exe", "/d", "/s", "/c", command])
        .current_dir(project);
    c.output().unwrap()
}

fn s(p: &Path) -> &str {
    p.to_str().unwrap()
}

#[test]
fn writes_only_its_folders() {
    let project = folder("write");
    let outside = folder("write-outside");
    let w = ["--write", s(&project)];
    let ok = cmd(&project, &w, "echo hi> inside.txt && mkdir sub && echo deep> sub\\deep.txt");
    assert!(ok.status.success(), "{}", String::from_utf8_lossy(&ok.stderr));
    assert!(project.join("sub").join("deep.txt").exists());
    let denied = cmd(&project, &w, &format!("echo no> \"{}\\f.txt\"", s(&outside)));
    assert!(!denied.status.success());
    assert!(!outside.join("f.txt").exists());
    // The command's temp folder is its own and writable.
    let temp = cmd(&project, &w, "echo t> \"%TEMP%\\t.txt\" && type \"%TEMP%\\t.txt\"");
    assert!(temp.status.success(), "{}", String::from_utf8_lossy(&temp.stderr));
}

#[test]
fn one_projects_command_cannot_write_another_project() {
    let a = folder("project-a");
    let b = folder("project-b");
    // Both folders have been set up once.
    assert!(cmd(&b, &["--write", s(&b)], "echo b> b.txt").status.success());
    assert!(cmd(&a, &["--write", s(&a)], "echo a> a.txt").status.success());
    let r = cmd(&a, &["--write", s(&a)], &format!("echo x> \"{}\\from-a.txt\"", s(&b)));
    assert!(!r.status.success());
    assert!(!b.join("from-a.txt").exists());
}

#[test]
fn reads_only_what_it_was_given() {
    let project = folder("read");
    let private = folder("read-private");
    let tools = folder("read-tools");
    std::fs::write(private.join("secret.txt"), "secret").unwrap();
    std::fs::write(tools.join("tool.txt"), "tool").unwrap();
    let policy = ["--write", s(&project), "--read", s(&tools)];
    let hidden = cmd(&project, &policy, &format!("type \"{}\\secret.txt\"", s(&private)));
    assert!(!hidden.status.success());
    assert!(!String::from_utf8_lossy(&hidden.stdout).contains("secret"));
    let shown = cmd(&project, &policy, &format!("type \"{}\\tool.txt\"", s(&tools)));
    assert!(shown.status.success(), "{}", String::from_utf8_lossy(&shown.stderr));
    assert!(String::from_utf8_lossy(&shown.stdout).contains("tool"));
    // Writing a read folder is still refused.
    assert!(
        !cmd(&project, &policy, &format!("echo x> \"{}\\new.txt\"", s(&tools)))
            .status
            .success()
    );
}

#[test]
fn reaches_https_sites_with_git() {
    let project = folder("https");
    // Git uses OpenSSL here (Windows' own TLS refuses a restricted sign-in); node and python bring their own.
    let r = cmd(&project, &["--write", s(&project)], "git ls-remote https://github.com/git/git HEAD");
    assert!(r.status.success(), "{}", String::from_utf8_lossy(&r.stderr));
}

#[test]
fn passes_exit_codes_output_and_finds_programs_on_path() {
    let project = folder("exit");
    let r = cmd(&project, &["--write", s(&project)], "echo out && echo err 1>&2 && exit 7");
    assert_eq!(r.status.code(), Some(7));
    assert!(String::from_utf8_lossy(&r.stdout).contains("out"));
    assert!(String::from_utf8_lossy(&r.stderr).contains("err"));
    let quoted = cmd(&project, &["--write", s(&project)], "echo \"two words\"");
    assert!(String::from_utf8_lossy(&quoted.stdout).contains("\"two words\""));
    let git = helper()
        .args(["--write", s(&project), "--", "git", "--version"])
        .current_dir(&project)
        .output()
        .unwrap();
    assert!(git.status.success(), "{}", String::from_utf8_lossy(&git.stderr));
    let missing = helper()
        .args(["--", "no-such-program-here"])
        .current_dir(&project)
        .output()
        .unwrap();
    assert_eq!(missing.status.code(), Some(125));
}
