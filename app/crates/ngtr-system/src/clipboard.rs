//! The clipboard's text, for the agent's `read_clipboard` (docs/product/code.md#computer-access). The host has asked the user
//! by then, in a dialog of this app, every time.

use arboard::{Clipboard, Error};

/// The text on the clipboard; empty when there is none, as with a copied picture. Fails when the system doesn't share it.
pub fn copied() -> Result<String, String> {
    text(Clipboard::new().and_then(|mut c| c.get_text()))
}

fn text(got: Result<String, Error>) -> Result<String, String> {
    match got {
        Ok(text) => Ok(text),
        Err(Error::ContentNotAvailable) => Ok(String::new()),
        Err(e) => Err(format!("The clipboard can't be read: {e}")),
    }
}

// Never the real clipboard: it is the user's.
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_text_is_empty_and_a_clipboard_that_is_not_shared_is_refused() {
        assert_eq!(text(Ok("copied".to_owned())), Ok("copied".to_owned()));
        assert_eq!(text(Err(Error::ContentNotAvailable)), Ok(String::new()));
        for e in [Error::ClipboardOccupied, Error::ClipboardNotSupported, Error::ConversionFailure] {
            assert!(text(Err(e)).is_err());
        }
    }
}
