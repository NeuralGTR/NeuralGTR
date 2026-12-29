//! Pages that somebody else wrote, in the system's web view or the browser engine (docs/product/desktop-core.md#the-apps-own-pages): a model's HTML, a
//! plugin's panel, an MCP server's app. All of them are strangers. They are HTML the window is given, never an address, so the
//! page has no site, no cookies and nothing of the user's. Going elsewhere, downloads, the camera and the microphone are
//! refused because nothing here allows them; what a page may load is said by its Content-Security-Policy, which comes first.

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::{Rc, Weak};
use std::sync::Arc;

use everglass::prelude::*;
use everglass::{Web, WebDo};

use crate::desk::Msg;
use crate::own_pages::{Kept, OwnPages};

/// What HTML that a model wrote may reach: scripts, styles, pictures and data over `https`, as such pages often need. Not this computer
/// (`http://localhost`), no frames, and no form that goes anywhere.
const POLICY: &str = "default-src https: data: blob: 'unsafe-inline' 'unsafe-eval'; frame-src 'none'; child-src 'none'; \
     worker-src blob:; object-src 'none'; base-uri 'none'; form-action 'none'";

/// A link that wants a window goes through the same question as any other (`peek.rs`): a page here gets no window. It is only for that, as
/// the page can take it out.
const LINKS: &str = "<script>addEventListener('click',e=>{for(const n of e.composedPath())\
     if(n.matches?.('a[target],area[target]'))n.setAttribute('target','_self')},true)</script>";

/// Windows takes no page of more than 2 MB, as UTF-16.
const MOST: usize = 2 * 1024 * 1024;

/// A model's HTML under [`POLICY`]. Ours comes first, so it holds before anything of the page is read, and a policy or a
/// doctype of its own can't loosen it.
pub(crate) fn document(html: &str) -> String {
    format!(
        "<!doctype html><html><head><meta http-equiv=\"Content-Security-Policy\" content=\"{POLICY}\"><meta charset=\"utf-8\">\
         <meta name=\"referrer\" content=\"no-referrer\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">{LINKS}{html}"
    )
}

/// Whether the system's web view takes a page this long.
pub(crate) fn fits(page: &str) -> bool {
    !cfg!(windows) || page.encode_utf16().count() * 2 <= MOST
}

/// Where these pages are shown: in the system's web view, or in the browser engine (`own_pages.rs`). One for each window, which all
/// that shows a page there has.
#[derive(Clone, Default)]
pub(crate) struct Shower(Rc<Shows>);

#[derive(Default)]
struct Shows {
    engine: RefCell<Option<OwnPages>>,
    /// Those of the engine, by the key of their element. Each is there for as long as that is on screen, as in a web view.
    here: RefCell<HashMap<String, Shown>>,
}

impl std::fmt::Debug for Shower {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(if self.0.engine.borrow().is_some() {
            "the engine"
        } else {
            "the system"
        })
    }
}

/// What is shown doesn't change with it.
impl PartialEq for Shower {
    fn eq(&self, other: &Self) -> bool {
        Rc::ptr_eq(&self.0, &other.0)
    }
}

struct Shown {
    page: Weak<Kept>,
    hears: Rc<dyn Fn(WebEvent) -> Msg>,
}

/// A page to show.
pub(crate) struct Page {
    pub html: Arc<str>,
    pub key: String,
    pub label: String,
    /// It has words for the window.
    pub talks: bool,
    /// Where a link to a part of it leads, if it may have any.
    pub parts: Option<&'static str>,
}

impl Shower {
    /// They are the engine's from now on.
    pub fn through(&self, engine: OwnPages) {
        *self.0.engine.borrow_mut() = Some(engine);
    }

    /// As in another window.
    pub fn as_in(&self, other: &Shower) {
        self.0.engine.borrow_mut().clone_from(&other.0.engine.borrow());
    }

    /// Whether there is a way to show one: on Linux the system's web view is there under X11 only.
    pub fn can(&self) -> bool {
        self.in_engine() || !crate::life::on_wayland()
    }

    /// Whether the engine shows them, where a page has no origin.
    pub fn in_engine(&self) -> bool {
        self.0.engine.borrow().is_some()
    }

    pub fn show(&self, page: Page, hears: impl Fn(WebEvent) -> Msg + 'static) -> El<Msg> {
        let Some(engine) = &*self.0.engine.borrow() else {
            let mut web = Web::html(page.html);
            if page.talks {
                web = web.messages();
            }
            if let Some(parts) = page.parts {
                web = web.allow(move |ask| within(ask, parts));
            }
            return everglass::prelude::web(web).key(page.key).label(page.label).on_web(hears);
        };
        let mut here = self.0.here.borrow_mut();
        here.retain(|_, s| s.page.strong_count() > 0);
        let there = here.get(&page.key).and_then(|s| s.page.upgrade());
        let kept = there.unwrap_or_else(|| Rc::new(engine.open(&page.html)));
        let shown = Shown {
            page: Rc::downgrade(&kept),
            hears: Rc::new(hears),
        };
        here.insert(page.key.clone(), shown);
        live_view(kept.live()).key(page.key).label(page.label).on_live(move |e| {
            kept.hears(e);
            None
        })
    }

    /// Gives a page that is on screen a text, which it hears as `everglass`.
    pub fn say(&self, key: String, text: String, cx: &mut Cx<Msg>) {
        if !self.in_engine() {
            return cx.web(key, WebDo::Say(text));
        }
        let page = self.0.here.borrow().get(&key).and_then(|s| s.page.upgrade());
        if let Some(page) = page {
            page.told(text);
        }
    }

    /// What this window makes of what a page of the engine says; none when the page is another window's, or gone.
    pub fn heard(&self, n: u32, event: WebEvent) -> Option<Msg> {
        let here = self.0.here.borrow();
        let its = here.values().find(|s| s.page.upgrade().is_some_and(|p| p.n == n))?;
        let hears = its.hears.clone();
        drop(here);
        Some(hears(event))
    }
}

/// A link to a part of the page that is there: the one address it may go to.
fn within(ask: &WebAsk, page: &str) -> bool {
    matches!(ask, WebAsk::Go(url) | WebAsk::Frame(url) if url.starts_with(page))
}

/// Where a page that the window was given is, as messages from it say.
pub(crate) const ITSELF: &str = "about:blank";

/// Whether a message is of the page the window was given, not of a frame in it or of another address.
pub(crate) fn own(from: &str) -> bool {
    from == ITSELF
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
