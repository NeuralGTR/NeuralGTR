//! The window with made-up sessions and no host: `cargo run -p ngtr-app --example sample -- --look`, or `--agent`, `--picture`.

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let language = std::env::var("NGTR_SAMPLE_LANGUAGE").unwrap_or_else(|_| "en".to_owned());
    everglass::run("NeuralGTR", ngtr_app::sample::desk(&language, ngtr_app::sample::view()).0)
}
