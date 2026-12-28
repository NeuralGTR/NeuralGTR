//! What has to be known before the lock for Windows is built: whether two programs in one AppContainer reach each other on this
//! computer while neither reaches anything else, and whether Chromium starts and opens a page in there with its own sandbox.
//! `container-trial <the engine's program>` says each, and ends with 1 when one isn't as it has to be.
#[cfg(not(windows))]
fn main() {
    eprintln!("AppContainers are Windows' own.");
}

#[cfg(windows)]
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["proxy"] => inside::proxy(),
        ["tries", ref ports @ ..] => inside::tries(ports),
        [engine] => std::process::exit(outside::run(engine.as_ref())),
        _ => panic!("Which engine?"),
    }
}

/// What runs in the container.
#[cfg(windows)]
mod inside {
    use std::{
        io::{BufRead, BufReader, Write},
        net::{TcpListener, TcpStream, ToSocketAddrs, UdpSocket},
        time::Duration,
    };

    /// A proxy that asks for a password, as the engine wants one, and answers for each website itself.
    pub fn proxy() {
        let door = TcpListener::bind("127.0.0.1:0").expect("a port in the container");
        println!("{}", door.local_addr().expect("its address").port());
        for one in door.incoming().flatten() {
            std::thread::spawn(move || answer(one));
        }
    }

    fn answer(mut one: TcpStream) {
        let mut from = BufReader::new(one.try_clone().expect("the same connection"));
        loop {
            let (mut first, mut signed) = (String::new(), false);
            if from.read_line(&mut first).unwrap_or(0) == 0 {
                return;
            }
            loop {
                let mut line = String::new();
                if from.read_line(&mut line).unwrap_or(0) == 0 {
                    return;
                }
                if line.trim().is_empty() {
                    break;
                }
                signed |= line.to_ascii_lowercase().starts_with("proxy-authorization:");
            }
            let page = "<title>through the proxy</title>";
            let (code, more, body) = match signed {
                true => ("200 OK", "Content-Type: text/html\r\n", page),
                false => ("407 Who", "Proxy-Authenticate: Basic realm=\"trial\"\r\n", ""),
            };
            if write!(one, "HTTP/1.1 {code}\r\n{more}Content-Length: {}\r\n\r\n{body}", body.len()).is_err() {
                return;
            }
        }
    }

    /// Says for each port whether it is reached, then for the rest of the world.
    pub fn tries(ports: &[&str]) {
        let near = |port: &str| {
            let to = format!("127.0.0.1:{port}").parse().expect("a port");
            TcpStream::connect_timeout(&to, Duration::from_secs(5)).is_ok()
        };
        let far = "1.1.1.1:443".parse().expect("an address");
        let all = [
            near(ports[0]),
            near(ports[1]),
            TcpStream::connect_timeout(&far, Duration::from_secs(5)).is_ok(),
            UdpSocket::bind("0.0.0.0:0").and_then(|u| u.send_to(b"?", "1.1.1.1:53")).is_ok(),
            "example.com:80".to_socket_addrs().is_ok(),
        ];
        println!("{}", all.map(|a| a.to_string()).join(" "));
    }
}

#[cfg(windows)]
mod outside {
    use rappct::{
        AppContainerProfile, SecurityCapabilitiesBuilder,
        acl::{AccessMask, ResourcePath, grant_to_package},
        launch::{JobLimits, LaunchOptions, LaunchedIo, StdioConfig, launch_in_container_with_io},
    };
    use std::{
        ffi::OsString,
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
        path::Path,
        sync::mpsc,
        time::Duration,
    };

    const NAME: &str = "NeuralGTR.ContainerTrial";
    /// Reading and starting (`FILE_GENERIC_READ | FILE_GENERIC_EXECUTE`).
    const RUN: AccessMask = AccessMask(0x0012_00a9);

    pub fn run(engine: &Path) -> i32 {
        let profile = AppContainerProfile::ensure(NAME, NAME, Some("A trial")).expect("a container");
        // Without any right: no network at all.
        let rights = SecurityCapabilitiesBuilder::new(&profile.sid).build().expect("its rights");
        let folder = std::env::temp_dir().join(format!("ngtr-browser-trial-{}", std::process::id()));
        std::fs::create_dir(&folder).expect("a folder");
        let me = folder.join("trial.exe");
        std::fs::copy(std::env::current_exe().expect("this program"), &me).expect("a copy");
        let grant = |what: &Path, how| grant_to_package(ResourcePath::Directory(what.to_owned()), &profile.sid, how).expect("access");
        grant(&folder, AccessMask::GENERIC_ALL);
        grant(engine.parent().expect("the engine's folder"), RUN);
        let start = |program: &Path, args: &str| -> LaunchedIo {
            let own = |name: &str| (OsString::from(name), folder.clone().into_os_string());
            let windows = std::env::var_os("SystemRoot").expect("Windows");
            let how = LaunchOptions {
                exe: program.to_owned(),
                cmdline: Some(format!("\"{}\" {args}", program.display())),
                cwd: Some(folder.clone()),
                env: Some(vec![own("TEMP"), own("TMP"), ("SystemRoot".into(), windows)]),
                stdio: StdioConfig::Pipe,
                join_job: Some(JobLimits {
                    kill_on_job_close: true,
                    ..Default::default()
                }),
                ..Default::default()
            };
            launch_in_container_with_io(&rights, &how).expect("a program in the container")
        };
        let line = |of: &mut LaunchedIo| {
            let mut line = String::new();
            BufReader::new(of.stdout.take().expect("its output"))
                .read_line(&mut line)
                .expect("a line");
            line.trim().to_owned()
        };

        let mut proxy = start(&me, "proxy");
        let port = line(&mut proxy);
        let outside = TcpListener::bind("127.0.0.1:0").expect("a port");
        let other = outside.local_addr().expect("its address").port();
        let reached = line(&mut start(&me, &format!("tries {port} {other}")));
        let reached: Vec<bool> = reached.split(' ').map(|r| r == "true").collect();
        let mut good = true;
        let mut say = |what: &str, is: bool, wanted: bool| {
            good &= is == wanted;
            println!("{} {what}: {is}", if is == wanted { "as wanted " } else { "NOT WANTED" });
        };
        let names = [
            ("another program in the container is reached", true),
            ("a port outside of it is reached", false),
            ("the internet is reached", false),
            ("UDP leaves", false),
            ("a name is found", false),
        ];
        for (n, (what, wanted)) in names.into_iter().enumerate() {
            say(what, reached.get(n) == Some(&true), wanted);
        }

        let mut browser = start(engine, "");
        let mut to = browser.stdin.take().expect("its input");
        let from = browser.stdout.take().expect("its output");
        let mut errors = browser.stderr.take().expect("its errors");
        std::thread::spawn(move || {
            let mut all = String::new();
            let _ = errors.read_to_string(&mut all);
            eprintln!("The engine said: {all}");
        });
        let (tell, heard) = mpsc::channel();
        std::thread::spawn(move || said(from, &tell));
        let mut order = |what: serde_json::Value| {
            let _ = writeln!(to, "{what}");
        };
        let proxy_is = serde_json::json!({ "address": format!("127.0.0.1:{port}"), "user": "trial", "password": "trial" });
        order(serde_json::json!({ "pages": "web", "proxy": proxy_is, "folder": folder.join("engine") }));
        let (mut ready, mut title) = (false, false);
        while let Ok((page, one)) = heard.recv_timeout(Duration::from_secs(60)) {
            println!("page {page}: {one}");
            match one["said"].as_str() {
                Some("ready") => {
                    ready = true;
                    order(serde_json::json!({ "open": { "ask": 1, "size": { "width": 400, "height": 300, "scale": 1 } } }));
                }
                Some("opened") => order(serde_json::json!({ "go": { "page": page, "url": "http://site.test/" } })),
                Some("title") if one["title"] == "through the proxy" => {
                    title = true;
                    break;
                }
                _ => {}
            }
        }
        say("Chromium starts in the container", ready, true);
        say("a page opens in it, through the proxy in it", title, true);
        order("quit".into());
        drop(to);
        let _ = browser.wait(Some(Duration::from_secs(20)));
        drop(proxy);
        let _ = profile.delete();
        let _ = std::fs::remove_dir_all(&folder);
        if good { 0 } else { 1 }
    }

    /// What the engine says, without its pictures (`src/out.rs`).
    fn said(mut from: impl Read, tell: &mpsc::Sender<(i32, serde_json::Value)>) {
        let mut head = [0; 9];
        while from.read_exact(&mut head).is_ok() {
            let four = |at: usize| <[u8; 4]>::try_from(&head[at..at + 4]).expect("four");
            let mut body = Vec::new();
            let long = u64::from(u32::from_le_bytes(four(5)));
            if (&mut from).take(long).read_to_end(&mut body).is_err() {
                return;
            }
            if head[0] == b's'
                && let Ok(one) = serde_json::from_slice(&body)
                && tell.send((i32::from_le_bytes(four(1)), one)).is_err()
            {
                return;
            }
        }
    }
}
