//! The lock on Linux (`src/apart.rs`) without Chromium: a process in it reaches the proxy and nothing else. It can be taken only by
//! a process with one thread, so this is a program of its own and not one of Rust's tests.
#[cfg(not(target_os = "linux"))]
fn main() {}

#[cfg(target_os = "linux")]
fn main() {
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::{SocketAddr, TcpListener, TcpStream, ToSocketAddrs, UdpSocket},
        os::unix::net::{UnixListener, UnixStream},
        process::Command,
    };
    let tries = |proxy: SocketAddr, other: SocketAddr, own: SocketAddr| {
        let says = |to: SocketAddr| {
            let mut s = TcpStream::connect(to).ok()?;
            s.write_all(b"?").ok()?;
            let mut said = String::new();
            s.read_to_string(&mut said).ok()?;
            Some(said)
        };
        // Sending to nobody is enough: without a way there the system says no at once.
        let udp = UdpSocket::bind("0.0.0.0:0").and_then(|u| u.connect("192.0.2.1:9"));
        [
            ("the proxy", says(proxy).as_deref() == Some("the proxy")),
            ("another port here", says(other).is_some()),
            ("this computer by its network", says(own).is_some()),
            ("another computer", udp.is_ok()),
            ("a name", "example.com:80".to_socket_addrs().is_ok()),
            ("programs that listen in /run", std::fs::read_dir("/run").unwrap().count() > 0),
        ]
    };
    let started: Vec<String> = std::env::args().collect();
    if started.get(1).map(String::as_str) == Some(ngtr_browser::apart::APART) {
        let mut line = String::new();
        let mut from = BufReader::new(std::io::stdin());
        from.read_line(&mut line).unwrap();
        let [proxy, other, own] = line.split_whitespace().map(|a| a.parse().unwrap()).collect::<Vec<SocketAddr>>()[..] else {
            panic!()
        };
        ngtr_browser::apart::lock(proxy, &std::env::temp_dir(), std::io::stdin()).unwrap();
        for (what, reached) in tries(proxy, other, own) {
            assert_eq!(reached, what == "the proxy", "{what}");
        }
        // It can't take the lock off, nor can a program that it starts.
        let off = Command::new("umount").arg("/run").output();
        assert!(off.is_err() || !off.unwrap().status.success());
        // What the user's programs open in there would be theirs alone.
        assert!(UnixListener::bind("/run/mine").is_err());
        assert!(UnixStream::connect("/run/systemd/resolve/io.systemd.Resolve").is_err());
        let mut rest = String::new();
        from.read_to_string(&mut rest).unwrap();
        assert_eq!(rest, "more\nand more");
        print!("locked");
        std::process::exit(7);
    }
    let answers = |what: &'static str, at: &str| {
        let door = TcpListener::bind((at, 0)).unwrap();
        let address = door.local_addr().unwrap();
        std::thread::spawn(move || {
            for mut one in door.incoming().flatten() {
                let _ = one.read(&mut [0]);
                let _ = one.write_all(what.as_bytes());
            }
        });
        address
    };
    let (proxy, other) = (answers("the proxy", "127.0.0.1"), answers("another", "127.0.0.1"));
    // Its address in its network, which a machine without one doesn't have.
    let probe = UdpSocket::bind("0.0.0.0:0").unwrap();
    probe.connect("192.0.2.1:9").expect("this machine needs a network for the test");
    let own = answers("this computer", &probe.local_addr().unwrap().ip().to_string());
    // Without the lock all is reached. A name may not be there on a machine for tests.
    for (what, reached) in tries(proxy, other, own) {
        assert!(reached || what == "a name", "{what} isn't reached without the lock either");
    }
    let (mut out, to) = std::io::pipe().unwrap();
    let to = std::fs::File::from(std::os::fd::OwnedFd::from(to));
    let code = ngtr_browser::apart::start(&format!("{proxy} {other} {own}\n"), &b"more\nand more"[..], to, proxy).unwrap();
    let mut said = String::new();
    out.read_to_string(&mut said).unwrap();
    assert_eq!((code, said.as_str()), (7, "locked"));
    println!("A process in the lock reaches the proxy and nothing else.");
}
