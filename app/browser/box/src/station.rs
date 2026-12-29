//! The window station that the engine runs on. On the user's own a container may not make a desktop, which Chromium wants for its sandboxed
//! processes, and nothing here changes that one. Without a name, which only an administrator may give, a station belongs to the user's session. So
//! Chrome has the same one, whoever comes first, and all that others have set on it stays.
//!
//! The only unsafe code of this program: five calls to Windows that no library offers.
#![allow(unsafe_code)]

use std::io;
use std::ptr::{null, null_mut};

use windows_sys::Win32::Security::{DACL_SECURITY_INFORMATION, GetUserObjectSecurity, SECURITY_ATTRIBUTES, SetUserObjectSecurity};
use windows_sys::Win32::System::StationsAndDesktops::{CreateWindowStationW, GetProcessWindowStation, HWINSTA, SetProcessWindowStation};

use crate::Refused;
use crate::rights::{ALL, Rights, Sid, Wrong};

/// More than any list of rights has: its length is a number of 16 bits.
const MOST: u32 = 1 << 17;

/// Never closed: a program that is on it needs it until its end, when Windows closes it.
struct Station(HWINSTA);

/// Four bytes each, as Windows wants them to begin where such a number may.
fn aligned(bytes: &[u8]) -> Vec<u32> {
    bytes
        .chunks(4)
        .map(|c| u32::from_ne_bytes(std::array::from_fn(|i| c.get(i).copied().unwrap_or(0))))
        .collect()
}

impl Station {
    /// The one that this program was started on.
    fn own() -> io::Result<Station> {
        // SAFETY: it takes nothing, and what it gives stays open as long as the program is on it. Nothing here closes it.
        let its = unsafe { GetProcessWindowStation() };
        if its.is_null() {
            Err(io::Error::last_os_error())
        } else {
            Ok(Station(its))
        }
    }

    /// The session's. Windows makes it with `rights` when there is none, and doesn't say which it was.
    fn of_the_session(rights: &[u8]) -> io::Result<Station> {
        let mut rights = aligned(rights);
        let how = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: rights.as_mut_ptr().cast(),
            bInheritHandle: 0,
        };
        // SAFETY: no name is allowed. `how` has its own size and leads to whole rights (`Rights::bytes`), and both live until the call is over, which
        // copies them.
        let its = unsafe { CreateWindowStationW(null(), 0, ALL, &how) };
        if its.is_null() {
            Err(io::Error::last_os_error())
        } else {
            Ok(Station(its))
        }
    }

    fn rights(&self) -> io::Result<Rights> {
        let mut size = 0;
        // SAFETY: the station is open. There is no room for an answer and it is told so, so it only writes how much it needs, into `size`.
        unsafe { GetUserObjectSecurity(self.0, &DACL_SECURITY_INFORMATION, null_mut(), 0, &mut size) };
        if size == 0 || size > MOST {
            return Err(io::Error::other(format!("Windows says that they have {size} bytes")));
        }
        let mut all = vec![0_u32; size.div_ceil(4) as usize];
        // SAFETY: the station is open, and `all` has room for `size` bytes, which is what it is told.
        if unsafe { GetUserObjectSecurity(self.0, &DACL_SECURITY_INFORMATION, all.as_mut_ptr().cast(), size, &mut size) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let bytes: Vec<u8> = all.iter().flat_map(|n| n.to_ne_bytes()).collect();
        Rights::new(&bytes).map_err(wrong)
    }

    fn set(&self, rights: &Rights) -> io::Result<()> {
        let mut rights = aligned(&rights.bytes().map_err(wrong)?);
        // SAFETY: the station is open, and `rights` are whole and live until the call is over. Only the list of who may what is set by it.
        if unsafe { SetUserObjectSecurity(self.0, &DACL_SECURITY_INFORMATION, rights.as_mut_ptr().cast()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    /// This whole program goes over to it, and nothing else does.
    fn enter(&self) -> io::Result<()> {
        // SAFETY: the station is open, and is never closed, so the program can't be left on one that is gone.
        if unsafe { SetProcessWindowStation(self.0) } == 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(())
        }
    }
}

fn wrong(why: Wrong) -> io::Error {
    io::Error::other(why.to_string())
}

/// Goes over to the session's station, on which `container` may do everything from then on.
pub fn enter(container: &Sid) -> Result<(), Refused> {
    // Whoever may use the user's own may use this one, so nobody gets more than there.
    let mut rights = Station::own().and_then(|s| s.rights()).map_err(Refused::OwnStation)?;
    rights.let_also_in(container);
    let made = rights.bytes().map_err(wrong).map_err(Refused::OwnStation)?;
    let station = Station::of_the_session(&made).map_err(Refused::Station)?;
    let mut now = station.rights().map_err(Refused::StationsRights)?;
    if !now.let_in(container) {
        now.let_also_in(container);
        station.set(&now).map_err(Refused::Entry)?;
        // Another program may have set its own at the same moment.
        if !station.rights().map_err(Refused::StationsRights)?.let_in(container) {
            return Err(Refused::Entry(io::Error::other("the entry isn't there")));
        }
    }
    station.enter().map_err(Refused::Station)
}
