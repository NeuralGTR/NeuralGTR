//! Takes the engine's place beside the program that ships, and says what it reaches (`locked.ps1`). Its first line has a port where something listens
//! outside, and its second a file that nobody gave it. It says one thing in a line and at last `done`, and goes on until it is ended.

#[cfg(windows)]
fn main() {
    use std::io::Write;
    use std::net::{SocketAddr, TcpStream, ToSocketAddrs, UdpSocket};
    use std::time::Duration;

    if std::env::args().count() > 1 {
        // The one that it started itself.
        std::thread::sleep(Duration::from_secs(120));
        return;
    }
    let line = || std::io::stdin().lines().next().and_then(Result::ok).expect("a line");
    let near = SocketAddr::from(([127, 0, 0, 1], line().trim().parse().expect("a port")));
    let strange = line();
    let say = |what: &str, is: &dyn std::fmt::Display| {
        println!("{what}={is}");
        let _ = std::io::stdout().flush();
    };
    fn how<T>(it: std::io::Result<T>) -> String {
        it.map_or_else(|e| format!("no, {:?} {:?}", e.kind(), e.raw_os_error()), |_| "yes".into())
    }
    say("locked", &ngtr_browser_box::locked(near).map_or_else(|why| why, |()| "yes".into()));
    say("port", &how(TcpStream::connect_timeout(&near, Duration::from_secs(5))));
    say(
        "internet",
        &how(TcpStream::connect_timeout(&([1, 1, 1, 1], 443).into(), Duration::from_secs(5))),
    );
    say("name", &how("example.com:80".to_socket_addrs()));
    // Whether that one arrives is seen outside.
    let _ = UdpSocket::bind("0.0.0.0:0").and_then(|u| u.send_to(b"near", near));
    // Windows says yes to a packet that it throws away, so this one asks for an answer: where example.com is.
    let asks = b"\x12\x34\x01\0\0\x01\0\0\0\0\0\0\x07example\x03com\0\0\x01\0\x01";
    let answered = UdpSocket::bind("0.0.0.0:0").and_then(|u| {
        u.set_read_timeout(Some(Duration::from_secs(5)))?;
        u.send_to(asks, "1.1.1.1:53")?;
        u.recv(&mut [0; 512])
    });
    say("udp", &how(answered));
    say("strange", &how(std::fs::read(strange.trim())));
    say("own", &how(std::fs::write("written", "x")));
    for (name, value) in std::env::vars_os() {
        say(&format!("env {}", name.to_string_lossy()), &value.to_string_lossy());
    }
    let me = std::env::current_exe().expect("this program");
    match std::process::Command::new(me).arg("wait").spawn() {
        Ok(its) => say("child", &its.id()),
        Err(e) => say("child", &e),
    }
    say("me", &std::process::id());
    say("done", &"");
    std::thread::sleep(Duration::from_secs(120));
}

#[cfg(not(windows))]
fn main() {}
