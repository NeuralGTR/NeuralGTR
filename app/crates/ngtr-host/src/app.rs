use std::ffi::OsString;
use std::path::PathBuf;

use crate::HostProcess;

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
    /// The server this copy tells once a day that it was used, without an id (docs/product/analytics.md#app-installs). None
    /// for one that isn't counted.
    pub count_feed: Option<String>,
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
        HostProcess {
            runtime: self.node.clone(),
            script: Some(self.script.clone()),
            args,
            env: env.into_iter().filter(|(name, _)| !loads_code(name)).collect(),
            // Not the folder the app was started from: a project's could have its own files for Node.
            folder: self.script.parent().map(PathBuf::from).unwrap_or_default(),
        }
    }
}

/// The variables the Electron app's fuses turn off (`desktop/forge.config.js`), and `NODE_PATH`.
fn loads_code(name: &OsString) -> bool {
    ["NODE_OPTIONS", "NODE_EXTRA_CA_CERTS", "NODE_PATH", "NODE_REPL_EXTERNAL_MODULE"]
        .iter()
        // Windows doesn't tell letters apart by case.
        .any(|n| name.eq_ignore_ascii_case(n))
}
