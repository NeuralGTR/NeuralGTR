//! One running copy per data folder: two would write over each other. A second start asks the first to come forward,
//! and may hand it a few words, such as the link it was started with.

use std::fs::{self, File, TryLockError};
use std::io;
use std::path::Path;
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

/// The longest words that are handed over.
const LONGEST: usize = 512;
/// A copy that hangs holds up neither the other nor the app.
const PATIENCE: Duration = Duration::from_secs(2);

/// What starting found.
#[derive(Debug)]
pub enum Once {
    First(First),
    /// Another copy has the folder. `told`: it was asked to come forward.
    Other {
        told: bool,
    },
}

/// The copy that has the data folder, until it is dropped.
#[derive(Debug)]
pub struct First {
    _lock: File,
    door: Option<door::Door>,
}

impl Once {
    /// Takes the data folder, made when it isn't there, or hands `words` to the copy that has it. Inside a tokio runtime.
    pub async fn start(data: &Path, words: &str) -> io::Result<Self> {
        make_private(data)?;
        Self::enter(data, words).await
    }

    /// The same for a folder that has to be there.
    pub(crate) async fn enter(data: &Path, words: &str) -> io::Result<Self> {
        let lock = File::create(data.join("app.lock"))?;
        match lock.try_lock() {
            // Without a door the app still runs; a second start then only ends.
            Ok(()) => Ok(Self::First(First {
                _lock: lock,
                door: door::Door::open(data).await.ok(),
            })),
            Err(TryLockError::WouldBlock) => Ok(Self::Other {
                told: door::knock(data, words).await,
            }),
            Err(TryLockError::Error(e)) => Err(e),
        }
    }
}

impl First {
    /// Waits for the next second start, and gives its words, empty for none. They are from outside: any program of the user's
    /// can say them. Never ends when it can't be told.
    pub async fn asked_forward(&mut self) -> String {
        match &mut self.door {
            Some(d) => d.knocked().await,
            None => std::future::pending().await,
        }
    }
}

fn make_private(folder: &Path) -> io::Result<()> {
    let mut b = fs::DirBuilder::new();
    b.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
    b.create(folder)
}

/// All that is said until the other end closes; nothing when that is too much, too slow or no text.
async fn heard(from: impl AsyncRead + Unpin) -> String {
    let mut said = String::new();
    let mut from = from.take(LONGEST as u64 + 1);
    let read = tokio::time::timeout(PATIENCE, from.read_to_string(&mut said)).await;
    // On Windows the other end closing is an error, after all it said.
    let whole = matches!(&read, Ok(Ok(_))) || matches!(&read, Ok(Err(e)) if e.kind() == io::ErrorKind::BrokenPipe);
    if whole && said.len() <= LONGEST { said } else { String::new() }
}

/// Whether the other copy was there. Words that don't reach it leave it in front.
async fn say(mut to: impl AsyncWrite + Unpin, words: &str) -> bool {
    let said = async {
        to.write_all(words.as_bytes()).await?;
        to.shutdown().await
    };
    let _ = tokio::time::timeout(PATIENCE, said).await;
    true
}

#[cfg(unix)]
mod door {
    use std::path::{Path, PathBuf};
    use std::time::Duration;
    use std::{fs, io};

    use tokio::net::{UnixListener, UnixStream};

    use super::{heard, say};

    #[derive(Debug)]
    pub struct Door(UnixListener);

    /// In the data folder, which only the user can open.
    fn path(data: &Path) -> PathBuf {
        data.join("app.sock")
    }

    impl Door {
        pub async fn open(data: &Path) -> io::Result<Self> {
            // Left by a copy that crashed: this one has the lock.
            match fs::remove_file(path(data)) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
                _ => {}
            }
            Ok(Self(UnixListener::bind(path(data))?))
        }

        pub async fn knocked(&mut self) -> String {
            loop {
                match self.0.accept().await {
                    Ok((other, _)) => return heard(other).await,
                    Err(_) => tokio::time::sleep(Duration::from_secs(1)).await,
                }
            }
        }
    }

    pub async fn knock(data: &Path, words: &str) -> bool {
        match UnixStream::connect(path(data)).await {
            Ok(to) => say(to, words).await,
            Err(_) => false,
        }
    }
}

#[cfg(windows)]
mod door {
    use std::hash::{DefaultHasher, Hash, Hasher};
    use std::io;
    use std::path::Path;
    use std::time::{Duration, Instant};

    use tokio::net::windows::named_pipe::{ClientOptions, NamedPipeServer, ServerOptions};

    use super::{PATIENCE, heard, say};

    #[derive(Debug)]
    pub struct Door {
        name: String,
        pipe: NamedPipeServer,
    }

    /// Of this data folder, which has the user's name in it. 0.7.0 is asked to come forward by the same name, so it stays.
    fn name(data: &Path) -> String {
        let mut h = DefaultHasher::new();
        data.hash(&mut h);
        format!(r"\\.\pipe\neuralgtr-native-{:016x}", h.finish())
    }

    impl Door {
        pub async fn open(data: &Path) -> io::Result<Self> {
            let name = name(data);
            let begun = Instant::now();
            loop {
                // First: another program's pipe of this name isn't joined. Pipes refuse other computers by themselves.
                match ServerOptions::new().first_pipe_instance(true).create(&name) {
                    Ok(pipe) => return Ok(Self { name, pipe }),
                    // The one before is there until Windows is done with it, a moment after it was dropped. The runtime has to go on
                    // for that.
                    Err(e) if e.kind() == io::ErrorKind::PermissionDenied && begun.elapsed() < PATIENCE => {
                        tokio::time::sleep(Duration::from_millis(10)).await;
                    }
                    Err(e) => return Err(e),
                }
            }
        }

        pub async fn knocked(&mut self) -> String {
            loop {
                let came = self.pipe.connect().await.is_ok();
                match ServerOptions::new().create(&self.name) {
                    Ok(next) => {
                        let other = std::mem::replace(&mut self.pipe, next);
                        if came {
                            return heard(other).await;
                        }
                    }
                    Err(_) => {
                        let _ = self.pipe.disconnect();
                        if came {
                            return String::new();
                        }
                    }
                }
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        }
    }

    pub async fn knock(data: &Path, words: &str) -> bool {
        match ClientOptions::new().open(name(data)) {
            Ok(to) => say(to, words).await,
            Err(_) => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_second_start_brings_the_first_forward() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        let Once::First(mut first) = Once::start(&data, "").await.unwrap() else {
            panic!("nobody has it yet")
        };
        let long = "a".repeat(LONGEST + 1);
        for (words, given) in [("", ""), ("a link: ü", "a link: ü"), (&long, ""), ("", "")] {
            let (asked, second) = tokio::join!(
                tokio::time::timeout(Duration::from_secs(5), first.asked_forward()),
                Once::start(&data, words)
            );
            assert_eq!(asked.expect("the first was told"), given);
            assert!(matches!(second.unwrap(), Once::Other { told: true }));
        }
        // Another folder is another app.
        assert!(matches!(Once::start(&dir.path().join("other"), "").await.unwrap(), Once::First(_)));
    }

    #[tokio::test]
    async fn the_next_first_is_brought_forward_like_the_one_before() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        for _ in 0..5 {
            // Each has the folder as soon as the one before let go of it.
            let Once::First(mut first) = Once::start(&data, "").await.unwrap() else {
                panic!("nobody has it")
            };
            let (asked, second) = tokio::join!(
                tokio::time::timeout(Duration::from_secs(5), first.asked_forward()),
                Once::start(&data, "a link")
            );
            assert_eq!(asked.expect("it was told"), "a link");
            assert!(matches!(second.unwrap(), Once::Other { told: true }));
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn only_the_user_can_open_its_data() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        let _first = Once::start(&data, "").await.unwrap();
        assert_eq!(fs::metadata(&data).unwrap().permissions().mode() & 0o777, 0o700);
    }
}
