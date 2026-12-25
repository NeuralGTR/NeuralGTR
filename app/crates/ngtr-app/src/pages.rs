//! Pages that somebody else wrote, in the system's web view (docs/product/desktop-core.md#pages-in-the-window): a model's HTML, a
//! plugin's panel, an MCP server's app. All of them are strangers. They are HTML the window is given, never an address, so the
//! page has no site, no cookies and nothing of the user's. Going elsewhere, downloads, the camera and the microphone are
//! refused because nothing here allows them; what a page may load is said by its Content-Security-Policy, which comes first.

use std::sync::Arc;

use everglass::Web;
use everglass::prelude::*;

use crate::desk::Msg;

/// What HTML that a model wrote may reach: scripts, styles, pictures and data over `https`, as such pages often need. Not this computer
/// (`http://localhost`), no frames, and no form that goes anywhere.
const POLICY: &str = "default-src https: data: blob: 'unsafe-inline' 'unsafe-eval'; frame-src 'none'; child-src 'none'; \
     worker-src blob:; object-src 'none'; base-uri 'none'; form-action 'none'";

/// Windows takes no page of more than 2 MB, as UTF-16.
const MOST: usize = 2 * 1024 * 1024;

/// A model's HTML under [`POLICY`]. Ours comes first, so it holds before anything of the page is read, and a policy or a
/// doctype of its own can't loosen it.
pub(crate) fn document(html: &str) -> String {
    format!(
        "<!doctype html><html><head><meta http-equiv=\"Content-Security-Policy\" content=\"{POLICY}\"><meta charset=\"utf-8\">\
         <meta name=\"referrer\" content=\"no-referrer\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">{html}"
    )
}

/// Whether the system's web view takes a page this long.
pub(crate) fn fits(page: &str) -> bool {
    !cfg!(windows) || page.encode_utf16().count() * 2 <= MOST
}

/// The page, which has no way to talk to the window.
pub(crate) fn page(html: String, key: String, label: String) -> El<Msg> {
    web(Web::html(html).allow(|ask| within(ask, "about:blank#"))).key(key).label(label)
}

/// A page of the host's making that carries the words of the stranger's page in it, which is in a sandboxed frame
/// (`frameDocument` in `desktop/src/app-host/frames.ts`).
pub(crate) fn talking(html: Arc<str>, key: String, label: String) -> El<Msg> {
    web(Web::html(html).messages().allow(|ask| within(ask, "about:srcdoc#")))
        .key(key)
        .label(label)
}

/// A link to a part of the page that is there: the one address it may go to.
fn within(ask: &WebAsk, page: &str) -> bool {
    matches!(ask, WebAsk::Go(url) | WebAsk::Frame(url) if url.starts_with(page))
}

/// Whether a message is of the page the window was given, not of a frame in it or of another address.
pub(crate) fn own(from: &str) -> bool {
    from == "about:blank"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_may_only_lead_to_a_part_of_the_page() {
        // An MCP server's page is in a frame, a model's is not.
        for ask in [WebAsk::Go, WebAsk::Frame] {
            assert!(within(&ask("about:srcdoc#part".into()), "about:srcdoc#"));
            for no in ["https://example.com/#part", "about:blank", "data:text/html,x", "file:///etc/hosts"] {
                assert!(!within(&ask(no.into()), "about:srcdoc#"), "{no}");
            }
        }
    }

    #[test]
    fn our_policy_is_read_before_anything_of_the_page() {
        let page = document("<!doctype html><html><head><meta http-equiv=\"Content-Security-Policy\" content=\"default-src *\">");
        let ours = page.find(POLICY).unwrap();
        assert!(ours < page.find("default-src *").unwrap());
        // Nothing before it but the head it stands in.
        assert_eq!(
            &page[..ours],
            "<!doctype html><html><head><meta http-equiv=\"Content-Security-Policy\" content=\""
        );
        for shut in ["frame-src 'none'", "object-src 'none'", "form-action 'none'", "base-uri 'none'"] {
            assert!(POLICY.contains(shut), "{shut}");
        }
        assert!(!POLICY.contains("http:") && !POLICY.contains('*') && !POLICY.contains('"'));
    }
}
