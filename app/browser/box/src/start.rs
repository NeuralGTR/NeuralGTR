use std::ffi::OsString;
use std::fs::File;
use std::io::{Read, Write};
use std::mem::forget;
use std::path::Path;

use rappct::acl::{AccessMask, ResourcePath, grant_to_package};
use rappct::launch::{JobLimits, LaunchOptions, LaunchedIo, StdioConfig, launch_in_container_with_io};
use rappct::{AppContainerProfile, SecurityCapabilities, SecurityCapabilitiesBuilder};
use winsafe::{HDESK, co};

use crate::rights::Sid;
use crate::{Refused, station};

/// A container, and this thread on a desktop where it may draw.
pub struct Container {
    rights: SecurityCapabilities,
    profile: AppContainerProfile,
}

/// A program that runs in the container. It ends with this one, and so does all that it started.
pub struct Started {
    to: File,
    from: File,
    errors: File,
    its: LaunchedIo,
}

impl Container {
    /// Makes the container unless it is there, and takes this whole program to the session's station and this thread to a new desktop on it. To
    /// be called before anything of the program has a window, once, and by the thread that starts what is to run in there.
    pub fn enter(name: &str) -> Result<Container, Refused> {
        let no = |why: rappct::AcError| Refused::Container(why.to_string());
        let profile = AppContainerProfile::ensure(name, name, None).map_err(no)?;
        let sid = Sid::new(profile.sid.as_string()).ok_or_else(|| Refused::Container("its name is strange".into()))?;
        // Not one right, so nothing of the network, of the user's files and of devices.
        let rights = SecurityCapabilitiesBuilder::new(&profile.sid).build().map_err(no)?;
        station::enter(&sid)?;
        // It takes its rights from the station.
        let all = [
            co::DESKTOP_RIGHTS::READOBJECTS,
            co::DESKTOP_RIGHTS::CREATEWINDOW,
            co::DESKTOP_RIGHTS::CREATEMENU,
            co::DESKTOP_RIGHTS::HOOKCONTROL,
            co::DESKTOP_RIGHTS::ENUMERATE,
            co::DESKTOP_RIGHTS::WRITEOBJECTS,
        ];
        let all = all.into_iter().reduce(|a, b| a | b).unwrap_or_default();
        let desktop =
            HDESK::CreateDesktop(&format!("ngtr-{}", std::process::id()), None, all, None).map_err(|e| Refused::Desktop(e.to_string()))?;
        desktop.SetThreadDesktop().map_err(|e| Refused::Desktop(e.to_string()))?;
        // This thread is on it until the program ends, and Windows closes it then.
        forget(desktop);
        Ok(Container { rights, profile })
    }

    /// Lets it read and change what is in this folder, which is made for it.
    pub fn give(&self, folder: &Path) -> Result<(), Refused> {
        grant_to_package(
            ResourcePath::Directory(folder.to_owned()),
            &self.profile.sid,
            AccessMask::GENERIC_ALL,
        )
        .map_err(|e| Refused::Folder(e.to_string()))
    }

    /// Starts `program` in `folder` with nothing of the environment but `env`.
    pub fn start(&self, program: &Path, args: &[OsString], folder: &Path, env: &[(OsString, OsString)]) -> Result<Started, Refused> {
        let no = |why: String| Refused::Start(why);
        let mut line = format!("\"{}\"", program.to_str().ok_or_else(|| no("its path can't be written".into()))?);
        for one in args {
            // A quote or a `\` at the end would end the word elsewhere than it looks.
            let one = one.to_str().filter(|a| !a.contains('"') && !a.ends_with('\\'));
            line += &format!(" \"{}\"", one.ok_or_else(|| no("a word for it can't be written".into()))?);
        }
        let mut env = env.to_vec();
        // Windows puts the container's own in its place, and starts nothing without it.
        env.retain(|(name, _)| !name.eq_ignore_ascii_case("LOCALAPPDATA"));
        env.push(("LOCALAPPDATA".into(), folder.into()));
        let how = LaunchOptions {
            exe: program.to_owned(),
            cmdline: Some(line),
            cwd: Some(folder.to_owned()),
            env: Some(env),
            stdio: StdioConfig::Pipe,
            join_job: Some(JobLimits {
                kill_on_job_close: true,
                ..Default::default()
            }),
            ..Default::default()
        };
        let mut its = launch_in_container_with_io(&self.rights, &how).map_err(|e| no(e.to_string()))?;
        let (Some(to), Some(from), Some(errors)) = (its.stdin.take(), its.stdout.take(), its.stderr.take()) else {
            return Err(no("it has no input or output".into()));
        };
        Ok(Started { to, from, errors, its })
    }
}

/// Carries everything between this program's own input and output and the other's until that one ends, and gives its code.
pub fn pass(its: Started) -> Result<u32, String> {
    // The end of the app's is the end of the engine's, by which it knows to go.
    let (mut to, mut from, mut errors) = (its.to, its.from, its.errors);
    std::thread::spawn(move || carry(&mut std::io::stdin().lock(), &mut to));
    let said = std::thread::spawn(move || carry(&mut from, &mut std::io::stdout().lock()));
    let wrong = std::thread::spawn(move || carry(&mut errors, &mut std::io::stderr().lock()));
    let code = its.its.wait(None).map_err(|e| e.to_string())?;
    let _ = (said.join(), wrong.join());
    Ok(code)
}

/// As it comes, until one of both ends.
fn carry(from: &mut dyn Read, to: &mut dyn Write) {
    let mut some = vec![0; 1 << 16];
    while let Ok(n @ 1..) = from.read(&mut some) {
        if to.write_all(&some[..n]).and_then(|()| to.flush()).is_err() {
            return;
        }
    }
}
