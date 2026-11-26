//! The helper's arguments and the command line it starts, kept free of Windows calls so they are tested on every
//! system (`cargo test`).

// The command-line half is used only on Windows; it is built and tested everywhere.
#![cfg_attr(not(windows), allow(dead_code))]

/// What the command may do: write only `write` (each folder gets its own SID), and read `read` and `read_files`
/// besides what every user may read. With `offline` it runs as the sandbox account, whose network a firewall rule
/// blocks (set up once by an administrator, `--setup`; docs/product/desktop.md#the-sandbox-on-windows).
#[derive(Debug, Default, PartialEq)]
pub struct Policy {
    pub write: Vec<String>,
    pub read: Vec<String>,
    pub read_files: Vec<String>,
    pub offline: bool,
    /// Set only on the helper's own second run, as the sandbox account (`inner_args`).
    pub inner: bool,
    /// The program and its arguments, as Node gave them after `--`.
    pub argv: Vec<String>,
}

/// What the helper was asked to do.
#[derive(Debug, PartialEq)]
pub enum Request {
    Run(Policy),
    /// Whether the sandbox account is set up for `--no-network` (exit 0) or not (exit 1).
    Status,
    /// Make the sandbox account and its firewall rule (asks for an administrator once), or remove them.
    Setup,
    Remove,
    /// The administrator half of Setup and Remove, reporting into FILE.
    SetupElevated(String),
    RemoveElevated(String),
}

pub const USAGE: &str = "usage: ngtr-sandbox [--no-network] [--write DIR]... [--read DIR]... [--read-file FILE]... -- PROGRAM [ARG]...
       ngtr-sandbox --status | --setup | --remove";

/// `--write DIR --read DIR --read-file FILE -- PROGRAM ARGS...`. Everything after `--` is the command.
pub fn parse(args: &[String]) -> Result<Request, String> {
    match args.first().map(String::as_str) {
        Some("--status") if args.len() == 1 => return Ok(Request::Status),
        Some("--setup") if args.len() == 1 => return Ok(Request::Setup),
        Some("--remove") if args.len() == 1 => return Ok(Request::Remove),
        Some(m @ ("--setup-elevated" | "--remove-elevated")) if args.len() == 2 && is_absolute(&args[1]) => {
            let f = args[1].clone();
            return Ok(if m == "--setup-elevated" {
                Request::SetupElevated(f)
            } else {
                Request::RemoveElevated(f)
            });
        }
        _ => {}
    }
    let mut p = Policy::default();
    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        match a {
            "--" => {
                p.argv = args[i + 1..].to_vec();
                if p.argv.is_empty() || p.argv[0].is_empty() {
                    return Err("no command after --".into());
                }
                return Ok(Request::Run(p));
            }
            "--no-network" => p.offline = true,
            "--inner" => p.inner = true,
            "--write" | "--read" | "--read-file" => {
                let v = args
                    .get(i + 1)
                    .filter(|v| !v.is_empty() && !v.contains('\0'))
                    .ok_or(format!("{a} needs a path"))?;
                if !is_absolute(v) {
                    return Err(format!("{a} needs a full path, not {v}"));
                }
                match a {
                    "--write" => p.write.push(v.clone()),
                    "--read" => p.read.push(v.clone()),
                    _ => p.read_files.push(v.clone()),
                }
                i += 1;
            }
            _ => return Err(format!("unknown option {a}")),
        }
        i += 1;
    }
    Err("no command (put it after --)".into())
}

/// The arguments of the helper's second run, as the sandbox account: the same policy plus `extra_write` (the temp
/// folder), marked inner. The folders are already set up by then (the account can't change their permissions).
pub fn inner_args(p: &Policy, extra_write: &str) -> Vec<String> {
    let mut out = vec!["--inner".to_string()];
    for (flag, list) in [("--write", &p.write), ("--read", &p.read), ("--read-file", &p.read_files)] {
        for v in list {
            out.extend([flag.to_string(), v.clone()]);
        }
    }
    out.extend(["--write".to_string(), extra_write.to_string(), "--".to_string()]);
    out.extend(p.argv.iter().cloned());
    out
}

/// `C:\...` or `\\server\share\...`: the only paths the helper takes (it never guesses a folder).
pub fn is_absolute(p: &str) -> bool {
    let b = p.as_bytes();
    (b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/')) || p.starts_with("\\\\")
}

/// One argument quoted the way the C runtime (and Rust's and Node's argument parsers) read it back.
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
                out.extend(std::iter::repeat_n('\\', slashes * 2 + 1));
                out.push('"');
                slashes = 0;
            }
            _ => {
                out.extend(std::iter::repeat_n('\\', slashes));
                out.push(c);
                slashes = 0;
            }
        }
    }
    out.extend(std::iter::repeat_n('\\', slashes * 2));
    out.push('"');
    out
}

fn ext_lower(p: &str) -> String {
    let name = p.rsplit(['\\', '/']).next().unwrap_or(p);
    name.rfind('.').map(|i| name[i..].to_ascii_lowercase()).unwrap_or_default()
}

fn base_lower(p: &str) -> String {
    p.rsplit(['\\', '/']).next().unwrap_or(p).to_ascii_lowercase()
}

/// The program's file. A bare name is looked up only in `path_env`'s folders, never the current folder (the
/// project): a repository's own `git.exe` must not stand in for git. Names without one of `pathext`'s extensions
/// also try each of them, as Windows does.
pub fn resolve(program: &str, path_env: &str, pathext: &str, exists: impl Fn(&str) -> bool) -> Option<String> {
    let exts: Vec<String> = pathext
        .split(';')
        .filter(|e| e.starts_with('.'))
        .map(|e| e.to_ascii_lowercase())
        .collect();
    let tries = |base: &str| -> Option<String> {
        if exts.contains(&ext_lower(base)) && exists(base) {
            return Some(base.to_string());
        }
        exts.iter().map(|e| format!("{base}{e}")).find(|c| exists(c))
    };
    if program.contains(['\\', '/', ':']) {
        return if is_absolute(program) { tries(program) } else { None };
    }
    path_env
        .split(';')
        .map(|d| d.trim().trim_matches('"'))
        .filter(|d| is_absolute(d))
        .find_map(|d| tries(&format!("{}\\{program}", d.trim_end_matches(['\\', '/']))))
}

/// The application and command line CreateProcess gets for `argv`, its program already resolved to `program`.
/// `cmd.exe /c COMMAND` keeps COMMAND as typed (cmd reads its own command line; with /s it drops only the outer
/// quotes), and a .cmd or .bat file runs through `comspec` the same way, since CreateProcess can't start one itself.
pub fn command_line(program: &str, argv: &[String], comspec: &str) -> (String, String) {
    let rest = &argv[1..];
    if base_lower(program) == "cmd.exe"
        && let Some(i) = rest
            .iter()
            .position(|a| a.eq_ignore_ascii_case("/c") || a.eq_ignore_ascii_case("/k"))
    {
        let head: Vec<String> = rest[..=i].iter().map(|a| quote(a)).collect();
        return (
            program.to_string(),
            format!("{} {} \"{}\"", quote(program), head.join(" "), rest[i + 1..].join(" ")),
        );
    }
    let quoted: Vec<String> = std::iter::once(program).chain(rest.iter().map(String::as_str)).map(quote).collect();
    if matches!(ext_lower(program).as_str(), ".cmd" | ".bat") {
        return (comspec.to_string(), format!("{} /d /s /c \"{}\"", quote(comspec), quoted.join(" ")));
    }
    (program.to_string(), quoted.join(" "))
}

/// The SID the sandbox uses for `name` (the read SID, one per write folder): `S-1-5-21-` and four numbers from a
/// 128-bit FNV-1a hash of the name, so the same folder always gets the same SID and no two folders share one. It is
/// a restricting SID of the command's token and an entry in the folder's permissions, never a real account.
pub fn sandbox_sid(name: &str) -> String {
    let mut h: u128 = 0x6c62272e07bb014262b821756295c58d;
    for b in name.bytes() {
        h ^= b as u128;
        h = h.wrapping_mul(0x0000000001000000000000000000013B);
    }
    let part = |i: u32| (h >> (32 * i)) as u32;
    format!("S-1-5-21-{}-{}-{}-{}", part(3), part(2), part(1), part(0))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    fn run(v: &[&str]) -> Result<Policy, String> {
        match parse(&s(v))? {
            Request::Run(p) => Ok(p),
            other => Err(format!("not a run: {other:?}")),
        }
    }

    #[test]
    fn parses_policies_and_refuses_bad_ones() {
        let ok = run(&[
            "--write",
            "C:\\p",
            "--read",
            "C:\\tools",
            "--read-file",
            "C:\\Users\\u\\.gitconfig",
            "--",
            "git",
            "status",
        ])
        .unwrap();
        assert_eq!(ok.write, s(&["C:\\p"]));
        assert_eq!(ok.read, s(&["C:\\tools"]));
        assert_eq!(ok.read_files, s(&["C:\\Users\\u\\.gitconfig"]));
        assert_eq!(ok.argv, s(&["git", "status"]));
        assert!(!ok.offline && !ok.inner);
        assert!(run(&["--no-network", "--write", "C:\\p", "--", "x"]).unwrap().offline);
        for bad in [
            &["git"][..],
            &["--write", "relative", "--", "x"],
            &["--write"],
            &["--"],
            &["--bogus", "--", "x"],
            &["--network", "--", "x"],
            &["--write", "C:\\p"],
            &["--", ""],
            &["--setup", "--", "x"],
            &["--setup-elevated", "relative.txt"],
            &["--status", "extra"],
        ] {
            assert!(parse(&s(bad)).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn parses_the_setup_commands() {
        assert_eq!(parse(&s(&["--status"])), Ok(Request::Status));
        assert_eq!(parse(&s(&["--setup"])), Ok(Request::Setup));
        assert_eq!(parse(&s(&["--remove"])), Ok(Request::Remove));
        assert_eq!(
            parse(&s(&["--setup-elevated", "C:\\t\\r.txt"])),
            Ok(Request::SetupElevated("C:\\t\\r.txt".into()))
        );
        assert_eq!(
            parse(&s(&["--remove-elevated", "C:\\t\\r.txt"])),
            Ok(Request::RemoveElevated("C:\\t\\r.txt".into()))
        );
    }

    #[test]
    fn hands_the_same_policy_to_its_second_run() {
        let p = run(&[
            "--no-network",
            "--write",
            "C:\\p",
            "--read",
            "C:\\tools",
            "--read-file",
            "C:\\g",
            "--",
            "git",
            "--",
            "x",
        ])
        .unwrap();
        let inner = run(&inner_args(&p, "C:\\temp").iter().map(String::as_str).collect::<Vec<_>>()).unwrap();
        assert!(inner.inner && !inner.offline);
        assert_eq!(inner.write, s(&["C:\\p", "C:\\temp"]));
        assert_eq!(inner.read, p.read);
        assert_eq!(inner.read_files, p.read_files);
        assert_eq!(inner.argv, s(&["git", "--", "x"]));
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
    fn resolves_on_path_only() {
        let files = [
            "C:\\Git\\cmd\\git.exe",
            "C:\\node\\npx.cmd",
            "C:\\proj\\git.exe",
            "C:\\py\\python3.12.exe",
        ];
        let exists = |p: &str| files.iter().any(|f| f.eq_ignore_ascii_case(p));
        let path = "C:\\node;\"C:\\Git\\cmd\\\";relative;C:\\py";
        let ext = ".COM;.EXE;.BAT;.CMD";
        assert_eq!(resolve("git", path, ext, exists).as_deref(), Some("C:\\Git\\cmd\\git.exe"));
        assert_eq!(resolve("npx", path, ext, exists).as_deref(), Some("C:\\node\\npx.cmd"));
        assert_eq!(resolve("python3.12", path, ext, exists).as_deref(), Some("C:\\py\\python3.12.exe"));
        assert_eq!(
            resolve("C:\\proj\\git.exe", path, ext, exists).as_deref(),
            Some("C:\\proj\\git.exe")
        );
        assert_eq!(resolve(".\\git.exe", path, ext, exists), None);
        assert_eq!(resolve("missing", path, ext, exists), None);
    }

    #[test]
    fn names_its_sids_the_same_way_every_time() {
        let a = sandbox_sid("NeuralGTR.CommandSandbox.Write:c:\\p");
        assert_eq!(a, sandbox_sid("NeuralGTR.CommandSandbox.Write:c:\\p"));
        assert_ne!(a, sandbox_sid("NeuralGTR.CommandSandbox.Write:c:\\q"));
        // The empty name is the hash's starting value.
        assert_eq!(sandbox_sid(""), "S-1-5-21-1818371886-129696066-1656234357-1653982605");
        assert_eq!(a.split('-').count(), 8);
    }

    #[test]
    fn builds_command_lines() {
        let cs = "C:\\Windows\\System32\\cmd.exe";
        assert_eq!(
            command_line(cs, &s(&["cmd.exe", "/d", "/s", "/c", "echo \"hi\" && dir"]), cs),
            (cs.to_string(), format!("{cs} /d /s /c \"echo \"hi\" && dir\""))
        );
        assert_eq!(
            command_line("C:\\Git\\cmd\\git.exe", &s(&["git", "commit", "-m", "a message"]), cs),
            (
                "C:\\Git\\cmd\\git.exe".to_string(),
                "C:\\Git\\cmd\\git.exe commit -m \"a message\"".to_string()
            )
        );
        assert_eq!(
            command_line("C:\\node\\npx.cmd", &s(&["npx", "-y", "some server"]), cs),
            (cs.to_string(), format!("{cs} /d /s /c \"C:\\node\\npx.cmd -y \"some server\"\""))
        );
    }
}
