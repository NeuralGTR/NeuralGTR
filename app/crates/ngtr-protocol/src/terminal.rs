//! A project's terminal, as the host gives it (`web/src/lib/agent/terminal.ts`).

use serde::Deserialize;

/// The reply to `code:terminal-open`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct TerminalSnapshot {
    pub output: String,
    pub cwd: String,
    pub busy: bool,
    pub alive: bool,
    /// Whether the shell started with network on.
    pub network: bool,
    /// A real terminal, which echoes what is typed and can run full-screen programs.
    #[serde(default)]
    pub pty: bool,
    #[serde(default)]
    pub screen: Option<TerminalScreen>,
}

/// What a full-screen program shows.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct TerminalScreen {
    pub lines: Vec<String>,
    /// Row and column of the cursor.
    pub cursor: (usize, usize),
}

/// The notice `code:terminal`: output added, and how the shell is now.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct TerminalEvent {
    pub project: String,
    pub added: String,
    pub busy: bool,
    pub alive: bool,
    pub cwd: String,
    #[serde(default)]
    pub screen: Option<TerminalScreen>,
}
