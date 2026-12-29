//! Linux keeps the engine to the proxy itself. The engine starts itself once more, and that one takes a network of its
//! own before Chromium is there: it has no way out and nobody in it, so whatever Chromium or an extension wants, nothing leaves. It
//! opens the proxy's port in there and hands that to the first one, which stays outside and carries each connection to the proxy.
//! Without all of this it doesn't start.
use rustix::{
    fs::{Mode, OFlags, open},
    io::retry_on_intr,
    mount::{MountFlags, MountPropagationFlags, mount, mount_bind_recursive, mount_change},
    net::{
        AddressFamily, RecvAncillaryBuffer, RecvAncillaryMessage, RecvFlags, SendAncillaryBuffer, SendAncillaryMessage, SendFlags,
        SocketFlags, SocketType, netlink::SocketAddrNetlink, recv, recvmsg, sendmsg, sendto, socket_with,
    },
    process::{Signal, getegid, geteuid, set_parent_process_death_signal},
    thread::{CapabilitySet, CapabilitySets, set_capabilities},
};
use std::{
    ffi::CStr,
    fs,
    io::{self, Error, ErrorKind, IoSlice, IoSliceMut, Read, Result, Write},
    mem::MaybeUninit,
    net::{Shutdown, SocketAddr, TcpListener, TcpStream},
    os::{
        fd::{AsFd, AsRawFd, OwnedFd},
        unix::net::UnixStream,
    },
    path::Path,
    process::Command,
    sync::Arc,
    thread,
    time::Duration,
};

/// How the engine starts itself once more. Whoever else says it gets the lock, and nobody who carries for them.
pub const APART: &str = "--apart";
/// Connections at once. Chromium has far fewer to one proxy.
const MOST: usize = 512;
/// Where programs of the user's and the system's listen in folders, which a network of its own doesn't stop: the desktop's portals,
/// which open an address in another app, and the service that looks up names.
const SOCKETS: [&str; 2] = ["/run", "/var/run"];
/// The same, such as the user's screen, but the engine needs a place for what it writes for a moment. So it gets its own.
const FOR_A_MOMENT: &str = "/tmp";

/// The one outside: starts the other with the first line and all orders that follow, and stays until it ends.
pub fn start(first: &str, mut orders: impl Read + Send + 'static, out: fs::File, proxy: SocketAddr) -> Result<u8> {
    let (ours, its) = UnixStream::pair()?;
    let mut child = Command::new(std::env::current_exe()?)
        .arg(APART)
        // The user's own may be in a folder that isn't there for it.
        .env("TMPDIR", FOR_A_MOMENT)
        .stdin(OwnedFd::from(its))
        .stdout(out)
        .spawn()?;
    let mut to = ours.try_clone()?;
    // One that ended already says why by how it did.
    let _ = to.write_all(first.as_bytes());
    if let Some(door) = receive(&ours) {
        thread::spawn(move || carry(&door, proxy));
        thread::spawn(move || {
            let _ = io::copy(&mut orders, &mut to);
            // The app is gone, or says no more.
            let _ = to.shutdown(Shutdown::Write);
        });
    }
    Ok(child.wait()?.code().and_then(|c| u8::try_from(c).ok()).unwrap_or(1))
}

fn receive(from: &UnixStream) -> Option<TcpListener> {
    let mut space = [MaybeUninit::uninit(); rustix::cmsg_space!(ScmRights(1))];
    let mut with = RecvAncillaryBuffer::new(&mut space);
    let mut one = [0];
    let got = retry_on_intr(|| recvmsg(from, &mut [IoSliceMut::new(&mut one)], &mut with, RecvFlags::CMSG_CLOEXEC)).ok()?;
    let door = with.drain().find_map(|m| match m {
        RecvAncillaryMessage::ScmRights(mut all) => all.next(),
        _ => None,
    });
    door.filter(|_| got.bytes == 1).map(TcpListener::from)
}

fn carry(door: &TcpListener, proxy: SocketAddr) {
    let open = Arc::new(());
    for one in door.incoming() {
        let Ok(one) = one else {
            thread::sleep(Duration::from_millis(10));
            continue;
        };
        let its = open.clone();
        if Arc::strong_count(&open) <= MOST + 1 {
            let _ = thread::Builder::new().spawn(move || {
                let _ = both_ways(one, proxy);
                drop(its);
            });
        }
    }
}

fn both_ways(inside: TcpStream, proxy: SocketAddr) -> Result<()> {
    let outside = TcpStream::connect(proxy)?;
    inside.set_nodelay(true)?;
    outside.set_nodelay(true)?;
    let (from, to) = (outside.try_clone()?, inside.try_clone()?);
    let back = thread::Builder::new().spawn(move || pass(from, to))?;
    pass(inside, outside);
    let _ = back.join();
    Ok(())
}

fn pass(mut from: TcpStream, mut to: TcpStream) {
    let _ = io::copy(&mut from, &mut to);
    let _ = to.shutdown(Shutdown::Write);
    let _ = from.shutdown(Shutdown::Read);
}

/// The one inside: from here on this process and all that it starts reach the proxy and nothing else. It has to be its only thread.
/// `outside` is the way to the other one. Of what is in `/tmp` it sees `folders` alone, if they are there already.
pub fn lock(proxy: SocketAddr, folders: &[&Path], outside: impl AsFd) -> Result<()> {
    let which = || fs::read_link("/proc/self/ns/net");
    let before = which()?;
    let (user, group) = (geteuid().as_raw(), getegid().as_raw());
    use nix::sched::{CloneFlags, unshare};
    unshare(CloneFlags::CLONE_NEWUSER | CloneFlags::CLONE_NEWNET | CloneFlags::CLONE_NEWNS)?;
    // The same user as before, and nobody else.
    fs::write("/proc/self/setgroups", "deny")?;
    fs::write("/proc/self/uid_map", format!("{user} {user} 1"))?;
    fs::write("/proc/self/gid_map", format!("{group} {group} 1"))?;
    mount_change("/", MountPropagationFlags::PRIVATE | MountPropagationFlags::REC)?;
    let there: Vec<_> = folders.iter().filter(|f| f.is_dir()).collect();
    for place in SOCKETS {
        // On most systems the second is a link to the first.
        match fs::canonicalize(place) {
            Ok(place) => cover(&place, MountFlags::RDONLY, c"mode=755")?,
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
    }
    let place = fs::canonicalize(FOR_A_MOMENT)?;
    let kept = there
        .iter()
        .filter_map(|f| fs::canonicalize(f).ok())
        .filter(|f| f.starts_with(&place));
    // Held open, as nothing finds them by their names once the place is covered.
    let kept = kept
        .map(|f| Ok((open(&f, OFlags::PATH | OFlags::CLOEXEC, Mode::empty())?, f)))
        .collect::<Result<Vec<_>>>()?;
    if kept.iter().any(|(_, f)| *f == place) {
        return Err(Error::other("Its folder is where other programs listen."));
    }
    cover(&place, MountFlags::empty(), c"mode=1777,size=256m")?;
    for (open, folder) in kept {
        fs::create_dir_all(&folder)?;
        mount_bind_recursive(format!("/proc/self/fd/{}", open.as_raw_fd()), &folder)?;
    }
    if !there.iter().all(|f| f.is_dir()) {
        return Err(Error::other("Its folder is where other programs listen."));
    }
    up()?;
    let door = TcpListener::bind(proxy)?;
    // What it could take the lock off with. Chromium's own sandbox makes what it needs for itself.
    let none = CapabilitySet::empty();
    set_capabilities(
        None,
        CapabilitySets {
            effective: none,
            permitted: none,
            inheritable: none,
        },
    )?;
    // It never outlives the one outside, however that ends. Giving up the rights above would have undone this.
    set_parent_process_death_signal(Some(Signal::KILL))?;
    if which()? == before || !alone(&fs::read_to_string("/proc/self/net/dev")?) {
        return Err(ErrorKind::PermissionDenied.into());
    }
    let its = [door.as_fd()];
    let mut space = [MaybeUninit::uninit(); rustix::cmsg_space!(ScmRights(1))];
    let mut with = SendAncillaryBuffer::new(&mut space);
    with.push(SendAncillaryMessage::ScmRights(&its));
    retry_on_intr(|| sendmsg(&outside, &[IoSlice::new(&[1])], &mut with, SendFlags::NOSIGNAL))?;
    Ok(())
}

/// Puts an empty folder over one, for this process and those it starts.
fn cover(place: &Path, how: MountFlags, with: &CStr) -> Result<()> {
    let flags = how | MountFlags::NOSUID | MountFlags::NODEV | MountFlags::NOEXEC;
    Ok(mount("none", place, "tmpfs", flags, with)?)
}

/// Whether a network has only its own computer in it, by the system's list: two lines of heads, then one for each way.
fn alone(list: &str) -> bool {
    let ways: Vec<_> = list.lines().skip(2).filter_map(|l| Some(l.split_once(':')?.0.trim())).collect();
    ways == ["lo"]
}

/// A new network's own computer doesn't answer before it is switched on: one message to the system (rtnetlink(7)), and its answer.
fn up() -> Result<()> {
    const NEW_LINK: u16 = 16;
    const ERROR: u16 = 2;
    const REQUEST_AND_ANSWER: u16 = 1 | 4;
    const UP: u32 = 1;
    // The first of a network is always its own computer.
    const OWN: i32 = 1;
    let head = [
        &32u32.to_ne_bytes()[..],
        &NEW_LINK.to_ne_bytes(),
        &REQUEST_AND_ANSWER.to_ne_bytes(),
        &1u32.to_ne_bytes(),
        &0u32.to_ne_bytes(),
    ];
    let link = [&[0; 4][..], &OWN.to_ne_bytes(), &UP.to_ne_bytes(), &UP.to_ne_bytes()];
    let system = socket_with(AddressFamily::NETLINK, SocketType::RAW, SocketFlags::CLOEXEC, None)?;
    let message = [head.concat(), link.concat()].concat();
    sendto(&system, &message, SendFlags::empty(), &SocketAddrNetlink::new(0, 0))?;
    let mut answer = [0; 256];
    let (long, _) = retry_on_intr(|| recv(&system, &mut answer, RecvFlags::empty()))?;
    let answer = &answer[..long.min(256)];
    // Its kind is in the fifth and sixth, and what went wrong follows the head: 0 is nothing.
    let good = answer.get(4..6) == Some(&ERROR.to_ne_bytes()) && answer.get(16..20) == Some(&[0; 4]);
    if good {
        Ok(())
    } else {
        Err(Error::other("Its own network can't be switched on."))
    }
}
