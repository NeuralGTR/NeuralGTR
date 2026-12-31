//! The models that run on this computer (docs/product/local-models.md), as `LocalView` in
//! `web/src/lib/workspace/protocol.ts` has them. The host never says the gateway's address or key.

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};

use crate::{Extra, Key, is_false};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Local {
    /// llama-server's path; none when it isn't installed.
    pub server: Option<String>,
    pub hardware: Hardware,
    pub models: Vec<LocalModel>,
    /// What other apps downloaded, not added yet.
    pub found: Vec<FoundModel>,
    pub mlx: Mlx,
    pub engines: Option<GpuEngines>,
    pub cache: MlxCache,
    pub settings: LocalSettings,
    pub folder: ModelsFolder,
    pub suggestions: Vec<Suggestion>,
    /// Models for one job that aren't here yet.
    pub specialists: Vec<Specialist>,
    /// What a model of the user's own can have.
    pub custom_limits: CustomLimits,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CustomLimits {
    /// Characters.
    pub name: usize,
    pub system: usize,
    pub scale: Limit,
    pub options: Vec<OptionLimit>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Limit {
    pub min: f64,
    pub max: f64,
    pub step: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OptionLimit {
    pub name: String,
    pub min: f64,
    pub max: f64,
    /// Only whole numbers.
    pub whole: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hardware {
    /// As Node names it: "darwin", "win32", "linux".
    pub platform: String,
    pub memory: f64,
    pub gpu: Option<Gpu>,
    pub free_disk: Option<f64>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Gpu {
    pub name: String,
    pub vram: f64,
    /// It uses the computer's memory.
    pub unified: bool,
}

/// Whether a model fits here; sizes in bytes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fit {
    pub level: FitLevel,
    pub need: f64,
    /// What it was measured against: the GPU's memory, or the computer's.
    pub memory: f64,
    pub gpu: bool,
    pub disk_short: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum FitLevel {
    Fits,
    Tight,
    TooBig,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModel {
    pub id: String,
    pub name: String,
    pub path: String,
    pub size: f64,
    /// The app downloaded it: removing it deletes the file.
    pub managed: bool,
    /// The other app has the same file: deleting it here frees no space.
    #[serde(default, skip_serializing_if = "is_false")]
    pub shared: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub maker: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quant: Option<String>,
    /// Where it was downloaded from on Hugging Face.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repo: Option<String>,
    /// Whose file it is, when another app's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app: Option<String>,
    pub engine: String,
    pub fit: Fit,
    /// Tokens.
    pub context: u64,
    /// "chat", "embed", "speak", "listen", "decide".
    pub jobs: Vec<String>,
    /// How it writes ahead: "predicts" or "repeats"; none when its engine can't.
    pub drafts: Option<String>,
    /// The user turned that off.
    #[serde(default, skip_serializing_if = "is_false")]
    pub slow: bool,
    /// "on", "off" or "get" (what it needs can be downloaded).
    pub images: Option<String>,
    pub running: Option<Running>,
    /// It reads the open chat ahead.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reading: Option<ReadingAhead>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed: Option<Speed>,
    /// The last check on each engine.
    #[serde(default, skip_serializing_if = "IndexMap::is_empty")]
    pub speeds: IndexMap<String, Speed>,
    /// In the model menus.
    #[serde(default, skip_serializing_if = "is_false")]
    pub offered: bool,
    /// One of the user's own, on another model here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom: Option<Custom>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Running {
    pub ready: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReadingAhead {
    pub share: Option<f64>,
}

/// Tokens a second.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Speed {
    pub read: f64,
    pub write: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Custom {
    pub base: String,
    pub base_name: String,
    /// Its instructions.
    pub system: String,
    pub options: CustomOptions,
    pub adapter: Option<Adapter>,
    /// How strongly the adapter changes its base.
    pub scale: f64,
    #[serde(flatten)]
    pub extra: Extra,
}

/// The settings a model of the user's own has, by their names ("temperature", "topP", ...).
pub type CustomOptions = IndexMap<String, f64>;

/// A LoRA in GGUF.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Adapter {
    pub name: String,
    pub size: f64,
    /// Names one that was just picked and isn't saved yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
}

/// What a model somebody shared is made of: the answer to
/// [`ChatCommand::LocalCustomOpen`](crate::ChatCommand::LocalCustomOpen), none when no file was picked.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct CustomDraft {
    pub name: String,
    /// None when its base isn't on this computer.
    pub base: Option<String>,
    pub wants: Option<Wanted>,
    pub system: String,
    pub options: CustomOptions,
    pub adapter: Option<Adapter>,
    pub scale: f64,
}

/// The base a shared model was made on.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Wanted {
    pub name: String,
    pub repo: Option<String>,
    pub quant: Option<String>,
}

/// Safetensors weights on their way to a model here. Sizes in bytes.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum Import {
    #[default]
    Idle,
    Checking {
        source: String,
    },
    Checked(Box<Checked>),
    Working {
        source: String,
        quant: String,
        /// "converter", "download", "convert" or "quantize".
        step: String,
        /// Of 1; none when it can't be told.
        progress: Option<f64>,
    },
    Done {
        name: String,
        size: f64,
    },
    Failed {
        /// Such as "no-uv" (`ImportError` in `web/src/lib/models/local-models.ts`).
        error: String,
        detail: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Checked {
    pub source: String,
    /// On Hugging Face, not a folder here.
    pub remote: bool,
    pub quant: String,
    pub quants: Vec<String>,
    /// What runs the converter is on this computer.
    pub uv: bool,
    pub params: f64,
    pub download: f64,
    pub converted: f64,
    pub result: f64,
    pub disk: f64,
    pub fit: Fit,
    pub disk_short: bool,
}

/// The local API for other apps. Its key isn't here: [`ChatCommand::LocalApiKey`](crate::ChatCommand::LocalApiKey).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LocalApi {
    pub state: ApiState,
    pub on: bool,
    pub port: u32,
    /// The web pages that may call it.
    pub origins: Vec<String>,
    pub url: String,
    /// There is a keychain to keep the key.
    pub keychain: bool,
    /// As they show until the key is asked for, with it covered.
    pub masked: ApiKeys,
    /// What `ngtr launch` starts.
    pub tools: Vec<LaunchTool>,
    /// What gets `ngtr`.
    pub install: String,
    /// What lists the tools in a terminal.
    pub picker: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum ApiState {
    Off,
    Starting {
        port: u32,
    },
    On {
        port: u32,
    },
    /// `error`: "in-use" or "other".
    Failed {
        port: u32,
        error: String,
        detail: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LaunchTool {
    pub id: String,
    pub name: String,
    pub command: String,
}

/// The local API's key, and what a tool reads from its environment with the key in it: the answer to
/// [`ChatCommand::LocalApiKey`](crate::ChatCommand::LocalApiKey).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApiKeys {
    pub key: Key,
    pub openai: Key,
    pub anthropic: Key,
}

/// What a decision model says to one question, each answer with how likely it is.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Decision {
    /// Yes or no: how likely yes is.
    Noul { noul: f64 },
    Choice {
        choice: String,
        probabilities: IndexMap<String, f64>,
        confidence: f64,
    },
    /// `legend` names each level.
    Score {
        score: f64,
        legend: IndexMap<String, String>,
        probabilities: IndexMap<String, f64>,
        confidence: f64,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Question {
    /// "noul", "choice" or "score".
    #[serde(rename = "type")]
    pub kind: String,
    pub ask: String,
    pub options: Vec<String>,
}

/// What a model of the user's own is saved as.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CustomSave {
    /// The one to change; without it, one is made.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub name: String,
    pub base: String,
    pub system: String,
    pub options: CustomOptions,
    pub scale: f64,
    /// Not there keeps the one it has, null takes it away, a token is one that was just picked.
    #[serde(default, skip_serializing_if = "Option::is_none", with = "crate::command::given")]
    pub adapter: Option<Option<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FoundModel {
    pub id: String,
    pub name: String,
    pub size: f64,
    pub app: String,
    pub engine: String,
    /// It can chat, and isn't only for search, speech or pictures.
    #[serde(default)]
    pub chats: bool,
    pub fit: Fit,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub maker: Option<String>,
}

/// Apple's engine.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Mlx {
    pub available: bool,
    pub installed: bool,
    pub outdated: bool,
}

/// Conversations it keeps on disk: at most `gb`, now `size` bytes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MlxCache {
    pub gb: u32,
    pub size: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalSettings {
    /// 0 is never.
    pub idle_minutes: u32,
    /// Tokens; 0 is automatic.
    pub context: u64,
    /// "open", "pick" or "message".
    pub load_when: String,
    /// "both", "chat" or "code".
    pub load_in: String,
    pub speak_with: Option<String>,
    pub listen_with: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelsFolder {
    pub path: String,
    /// The user picked it.
    pub custom: bool,
}

/// The optional CUDA and ROCm engines.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GpuEngines {
    pub offer: EngineOffer,
    /// None is the bundled one.
    pub using: Option<String>,
    pub failed: Option<EngineFailed>,
    pub engines: Vec<GpuEngine>,
}

/// The engine this computer would get, or why none: "none", "driver" (too old) or "rocm" (not installed).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EngineOffer {
    pub engine: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gpu: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub driver: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EngineFailed {
    pub name: String,
    pub log: String,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GpuEngine {
    pub name: String,
    pub size: f64,
    pub installed: bool,
    pub outdated: bool,
    #[serde(flatten)]
    pub extra: Extra,
}

/// A recommended model, at the size picked for this computer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Suggestion {
    pub repo: String,
    pub name: String,
    pub quant: String,
    pub size: f64,
    pub fit: Fit,
    pub recommended: bool,
    pub score: Option<Score>,
    /// The best of them for this computer.
    pub top: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub maker: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// On the app scoreboard.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Score {
    pub date: String,
    pub code: Passed,
    pub chat: Passed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Passed {
    pub passed: usize,
    pub of: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Specialist {
    pub repo: String,
    pub name: String,
    pub job: String,
    /// The only language it reads aloud, when it can't read others.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reads: Option<String>,
    pub size: f64,
    pub license: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub maker: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum Download {
    #[default]
    Idle,
    Preparing {
        id: u64,
        label: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        maker: Option<String>,
    },
    /// Bytes; a `total` of 0 isn't known yet.
    Downloading {
        id: u64,
        label: String,
        quant: Option<String>,
        done: f64,
        total: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        maker: Option<String>,
    },
    Failed {
        id: u64,
        label: String,
        error: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        maker: Option<String>,
    },
}

impl Download {
    /// How much of it is here, when that is known.
    pub fn share(&self) -> Option<f64> {
        match self {
            Download::Downloading { done, total, .. } if *total > 0.0 => Some((done / total).min(1.0)),
            _ => None,
        }
    }

    pub fn busy(&self) -> bool {
        matches!(self, Download::Preparing { .. } | Download::Downloading { .. })
    }
}

/// **Where should your chats run?** at the first start.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Welcome {
    /// What one click on **On this computer** gets or starts, when something fits.
    pub pick: Option<FirstPick>,
    /// "memory" or "disk", when this computer has too little of it for any recommended model.
    #[serde(default)]
    pub missing: Option<String>,
    /// It is being got and started; `local_download` says how far.
    pub working: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FirstPick {
    /// "get", or what is here already: "start" and "use".
    pub kind: String,
    pub name: String,
    /// Bytes to download.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<f64>,
}

/// A small hint beside a control. What it says is the host's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tip {
    pub id: String,
    pub text: String,
}

/// The ways to donate.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Donate {
    pub network: String,
    pub coins: Vec<Coin>,
    pub binance: Binance,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Coin {
    pub coin: String,
    /// Which token it is on the network.
    pub token: String,
    pub address: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Binance {
    pub username: String,
    pub email: String,
}

/// The best setup for this computer, and how far **Set it up** is.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct LocalSetup {
    pub plan: Option<SetupPlan>,
    pub state: SetupState,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SetupPlan {
    /// "first" or "better".
    pub kind: String,
    pub model: Suggestion,
    pub engine: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum SetupState {
    #[default]
    Idle,
    /// `step`: "engine", "download", "start" or "speed".
    Working {
        attempt: u64,
        model: Box<Suggestion>,
        engine: Option<String>,
        step: String,
    },
    Done {
        attempt: u64,
        model: Box<Suggestion>,
        speed: Option<Speed>,
    },
    Failed {
        attempt: u64,
        model: Box<Suggestion>,
        step: String,
        error: String,
    },
}

/// The answer to [`ChatCommand::LocalSearch`](crate::ChatCommand::LocalSearch) is a list of these.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HubModel {
    pub repo: String,
    pub downloads: usize,
    /// Its terms have to be accepted there first.
    pub gated: bool,
    pub params: Option<f64>,
    pub size: Option<f64>,
    pub fit: Option<Fit>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub maker: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// The sizes a repository has, and the file the app would get here.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HubFiles {
    pub repo: String,
    pub gated: bool,
    pub pick: Option<String>,
    pub quants: Vec<HubFile>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HubFile {
    pub quant: String,
    pub file: String,
    pub parts: usize,
    pub size: f64,
    pub fit: Fit,
}

/// The answer to [`ChatCommand::LocalLink`](crate::ChatCommand::LocalLink).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Got {
    pub got: bool,
}
