//! macOS keeps the engine to the proxy itself: no process of it can connect to anything else, whatever Chromium, a page or a setting
//! wants. A process takes one sandbox only, for good. So the engine takes one of ours, its other processes start outside it and take
//! Chromium's own as always, and the one that Chromium's network part runs in gets our rules at the end of it, where they win.
use crate::WAY_OUT;
use cef::args::Args;
use std::{
    ffi::{CStr, CString, c_char, c_int},
    fs::File,
    io::{Error, ErrorKind, Read, Result, Write},
    net::{TcpStream, UdpSocket},
    os::fd::{AsRawFd, IntoRawFd},
    path::Path,
};

/// The option in which Chromium says where a process finds its sandbox.
const SANDBOX: &str = "--seatbelt-client=";
/// Much longer than any of Chromium's.
const LONG: u64 = 1 << 20;

unsafe extern "C" {
    /// `sandbox.h`: the calling process takes the sandbox that `profile` describes. Chromium uses it too.
    fn sandbox_init(profile: *const c_char, flags: u64, error: *mut *mut c_char) -> c_int;
}

/// Nothing but the proxy, and none of the system's services that would look up a name, sign in, or fetch what a certificate names
/// for it. Without the last, Chromium goes by its own list of whom to trust, and not by what the user added or took away. A rule for all of the
/// network doesn't take back one before it that names a part, so each part is named.
fn rules(port: u16) -> String {
    let services = [
        "dnssd.service",
        "networkd",
        "AppSSO.service-xpc",
        "GSSCred",
        "nehelper",
        "ocspd",
        "trustd",
        "trustd.agent",
    ]
    .map(|s| format!("(global-name \"com.apple.{s}\")"));
    format!(
        r#"
(deny network*)
(deny network-outbound (remote ip "*:*"))
(deny network-bind network-inbound (local ip "*:*"))
(deny mach-lookup (global-name "org.h5l.kcm") {})
(allow network-outbound (remote tcp "localhost:{port}"))
"#,
        services.join(" ")
    )
}

/// Nor a socket in a folder, such as the one of the system's that looks up names. The engine's own process needs one, and gets no
/// others by the rules above; but this can't be taken back for one.
const SOCKETS: &str = "(deny network-outbound (remote unix-socket))\n(deny network-bind network-inbound (local unix-socket))\n";

/// All of the system's services that the engine's own process may ask. Others would do for it what the lock forbids: one downloads,
/// one opens an address in another app. Found by trying: without the first two it doesn't start. The rest are for copying and
/// pasting, and for whether the user let it have the microphone.
const SERVICES: [&str; 4] = [
    "com.apple.bsd.dirhelper",
    "com.apple.coreservices.launchservicesd",
    "com.apple.pasteboard.1",
    "com.apple.tccd",
];

/// As a text in a rule.
fn text(path: &Path) -> Result<String> {
    let path = path.to_str().ok_or(ErrorKind::InvalidInput)?;
    Ok(format!("\"{}\"", path.replace('\\', "\\\\").replace('"', "\\\"")))
}

/// The engine's own process: besides, it asks no service but those above, opens nothing in another app, and starts no program but
/// Chromium's others, which are in `app`. As those start outside the lock, it can't change anything there, nor put another folder
/// in its place.
fn profile(port: u16, app: &Path) -> Result<String> {
    let app = app.canonicalize()?;
    let others = text(&app.join("Contents/Frameworks"))?;
    let above = app
        .ancestors()
        .skip(1)
        .map(|a| Ok(format!("(literal {})", text(a)?)))
        .collect::<Result<String>>()?;
    let app = text(&app)?;
    // By a socket of this name Chromium knows whether another one uses the same folder. Other programs made with it have one too,
    // so it opens its own and connects to none.
    let own = r#"(allow network-bind network-inbound (regex #"/com\.neuralgtr\.browser-engine\.[^/]+/SingletonSocket$"))"#;
    let services = SERVICES.map(|s| format!("(global-name \"{s}\")")).join(" ");
    let asks = format!("(deny lsopen appleevent-send job-creation mach-lookup)\n(allow mach-lookup {services})");
    let start = format!("(deny process-exec*)\n(allow process-exec* (with no-sandbox) (subpath {others}))");
    let kept = format!("(deny file-write* file-link (subpath {app}))\n(deny file-write-unlink {above})");
    Ok(format!(
        "(version 1)\n(allow default)\n{}{asks}\n{own}\n{start}\n{kept}\n",
        rules(port)
    ))
}

fn take(profile: String) -> Result<()> {
    let profile = CString::new(profile)?;
    let mut why = std::ptr::null_mut();
    // SAFETY: the text ends with a zero and lives through the call, and `why` is a place for one pointer. What that points to is
    // never freed, as the process ends then.
    if unsafe { sandbox_init(profile.as_ptr(), 0, &mut why) } == 0 {
        return Ok(());
    }
    // SAFETY: after a failure it is null or a text that ends with a zero.
    let why = (!why.is_null()).then(|| unsafe { CStr::from_ptr(why) }.to_string_lossy().into_owned());
    Err(Error::other(why.unwrap_or_default()))
}

/// Whether the system really refuses, asked with nothing sent to anybody.
fn holds() -> bool {
    let refused = |r: Result<()>| r.is_err_and(|e| e.kind() == ErrorKind::PermissionDenied);
    refused(TcpStream::connect(("127.0.0.1", 1)).map(drop)) && refused(UdpSocket::bind(("127.0.0.1", 0)).map(drop))
}

/// Locks the engine's own process, before Chromium is there.
pub fn engine(port: u16, app: &Path) -> Result<()> {
    take(profile(port, app)?)?;
    if holds() { Ok(()) } else { Err(ErrorKind::PermissionDenied.into()) }
}

/// Chromium's sandbox for a process as it hands it over, with `more` at its end: how long all is, a 0, how long the profile is,
/// the profile, and the values it asks for. None when it isn't that: a 1 stands for one that is made already, and takes no more.
fn stricter(all: &[u8], more: &str) -> Option<Vec<u8>> {
    let (long, rest) = all.split_first_chunk::<8>()?;
    let rest = rest.strip_prefix(&[0])?;
    if u64::from_le_bytes(*long) != rest.len() as u64 + 1 {
        return None;
    }
    // Seven bits at a time, the lowest first.
    let ends = rest.iter().take(4).position(|b| b & 0x80 == 0)?;
    let long = rest[..=ends].iter().rev().fold(0usize, |n, b| n << 7 | usize::from(b & 0x7f));
    let (profile, values) = rest[ends + 1..].split_at_checked(long)?;
    if !profile.windows(11).any(|w| w == b"(version 1)") {
        return None;
    }
    let mut now = vec![0];
    let mut n = profile.len() + more.len();
    while n > 0x7f {
        now.push((n & 0x7f) as u8 | 0x80);
        n >>= 7;
    }
    now.push(n as u8);
    now.extend([profile, more.as_bytes(), values].concat());
    Some([&(now.len() as u64).to_le_bytes()[..], &now].concat())
}

/// What one of the other processes was started with, with a stricter sandbox where Chromium's lets it out.
fn with_rules(args: Vec<String>) -> Result<Vec<String>> {
    let no = || Error::from(ErrorKind::InvalidInput);
    let of = |name: &str| args.iter().find_map(|a| a.strip_prefix(name));
    let port: u16 = of(&format!("--{WAY_OUT}=")).and_then(|p| p.parse().ok()).ok_or_else(no)?;
    let given = of(SANDBOX).ok_or_else(no)?;
    let mut all = Vec::new();
    // By its path, a file that is open already is opened once more.
    let mut from = File::open(format!("/dev/fd/{}", given.parse::<u16>().map_err(|_| no())?))?;
    let mut long = [0; 8];
    from.read_exact(&mut long)?;
    let rest = u64::from_le_bytes(long);
    if rest > LONG {
        return Err(no());
    }
    all.extend(long);
    from.take(rest).read_to_end(&mut all)?;
    let all = stricter(&all, &(rules(port) + SOCKETS)).unwrap_or(all);
    let (read, mut write) = std::io::pipe()?;
    // More than a pipe holds may be left for later.
    std::thread::spawn(move || write.write_all(&all));
    let now = format!("{SANDBOX}{}", read.as_raw_fd());
    // Chromium closes it.
    let _ = read.into_raw_fd();
    Ok(args
        .into_iter()
        .map(|a| if a.starts_with(SANDBOX) { now.clone() } else { a })
        .collect())
}

/// Locks one of Chromium's other processes into its sandbox, or ends it.
pub fn other() {
    // Chromium has none for its notifications on a Mac, which nobody gets here.
    let Ok(args) = with_rules(std::env::args().collect()) else {
        eprintln!("A process without a sandbox isn't started.");
        std::process::exit(1);
    };
    let args: Vec<CString> = args.into_iter().map(|a| CString::new(a).expect("an argument")).collect();
    let mut line: Vec<*const c_char> = args.iter().map(|a| a.as_ptr()).collect();
    let args_of = cef::MainArgs {
        argc: line.len() as c_int,
        argv: line.as_mut_ptr().cast(),
    };
    let mut sandbox = cef::sandbox::Sandbox::new();
    sandbox.initialize(Args::from(args_of).as_main_args());
    // It stays until the process ends.
    std::mem::forget(sandbox);
    assert!(holds(), "this process isn't locked in");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        net::TcpListener,
        net::ToSocketAddrs,
        os::unix::net::{UnixListener, UnixStream},
        process::Command,
    };

    fn sandbox(kind: u8, profile: &[u8], values: &[u8]) -> Vec<u8> {
        let mut all = vec![kind];
        assert!((128..1 << 14).contains(&profile.len()));
        all.extend([profile.len() as u8 & 0x7f | 0x80, (profile.len() >> 7) as u8]);
        all.extend([profile, values].concat());
        [&(all.len() as u64).to_le_bytes()[..], &all].concat()
    }

    #[test]
    fn a_sandbox_gets_more_rules_at_its_end_and_anything_else_is_left() {
        let profile = [b"(version 1)".as_slice(), &[b' '; 200]].concat();
        let more = "x".repeat(20_000);
        let now = stricter(&sandbox(0, &profile, b"values"), &more).unwrap();
        let wanted = [profile.as_slice(), more.as_bytes(), b"values"].concat();
        assert_eq!(u64::from_le_bytes(now[..8].try_into().unwrap()), now.len() as u64 - 8);
        assert_eq!((now[8], &now[9..12]), (0, [0xf3u8, 0x9d, 0x01].as_slice()));
        assert_eq!(now[12..], wanted);
        let good = sandbox(0, &profile, b"values");
        for (what, all) in [
            ("nothing", vec![]),
            ("one that is made already", sandbox(1, &profile, b"")),
            ("one that is cut", good[..good.len() - 1].to_vec()),
            ("more than it says", [good.as_slice(), b"x"].concat()),
            ("a profile longer than all", sandbox(0, &profile, b"")[..100].to_vec()),
            ("something else", sandbox(0, &[b'x'; 200], b"")),
        ] {
            assert_eq!(stricter(&all, "x"), None, "{what}");
        }
    }

    #[test]
    fn a_process_that_says_too_little_doesnt_start() {
        for args in [
            &["--seatbelt-client=0"][..],
            &["--way-out=80"],
            &["--way-out=x", "--seatbelt-client=0"],
            &["--way-out=80", "--seatbelt-client=../0"],
        ] {
            assert!(with_rules(args.iter().map(|a| a.to_string()).collect()).is_err(), "{args:?}");
        }
    }

    unsafe extern "C" {
        static bootstrap_port: u32;
        /// `servers/bootstrap.h`: finds one of the system's services.
        fn bootstrap_look_up(from: u32, name: *const c_char, found: *mut u32) -> c_int;
    }

    /// Whether this process may ask that service.
    fn asks(name: &str) -> bool {
        let name = CString::new(name).unwrap();
        let mut found = 0;
        // SAFETY: the system sets the port before the program starts, the name ends with a zero, and `found` is a place for a port.
        unsafe { bootstrap_look_up(bootstrap_port, name.as_ptr(), &mut found) == 0 }
    }

    /// What Chromium lets its network part do, as far as it is about connections.
    const CHROMIUMS: &str = r#"(version 1)
(allow default)
(allow network-outbound (literal "/private/var/run/mDNSResponder") (remote tcp) (remote udp))
(allow network-bind network-inbound (local tcp) (local udp))
(allow mach-lookup (global-name "com.apple.dnssd.service") (global-name "com.apple.trustd.agent"))"#;

    /// A lock is for good, so each is tried in a process of its own: this program again, with only `locked` to run.
    #[test]
    fn a_locked_process_reaches_the_proxy_and_nothing_else() {
        let (proxy, other) = (TcpListener::bind("127.0.0.1:0").unwrap(), TcpListener::bind("127.0.0.1:0").unwrap());
        let port = |l: &TcpListener| l.local_addr().unwrap().port().to_string();
        // An app as the engine's is, in a folder that could be renamed.
        let folder = std::env::temp_dir().join(format!("ngtr-lock-{}", std::process::id()));
        let others = folder.join("above/an.app/Contents/Frameworks");
        std::fs::create_dir_all(&others).unwrap();
        std::fs::copy(std::env::current_exe().unwrap(), others.join("other")).unwrap();
        for whose in ["engine", "chromium"] {
            let done = Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "lock::tests::locked", "--ignored", "--nocapture"])
                .env("LOCK", format!("{whose} {} {}", port(&proxy), port(&other)))
                .current_dir(&folder)
                .output()
                .unwrap();
            let said = String::from_utf8_lossy(&done.stdout);
            assert!(
                done.status.success() && said.contains("1 passed"),
                "{whose}: {said}{}",
                String::from_utf8_lossy(&done.stderr)
            );
        }
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    #[ignore = "locks its process: started by the test above"]
    fn locked() {
        let lock = std::env::var("LOCK").unwrap();
        let [whose, proxy, other] = lock.split(' ').collect::<Vec<_>>()[..] else {
            panic!()
        };
        let (proxy, other): (u16, u16) = (proxy.parse().unwrap(), other.parse().unwrap());
        assert!(!holds());
        // The first downloads for others, the next two open things in other apps, and the last fetches what a certificate names.
        let others = [
            "nsurlsessiond",
            "CoreServices.coreservicesd",
            "lsd.open",
            "dnssd.service",
            "SecurityServer",
            "trustd.agent",
        ]
        .map(|s| format!("com.apple.{s}"));
        for service in &others {
            assert!(asks(service), "{service} isn't there without the lock either");
        }
        let folder = std::env::current_dir().unwrap();
        let app = folder.join("above/an.app");
        let program = app.join("Contents/Frameworks/other");
        match whose {
            "engine" => engine(proxy, &app).unwrap(),
            _ => take(CHROMIUMS.to_owned() + &rules(proxy) + SOCKETS).unwrap(),
        }
        assert!(holds());
        TcpStream::connect(("127.0.0.1", proxy)).unwrap();
        let no = |what: &str, e: Error| assert_eq!(e.kind(), ErrorKind::PermissionDenied, "{what}");
        no("another port here", TcpStream::connect(("127.0.0.1", other)).unwrap_err());
        no("the proxy's port elsewhere", TcpStream::connect(("192.0.2.1", proxy)).unwrap_err());
        no("a port for others", TcpListener::bind("127.0.0.1:0").unwrap_err());
        no("UDP", UdpSocket::bind("0.0.0.0:0").unwrap_err());
        no("the system's names", UnixStream::connect("/var/run/mDNSResponder").unwrap_err());
        assert!("neuralgtr.invalid:80".to_socket_addrs().is_err());
        assert!(!asks("com.apple.trustd.agent"));
        if whose == "engine" {
            for service in &others {
                assert!(!asks(service), "{service}");
            }
            for service in SERVICES {
                assert!(asks(service), "{service}");
            }
            // A socket's path has to be short.
            let own = std::env::temp_dir().join(format!("com.neuralgtr.browser-engine.{}", std::process::id()));
            let another = folder.join("another");
            std::fs::create_dir(&own).unwrap();
            std::fs::create_dir(&another).unwrap();
            let socket = own.join("SingletonSocket");
            let _open = UnixListener::bind(&socket).unwrap();
            no("a socket in a folder", UnixStream::connect(&socket).unwrap_err());
            no("another name", UnixListener::bind(own.join("other")).unwrap_err());
            no(
                "another program's",
                UnixListener::bind(another.join("SingletonSocket")).unwrap_err(),
            );
            std::fs::remove_dir_all(&own).unwrap();
            no("another program", Command::new("/usr/bin/true").status().unwrap_err());
            // One of its own starts outside the lock, to take one of its own. So none is put there or changed, by no way.
            assert!(Command::new(&program).arg("--list").output().unwrap().status.success());
            let mine = folder.join("mine");
            std::fs::write(&mine, "").unwrap();
            use std::fs::{hard_link, rename, write};
            no("a new program", write(app.join("Contents/Frameworks/mine"), "").unwrap_err());
            no(
                "a program moved in",
                rename(&mine, app.join("Contents/Frameworks/mine")).unwrap_err(),
            );
            no(
                "a program linked in",
                hard_link(&mine, app.join("Contents/Frameworks/mine")).unwrap_err(),
            );
            no(
                "a changed program",
                File::options().append(true).open(&program).map(drop).unwrap_err(),
            );
            no(
                "a second name for one, to change it there",
                hard_link(&program, folder.join("same")).unwrap_err(),
            );
            no("one more file in the app", write(app.join("Contents/mine"), "").unwrap_err());
            no("another app in its place", rename(&app, folder.join("old.app")).unwrap_err());
            no(
                "another folder above it",
                rename(folder.join("above"), folder.join("old")).unwrap_err(),
            );
        }
    }
}
