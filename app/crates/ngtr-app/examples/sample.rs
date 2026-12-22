//! The window with made-up sessions and no host: `cargo run -p ngtr-app --example sample -- --look`, or `--agent`, `--picture`.
//! `NGTR_SAMPLE_CHATS=start` or `talk` shows the chats, empty or with one open.

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let language = std::env::var("NGTR_SAMPLE_LANGUAGE").unwrap_or_else(|_| "en".to_owned());
    let chats = match std::env::var("NGTR_SAMPLE_CHATS").as_deref() {
        Ok("start") => Some(ngtr_app::chats_sample::start()),
        Ok(_) => Some(ngtr_app::chats_sample::talk()),
        Err(_) => None,
    };
    everglass::run(
        "NeuralGTR",
        ngtr_app::sample::desk_with(&language, ngtr_app::sample::view(), chats).0,
    )
}
