//! What is refused before anything of Windows is changed. The others need a station with odd rights, which `refusals.ps1` makes.
#![cfg(windows)]

use ngtr_browser_box::{Container, Refused};

#[test]
fn without_a_container_nothing_goes_on() {
    // Windows takes 64 letters at most.
    let got = Container::enter(&"x".repeat(65));
    assert!(matches!(got, Err(Refused::Container(_))), "{:?}", got.err());
}
