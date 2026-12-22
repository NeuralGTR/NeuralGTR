//! The models that run on this computer (docs/product/local-models.md), as `LocalView` in
//! `web/src/lib/workspace/protocol.ts` has them. The host never says the gateway's address or key.

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};

use crate::{Extra, is_false};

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
    #[serde(flatten)]
    pub extra: Extra,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub maker: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quant: Option<String>,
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
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FoundModel {
    pub id: String,
    pub name: String,
    pub size: f64,
    pub app: String,
    pub engine: String,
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
    pub fn busy(&self) -> bool {
        matches!(self, Download::Preparing { .. } | Download::Downloading { .. })
    }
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
