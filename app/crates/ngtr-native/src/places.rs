//! Where the windows were and what was open in them, kept in the data folder for the next start.

use std::path::{Path, PathBuf};

use ngtr_app::windows::Saved;

pub const FILE: &str = "native-windows.json";

/// Without a file, or with one that can't be read, the app opens as at its first start.
pub fn read(file: &Path) -> Saved {
    Saved::read(&std::fs::read_to_string(file).unwrap_or_default())
}

/// Written beside the file first, so that it is never half written.
pub fn keep(file: PathBuf) -> Box<dyn Fn(&Saved)> {
    let next = file.with_extension("json.new");
    Box::new(move |saved| {
        let kept = std::fs::write(&next, saved.words()).and_then(|()| std::fs::rename(&next, &file));
        if let Err(e) = kept {
            eprintln!("The windows can't be kept for the next start: {e}");
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_kept_is_read_again() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join(FILE);
        assert_eq!(read(&file), Saved::default());
        let saved = Saved::read(r#"{"windows":[{"tabs":["a","b"],"active":"b","size":[900,600]}]}"#);
        assert_ne!(saved, Saved::default());
        let keep = keep(file.clone());
        keep(&Saved::default());
        keep(&saved);
        assert_eq!(read(&file), saved);
        std::fs::write(&file, "{\"windows\":[{").unwrap();
        assert_eq!(read(&file), Saved::default());
    }
}
