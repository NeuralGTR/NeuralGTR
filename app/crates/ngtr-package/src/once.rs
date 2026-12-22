//! One running copy per data folder: two would write over each other. A second start asks the first to come forward.

use std::fs::{self, File, TryLockError};
use std::io;
use std::path::Path;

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
    /// Takes the data folder, made when it isn't there. Inside a tokio runtime.
    pub async fn start(data: &Path) -> io::Result<Self> {
        make_private(data)?;
        let lock = File::create(data.join("app.lock"))?;
        match lock.try_lock() {
            // Without a door the app still runs; a second start then only ends.
            Ok(()) => Ok(Self::First(First {
                _lock: lock,
                door: door::Door::open(data).ok(),
            })),
            Err(TryLockError::WouldBlock) => Ok(Self::Other {
                told: door::knock(data).await,
            }),
            Err(TryLockError::Error(e)) => Err(e),
        }
    }
}

impl First {
    /// Waits for the next second start. Never ends when it can't be told.
    pub async fn asked_forward(&mut self) {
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

/// Nothing is read from who knocks: coming forward is all it can ask for.
#[cfg(unix)]
mod door {
    use std::path::{Path, PathBuf};
    use std::time::Duration;
    use std::{fs, io};

    use tokio::net::{UnixListener, UnixStream};

    #[derive(Debug)]
    pub struct Door(UnixListener);

    /// In the data folder, which only the user can open.
    fn path(data: &Path) -> PathBuf {
        data.join("app.sock")
    }

    impl Door {
        pub fn open(data: &Path) -> io::Result<Self> {
            // Left by a copy that crashed: this one has the lock.
            match fs::remove_file(path(data)) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
                _ => {}
            }
            Ok(Self(UnixListener::bind(path(data))?))
        }

        pub async fn knocked(&mut self) {
            while self.0.accept().await.is_err() {
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        }
    }

    pub async fn knock(data: &Path) -> bool {
        UnixStream::connect(path(data)).await.is_ok()
    }
}

#[cfg(windows)]
mod door {
    use std::hash::{DefaultHasher, Hash, Hasher};
    use std::io;
    use std::path::Path;
    use std::time::Duration;

    use tokio::net::windows::named_pipe::{ClientOptions, NamedPipeServer, ServerOptions};

    #[derive(Debug)]
    pub struct Door {
        name: String,
        pipe: NamedPipeServer,
    }

    /// Of this data folder, which has the user's name in it.
    fn name(data: &Path) -> String {
        let mut h = DefaultHasher::new();
        data.hash(&mut h);
        format!(r"\\.\pipe\neuralgtr-native-{:016x}", h.finish())
    }

    impl Door {
        pub fn open(data: &Path) -> io::Result<Self> {
            let name = name(data);
            // First: another program's pipe of this name isn't joined. Pipes refuse other computers by themselves.
            let pipe = ServerOptions::new().first_pipe_instance(true).create(&name)?;
            Ok(Self { name, pipe })
        }

        pub async fn knocked(&mut self) {
            loop {
                let came = self.pipe.connect().await.is_ok();
                match ServerOptions::new().create(&self.name) {
                    Ok(next) => self.pipe = next,
                    Err(_) => {
                        let _ = self.pipe.disconnect();
                    }
                }
                if came {
                    return;
                }
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        }
    }

    pub async fn knock(data: &Path) -> bool {
        ClientOptions::new().open(name(data)).is_ok()
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[tokio::test]
    async fn a_second_start_brings_the_first_forward() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        let Once::First(mut first) = Once::start(&data).await.unwrap() else {
            panic!("nobody has it yet")
        };
        for _ in 0..2 {
            let (asked, second) = tokio::join!(
                tokio::time::timeout(Duration::from_secs(5), first.asked_forward()),
                Once::start(&data)
            );
            asked.expect("the first was told");
            assert!(matches!(second.unwrap(), Once::Other { told: true }));
        }
        // Another folder is another app.
        assert!(matches!(Once::start(&dir.path().join("other")).await.unwrap(), Once::First(_)));
        drop(first);
        assert!(matches!(Once::start(&data).await.unwrap(), Once::First(_)));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn only_the_user_can_open_its_data() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        let _first = Once::start(&data).await.unwrap();
        assert_eq!(fs::metadata(&data).unwrap().permissions().mode() & 0o777, 0o700);
    }
}
