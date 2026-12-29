//! For trials on a machine of its own: does what a press on the switch does, as the app does it.
//!   cargo run -p ngtr-system --example locked -- put|take <the engine's folder in the package> <the SHA-256 of its files.txt>
//! Started inside our Flatpak it goes the Flatpak's way.

fn main() {
    #[cfg(target_os = "linux")]
    {
        let words: Vec<String> = std::env::args().skip(1).collect();
        let [what, engine, list] = &words[..] else {
            panic!("put or take, the engine's folder, and the SHA-256 of its list")
        };
        let needed = if std::path::Path::new("/.flatpak-info").exists() {
            ngtr_system::Locked::in_flatpak
        } else {
            ngtr_system::Locked::needed
        };
        let locked = needed(engine.as_ref(), list).expect("this system wants no profile, or can't ask for a password");
        assert!(
            locked.set(what == "put").expect("it was refused"),
            "the password question was dismissed"
        );
        assert_eq!(locked.on(), what == "put");
        println!("{}", ngtr_system::Locked::home().display());
    }
}
