//! Settings for NeuralGTR Code (docs/product/code.md#settings), as `CodeView` in `web/src/lib/workspace/protocol.ts` has
//! them, and the user's hooks and MCP servers as the editors there have them: one row of text fields each.

use serde::{Deserialize, Serialize};

use crate::{Extra, Key};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Code {
    pub settings: CodeSettings,
    /// The permission modes the team's policy allows, and the one new sessions start in.
    pub modes: Vec<String>,
    pub mode: String,
    pub rules: Vec<CodeRule>,
    /// How many steps a message may take.
    pub steps: Between,
    /// How deep subagents may nest.
    pub depth: Between,
    pub defaults: TreeDefaults,
    /// For using Code in another editor: how `ngtr` is installed, and what each editor wants.
    pub install: String,
    pub editors: Vec<EditorSetup>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EditorSetup {
    pub id: String,
    pub name: String,
    pub file: String,
    /// What goes in the file.
    pub text: String,
}

/// What is set. A switch that only turns something on or off is in `more`, by its name.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct CodeSettings {
    pub max_steps: u32,
    pub subagent_steps: u32,
    pub instructions: String,
    pub limits: CodeLimits,
    pub subagent_tree: SubagentTree,
    pub attention: Attention,
    pub mcp_direct: Vec<String>,
    #[serde(flatten)]
    pub more: Extra,
}

impl CodeSettings {
    pub fn on(&self, name: &str) -> bool {
        self.more.get(name).and_then(serde_json::Value::as_bool).unwrap_or_default()
    }
}

/// Caps on what the agent may use; 0 is none.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct CodeLimits {
    pub turn_tokens: f64,
    pub session_tokens: f64,
    /// In dollars.
    pub session_cost: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SubagentTree {
    pub depth: f64,
    pub total: f64,
    pub tokens: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Attention {
    pub sound: bool,
    pub notify: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CodeRule {
    /// The whole of it, as it is removed by.
    pub rule: String,
    pub effect: Effect,
    pub target: String,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Effect {
    #[default]
    Allow,
    Deny,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Between {
    pub min: u32,
    pub max: u32,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TreeDefaults {
    pub depth: u32,
    pub total: u32,
}

/// The answer to [`ChatCommand::CodeHooks`](crate::ChatCommand::CodeHooks).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct CodeHooks {
    pub rows: Vec<HookRow>,
    /// Why their file couldn't be read.
    pub error: Option<String>,
    pub examples: Vec<HookRow>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct HookRow {
    pub event: HookEvent,
    /// Names with commas between them; empty is every tool.
    pub tools: String,
    pub command: String,
    /// In seconds.
    pub timeout: String,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HookEvent {
    #[default]
    AfterTool,
    BeforeTool,
    TurnEnd,
}

/// The answer to [`ChatCommand::CodeMcp`](crate::ChatCommand::CodeMcp).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct CodeServers {
    pub rows: Vec<McpRow>,
    /// The saved ones at an address, which may have a sign-in.
    pub remote: Vec<RemoteServer>,
    pub error: Option<String>,
    pub examples: Vec<McpRow>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct McpRow {
    pub name: String,
    #[serde(rename = "type")]
    pub kind: McpKind,
    pub command: String,
    pub args: String,
    /// There may be a token in it.
    pub url: Key,
    /// Environment or headers, one a line. The host gives names alone: a name on its own keeps its saved value.
    pub secrets: Key,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum McpKind {
    /// A program on this computer.
    #[default]
    Stdio,
    Http,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteServer {
    pub name: String,
    pub url: Key,
    pub signed_in: bool,
    pub needs_sign_in: bool,
}
