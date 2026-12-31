//! The window with made-up sessions and no host: `cargo run -p ngtr-app --example sample -- --look`, or `--agent`, `--picture`.
//! `NGTR_SAMPLE_CHATS=start` or `talk` shows the chats, empty or with one open; `readme` the one of the README's pictures; `project` or `others` a project's page, `signed-in` (with
//! scheduled chats) or `waiting` the account so, `canvas` or `canvas-code` a document or code beside the chat.

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let language = std::env::var("NGTR_SAMPLE_LANGUAGE").unwrap_or_else(|_| "en".to_owned());
    let mut chats = match std::env::var("NGTR_SAMPLE_CHATS").as_deref() {
        Ok("start") => Some(ngtr_app::chats_sample::start()),
        Ok("welcome") => {
            let mut chats = ngtr_app::chats_sample::start();
            let pick = serde_json::json!({ "kind": "get", "name": "Qwen3.5 9B", "size": 5.7e9 });
            chats["welcome"] = serde_json::json!({ "pick": pick, "missing": null, "working": false, "error": null });
            Some(chats)
        }
        Ok("readme") => Some(ngtr_app::chats_sample::readme()),
        Ok("side") => Some(ngtr_app::chats_sample::side()),
        Ok("handoff") => Some(ngtr_app::chats_sample::handoff()),
        Ok("quotes") => Some(ngtr_app::chats_sample::quotes()),
        Ok("media") => Some(ngtr_app::chats_sample::media()),
        Ok("project") => Some(ngtr_app::chats_sample::project()),
        Ok("others") => {
            let mut chats = ngtr_app::chats_sample::project();
            chats["open"] = "h2".into();
            Some(chats)
        }
        Ok(status @ ("signed-in" | "waiting")) => {
            let mut chats = ngtr_app::chats_sample::start();
            chats["account"] = ngtr_app::chats_sample::account(status);
            if status == "signed-in" {
                chats["schedules"] = ngtr_app::chats_sample::schedules();
            }
            Some(chats)
        }
        Ok(kind @ ("canvas" | "canvas-code")) => {
            let mut chats = ngtr_app::chats_sample::talk();
            chats["canvas"] = ngtr_app::chats_sample::canvas(kind == "canvas-code");
            Some(chats)
        }
        Ok(_) => Some(ngtr_app::chats_sample::talk()),
        Err(_) => None,
    };
    if let Some(chats) = &mut chats {
        chats["settings"]["presets"] = ngtr_app::chats_sample::presets();
    }
    let (desk, stage) = ngtr_app::sample::desk_with(&language, ngtr_app::sample::view(), chats);
    *stage.visuals.lock().expect("nothing else holds it yet") = ngtr_app::chats_sample::visuals();
    stage.links.store(true, std::sync::atomic::Ordering::Relaxed);
    let windows = ngtr_app::windows::Windows::new(&language, desk, ngtr_app::windows::Saved::default(), Box::new(|_| {}));
    everglass::run("NeuralGTR", windows)
}
