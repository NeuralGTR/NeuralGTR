//! NeuralGTR's native desktop app, for developers so far (docs/product/desktop-core.md#the-window): it isn't packaged, so it is
//! told where Node and the host are.

use std::error::Error;
use std::path::{Path, PathBuf};
use std::time::Duration;

use clap::Parser;
use ngtr_app::{Desk, link};
use ngtr_client::Client;
use ngtr_host::{AppHost, HostProcess};
use ngtr_keychain::Keychain;

#[derive(Parser)]
#[command(about = "NeuralGTR's native desktop app", version)]
struct Cli {
    /// Node, by its full path
    #[arg(long, value_name = "PROGRAM")]
    node: PathBuf,
    /// The app's host, by the full path of its app-host.js (desktop/dist after `npm run build` and `npm run web` there)
    #[arg(long, value_name = "FILE")]
    app_host: PathBuf,
    /// The folder for its data, by its full path. Never the Electron app's
    #[arg(long, value_name = "FOLDER")]
    data: PathBuf,
    /// Keep its secrets sealed with a key in your keychain, named "NeuralGTR (native)"; without it none are kept
    #[arg(long)]
    keychain: bool,
    /// The language, `de` or `pt-BR`; the system's without it
    #[arg(long, value_name = "TAG")]
    language: Option<String>,
}

fn main() -> Result<(), Box<dyn Error>> {
    let cli = Cli::parse();
    std::fs::create_dir_all(&cli.data)?;
    // Held until the app ends: two in one folder would write over each other.
    let lock = std::fs::File::create(cli.data.join("app.lock"))?;
    lock.try_lock().map_err(|_| "NeuralGTR is already open with this data folder.")?;

    let language = cli.language.or_else(system_language).unwrap_or_else(|| "en".to_owned());
    let host = AppHost {
        node: cli.node,
        script: cli.app_host,
        logs: cli.data.join("logs"),
        downloads: downloads(&cli.data),
        data: cli.data,
        resources: None,
        version: env!("CARGO_PKG_VERSION").to_owned(),
        languages: vec![language.clone()],
    };
    let keychain = cli.keychain.then(|| Keychain::system("NeuralGTR (native)")).transpose()?;
    let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build()?;
    let (client, from_host) = Client::start_own(host.process(std::env::vars_os()), HostProcess::retry(), runtime.handle());
    let connect = link::connect(client.clone(), from_host, keychain, runtime.handle().clone());
    let shown = everglass::run("NeuralGTR", Desk::new(&language, connect));
    // The host ends with the app, and gets a moment to write down what it has.
    let _ = runtime.block_on(async { tokio::time::timeout(Duration::from_secs(6), client.close()).await });
    drop(lock);
    shown
}

fn system_language() -> Option<String> {
    let said = ["LC_ALL", "LC_MESSAGES", "LANG"]
        .into_iter()
        .find_map(|n| std::env::var(n).ok().filter(|v| !v.is_empty()))?;
    Some(said.split('.').next().unwrap_or_default().to_owned())
}

fn downloads(data: &Path) -> PathBuf {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
    home.map_or_else(|| data.join("downloads"), |h| PathBuf::from(h).join("Downloads"))
}
