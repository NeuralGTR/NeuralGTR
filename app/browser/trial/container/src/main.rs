//! What has to be known before the lock for Windows is built: whether two programs in one AppContainer reach each other on this
//! computer while neither reaches anything else, and whether Chromium starts and opens a page in there with its own sandbox.
//! `container-trial <the engine's program>` says each, and ends with 1 when one isn't as it has to be. Nothing ends it before the last
//! answer, and each try is made outside of the container too: one that fails there as well says nothing about the container.
#[cfg(not(windows))]
fn main() {
    eprintln!("AppContainers are Windows' own.");
}

#[cfg(windows)]
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["proxy"] => inside::proxy(),
        ["tries", ref what @ ..] => inside::tries(what),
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

    /// Says what works. `what`: the port of a proxy beside it, one of a program that is always outside, and a folder of the engine's, one of its
    /// own, one that nobody gave it, and an address for a UDP packet.
    pub fn tries(what: &[&str]) {
        let near = |port: &str| {
            let to = format!("127.0.0.1:{port}").parse().expect("a port");
            TcpStream::connect_timeout(&to, Duration::from_secs(5)).is_ok()
        };
        let far = "1.1.1.1:443".parse().expect("an address");
        let [proxy, other, engine, own, strange, far_udp] = what[..] else {
            panic!("Six things")
        };
        // Whether it arrives is said outside.
        let _ = UdpSocket::bind("0.0.0.0:0").and_then(|u| u.send_to(b"near", format!("127.0.0.1:{other}")));
        // The engine puts this in the place of its pipes to the app, and Chromium's log goes there.
        let nothing = |name: &str, read, write| match std::fs::File::options().read(read).write(write).open(name) {
            Ok(_) => "opens".to_owned(),
            Err(e) => e.to_string(),
        };
        let all = serde_json::json!({
            "nothing": [nothing(r"\\.\NUL", true, true), nothing(r"\\.\NUL", true, false), nothing(r"\\.\NUL", false, true), nothing("NUL", true, true)],
            "contained": rappct::token::query_current_process_token().is_ok_and(|t| t.is_appcontainer),
            "proxy": near(proxy),
            "other": near(other),
            "internet": TcpStream::connect_timeout(&far, Duration::from_secs(5)).is_ok(),
            // Whether it leaves this computer is seen outside: Windows says yes to one that it throws away.
            "udp": UdpSocket::bind("0.0.0.0:0").and_then(|u| u.send_to(b"?", far_udp)).is_ok(),
            "name": "example.com:80".to_socket_addrs().is_ok(),
            "reads-engine": std::fs::read_dir(engine).is_ok(),
            "writes-engine": std::fs::write(format!("{engine}/written"), "").is_ok(),
            "writes-own": std::fs::write(format!("{own}/written"), "").is_ok(),
            "reads-strange": std::fs::read(format!("{strange}/secret")).is_ok(),
            "environment": std::env::vars_os().map(|(name, _)| name.to_string_lossy().into_owned()).collect::<Vec<_>>(),
        });
        println!("{all}");
    }
}

#[cfg(windows)]
mod outside {
    use rappct::{
        AppContainerProfile, KnownCapability, SecurityCapabilities, SecurityCapabilitiesBuilder,
        acl::{AccessMask, ResourcePath, grant_to_package},
        launch::{JobLimits, LaunchOptions, StdioConfig, launch_in_container_with_io},
    };
    use serde_json::{Value, json};
    use std::{
        ffi::OsString,
        io::{BufRead, BufReader, Read, Write},
        net::{Ipv4Addr, TcpListener, UdpSocket},
        path::Path,
        process::{Command, Stdio},
        sync::mpsc,
        time::{Duration, Instant},
    };

    const NAME: &str = "NeuralGTR.ContainerTrial";
    /// Reading and starting (`FILE_GENERIC_READ | FILE_GENERIC_EXECUTE`).
    const RUN: AccessMask = AccessMask(0x0012_00a9);
    const LONG: Duration = Duration::from_secs(60);
    /// Addresses that belong to nobody (RFC 5737): where the container's UDP packet goes, and the one from outside of it.
    const FAR: [[u8; 4]; 2] = [[192, 0, 2, 77], [192, 0, 2, 78]];
    /// A right that nothing in Windows asks for.
    const NOTHING: &str = "neuralGtrTrialNothing";

    /// Chromium's processes then share the desktop that the engine has. Only to see what else is in the way, never for the app.
    /// The sandbox that Chromium uses is the one in the program that loads it, not libcef's own copy.
    const NO_DESKTOP: &str = "eb ngtr_browser_exe!sandbox::BrokerServicesBase::CreateAlternateDesktop 31 c0 c3; eb ngtr_browser_exe!sandbox::ConfigBase::SetDesktop c3";
    /// What Windows answers when Chromium wants its own desktop, and where it stops.
    const WHICH: &str = "sxd eh; bp ngtr_browser_exe!sandbox::BrokerServicesBase::CreateAlternateDesktop; g; .echo WANTED; bp USER32!CreateWindowStationW; bp USER32!CreateDesktopW; g; .echo ASKED; kn 3; gu; r rax; dd @$teb+68 L1; g; .echo NEXT; kn 3; gu; r rax; dd @$teb+68 L1; g; .lastevent; kn 6; q";

    type Environment = Vec<(OsString, OsString)>;

    /// A program that runs, in the container or not.
    struct Running {
        pid: u32,
        to: Box<dyn Write + Send>,
        from: Option<Box<dyn Read + Send>>,
        errors: Option<Box<dyn Read + Send>>,
        /// Waits for its end, or ends it and what it started. Gives how it ended.
        end: Box<dyn FnOnce(Duration) -> String>,
    }

    impl Running {
        /// The first line that it says.
        fn line(&mut self) -> Result<String, String> {
            let from = self.from.take().ok_or("it was read before")?;
            let (tell, heard) = mpsc::channel();
            std::thread::spawn(move || {
                let mut line = String::new();
                let _ = BufReader::new(from).read_line(&mut line);
                let _ = tell.send(line.trim().to_owned());
            });
            match heard.recv_timeout(LONG) {
                Ok(line) if !line.is_empty() => Ok(line),
                Ok(_) => Err("it ended without a word".into()),
                Err(_) => Err("it said nothing for a minute".into()),
            }
        }
    }

    /// `rights`: those of the container that it runs in, or none for outside of any.
    fn start(
        rights: Option<&SecurityCapabilities>,
        program: &Path,
        args: &[String],
        folder: &Path,
        env: &Environment,
    ) -> Result<Running, String> {
        let Some(rights) = rights else {
            let mut child = Command::new(program)
                .args(args)
                .env_clear()
                .envs(env.iter().cloned())
                .current_dir(folder)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .map_err(|e| e.to_string())?;
            return Ok(Running {
                pid: child.id(),
                to: Box::new(child.stdin.take().ok_or("no input")?),
                from: child.stdout.take().map(|f| Box::new(f) as _),
                errors: child.stderr.take().map(|f| Box::new(f) as _),
                end: Box::new(move |most| {
                    let since = Instant::now();
                    while since.elapsed() < most {
                        if let Ok(Some(how)) = child.try_wait() {
                            return how.to_string();
                        }
                        std::thread::sleep(Duration::from_millis(50));
                    }
                    let _ = Command::new("taskkill")
                        .args(["/T", "/F", "/PID", &child.id().to_string()])
                        .output();
                    "it was still there".into()
                }),
            });
        };
        let quoted: String = args.iter().map(|a| format!(" \"{a}\"")).collect();
        let how = LaunchOptions {
            exe: program.to_owned(),
            cmdline: Some(format!("\"{}\"{quoted}", program.display())),
            cwd: Some(folder.to_owned()),
            env: Some(env.clone()),
            stdio: StdioConfig::Pipe,
            join_job: Some(JobLimits {
                kill_on_job_close: true,
                ..Default::default()
            }),
            ..Default::default()
        };
        let mut its = launch_in_container_with_io(rights, &how).map_err(|e| format!("{e:?}"))?;
        Ok(Running {
            pid: its.pid,
            to: Box::new(its.stdin.take().ok_or("no input")?),
            from: its.stdout.take().map(|f| Box::new(f) as _),
            errors: its.stderr.take().map(|f| Box::new(f) as _),
            end: Box::new(move |most| match its.wait(Some(most)) {
                Ok(code) => format!("code {code:#x}"),
                Err(_) => "it was still there".into(),
            }),
        })
    }

    /// The answers, and whether each is as it has to be.
    struct Answers(bool);

    impl Answers {
        fn say(&mut self, what: &str, is: bool, wanted: bool) {
            self.0 &= is == wanted;
            println!("{} {what}: {is}", if is == wanted { "as wanted " } else { "NOT WANTED" });
        }

        fn failed(&mut self, what: &str, why: &str) {
            self.0 = false;
            println!("NOT WANTED {what}: {why}");
        }
    }

    /// Everything that is tried, once in the container and once outside of it.
    struct Trial<'a> {
        me: &'a Path,
        engine: &'a Path,
        folder: &'a Path,
        strange: &'a Path,
        env: &'a Environment,
        /// What a debugger changes in the engine before its first order, only to see how far it would come then.
        change: Option<&'a str>,
    }

    impl Trial<'_> {
        /// A proxy, and what a second program beside it says.
        fn tries(&self, rights: Option<&SecurityCapabilities>) -> Result<(Running, String, Value), String> {
            let mut proxy = start(rights, self.me, &["proxy".into()], self.folder, self.env)?;
            let port = proxy.line()?;
            let other = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
            let its = other.local_addr().map_err(|e| e.to_string())?.port();
            let calls = UdpSocket::bind(("127.0.0.1", its)).map_err(|e| e.to_string())?;
            let plain = |p: &Path| p.display().to_string();
            let beside = plain(self.engine.parent().ok_or("the engine has no folder")?);
            let args = [
                "tries".into(),
                port.clone(),
                its.to_string(),
                beside,
                plain(self.folder),
                plain(self.strange),
                format!("{}:9", Ipv4Addr::from(FAR[usize::from(rights.is_none())])),
            ];
            let mut all: Value =
                serde_json::from_str(&start(rights, self.me, &args, self.folder, self.env)?.line()?).map_err(|e| e.to_string())?;
            let _ = calls.set_read_timeout(Some(Duration::from_secs(2)));
            all["udp-arrived"] = calls.recv(&mut [0; 9]).is_ok().into();
            Ok((proxy, port, all))
        }

        /// The engine with a page through the proxy: whether it began, whether the page came, and its processes at that time.
        fn page(&self, rights: Option<&SecurityCapabilities>, port: &str) -> Result<(bool, bool, Vec<String>), String> {
            let mut its = start(rights, self.engine, &[], self.folder, self.env)?;
            if let Some(change) = self.change {
                let what = format!(".echo BEGINS; {change}; .echo CHANGED; qd");
                let said = debugger(its.pid, &what, Duration::from_secs(200), || {}).ok_or("no debugger here")?;
                println!("  | {}", said.trim().replace('\n', "\n  | "));
            }
            let from = its.from.take().ok_or("no output")?;
            let mut errors = its.errors.take().ok_or("no errors")?;
            let reads = std::thread::spawn(move || {
                let mut all = Vec::new();
                let _ = errors.read_to_end(&mut all);
                String::from_utf8_lossy(&all).into_owned()
            });
            let (tell, heard) = mpsc::channel();
            std::thread::spawn(move || said(from, &tell));
            let mut to = its.to;
            let mut order = |what: Value| drop(writeln!(to, "{what}"));
            let proxy = json!({ "address": format!("127.0.0.1:{port}"), "user": "trial", "password": "trial" });
            order(json!({ "pages": "web", "proxy": proxy, "folder": self.folder }));
            let (mut ready, mut title, since) = (false, false, Instant::now());
            while let Some(left) = LONG.checked_sub(since.elapsed())
                && let Ok((page, one)) = heard.recv_timeout(left)
            {
                println!("  page {page}: {one}");
                match one["said"].as_str() {
                    Some("ready") => {
                        ready = true;
                        order(json!({ "open": { "ask": 1, "size": { "width": 400, "height": 300, "scale": 1 } } }));
                    }
                    Some("opened") => order(json!({ "go": { "page": page, "url": "http://site.test/" } })),
                    Some("title") if one["title"] == "through the proxy" => {
                        title = true;
                        break;
                    }
                    _ => {}
                }
            }
            let there = processes(its.pid);
            order("quit".into());
            drop(to);
            println!("  its end: {}", (its.end)(Duration::from_secs(20)));
            // One that is still held open by a process that stayed is no reason to wait for ever.
            let since = Instant::now();
            while !reads.is_finished() && since.elapsed() < Duration::from_secs(5) {
                std::thread::sleep(Duration::from_millis(50));
            }
            if reads.is_finished() {
                println!("  its errors: {}", reads.join().unwrap_or_default().trim());
            }
            Ok((ready, title, there))
        }

        /// The same, with what is wanted of it.
        fn judged(&self, answers: &mut Answers, what: &str, rights: Option<&SecurityCapabilities>, port: &str) {
            println!(" {what}:");
            let since = Instant::now();
            match self.page(rights, port) {
                Ok((ready, title, there)) => {
                    println!("  its processes: {there:#?}");
                    answers.say(&format!("Chromium starts {what}"), ready, true);
                    answers.say(&format!("a page opens {what}, through the proxy beside it"), title, true);
                    // Chromium starts none without its sandbox but by this option. It doesn't show how strong that one is in here.
                    let locked = there.iter().any(|p| p.contains("--type=renderer")) && !there.iter().any(|p| p.contains("--no-sandbox"));
                    answers.say(&format!("Chromium's own sandbox is on for a page {what}"), locked, true);
                    if !title {
                        // Windows writes it down a moment later.
                        std::thread::sleep(Duration::from_secs(5));
                        println!("  what Windows noted of it: {}", crashes(since.elapsed().as_secs() + 1));
                    }
                }
                Err(why) => answers.failed(&format!("the engine {what}"), &why),
            }
        }
    }

    /// The options of each of an engine's processes that say what it is and how it is locked in.
    fn processes(engine: u32) -> Vec<String> {
        let ask = format!("Get-CimInstance Win32_Process -Filter \"ParentProcessId={engine}\" | ForEach-Object {{ $_.CommandLine }}");
        let all = Command::new("powershell").args(["-NoProfile", "-Command", &ask]).output();
        let all = all.map(|a| String::from_utf8_lossy(&a.stdout).into_owned()).unwrap_or_default();
        let tells = |part: &&str| {
            ["--type=", "--utility-sub-type=", "--service-sandbox-type=", "--no-sandbox"]
                .iter()
                .any(|t| part.starts_with(t))
        };
        all.lines()
            .map(|line| line.split_whitespace().filter(tells).collect::<Vec<_>>().join(" "))
            .filter(|line| !line.is_empty())
            .collect()
    }

    /// What Windows noted of programs that crashed in the last `seconds`: in which file, and where in it.
    fn crashes(seconds: u64) -> String {
        let ask = format!(
            "Get-WinEvent -ErrorAction SilentlyContinue -FilterHashtable @{{LogName='Application'; ProviderName='Application Error'; \
             StartTime=(Get-Date).AddSeconds(-{seconds})}} | ForEach-Object {{ $_.Message }}"
        );
        said_by("powershell", &["-NoProfile", "-Command", &ask])
    }

    /// Who may do what with the engine's folder and two of its files.
    fn rights_of(engine: &Path) -> String {
        [engine.parent().unwrap_or(engine), engine, &engine.with_file_name("libcef.dll")]
            .map(|file| said_by("icacls", &[&file.display().to_string()]))
            .join("\n")
    }

    fn said_by(program: &str, args: &[&str]) -> String {
        match Command::new(program).args(args).output() {
            Ok(o) => format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))
                .trim()
                .to_owned(),
            Err(e) => format!("{program}: {e}"),
        }
    }

    /// Has a debugger do something with a program, and gives what it said once it is done. None where there is no debugger.
    fn debugger(pid: u32, what: &str, most: Duration, meanwhile: impl FnOnce()) -> Option<String> {
        let (cdb, symbols) = (std::env::var_os("TRIAL_CDB")?, std::env::var_os("TRIAL_SYMBOLS")?);
        let log = std::env::temp_dir().join(format!("cdb-{pid}.txt"));
        let child = Command::new(cdb)
            .args(["-p", &pid.to_string(), "-lines", "-y"])
            .arg(symbols)
            .arg("-logo")
            .arg(&log)
            .args(["-c", what])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        let mut child = child.map_err(|why| println!("  the debugger: {why}")).ok()?;
        meanwhile();
        let since = Instant::now();
        while since.elapsed() < most && !matches!(child.try_wait(), Ok(Some(_))) {
            std::thread::sleep(Duration::from_millis(500));
        }
        let _ = child.kill();
        let text = String::from_utf8_lossy(&std::fs::read(&log).unwrap_or_default()).into_owned();
        // What it says before its first command is about itself.
        Some(text.split_once("BEGINS").map_or(text.clone(), |(_, rest)| rest.to_owned()))
    }

    /// Starts the engine in the container, and has a debugger say where it stops itself, and why.
    fn debugged(engine: &Path, rights: &SecurityCapabilities, folder: &Path, env: &Environment, port: &str, what: &str, most: Duration) {
        println!(" debugged: {}", engine.display());
        let mut its = match start(Some(rights), engine, &[], folder, env) {
            Ok(its) => its,
            Err(why) => return println!("  {why}"),
        };
        let proxy = json!({ "address": format!("127.0.0.1:{port}"), "user": "trial", "password": "trial" });
        let order = json!({ "pages": "web", "proxy": proxy, "folder": folder });
        let what = format!(".echo BEGINS; {what}");
        // It waits for its first order until then.
        let said = debugger(its.pid, &what, most, || {
            std::thread::sleep(Duration::from_secs(20));
            let _ = writeln!(its.to, "{order}");
        });
        println!("  its end: {}", (its.end)(Duration::from_secs(5)));
        for line in said
            .unwrap_or("no debugger here".into())
            .lines()
            .filter(|l| !l.starts_with("ModLoad"))
        {
            println!("  | {line}");
        }
    }

    /// Everything in a folder, to another one.
    fn copy(from: &Path, to: &Path) -> std::io::Result<()> {
        std::fs::create_dir_all(to)?;
        for one in std::fs::read_dir(from)? {
            let one = one?;
            let its = to.join(one.file_name());
            if one.file_type()?.is_dir() {
                copy(&one.path(), &its)?;
            } else {
                std::fs::copy(one.path(), its)?;
            }
        }
        Ok(())
    }

    /// With each name more that a program may need to be started in a container, from the fewest on. The engine must see nothing of the user's
    /// environment, so a value is its own folder where that is enough. Windows is said to need `LOCALAPPDATA`, to put the container's in its place.
    fn environments(folder: &Path) -> Vec<(&'static str, Environment)> {
        let own = |name: &str| (OsString::from(name), folder.as_os_str().to_owned());
        let real = |name: &str| std::env::var_os(name).map(|v| (OsString::from(name), v));
        let least: Environment = [own("TEMP"), own("TMP")].into_iter().chain(real("SystemRoot")).collect();
        let and = |more: Vec<Option<(OsString, OsString)>>| least.iter().cloned().chain(more.into_iter().flatten()).collect();
        vec![
            ("as the app gives it today", least.clone()),
            ("and LOCALAPPDATA, its own folder", and(vec![Some(own("LOCALAPPDATA"))])),
            // Windows says that a list of names has to be sorted.
            (
                "and LOCALAPPDATA, its own folder, sorted",
                [own("LOCALAPPDATA")]
                    .into_iter()
                    .chain(real("SystemRoot"))
                    .chain([own("TEMP"), own("TMP")])
                    .collect(),
            ),
            ("and LOCALAPPDATA, the user's", and(vec![real("LOCALAPPDATA")])),
            (
                "and LOCALAPPDATA, its own folder, and the processor's name",
                and(vec![Some(own("LOCALAPPDATA")), real("PROCESSOR_ARCHITECTURE")]),
            ),
            (
                "and LOCALAPPDATA, USERPROFILE and APPDATA, its own folder",
                and(["LOCALAPPDATA", "USERPROFILE", "APPDATA"].map(|n| Some(own(n))).to_vec()),
            ),
            (
                "and the user's, with those of the system",
                and([
                    "LOCALAPPDATA",
                    "USERPROFILE",
                    "APPDATA",
                    "SystemDrive",
                    "windir",
                    "PATH",
                    "ProgramData",
                ]
                .map(real)
                .to_vec()),
            ),
        ]
    }

    /// The packets that leave this computer, as Windows itself sees them.
    struct Watch(std::path::PathBuf);

    impl Watch {
        fn start(folder: &Path) -> Watch {
            let file = folder.join("packets.etl");
            let its = file.display().to_string();
            pktmon(&["start", "--capture", "--comp", "nics", "--type", "flow", "--file-name", &its]);
            Watch(file)
        }
        /// The file with all of them, as it is: a packet's address is in it as four bytes. (As text the packet from outside wasn't found either.)
        fn end(self) -> Vec<u8> {
            pktmon(&["stop"]);
            std::fs::read(&self.0).unwrap_or_default()
        }
    }
    fn pktmon(args: &[&str]) {
        match Command::new("pktmon").args(args).output() {
            Ok(o) if o.status.success() => {}
            Ok(o) => println!("  pktmon {}: {}", args[0], String::from_utf8_lossy(&o.stdout).trim()),
            Err(e) => println!("  pktmon {}: {e}", args[0]),
        }
    }

    pub fn run(engine: &Path) -> i32 {
        let profile = AppContainerProfile::ensure(NAME, NAME, Some("A trial")).expect("a container");
        // Without any right there is no network at all. The second has one that nothing asks for.
        let none = SecurityCapabilitiesBuilder::new(&profile.sid).build().expect("its rights");
        let named = SecurityCapabilitiesBuilder::new(&profile.sid)
            .with_named(&[NOTHING])
            .build()
            .expect("a right to nothing");
        let all = std::env::temp_dir().join(format!("container-trial-{}", std::process::id()));
        // The engine takes only one with such a name for its own, and empties it at its end.
        let [programs, contained, free, strange, before, again] = [
            "programs",
            "ngtr-browser-contained",
            "ngtr-browser-free",
            "strange",
            "ngtr-browser-before",
            "ngtr-browser-again",
        ]
        .map(|n| all.join(n));
        for one in [&programs, &contained, &free, &strange, &before, &again] {
            std::fs::create_dir_all(one).expect("a folder");
        }
        std::fs::write(strange.join("secret"), "x").expect("a file");
        let me = programs.join("trial.exe");
        std::fs::copy(std::env::current_exe().expect("this program"), &me).expect("a copy");
        let mut answers = Answers(true);

        println!("\n0. The engine as the app starts it, before any of its files' rights change");
        let least = |folder: &Path| environments(folder).remove(0).1;
        let plainly = |answers: &mut Answers, what: &str, engine: &Path, folder: &Path| {
            let env = least(folder);
            let its = Trial {
                me: &me,
                engine,
                folder,
                strange: &strange,
                env: &env,
                change: None,
            };
            let proxy = start(None, &me, &["proxy".into()], folder, &env).and_then(|mut p| p.line().map(|port| (p, port)));
            match proxy {
                Ok((proxy, port)) => {
                    its.judged(answers, what, None, &port);
                    (proxy.end)(Duration::ZERO);
                }
                Err(why) => answers.failed(&format!("a proxy {what}"), &why),
            }
        };
        println!("{}", rights_of(engine));
        plainly(&mut answers, "outside, with nothing changed", engine, &before);
        plainly(&mut answers, "outside, a second time", engine, &again);

        let grant = |what: &Path, how| grant_to_package(ResourcePath::Directory(what.to_owned()), &profile.sid, how).expect("access");
        grant(&contained, AccessMask::GENERIC_ALL);
        grant(&programs, RUN);
        // The engine itself stays as it is. Its copies lie beside it, each with its rights given in another way.
        let from = engine.parent().expect("the engine's folder");
        let copy_at = |name: &str| from.with_file_name(format!("container-trial-{name}"));
        let [plain, every, right] = ["plain", "every", "right"].map(copy_at);
        let icacls = |folder: &Path, who: &str| {
            let who = format!("*{who}:(OI)(CI)(RX)");
            println!("  icacls: {}", said_by("icacls", &[&folder.display().to_string(), "/grant", &who]));
        };
        for to in [&plain, &every, &right] {
            copy(from, to).expect("a copy of the engine");
        }
        // Every container, as Windows itself has it for its programs: an entry for this container's own name kept Chromium's other
        // processes from starting, outside of it too.
        icacls(&every, "S-1-15-2-1");
        icacls(&every, "S-1-15-2-2");
        // Whoever has the right that nothing asks for.
        icacls(&right, &named.caps[0].sid_sddl);
        let program = engine.file_name().expect("the engine's name");
        let given_engine = every.join(program);

        println!("\n1. What a program needs to start in the container");
        let mut enough = None;
        for (how_much, rights) in [("without any right", &none), ("with a right to nothing", &named)] {
            println!(" {how_much}:");
            for (what, env) in environments(&contained) {
                let how = start(Some(rights), &me, &["proxy".into()], &contained, &env).and_then(|mut p| p.line());
                println!("  {what}: {}", how.as_ref().map_or_else(String::as_str, |_| "it starts"));
                if how.is_ok() && enough.is_none() {
                    enough = Some((rights, env));
                }
            }
        }
        answers.say("a program starts in the container", enough.is_some(), true);
        // Even so the rest is tried, as it says more.
        let (rights, env) = enough.unwrap_or_else(|| (&none, environments(&contained).remove(1).1));
        let trial = |folder, env| Trial {
            me: &me,
            engine: &given_engine,
            folder,
            strange: &strange,
            env,
            change: None,
        };
        // The same names, with a folder of its own.
        let free_env: Environment = env
            .iter()
            .map(|(name, value)| {
                (
                    name.clone(),
                    if value == contained.as_os_str() {
                        free.clone().into_os_string()
                    } else {
                        value.clone()
                    },
                )
            })
            .collect();

        println!("\n2. What is reached from the container");
        let watch = Watch::start(&all);
        let inside = trial(&contained, &env);
        let there = inside.tries(Some(rights));
        match &there {
            Ok((_, _, all)) => {
                println!("  {all}");
                for (key, what, wanted) in [
                    ("contained", "it says itself that it is in a container", true),
                    ("proxy", "another program in the container is reached", true),
                    ("other", "a port outside of it is reached", false),
                    ("udp-arrived", "UDP reaches a port outside of it", false),
                    ("internet", "the internet is reached", false),
                    ("name", "a name is found", false),
                    ("reads-engine", "the engine's files are read", true),
                    ("writes-engine", "a file is written beside the engine", false),
                    ("writes-own", "a file is written to its own folder", true),
                    ("reads-strange", "a file is read that nobody gave it", false),
                ] {
                    answers.say(what, all[key] == true, wanted);
                }
            }
            Err(why) => answers.failed("two programs in the container", why),
        }

        println!("\n3. The same outside of it, where all but the first has to work, or the try itself is wrong");
        let outside = trial(&free, &free_env);
        let beside = outside.tries(None);
        match &beside {
            Ok((_, _, all)) => {
                println!("  {all}");
                for key in [
                    "proxy",
                    "other",
                    "udp-arrived",
                    "internet",
                    "udp",
                    "name",
                    "reads-engine",
                    "writes-engine",
                    "writes-own",
                    "reads-strange",
                ] {
                    answers.say(&format!("{key} outside"), all[key] == true, true);
                }
            }
            Err(why) => answers.failed("two programs outside", why),
        }
        std::thread::sleep(Duration::from_secs(1));
        let packets = watch.end();
        println!("  {} bytes of packets", packets.len());
        for (address, what, wanted) in [(FAR[0], "of the container", false), (FAR[1], "outside", true)] {
            answers.say(
                &format!("a UDP packet {what} leaves this computer"),
                packets.windows(4).any(|four| four == address),
                wanted,
            );
        }

        println!("\n4. The same in a container with rights to networks, only to know");
        let caps = [KnownCapability::InternetClient, KnownCapability::PrivateNetworkClientServer];
        match SecurityCapabilitiesBuilder::new(&profile.sid).with_known(&caps).build() {
            Ok(more) => match inside.tries(Some(&more)) {
                Ok((_, _, all)) => println!("  {all}"),
                Err(why) => println!("  {why}"),
            },
            Err(why) => println!("  {why:?}"),
        }

        println!("\n5. The engine");
        // Without a proxy it says at least whether it begins.
        let port = |of: &Result<(Running, String, Value), String>| of.as_ref().map_or("9".to_owned(), |(_, port, _)| port.clone());
        for (how, its) in [
            ("a copy without other rights", &plain),
            ("a copy for every container", &every),
            ("a copy for the right to nothing", &right),
        ] {
            let engine = its.join(program);
            println!("\n {how}:\n{}", rights_of(&engine));
            // The first is only to compare with: the container may not even read it.
            for one in [&free, &contained] {
                let _ = std::fs::remove_dir_all(one);
                std::fs::create_dir_all(one).expect("a folder");
            }
            grant(&contained, AccessMask::GENERIC_ALL);
            plainly(&mut answers, &format!("outside, {how}"), &engine, &free);
            if its != &plain {
                let its = Trial {
                    engine: &engine,
                    ..trial(&contained, &env)
                };
                its.judged(&mut answers, &format!("in the container, {how}"), Some(&named), &port(&there));
            }
        }
        let first = every.join(program);
        debugged(&first, &named, &contained, &env, &port(&there), WHICH, Duration::from_secs(120));
        // And where it stops next, if it does.
        let next = format!("{NO_DESKTOP}; sxd eh; g; .lastevent; r; kn 40; q");
        debugged(&first, &named, &contained, &env, &port(&there), &next, Duration::from_secs(60));
        // As if Chromium had made the place for its sandbox's windows: is that all that is in the way?
        let its = Trial {
            engine: &every.join(program),
            change: Some(NO_DESKTOP),
            ..trial(&contained, &env)
        };
        its.judged(
            &mut answers,
            "in the container, without a desktop of its own",
            Some(&named),
            &port(&there),
        );
        let its = Trial {
            engine: &every.join(program),
            change: Some(NO_DESKTOP),
            ..trial(&free, &free_env)
        };
        its.judged(&mut answers, "outside, without a desktop of its own", None, &port(&beside));

        for one in [there, beside].into_iter().flatten() {
            (one.0.end)(Duration::ZERO);
        }
        for one in [plain, every, right] {
            let _ = std::fs::remove_dir_all(one);
        }
        let _ = profile.delete();
        let _ = std::fs::remove_dir_all(&all);
        println!(
            "\n{}",
            if answers.0 {
                "All is as it has to be."
            } else {
                "Not all is as it has to be."
            }
        );
        i32::from(!answers.0)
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
