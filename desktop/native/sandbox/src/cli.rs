//! The launcher's arguments and the Windows command line it builds. Plain Rust, so it is tested on every system.

// The command line is built only on Windows (win.rs); elsewhere only the tests use it.
#![cfg_attr(not(windows), allow(dead_code))]

/// What the desktop app asks for: one sandboxed run, or a check that AppContainers work here.
#[derive(Debug, PartialEq, Eq)]
pub enum Request {
    Probe,
    Run(Run),
}

#[derive(Debug, PartialEq, Eq, Default)]
pub struct Run {
    /// Folders the command may read and write (granted to the AppContainer, with inheritance).
    pub write: Vec<String>,
    /// Folders it may read and run programs from (tools installed under the user's folder).
    pub read: Vec<String>,
    /// Whether it may reach other machines (the internetClient and privateNetworkClientServer capabilities).
    pub network: bool,
    /// The program and its arguments.
    pub argv: Vec<String>,
}

pub const USAGE: &str =
    "usage: ngtr-sandbox --probe\n       ngtr-sandbox [--network] [--write DIR]... [--read DIR]... -- PROGRAM [ARGS]...";

/// `args` without the program name.
pub fn parse(args: &[String]) -> Result<Request, String> {
    if args.len() == 1 && args[0] == "--probe" {
        return Ok(Request::Probe);
    }
    let mut run = Run::default();
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--network" => run.network = true,
            "--write" | "--read" => {
                let dir = args
                    .get(i + 1)
                    .filter(|d| !d.is_empty())
                    .ok_or_else(|| format!("{} needs a folder", args[i]))?;
                if !is_absolute(dir) {
                    return Err(format!("{} needs an absolute folder, not {dir}", args[i]));
                }
                if args[i] == "--write" { &mut run.write } else { &mut run.read }.push(dir.clone());
                i += 1;
            }
            "--" => {
                run.argv = args[i + 1..].to_vec();
                break;
            }
            other => return Err(format!("unknown option {other}")),
        }
        i += 1;
    }
    if run.argv.is_empty() {
        return Err("no program to run".into());
    }
    Ok(Request::Run(run))
}

/// `C:\...`, `\\server\share\...`: never a relative path, which would mean wherever the launcher happens to run.
fn is_absolute(p: &str) -> bool {
    let b = p.as_bytes();
    (b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/')) || p.starts_with("\\\\")
}

/// One argument quoted the way the C runtime (and so most programs) splits a command line.
pub fn quote(arg: &str) -> String {
    if !arg.is_empty() && !arg.contains([' ', '\t', '\n', '\x0b', '"']) {
        return arg.to_string();
    }
    let mut out = String::from("\"");
    let mut slashes = 0;
    for c in arg.chars() {
        match c {
            '\\' => slashes += 1,
            '"' => {
                out.push_str(&"\\".repeat(slashes * 2 + 1));
                out.push('"');
                slashes = 0;
            }
            _ => {
                out.push_str(&"\\".repeat(slashes));
                out.push(c);
                slashes = 0;
            }
        }
    }
    out.push_str(&"\\".repeat(slashes * 2));
    out.push('"');
    out
}

fn file_name(program: &str) -> String {
    program.rsplit(['\\', '/']).next().unwrap_or(program).to_ascii_lowercase()
}

/// The command line for CreateProcessW.
///
/// - `cmd.exe /d /s /c COMMAND`: cmd doesn't split its command the C way, so COMMAND goes in verbatim between one pair
///   of quotes, which `/s` strips (added when missing).
/// - A `.cmd` or `.bat` program (npm's shims): CreateProcess can't start one itself, so it runs through cmd the same way.
pub fn command_line(argv: &[String]) -> String {
    let name = file_name(&argv[0]);
    if (name == "cmd.exe" || name == "cmd")
        && let Some(c) = argv.iter().position(|a| a.eq_ignore_ascii_case("/c"))
    {
        let mut head: Vec<String> = argv[..c].iter().map(|a| quote(a)).collect();
        if !argv[1..c].iter().any(|a| a.eq_ignore_ascii_case("/s")) {
            head.push("/s".into());
        }
        return format!("{} /c \"{}\"", head.join(" "), argv[c + 1..].join(" "));
    }
    if name.ends_with(".cmd") || name.ends_with(".bat") {
        let inner = argv.iter().map(|a| quote(a)).collect::<Vec<_>>().join(" ");
        return format!("cmd.exe /d /s /c \"{inner}\"");
    }
    argv.iter().map(|a| quote(a)).collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn parses_requests() {
        let cases: Vec<(&[&str], Result<Request, &str>)> = vec![
            (&["--probe"], Ok(Request::Probe)),
            (
                &[
                    "--network",
                    "--write",
                    "C:\\p",
                    "--read",
                    "C:\\Users\\a\\bin",
                    "--",
                    "git",
                    "status",
                ],
                Ok(Request::Run(Run {
                    write: s(&["C:\\p"]),
                    read: s(&["C:\\Users\\a\\bin"]),
                    network: true,
                    argv: s(&["git", "status"]),
                })),
            ),
            (
                &["--write", "C:\\p", "--", "x", "--write", "D:\\"],
                Ok(Request::Run(Run {
                    write: s(&["C:\\p"]),
                    argv: s(&["x", "--write", "D:\\"]),
                    ..Run::default()
                })),
            ),
            (
                &["--write", "relative\\dir", "--", "x"],
                Err("--write needs an absolute folder, not relative\\dir"),
            ),
            (&["--write"], Err("--write needs a folder")),
            (&["--write", "", "--", "x"], Err("--write needs a folder")),
            (&["--grant-all", "--", "x"], Err("unknown option --grant-all")),
            (&["--network"], Err("no program to run")),
            (&["--"], Err("no program to run")),
            (&["--probe", "--", "x"], Err("unknown option --probe")),
        ];
        for (args, want) in cases {
            assert_eq!(parse(&s(args)), want.map_err(String::from), "{args:?}");
        }
    }

    #[test]
    fn quotes_like_the_c_runtime() {
        for (arg, want) in [
            ("plain", "plain"),
            ("", "\"\""),
            ("two words", "\"two words\""),
            ("say \"hi\"", "\"say \\\"hi\\\"\""),
            ("C:\\dir\\", "C:\\dir\\"),
            ("C:\\my dir\\", "\"C:\\my dir\\\\\""),
            ("a\\\\\"b", "\"a\\\\\\\\\\\"b\""),
        ] {
            assert_eq!(quote(arg), want, "{arg}");
        }
    }

    #[test]
    fn builds_command_lines() {
        for (argv, want) in [
            (
                &["git", "-c", "core.fsmonitor=false", "status"][..],
                "git -c core.fsmonitor=false status",
            ),
            (
                &["cmd.exe", "/d", "/s", "/c", "npm test && echo \"done\""],
                "cmd.exe /d /s /c \"npm test && echo \"done\"\"",
            ),
            (
                &["C:\\Windows\\System32\\cmd.exe", "/c", "dir"],
                "C:\\Windows\\System32\\cmd.exe /s /c \"dir\"",
            ),
            (
                &["C:\\p\\node_modules\\.bin\\tsc.CMD", "--noEmit", "a b.ts"],
                "cmd.exe /d /s /c \"C:\\p\\node_modules\\.bin\\tsc.CMD --noEmit \"a b.ts\"\"",
            ),
            (
                &["C:\\Program Files\\Git\\cmd\\git.exe", "log"],
                "\"C:\\Program Files\\Git\\cmd\\git.exe\" log",
            ),
        ] {
            assert_eq!(command_line(&s(argv)), want, "{argv:?}");
        }
    }
}
