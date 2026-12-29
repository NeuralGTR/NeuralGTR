//! What a program in the container asks before it trusts the lock.

use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

/// Whether this program is locked in: Windows says that it is in a container, and `outside`, where a program outside of it listens on this computer,
/// isn't reached. An administrator can let a container reach this computer's ports, and Windows says nothing of that.
pub fn locked(outside: SocketAddr) -> Result<(), String> {
    match rappct::token::query_current_process_token() {
        Ok(its) if its.is_appcontainer => {}
        Ok(_) => return Err("it is in no container".into()),
        Err(e) => return Err(format!("Windows doesn't say whether it is in a container: {e}")),
    }
    match TcpStream::connect_timeout(&outside, Duration::from_secs(2)) {
        Ok(_) => Err("it reaches this computer's ports".into()),
        Err(_) => Ok(()),
    }
}
