use std::ffi::OsString;
use std::path::PathBuf;

use crate::{HostProcess, Own};

/// The app's own host (`desktop/src/app-host/`, docs/product/desktop-core.md#the-app-host): everything behind the window.
/// Only one may use a data folder at a time, so the app makes sure it runs once.
#[derive(Debug, Clone)]
pub struct AppHost {
    /// Node, by its full path.
    pub node: PathBuf,
    /// `app-host.js`, with `app-host-child.cjs` and `app-host-chats.cjs` beside it.
    pub script: PathBuf,
    /// Where the app keeps its data; made when it isn't there.
    pub data: PathBuf,
    pub logs: PathBuf,
    pub downloads: PathBuf,
    /// The packaged app's resources; none to use what `desktop/`'s build scripts made.
    pub resources: Option<PathBuf>,
    /// The app's version, `1.2.3`.
    pub version: String,
    /// The system's languages, the preferred one first.
    pub languages: Vec<String>,
    /// The Electron app's data folder, for the host to offer a copy of it. It only reads there.
    pub electron_data: Option<PathBuf>,
    /// The server this copy tells once a day that it was used, without an id (docs/product/analytics.md#app-installs), and
    /// asks for newer recommended local models (docs/product/local-models.md#the-recommended-list). None for one that does
    /// neither.
    pub count_feed: Option<String>,
    /// For an installed app whose keychain is its own; with `resources`.
    pub own: Option<Own>,
}

impl AppHost {
    /// How to start it, with the app's environment: the user's own commands, proxy and tools are found through it, and what
    /// the agent runs gets a cleaned one from the host. Without what would have Node load other code into the host.
    pub fn process(&self, env: impl IntoIterator<Item = (OsString, OsString)>) -> HostProcess {
        let mut args: Vec<OsString> = Vec::new();
        let mut give = |name: &str, value: OsString| args.extend([name.into(), value]);
        give("--data", self.data.clone().into());
        give("--logs", self.logs.clone().into());
        give("--downloads", self.downloads.clone().into());
        if let Some(resources) = &self.resources {
            give("--resources", resources.clone().into());
        }
        give("--version", self.version.clone().into());
        give("--languages", self.languages.join(",").into());
        if let Some(electron) = &self.electron_data {
            give("--electron-data", electron.clone().into());
        }
        if let Some(feed) = &self.count_feed {
            give("--count-feed", feed.into());
        }
        // Any program of the user's could open Node's debugger with a signal, and have the host run its code.
        let mut options: Vec<OsString> = vec!["--disable-sigusr1".into()];
        let team = self.own.as_ref().and_then(|o| o.team.clone());
        if let Some(team) = &team {
            give("--node-team", team.into());
        }
        if let (Some(own), Some(resources)) = (&self.own, &self.resources) {
            options.extend(own.options(resources));
        }
        HostProcess {
            options,
            team,
            runtime: self.node.clone(),
            script: Some(self.script.clone()),
            args,
            env: env.into_iter().filter(|(name, _)| !loads_code(name)).collect(),
            // Not the folder the app was started from: a project's could have its own files for Node.
            folder: self.script.parent().map(PathBuf::from).unwrap_or_default(),
        }
    }
}

/// Everything that steers Node or its OpenSSL: they load code, trust other servers, or write files. The Electron app's fuses turn
/// off the ones that Electron reads (`desktop/forge.config.js`). `NODE_ENV` only says how a program was built, and
/// `SSL_CERT_FILE` is for the commands the user runs: Node doesn't read it unless it is told to.
fn loads_code(name: &OsString) -> bool {
    // Windows doesn't tell letters apart by case.
    let name = name.to_string_lossy().to_ascii_uppercase();
    name != "NODE_ENV" && ["NODE_", "OPENSSL_"].iter().any(|start| name.starts_with(start))
}
