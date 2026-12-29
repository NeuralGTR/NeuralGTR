use std::ffi::OsString;
use std::path::Path;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use tokio::process::{Child, Command};

const CHECKER: &str = include_str!("own-files.mjs");

/// What makes the host a packaged Mac app's own (docs/product/desktop-core.md#only-its-own-host). There the keychain opens for the
/// app alone, so whoever could put their code into its host would get the keys.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Own {
    /// The SHA-256 of `host-files.txt`, the list of the host's files with theirs.
    pub list: String,
    /// The Apple team that signed the app and its Node; none for one signed for this computer only.
    pub team: Option<String>,
}

impl Own {
    /// Node's options that have it load the files on the list and no others.
    pub(crate) fn options(&self, resources: &Path) -> [OsString; 2] {
        let own = format!("{{root:{},list:{}}}", quoted(&resources.to_string_lossy()), quoted(&self.list));
        let code = CHECKER.replacen("= OWN;", &format!("= {own};"), 1);
        [
            "--import".into(),
            format!("data:text/javascript;base64,{}", STANDARD.encode(code)).into(),
        ]
    }
}

/// As JavaScript's string.
fn quoted(text: &str) -> String {
    let inside: String = text.encode_utf16().map(|u| format!("\\u{u:04x}")).collect();
    format!("\"{inside}\"")
}

/// Whether the running program is Node, signed by the team. The process is asked, not its file, which may be another one by now.
pub(crate) async fn is_teams_node(child: &Child, team: &str) -> bool {
    let Some(pid) = child.id() else { return false };
    let wanted = format!("-R=identifier \"node\" and anchor apple generic and certificate leaf[subject.OU] = \"{team}\"");
    let mut codesign = Command::new("/usr/bin/codesign");
    codesign
        .env_clear()
        .args(["--verify", &wanted, &pid.to_string()])
        .kill_on_drop(true);
    codesign.output().await.is_ok_and(|o| o.status.success())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_cannot_end_the_text_it_is_in() {
        assert_eq!(quoted("a\"é"), r#""\u0061\u0022\u00e9""#);
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn another_program_is_not_the_teams_node() {
        let mut child = Command::new("/bin/sleep").arg("20").kill_on_drop(true).spawn().unwrap();
        assert!(!is_teams_node(&child, "AAAAAAAAAA").await);
        child.kill().await.unwrap();
    }
}
