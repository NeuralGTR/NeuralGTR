//! The engine from a server on this computer that cuts connections, gives something else, and has archives made to get out of
//! their folder.

use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use aws_lc_rs::digest::{SHA256, digest};
use ngtr_fetch::{Config, Error, Fetch, State, Wait, Why};
use ruzstd::encoding::{CompressionLevel, compress_to_vec};
use serde_json::{Value, json};
use tar::{EntryType, Header};
use tempfile::TempDir;

/// What the server does with one request, instead of answering it.
#[derive(Clone, Copy)]
enum Trick {
    /// Closes the connection after so many bytes.
    Cut(usize),
    /// Sends so many, and then nothing until the test is over.
    Stall(usize),
    NoRange,
    Status(u16),
}

#[derive(Default)]
struct Has {
    files: HashMap<String, Vec<u8>>,
    tricks: Vec<Trick>,
    /// The file and the byte it was asked for from.
    asked: Vec<(String, usize)>,
}

#[derive(Clone)]
struct Server {
    address: String,
    has: Arc<Mutex<Has>>,
}

impl Server {
    fn new() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/engine", listener.local_addr().unwrap());
        let server = Self {
            address,
            has: Arc::default(),
        };
        let own = server.clone();
        std::thread::spawn(move || {
            for to in listener.incoming().flatten() {
                let own = own.clone();
                std::thread::spawn(move || own.answer(to));
            }
        });
        server
    }

    fn answer(&self, mut to: std::net::TcpStream) {
        let lines: Vec<String> = BufReader::new(to.try_clone().unwrap())
            .lines()
            .map_while(Result::ok)
            .take_while(|l| !l.is_empty())
            .collect();
        let Some(path) = lines.first().and_then(|l| l.split(' ').nth(1)) else {
            return;
        };
        let name = path.trim_start_matches("/engine/").to_owned();
        let range = lines
            .iter()
            .find_map(|l| l.to_ascii_lowercase().strip_prefix("range: bytes=").map(str::to_owned));
        let from: usize = range.map_or(0, |r| r.trim_end_matches('-').parse().unwrap());
        let (body, trick) = {
            let mut has = self.has.lock().unwrap();
            has.asked.push((name.clone(), from));
            let trick = (!has.tricks.is_empty()).then(|| has.tricks.remove(0));
            (has.files.get(&name).cloned(), trick)
        };
        let Some(body) = body else {
            let _ = write!(to, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
            return;
        };
        if let Some(Trick::Status(status)) = trick {
            let _ = write!(to, "HTTP/1.1 {status} No\r\nContent-Length: 0\r\n\r\n");
            return;
        }
        let from = if matches!(trick, Some(Trick::NoRange)) { 0 } else { from };
        let head = match from {
            0 => "200 OK\r\n".to_owned(),
            _ if from >= body.len() => "416 No\r\n".to_owned(),
            _ => format!("206 Partial\r\nContent-Range: bytes {from}-{}/{}\r\n", body.len() - 1, body.len()),
        };
        let rest = body.get(from..).unwrap_or_default();
        let _ = write!(to, "HTTP/1.1 {head}Content-Length: {}\r\nConnection: close\r\n\r\n", rest.len());
        let most = match trick {
            Some(Trick::Cut(n) | Trick::Stall(n)) => n,
            _ => rest.len(),
        };
        let _ = to.write_all(&rest[..most]);
        if matches!(trick, Some(Trick::Stall(_))) {
            std::thread::sleep(Duration::from_secs(60));
        }
    }

    fn trick(&self, tricks: &[Trick]) {
        self.has.lock().unwrap().tricks = tricks.to_vec();
    }

    /// What was asked for since the last time.
    fn asked(&self) -> Vec<(String, usize)> {
        std::mem::take(&mut self.has.lock().unwrap().asked)
    }

    /// Serves a part and gives its pin.
    fn part(&self, name: &str, files: &[(&str, &[u8])]) -> Value {
        let list = list(files);
        let entries: Vec<_> = files.iter().map(|(path, body)| (*path, EntryType::Regular, *body)).collect();
        self.archive(name, &list, &entries)
    }

    /// The same with an archive that needn't be what its list says.
    fn archive(&self, name: &str, list: &str, entries: &[(&str, EntryType, &[u8])]) -> Value {
        let mut tar = tar::Builder::new(Vec::new());
        let mut add = |path: &str, kind: EntryType, body: &[u8]| {
            let mut header = Header::new_ustar();
            // By hand, as the crate refuses such names.
            header.as_mut_bytes()[..path.len()].copy_from_slice(path.as_bytes());
            header.set_entry_type(kind);
            header.set_mode(0o777);
            if kind == EntryType::Symlink {
                header.set_link_name_literal(body).unwrap();
            }
            let body = if kind == EntryType::Regular { body } else { &[] };
            header.set_size(body.len() as u64);
            header.set_cksum();
            tar.append(&header, body).unwrap();
        };
        add("files.txt", EntryType::Regular, list.as_bytes());
        for (path, kind, body) in entries {
            add(path, *kind, body);
        }
        let all = compress_to_vec(&*tar.into_inner().unwrap(), CompressionLevel::Fastest);
        let file = format!("{name}-1-{}.tar.zst", &sum(&all)[..6]);
        let pin = json!({ "name": name, "version": "1", "file": file, "size": all.len(), "sha256": sum(&all), "unpacked": 1000, "list": sum(list.as_bytes()) });
        self.has.lock().unwrap().files.insert(file, all);
        pin
    }
}

fn sum(bytes: &[u8]) -> String {
    digest(&SHA256, bytes).as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

fn list(files: &[(&str, &[u8])]) -> String {
    let runs = |path: &str| if path == PROGRAM { "x" } else { "-" };
    files
        .iter()
        .map(|(path, body)| format!("{} {} {} {path}\n", sum(body), body.len(), runs(path)))
        .collect()
}

const PROGRAM: &str = "engine.app/MacOS/engine";
const CHROMIUM: &str = "engine.app/Frameworks/Chromium Framework (1)/chromium";

/// Bytes that don't get smaller, so that a cut is in the middle of something.
fn noise(long: usize) -> Vec<u8> {
    let mut x = 1_u32;
    let next = |_| {
        x = x.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (x >> 24) as u8
    };
    (0..long).map(next).collect()
}

struct Setup {
    server: Server,
    data: TempDir,
    states: Arc<Mutex<Vec<State>>>,
}

impl Setup {
    fn new() -> Self {
        Self {
            server: Server::new(),
            data: tempfile::tempdir().unwrap(),
            states: Arc::default(),
        }
    }

    /// Two parts as they are in truth.
    fn usual(&self) -> [Value; 2] {
        [self.chromium(), self.engine(b"program 1")]
    }
    fn chromium(&self) -> Value {
        self.server.part("chromium", &[(CHROMIUM, &noise(600_000))])
    }
    fn engine(&self, body: &[u8]) -> Value {
        self.server.part("engine", &[(PROGRAM, body), ("engine.app/Info.plist", b"")])
    }

    fn fetch(&self, parts: &[Value]) -> Fetch {
        self.waiting(parts, || None)
    }
    fn waiting(&self, parts: &[Value], waits: impl Fn() -> Option<Wait> + Send + Sync + 'static) -> Fetch {
        let pins = json!({ "trial": true, "program": PROGRAM, "parts": parts }).to_string();
        let states = self.states.clone();
        let heard = move |s| states.lock().unwrap().push(s);
        Fetch::new(Config::new(&self.server.address, &pins).unwrap(), self.data.path(), waits, heard)
    }

    fn home(&self) -> PathBuf {
        self.data.path().join("browser-engine")
    }
    /// What is in the engine's folder.
    fn left(&self) -> Vec<String> {
        let Ok(all) = fs::read_dir(self.home()) else { return vec![] };
        all.map(|e| e.unwrap().file_name().into_string().unwrap()).collect()
    }
    fn until(&self, is: impl Fn(&State) -> bool) {
        let since = Instant::now();
        while !self.states.lock().unwrap().iter().any(&is) {
            assert!(since.elapsed() < Duration::from_secs(20), "{:?}", self.states.lock().unwrap());
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}

fn names(asked: &[(String, usize)]) -> Vec<&str> {
    asked.iter().map(|(n, _)| n.split('-').next().unwrap()).collect()
}

#[test]
fn it_is_fetched_once_and_then_it_is_there() {
    let s = Setup::new();
    let fetch = s.fetch(&s.usual());
    let program = fetch.get().unwrap();
    assert_eq!(fs::read(&program.path).unwrap(), b"program 1");
    assert!(program.path.starts_with(s.home()));
    assert_eq!(names(&s.server.asked()), ["chromium", "engine"]);
    let states = s.states.lock().unwrap().clone();
    assert_eq!((states[0], *states.last().unwrap()), (State::Checking, State::Ready));
    assert!(
        states
            .iter()
            .any(|s| matches!(s, State::Downloading { got, of } if got == of && *of > 600_000)),
        "{states:?}"
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = |p: &std::path::Path| p.metadata().unwrap().permissions().mode() & 0o777;
        assert_eq!(
            (mode(&program.path), mode(program.path.parent().unwrap()), mode(&s.home())),
            (0o700, 0o700, 0o700)
        );
        assert_eq!(mode(&program.path.parent().unwrap().with_file_name("Info.plist")), 0o600);
    }
    drop(program);
    fetch.get().unwrap();
    assert_eq!(
        (s.server.asked().len(), s.left().len()),
        (0, 1),
        "nothing is asked for or left over"
    );
}

#[test]
fn a_cut_download_goes_on_where_it_ended() {
    let s = Setup::new();
    let parts = s.usual();
    s.server.trick(&[Trick::Cut(200_000), Trick::Status(503), Trick::NoRange]);
    s.fetch(&parts).get().unwrap();
    let from: Vec<usize> = s.server.asked().iter().map(|a| a.1).collect();
    // The third answer began at the start again. The last one is the other part.
    assert_eq!(from, [0, 200_000, 200_000, 0]);
}

#[test]
fn a_server_that_cuts_every_time_is_given_up_unless_it_brings_enough() {
    let s = Setup::new();
    let large = s.server.part("chromium", &[(CHROMIUM, &noise(5_000_000))]);
    let parts = [large, s.engine(b"program 1")];
    s.server.trick(&[Trick::Cut(1_100_000); 4]);
    s.fetch(&parts).get().unwrap();
    assert_eq!(s.server.asked().len(), 6);
    let s = Setup::new();
    s.server.trick(&[Trick::Cut(1_000); 9]);
    let fetch = s.fetch(&s.usual());
    assert!(matches!(fetch.get(), Err(Error::Network(_))));
    assert_eq!(s.server.asked().len(), 3);
}

#[test]
fn a_cancelled_one_ends_at_once_and_goes_on_the_next_time() {
    let s = Setup::new();
    let fetch = s.fetch(&s.usual());
    s.server.trick(&[Trick::Stall(200_000)]);
    let (one, other) = (fetch.clone(), fetch.clone());
    let one = std::thread::spawn(move || one.get());
    s.until(|s| matches!(s, State::Downloading { got: 1.., .. }));
    // It waits for the first one, and is cancelled with it.
    let other = std::thread::spawn(move || other.get());
    std::thread::sleep(Duration::from_millis(300));
    let since = Instant::now();
    fetch.cancel();
    assert!(matches!(one.join().unwrap(), Err(Error::Cancelled)));
    assert!(matches!(other.join().unwrap(), Err(Error::Cancelled)));
    assert!(since.elapsed() < Duration::from_secs(2));
    assert_eq!(fetch.state(), State::Failed(Why::Cancelled));
    s.server.asked();
    // Nobody but the user begins it again, whoever asks for a page.
    assert!(matches!(fetch.get(), Err(Error::Cancelled)));
    assert_eq!(fetch.state(), State::Failed(Why::Cancelled));
    assert_eq!(s.server.asked().len(), 0);
    let states = s.states.clone();
    states.lock().unwrap().clear();
    fetch.again();
    fetch.get().unwrap();
    let asked = s.server.asked();
    assert!(asked[0].1 > 0, "{asked:?}");
    // One that is there starts, also when the user cancelled in the last moment.
    fetch.cancel();
    fetch.get().unwrap();
    assert_eq!(fetch.state(), State::Ready);
}

#[test]
fn it_waits_for_power_unless_the_user_wants_it_now() {
    let s = Setup::new();
    let fetch = s.waiting(&s.usual(), || Some(Wait::Battery));
    let own = fetch.clone();
    let got = std::thread::spawn(move || own.get());
    s.until(|s| {
        matches!(
            s,
            State::Waiting {
                why: Wait::Battery,
                got: 0,
                of: 600_000..
            }
        )
    });
    assert_eq!(s.server.asked().len(), 0);
    fetch.anyway();
    got.join().unwrap().unwrap();
    assert_eq!(names(&s.server.asked()), ["chromium", "engine"]);
}

#[test]
fn what_is_not_the_pinned_file_is_deleted_and_never_started() {
    let s = Setup::new();
    let parts = s.usual();
    let file = parts[0]["file"].as_str().unwrap().to_owned();
    let right = s.server.has.lock().unwrap().files[&file].clone();
    let mut other = right.clone();
    *other.last_mut().unwrap() ^= 1;
    let longer = [&right[..], b"more"].concat();
    for wrong in [other, longer, right[..1000].to_vec()] {
        s.server.has.lock().unwrap().files.insert(file.clone(), wrong);
        let fetch = s.fetch(&parts);
        let got = fetch.get();
        assert!(matches!(got, Err(Error::Changed)), "{got:?}");
        assert_eq!(fetch.state(), State::Failed(Why::Changed));
        assert_eq!(s.left(), [""; 0]);
        // The same file isn't fetched again for every page that wants the engine.
        s.server.asked();
        assert!(matches!(fetch.get(), Err(Error::Before(Why::Changed))));
        assert_eq!(fetch.state(), State::Failed(Why::Changed));
        assert_eq!(s.server.asked().len(), 0);
    }
    // Something else was kept from another time: it isn't gone on with for ever.
    s.server.has.lock().unwrap().files.insert(file, right);
    fs::write(s.home().join(format!("{}.part", parts[0]["sha256"].as_str().unwrap())), [7; 5000]).unwrap();
    s.server.asked();
    s.fetch(&parts).get().unwrap();
    let from: Vec<usize> = s.server.asked().iter().map(|a| a.1).collect();
    assert_eq!(from, [5000, 0, 0]);
}

#[test]
fn a_server_without_the_file_or_none_at_all_is_said() {
    let s = Setup::new();
    let parts = s.usual();
    s.server.has.lock().unwrap().files.clear();
    let fetch = s.fetch(&parts);
    assert!(matches!(fetch.get(), Err(Error::Missing(404))));
    assert_eq!(fetch.state(), State::Failed(Why::Missing));
    let pins = json!({ "trial": true, "program": PROGRAM, "parts": parts }).to_string();
    let nobody = {
        let free = TcpListener::bind("127.0.0.1:0").unwrap();
        format!("http://{}", free.local_addr().unwrap())
    };
    let fetch = Fetch::new(Config::new(&nobody, &pins).unwrap(), s.data.path(), || None, |_| ());
    assert!(matches!(fetch.get(), Err(Error::Network(_))));
    assert_eq!(fetch.state(), State::Failed(Why::Offline));
}

#[test]
fn a_full_disk_is_said_before_anything_is_asked_for() {
    let s = Setup::new();
    let mut parts = s.usual().to_vec();
    let letters = || (b'a'..=b'z').map(char::from);
    for name in letters().flat_map(|a| letters().flat_map(move |b| letters().map(move |c| format!("{a}{b}{c}")))) {
        let mut part = parts[0].clone();
        part["name"] = name.into();
        part["unpacked"] = (1_u64 << 31).into();
        parts.push(part);
    }
    let fetch = s.fetch(&parts);
    assert!(matches!(fetch.get(), Err(Error::Full(1_000_000_000_000..))));
    assert!(matches!(fetch.state(), State::Failed(Why::Full(_))));
    assert_eq!(s.server.asked().len(), 0);
}

#[test]
fn an_archive_puts_nothing_outside_of_its_folder() {
    let s = Setup::new();
    let outside = s.data.path().join("outside");
    fs::create_dir(&outside).unwrap();
    let to = outside.to_str().unwrap().as_bytes().to_vec();
    let good: &[(&str, &[u8])] = &[(PROGRAM, b"program"), ("a/b", b"b")];
    let usual = |change: &[(&'static str, EntryType, &[u8])]| {
        let mut all: Vec<(&str, EntryType, Vec<u8>)> = vec![(PROGRAM, EntryType::Regular, b"program".to_vec())];
        all.extend(change.iter().map(|(p, k, b)| (*p, *k, b.to_vec())));
        all
    };
    let regular = EntryType::Regular;
    let absolute: &'static str = Box::leak(outside.join("x").to_str().unwrap().to_owned().into_boxed_str());
    let cases = [
        ("a file above", list(good), usual(&[("../../outside/x", regular, b"b")])),
        ("a full path", list(good), usual(&[(absolute, regular, b"b")])),
        ("a link", list(good), usual(&[("a/b", EntryType::Symlink, &to)])),
        (
            "a folder that is a link",
            list(good),
            usual(&[("a", EntryType::Symlink, &to), ("a/b", regular, b"b")]),
        ),
        ("a hard link", list(good), usual(&[("a/b", EntryType::Link, b"")])),
        (
            "a file that isn't listed",
            list(good),
            usual(&[("a/b", regular, b"b"), ("a/c", regular, b"c")]),
        ),
        ("a file twice", list(good), usual(&[("a/b", regular, b"b"), ("a/b", regular, b"b")])),
        ("a file too few", list(good), usual(&[])),
        ("other content", list(good), usual(&[("a/b", regular, b"c")])),
        ("another size", list(good), usual(&[("a/b", regular, b"bb")])),
        (
            "a list with a file above",
            list(&[(PROGRAM, b"program"), ("../../outside/x", b"b")]),
            usual(&[("../../outside/x", regular, b"b")]),
        ),
    ];
    for (what, list, entries) in cases {
        let entries: Vec<_> = entries.iter().map(|(p, k, b)| (*p, *k, &**b)).collect();
        let part = s.server.archive("engine", &list, &entries);
        let got = s.fetch(&[part]).get();
        assert!(matches!(got, Err(Error::Changed | Error::Pins)), "{what}: {got:?}");
        assert_eq!(fs::read_dir(&outside).unwrap().count(), 0, "{what}");
        assert_eq!(s.left(), [""; 0], "{what}");
    }
}

#[test]
fn what_was_changed_on_the_disk_is_not_started() {
    let s = Setup::new();
    let parts = s.usual();
    let fetch = s.fetch(&parts);
    let program = fetch.get().unwrap().path;
    let app = program.parent().unwrap().parent().unwrap().to_owned();
    let chromium = app.parent().unwrap().join(CHROMIUM);
    let asked_after = |change: &dyn Fn()| {
        change();
        s.server.asked();
        assert_eq!(fs::read(fetch.get().unwrap().path).unwrap(), b"program 1");
        assert_eq!(fs::read(&chromium).unwrap(), noise(600_000));
        assert_eq!(s.left().len(), 1);
        names(&s.server.asked()).join(" ")
    };
    // What is still right is taken over, and the rest is fetched again.
    assert_eq!(asked_after(&|| fs::write(&program, "program 2").unwrap()), "engine");
    assert_eq!(asked_after(&|| fs::remove_file(&program).unwrap()), "engine");
    assert_eq!(asked_after(&|| fs::write(&chromium, noise(600_001)).unwrap()), "chromium");
    assert_eq!(asked_after(&|| fs::write(app.join("MacOS/added.dll"), "x").unwrap()), "");
    assert_eq!(
        asked_after(&|| fs::write(app.parent().unwrap().join("engine.txt"), "").unwrap()),
        "engine"
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        let elsewhere = s.data.path().join("elsewhere");
        fs::write(&elsewhere, "program 1").unwrap();
        let linked = || {
            fs::remove_file(&program).unwrap();
            symlink(&elsewhere, &program).unwrap();
        };
        asked_after(&linked);
        assert!(!program.symlink_metadata().unwrap().is_symlink());
        assert_eq!(fs::read(&elsewhere).unwrap(), b"program 1", "what a link leads to stays");
    }
}

#[cfg(unix)]
#[test]
fn what_others_can_write_to_is_never_started() {
    use std::os::unix::fs::PermissionsExt;
    let s = Setup::new();
    let fetch = s.fetch(&s.usual());
    let program = fetch.get().unwrap().path;
    let set = |what: &std::path::Path, mode| fs::set_permissions(what, fs::Permissions::from_mode(mode)).unwrap();
    // The app's own folder for engines: whoever can write there could put anything in the way.
    set(&s.home(), 0o770);
    assert!(matches!(fetch.get(), Err(Error::NotOurs(_))));
    assert_eq!(fetch.state(), State::Failed(Why::NotOurs));
    set(&s.home(), 0o700);
    // Something in it, as after a backup was put back: another one takes its place. So with a program that can't run any more.
    for (what, mode) in [
        (program.parent().unwrap(), 0o707),
        (&*program, 0o722),
        (&*program, 0o600),
        (program.parent().unwrap().parent().unwrap().parent().unwrap(), 0o777),
    ] {
        set(what, mode);
        fetch.get().unwrap();
        fetch.runs();
        assert_eq!(s.left().len(), 1);
        assert_eq!(program.metadata().unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(what.metadata().unwrap().permissions().mode() & 0o777, 0o700);
    }
    // Only a part's list. It is copied with what else is right, and isn't refused again the next time.
    let list = s.home().join(&s.left()[0]).join("chromium.txt");
    set(&list, 0o666);
    s.server.asked();
    fetch.get().unwrap();
    assert_eq!(list.metadata().unwrap().permissions().mode() & 0o777, 0o600);
    assert_eq!(s.server.asked().len(), 0);
    fetch.get().unwrap();
    // The whole folder is a link.
    let moved = s.data.path().join("moved");
    fs::rename(s.home(), &moved).unwrap();
    std::os::unix::fs::symlink(&moved, s.home()).unwrap();
    assert!(matches!(fetch.get(), Err(Error::NotOurs(_))));
}

#[test]
fn a_new_version_brings_only_what_is_new_and_the_old_one_goes_when_it_runs() {
    let s = Setup::new();
    let chromium = s.chromium();
    let first = s.fetch(&[chromium.clone(), s.engine(b"program 1")]);
    let old = first.get().unwrap().path;
    first.runs();
    s.server.asked();
    let second = s.fetch(&[chromium, s.engine(b"program 2")]);
    let new = second.get().unwrap().path;
    assert_eq!(names(&s.server.asked()), ["engine"]);
    assert_eq!(
        (fs::read(&old).unwrap(), fs::read(&new).unwrap()),
        (b"program 1".to_vec(), b"program 2".to_vec())
    );
    // One that can't be fetched leaves both.
    let third = s.engine(b"program 3");
    s.server.has.lock().unwrap().files.clear();
    let third = s.fetch(&[s.server.part("chromium", &[(CHROMIUM, b"3")]), third]);
    assert!(third.get().is_err());
    assert!(old.exists() && new.exists());
    second.runs();
    assert!(!old.exists() && new.exists());
    assert_eq!(s.left().len(), 1);
}
