//! The pages of the built-in browser (docs/product/desktop-core.md#the-built-in-browser): the system's web views, which the
//! app's host tells what to do (`app:web`) and hears from (`app:web-said`), as the Electron app's main process does with
//! Chromium's (`desktop/src/app-host/web-view.ts`). What a tab is, what the agent may do in it and what the user is asked is the
//! host's; where a page may go by itself is answered here, since a page can't wait for it.
//!
//! Every page is a view of one window from the moment it is opened, seen or not, so the agent can use it with the panel closed.

use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use everglass::prelude::*;
use everglass::{Across, Cookie, Does, Extension, Page as First, Through, Unreached, Web, WebAt};
use percent_encoding::percent_decode_str;
use serde::Deserialize;
use serde_json::{Value, json};
use url::{Host, Url};

use crate::browser::Browse;
use crate::desk::{Desk, Msg, Out, Tag};
use crate::websites;

/// The size of a page that nobody sees (`HIDDEN` in `desktop/src/code/browser.ts`).
const UNSEEN: (f64, f64) = (1280.0, 860.0);
/// The longest side of a picture, as `browser_screenshot` gives it to a model.
const SIDE: u32 = 1568;
/// The longest address and title that are passed on. A page may say anything.
const LONG: usize = 100_000;
/// The largest file of a project that a page gets.
const LARGE: u64 = 200 * 1024 * 1024;
/// How a file of the project is written as an address.
const OWN: &str = "app://page/";
/// Sends what a page of the user's own writes to its console, and what goes wrong in it.
const CONSOLE: &str = r#"(() => {
  const send = window.ipc?.postMessage?.bind(window.ipc);
  if (!send || window.top !== window) return;
  const say = (level, parts) => {
    const one = (v) => {
      if (typeof v === "string") return v;
      if (v instanceof Error) return v.stack || String(v);
      try { return JSON.stringify(v) ?? String(v); } catch { return String(v); }
    };
    try { send(JSON.stringify({ level, text: parts.map(one).join(" ").slice(0, 2000) })); } catch {}
  };
  for (const [name, level] of [["log", "info"], ["info", "info"], ["debug", "debug"], ["warn", "warning"], ["error", "error"]]) {
    const own = console[name];
    console[name] = (...parts) => { say(level, parts); own.apply(console, parts); };
  }
  addEventListener("error", (e) => say("error", [e.error || e.message || "Not loaded: " + (e.target?.src || e.target?.href || "")]), true);
  addEventListener("unhandledrejection", (e) => say("error", ["Uncaught (in promise)", e.reason]));
})();"#;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Local,
    Web,
}

/// `Ground` in `web-view.ts`: the host's proxy, the one way out of a website, and what the websites' profile has.
#[derive(Clone, Deserialize)]
struct Way {
    host: String,
    port: u16,
    user: String,
    password: String,
    #[serde(default)]
    extensions: Vec<PathBuf>,
}

impl Way {
    fn through(&self) -> Through {
        Through::new(&*self.host, self.port).sign_in(&*self.user, &*self.password)
    }

    /// Every view of the profile has the same proxy and the same extensions. Only macOS has any behind a proxy
    /// (docs/product/desktop-core.md#the-built-in-browser).
    fn profile(&self, web: Web) -> Web {
        let web = web.profile("browser");
        if cfg!(target_os = "macos") {
            web.extensions(self.extensions.iter().map(Extension::new))
        } else {
            web
        }
    }
}

/// `Cookie` in `web-view.ts`. Its value is a secret: it is never written down.
#[derive(Deserialize)]
struct Brought {
    site: String,
    below: bool,
    name: String,
    value: String,
    path: String,
    secure: bool,
    hidden: bool,
    across: Option<Where>,
    until: Option<u64>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Where {
    Always,
    Links,
    Never,
}

impl From<Brought> for Cookie {
    fn from(c: Brought) -> Self {
        let across = c.across.map(|a| match a {
            Where::Always => Across::Always,
            Where::Links => Across::Links,
            Where::Never => Across::Never,
        });
        Cookie {
            below: c.below,
            path: c.path,
            secure: c.secure,
            hidden: c.hidden,
            across,
            until: c.until,
            ..Cookie::new(c.site, c.name, c.value)
        }
    }
}

/// `WebOrder` in `web-view.ts`.
#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "kebab-case")]
enum Order {
    Open {
        kind: Kind,
        url: String,
        root: PathBuf,
        way: Option<Way>,
    },
    /// The window that the page `of` opened.
    Opened {
        of: String,
        window: u64,
        url: String,
        root: PathBuf,
    },
    /// Nothing to see: a page of the profile, for what is done to that.
    Keep {
        way: Way,
    },
    Cookies {
        n: u64,
        cookies: Vec<Brought>,
    },
    Clear {
        n: u64,
    },
    Extensions {
        all: Vec<PathBuf>,
    },
    Go {
        url: String,
    },
    Back,
    Forward,
    Reload,
    Stop,
    Close,
    FindStop,
    SelectAll,
    Enter {
        site: String,
    },
    Run {
        n: u64,
        script: String,
    },
    Picture {
        n: u64,
    },
    Press {
        site: String,
        x: f64,
        y: f64,
        clicks: u32,
    },
    Type {
        site: String,
        text: String,
    },
    Find {
        words: String,
        back: bool,
    },
    Zoom {
        to: f64,
    },
    Mute {
        on: bool,
    },
}

/// A page there is, in this window or another.
#[derive(Clone)]
pub(crate) struct Page {
    pub id: Arc<str>,
    /// This window has its view.
    pub mine: bool,
    /// How often it was given a new view.
    pub turn: u32,
    /// The project's folder.
    root: PathBuf,
    /// The project's file it was opened with, when it is made of the project.
    first: Option<String>,
    /// Where it is, or is going.
    at: String,
    web: Web,
    /// What a website's page goes through and is kept in. None for a page of the user's own.
    way: Option<Way>,
    zoom: f64,
}

/// The address when it is of this computer (`pageAllowed` in `desktop/src/code/browser-rules.ts`), as browsers write it.
fn local(address: &str) -> Option<String> {
    let url = Url::parse(address).ok()?;
    if !matches!(url.scheme(), "http" | "https") || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    let here = match url.host()? {
        // One name below it, as there.
        Host::Domain(name) => name == "localhost" || name.strip_suffix(".localhost").is_some_and(plain),
        Host::Ipv4(ip) => ip.is_loopback(),
        Host::Ipv6(ip) => ip.is_loopback(),
    };
    here.then(|| url.into())
}

fn plain(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// All a page of the user's own may do: go on to another address of this computer, or of the project where it is made of it.
fn allowed(ask: &WebAsk, project: bool) -> bool {
    let here = |url: &str| local(url).is_some() || project && url.starts_with(OWN);
    match ask {
        WebAsk::Go(url) => here(url),
        WebAsk::Frame(url) => here(url) || ["about:", "blob:", "data:"].iter().any(|s| url.starts_with(s)),
        _ => false,
    }
}

/// The path in an address of the project's files.
fn named(address: &str) -> Option<String> {
    let path = address.strip_prefix(OWN)?.split(['?', '#']).next()?;
    Some(percent_decode_str(path).decode_utf8().ok()?.into_owned())
}

/// Where a file of the project is that a page opened with `first` may have, and its kind. All of the project is one site to
/// the system's web view, so a page of a project from a stranger could read what is beside it and send it away. It gets
/// what pages are made of, and nothing hidden but beside itself: no settings, keys or data, unless the user opened that.
fn place(root: &Path, first: &str, path: &str) -> Option<(PathBuf, &'static str)> {
    let root = root.canonicalize().ok()?;
    // Links in it that lead out of the project give nothing.
    let real = |path: &str| {
        let name = Path::new(path);
        let inside = name.components().all(|c| matches!(c, Component::Normal(_)));
        let there = inside.then(|| root.join(name).canonicalize().ok())??;
        there.starts_with(&root).then_some(there)
    };
    let (there, opened) = (real(path)?, real(first));
    let itself = opened.as_ref() == Some(&there);
    let hidden = |c: Component| c.as_os_str().to_string_lossy().starts_with('.');
    let beside = opened
        .as_deref()
        .and_then(Path::parent)
        .filter(|p| there.starts_with(p))
        .unwrap_or(&root);
    if !itself && there.strip_prefix(beside).ok()?.components().any(hidden) {
        return None;
    }
    let kind = match there.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "html" | "htm" => "text/html",
        "css" => "text/css",
        "js" | "mjs" => "text/javascript",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "wasm" => "application/wasm",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "pdf" => "application/pdf",
        _ if !itself => return None,
        "json" | "map" => "application/json",
        "xml" => "text/xml",
        "txt" | "md" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    };
    Some((there, kind))
}

fn file(root: &Path, first: &str, path: &str) -> Option<(Vec<u8>, String)> {
    let (there, kind) = place(root, first, path)?;
    let about = there.metadata().ok()?;
    if !about.is_file() || about.len() > LARGE {
        return None;
    }
    Some((std::fs::read(there).ok()?, kind.to_owned()))
}

/// The view a page gets, or nothing for an address it may not have.
fn view(kind: Kind, url: &str, root: &Path, way: Option<&Way>) -> Option<Web> {
    let web = match kind {
        // Without its way out it isn't opened at all.
        Kind::Web => {
            let way = way.filter(|_| websites::opens(url))?;
            way.profile(websites::page(url, way.through()))
        }
        Kind::Local => own(url, root)?,
    };
    Some(web.unseen(UNSEEN.0, UNSEEN.1))
}

/// A page of the user's own. Nothing it keeps outlives it.
fn own(url: &str, root: &Path) -> Option<Web> {
    let web = match url.strip_prefix(OWN) {
        Some(path) => {
            let (root, first) = (root.to_owned(), named(url)?);
            Web::served(path, move |path| file(&root, &first, path)).allow(|ask| allowed(ask, true))
        }
        None => Web::url(local(url)?).allow(|ask| allowed(ask, false)),
    };
    Some(web.before(CONSOLE).messages())
}

/// The site of an address, as `siteOf` in `web-view.ts` writes it.
fn site(address: &str) -> Option<String> {
    let url = Url::parse(address).ok()?;
    let port = url.port().map(|p| format!(":{p}")).unwrap_or_default();
    Some(format!("{}://{}{port}", url.scheme(), url.host_str()?))
}

fn cut(words: &str, most: usize) -> &str {
    words.char_indices().nth(most).map_or(words, |(at, _)| &words[..at])
}

impl Page {
    pub fn key(&self) -> String {
        format!("web-page-{}-{}", self.id, self.turn)
    }

    /// It is still on the site that a press or words were meant for, and isn't leaving it.
    fn is_on(&self, meant: &str) -> bool {
        site(&self.at).is_some_and(|site| site == meant)
    }

    /// Begins anew where it is, in another window or as another kind of page.
    pub fn again(&mut self) {
        self.turn += 1;
        if let Some(way) = &self.way {
            // One that a page opened had all this from that page, whose window this may not be.
            self.web = way.profile(websites::page(&self.at, way.through())).unseen(UNSEEN.0, UNSEEN.1);
            return;
        }
        self.web.page = match self.at.strip_prefix(OWN) {
            Some(path) => First::Own(path.to_owned()),
            None => First::Url(self.at.clone()),
        };
    }
}

impl Desk {
    fn page_said(&self, id: &str, is: &str, mut more: Value) {
        (more["id"], more["is"]) = (id.into(), is.into());
        self.out(Out::Call(Tag::Page, "app:web-said", Some(more)));
    }

    /// The pages of another window, as one that has none of them.
    pub(crate) fn pages_elsewhere(&self) -> Vec<Page> {
        let mut pages = self.pages.clone();
        pages.iter_mut().for_each(|p| p.mine = false);
        pages
    }

    pub(crate) fn page_mut(&mut self, id: &str) -> Option<&mut Page> {
        self.pages.iter_mut().find(|p| &*p.id == id)
    }

    /// The host is gone, and its tabs with it.
    pub(crate) fn pages_gone(&mut self) {
        self.pages.clear();
    }

    /// A page there is from now on, or the word that it may not be.
    fn page_begins(&mut self, id: Arc<str>, web: Option<Web>, at: String, root: PathBuf, way: Option<Way>) {
        if self.pages.iter().any(|p| p.id == id) {
            return;
        }
        // One window has it: this one, until the windows settle on another.
        let mine = !self.beside_main;
        match web {
            Some(web) => self.pages.push(Page {
                id,
                mine,
                turn: 0,
                root,
                first: named(&at),
                at,
                web,
                way,
                zoom: 1.0,
            }),
            None if mine => self.page_said(&id, "refused", json!({ "url": at })),
            None => {}
        }
    }

    /// What the host wants of a page (`app:web`).
    pub(crate) fn page_order(&mut self, mut data: Value, cx: &mut Cx<Msg>) {
        let Some(id) = data["id"].as_str().map(Arc::<str>::from) else {
            return;
        };
        // A newer host's order isn't shown: it may have the proxy's password in it.
        let Ok(order) = Order::deserialize(data.take()) else { return };
        let order = match order {
            Order::Open { kind, url, root, way } => {
                let way = way.filter(|_| kind == Kind::Web);
                let web = view(kind, &url, &root, way.as_ref());
                return self.page_begins(id, web, url, root, way);
            }
            Order::Keep { way } => {
                let web = way.profile(Web::html("").through(way.through()));
                return self.page_begins(id, Some(web), String::new(), PathBuf::new(), Some(way));
            }
            Order::Opened { of, window, url, root } => {
                // It has the proxy and the profile of the page that opened it, which has to be a website's.
                let from = self.pages.iter().find(|p| *p.id == *of).and_then(|p| p.way.clone());
                let web = from.as_ref().map(|_| websites::opened(window).unseen(UNSEEN.0, UNSEEN.1));
                return self.page_begins(id, web, url, root, from);
            }
            order => order,
        };
        let Some(at) = self.pages.iter().position(|p| p.id == id) else {
            return;
        };
        let page = &mut self.pages[at];
        let does = match order {
            Order::Open { .. } | Order::Opened { .. } | Order::Keep { .. } => return,
            Order::Cookies { n, cookies } => WebDo::Cookies {
                id: n,
                cookies: cookies.into_iter().map(Cookie::from).collect(),
            },
            Order::Clear { n } => WebDo::Clear(n),
            Order::Extensions { all } => {
                if let Some(way) = &mut page.way {
                    way.extensions = all;
                    page.web = way.profile(page.web.clone());
                }
                return;
            }
            Order::Close => {
                self.pages.remove(at);
                return;
            }
            Order::Go { url } => {
                let web = page.way.is_some();
                let inside = url.starts_with(OWN);
                if !(if web {
                    websites::opens(&url)
                } else {
                    inside || local(&url).is_some()
                }) {
                    if page.mine {
                        self.page_said(&id, "refused", json!({ "url": url }));
                    }
                    return;
                }
                page.at.clone_from(&url);
                // The project's files are only there for a view that began with them, and some only for one that began with that one.
                let next = named(&url);
                let has = match (&page.first, &next) {
                    (Some(first), Some(next)) => place(&page.root, first, next).is_some(),
                    (first, next) => first.is_none() && next.is_none(),
                };
                if !web && !has {
                    if let Some(new) = own(&url, &page.root) {
                        page.web = new.unseen(UNSEEN.0, UNSEEN.1);
                        page.first = next;
                    }
                    return page.again();
                }
                WebDo::Go(url)
            }
            Order::Back => WebDo::Back,
            Order::Forward => WebDo::Forward,
            Order::Reload => WebDo::Reload,
            Order::Stop => WebDo::Stop,
            Order::FindStop => WebDo::FindStop,
            Order::SelectAll => WebDo::Edit(Does::SelectAll),
            // The page may have gone on since this was decided, and another site gets neither the press nor the words.
            Order::Enter { site } | Order::Press { site, .. } | Order::Type { site, .. } if !page.is_on(&site) => return,
            Order::Enter { .. } => WebDo::Key(Key::Enter),
            Order::Run { n, script } => WebDo::Run { id: n, script },
            Order::Picture { n } => WebDo::Picture(n),
            Order::Press { x, y, clicks, .. } => WebDo::Press { x, y, clicks },
            Order::Type { text, .. } => WebDo::Type(text),
            Order::Find { words, back } => WebDo::Find { words, back },
            Order::Zoom { to } => {
                page.zoom = to;
                WebDo::Zoom(to)
            }
            // macOS has no way to, and says so as if the page had failed.
            Order::Mute { .. } if cfg!(target_os = "macos") => return,
            Order::Mute { on } => WebDo::Mute(on),
        };
        if page.mine {
            cx.web(page.key(), does);
        }
    }

    /// What happened in a page of this window.
    pub(crate) fn page_event(&mut self, id: &Arc<str>, turn: u32, event: WebEvent, cx: &mut Cx<Msg>) {
        let Some(page) = self.pages.iter_mut().find(|p| p.id == *id && p.turn == turn && p.mine) else {
            return;
        };
        let (is, more) = match event {
            WebEvent::At(WebAt {
                url,
                loading,
                back,
                forward,
            }) => {
                let url = cut(&url, LONG);
                if !matches!(url, "" | "about:blank") {
                    url.clone_into(&mut page.at);
                }
                ("at", json!({ "url": url, "loading": loading, "back": back, "forward": forward }))
            }
            // From here on this page is seen, and what follows is of it. It may never end loading.
            WebEvent::Arrived(url) => {
                let url = cut(&url, LONG);
                if !matches!(url, "" | "about:blank") {
                    url.clone_into(&mut page.at);
                }
                ("arrived", json!({ "url": url }))
            }
            WebEvent::Loaded => {
                // A new view is as large as it was made.
                if (page.zoom - 1.0).abs() > f64::EPSILON {
                    cx.web(page.key(), WebDo::Zoom(page.zoom));
                }
                ("loaded", json!({}))
            }
            WebEvent::Unreachable { url, why } => {
                let (why, words) = match why {
                    Unreached::NoSuchName => ("name", String::new()),
                    Unreached::Refused => ("refused", String::new()),
                    Unreached::TimedOut => ("late", String::new()),
                    Unreached::Certificate => ("certificate", String::new()),
                    Unreached::Offline => ("offline", String::new()),
                    Unreached::Other(words) => ("other", words),
                };
                ("unreachable", json!({ "url": url, "why": why, "words": words }))
            }
            WebEvent::Gone => ("gone", json!({})),
            WebEvent::Title(title) => ("title", json!({ "title": cut(&title, 500) })),
            WebEvent::Message { text, .. } => {
                #[derive(Deserialize)]
                struct Line {
                    level: String,
                    text: String,
                }
                let Ok(line) = serde_json::from_str::<Line>(cut(&text, 10_000)) else {
                    return;
                };
                ("console", json!({ "level": cut(&line.level, 10), "text": line.text }))
            }
            // Pages ask for a window only right after a press in them. The host makes a tab of a website's, or doesn't show it,
            // and then it is closed; one of the user's own pages never opens one, and gets a tab with its address.
            WebEvent::Window { id: window, url } => ("window", json!({ "url": cut(&url, LONG), "pressed": true, "window": window })),
            WebEvent::Closed => ("closed", json!({})),
            WebEvent::Refused(WebAsk::Window(url)) => ("window", json!({ "url": cut(&url, LONG), "pressed": true })),
            WebEvent::Refused(WebAsk::Go(url)) => ("refused", json!({ "url": cut(&url, LONG) })),
            WebEvent::Ran { id: n, answer } => match answer {
                Ok(text) => ("answer", json!({ "n": n, "text": text })),
                Err(error) => ("answer", json!({ "n": n, "error": error })),
            },
            WebEvent::Pictured { id: n, picture, scale } => {
                // Another thread makes the JPEG of it, so that the window goes on.
                let id = id.clone();
                cx.spawn(move || Msg::PageShot(id, n, picture.and_then(|p| jpeg(&p, scale))));
                return;
            }
            WebEvent::Found { any, matches } => ("found", json!({ "any": any, "matches": matches })),
            WebEvent::Failed(words) => ("failed", json!({ "words": words })),
            WebEvent::Cookies { id: n, refused } => ("answer", json!({ "n": n, "refused": refused })),
            WebEvent::Cleared { id: n, done } => match done {
                Ok(()) => ("answer", json!({ "n": n })),
                Err(error) => ("answer", json!({ "n": n, "error": error })),
            },
            WebEvent::Extensions(all) => {
                let one = |e: Result<String, String>| match e {
                    Ok(name) => json!({ "name": name }),
                    Err(error) => json!({ "error": error }),
                };
                ("extensions", json!({ "all": all.into_iter().map(one).collect::<Vec<_>>() }))
            }
            // Nothing waits for an answer yet: what isn't allowed is refused at once.
            WebEvent::Asks { .. } | WebEvent::Download { .. } | WebEvent::Downloading { .. } | WebEvent::Downloaded { .. } => return,
            WebEvent::Refused(_) | WebEvent::Kept(_) => return,
        };
        self.page_said(id, is, more);
    }

    pub(crate) fn page_shot(&self, id: &str, n: u64, drawn: Result<Value, String>) {
        let mut more = drawn.unwrap_or_else(|error| json!({ "error": error }));
        more["n"] = n.into();
        self.page_said(id, "answer", more);
    }

    /// The page of the browser engine that is seen here. The others need no view: they go on in the engine.
    fn engine_view(&self) -> Option<El<Msg>> {
        let id = self.engine_here.as_ref().filter(|id| self.browser_shows() == Some(&***id))?;
        let page = self.engine_pages.get(id)?.clone();
        let label = self.browser.title().unwrap_or_default().to_owned();
        let view = live_view(&page.live)
            .key(crate::engine_pages::key(id))
            .label(label)
            .grow()
            .min_h(0.0);
        // The pages lie beside the rest of the browser, so its keys are asked for here too.
        Some(view.on_key(crate::browser_view::shortcut).on_live(move |e| {
            page.hears(&e);
            match e {
                LiveEvent::Focus(on) => Some(Msg::Browse(Browse::Typed(on))),
                _ => None,
            }
        }))
    }

    /// Every page this window has, each in its own view: those out of sight have no room, and go on.
    pub(crate) fn page_views(&self) -> Option<El<Msg>> {
        let on = self.browser_shows();
        let views = self.pages.iter().filter(|p| p.mine).map(|page| {
            let (id, turn) = (page.id.clone(), page.turn);
            let shown = on == Some(&*page.id);
            let title = self.browser.title().filter(|_| shown);
            let view = web(page.web.clone())
                .key(page.key())
                .label(title.map_or_else(|| crate::browser::host(&page.at), str::to_owned))
                // The keyboard never lands on what nobody sees.
                .focusable(shown)
                .on_web(move |e| Msg::Page(id.clone(), turn, e));
            if shown {
                view.grow().min_h(0.0)
            } else {
                view.fixed().size(0.0, 0.0)
            }
        });
        let views: Vec<_> = views.chain(self.engine_view()).collect();
        if views.is_empty() {
            return None;
        }
        let all = col().key("browser-pages").align(Align::Stretch).children(views);
        Some(if on.is_some() { all.grow().min_h(0.0) } else { all.fixed().h(0.0) })
    }
}

/// The picture for the host, and how large the page is that it shows.
fn jpeg(picture: &everglass::Image, scale: f64) -> Result<Value, String> {
    let png = ngtr_pictures::png(picture.width(), picture.height(), picture.pixels(), SIDE).map_err(|e| e.to_string())?;
    let jpeg = ngtr_pictures::fit(&png, SIDE).map_err(|e| e.to_string())?;
    let of_page = |dots: u32| f64::from(dots) / if scale > 0.0 { scale } else { 1.0 };
    Ok(json!({ "jpeg": STANDARD.encode(jpeg), "width": of_page(picture.width()), "height": of_page(picture.height()) }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_this_computer_is_local() {
        // The cases of `browser-rules.test.ts`, and other ways to write an address.
        for yes in [
            "http://localhost:3000/a?b=1",
            "https://localhost/",
            "http://127.0.0.1:8080/",
            "http://127.9.9.9/",
            "http://[::1]:5173/",
            "http://app.localhost:3000/",
            "http://0x7f.1/",
            "http://LOCALHOST/",
        ] {
            assert!(local(yes).is_some(), "{yes}");
        }
        for no in [
            "https://example.com/",
            "http://localhost.example.com/",
            "http://localhost@example.com/",
            "http://me:pw@localhost/",
            "http://example.com#localhost",
            "http://evil.com\\@localhost/",
            "http://a.b.localhost/",
            "http://.localhost/",
            "http://0.0.0.0/",
            "http://192.168.1.1/",
            "http://10.0.0.1/",
            "http://169.254.169.254/",
            "http://[::ffff:127.0.0.1]/",
            "http://[::]/",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,x",
            "blob:http://localhost/1",
            "about:blank",
            "ftp://localhost/",
            "",
        ] {
            assert_eq!(local(no), None, "{no}");
        }
    }

    #[test]
    fn a_page_of_the_users_own_may_only_go_on_here() {
        assert!(allowed(&WebAsk::Go("http://localhost:3000/next".into()), false));
        assert!(
            allowed(&WebAsk::Go("app://page/b.html".into()), true),
            "a page of the project, to another"
        );
        assert!(
            !allowed(&WebAsk::Go("app://page/b.html".into()), false),
            "but no server's page to the project's files"
        );
        for no in [
            WebAsk::Go("https://example.com/".into()),
            WebAsk::Go("http://192.168.0.1/".into()),
            WebAsk::Go("about:blank".into()),
            WebAsk::Frame("https://example.com/".into()),
            WebAsk::Download("http://localhost:3000/a.zip".into()),
            WebAsk::Window("http://localhost:3000/b.html".into()),
            WebAsk::Camera,
            WebAsk::Microphone,
            WebAsk::Other("Geolocation".into()),
        ] {
            assert!(!allowed(&no, true), "{no:?}");
        }
    }

    #[test]
    fn a_website_has_the_proxy_or_no_view() {
        let way = || {
            Some(Way {
                host: "127.0.0.1".into(),
                port: 9,
                user: "u".into(),
                password: "hidden".into(),
                extensions: vec!["/x/one".into()],
            })
        };
        let root = Path::new("/");
        assert!(
            view(Kind::Web, "https://example.com/", root, None).is_none(),
            "nothing to go through"
        );
        assert!(view(Kind::Web, "http://localhost:3000/", root, way().as_ref()).is_none());
        assert!(view(Kind::Local, "https://example.com/", root, way().as_ref()).is_none());
        let web = view(Kind::Web, "https://example.com/", root, way().as_ref()).unwrap();
        assert_eq!(web.through.unwrap().port, 9);
        assert!(
            !web.messages && web.before.is_none() && web.served.is_none(),
            "it has no way to speak to the app"
        );
        assert_eq!(
            view(Kind::Local, "http://localhost:1/", root, None).unwrap().profile,
            everglass::Profile::Throwaway
        );
    }

    #[test]
    fn a_window_that_a_website_opened_keeps_the_way_out_when_it_begins_anew() {
        let way = Way {
            host: "127.0.0.1".into(),
            port: 9,
            user: "u".into(),
            password: "hidden".into(),
            extensions: Vec::new(),
        };
        let mut page = Page {
            id: "a".into(),
            mine: true,
            turn: 0,
            root: PathBuf::new(),
            first: None,
            at: "https://login.example/".into(),
            web: websites::opened(7),
            way: Some(way),
            zoom: 1.0,
        };
        assert_eq!(page.web.page, First::Opened(7));
        page.again();
        assert_eq!(page.web.page, First::Url("https://login.example/".into()));
        assert_eq!(page.web.through.as_ref().unwrap().port, 9);
        assert_eq!(page.web.profile, everglass::Profile::Named("browser".into()));
        assert!(!page.web.allows(&WebAsk::Go("http://localhost:1/".into())));
    }

    #[test]
    fn a_page_gets_the_projects_files_and_no_others() {
        let dir = std::env::temp_dir().join(format!("ngtr-pages-{}", std::process::id()));
        let root = dir.join("site");
        std::fs::create_dir_all(root.join("sub")).unwrap();
        std::fs::write(dir.join("secret.txt"), "secret").unwrap();
        std::fs::write(root.join("sub/a page.html"), "<p>hi").unwrap();
        let first = "sub/a page.html";
        let file = |root: &Path, path: &str| file(root, first, path);
        assert_eq!(file(&root, "sub/a page.html"), Some((b"<p>hi".to_vec(), "text/html".into())));
        for no in ["../secret.txt", "sub/../../secret.txt", "/etc/hosts", "sub", "nothing.html", ""] {
            assert_eq!(file(&root, no), None, "{no}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.join("secret.txt"), root.join("link.txt")).unwrap();
            assert_eq!(file(&root, "link.txt"), None, "a link that leads out");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_page_gets_what_pages_are_made_of_and_no_secrets_beside_it() {
        let root = std::env::temp_dir().join(format!("ngtr-secrets-{}", std::process::id()));
        for name in [
            "index.html",
            "app.js",
            "style.css",
            "logo.svg",
            "config/credentials.json",
            "app.js.map",
            "notes.md",
            "key.pem",
            ".env",
            ".env.local",
            ".git/hooks.js",
            "docs/.cache/a.html",
            "docs/.cache/a.js",
            "docs/.cache/.b/c.js",
            "docs/b.js",
            "data.json",
        ] {
            std::fs::create_dir_all(root.join(name).parent().unwrap()).unwrap();
            std::fs::write(root.join(name), "x").unwrap();
        }
        // What the user opened, what that page asks for, and whether it gets it.
        for (first, path, gets) in [
            ("index.html", "app.js", true),
            ("index.html", "style.css", true),
            ("index.html", "logo.svg", true),
            ("index.html", "docs/b.js", true),
            ("index.html", "config/credentials.json", false),
            ("index.html", "app.js.map", false),
            ("index.html", "notes.md", false),
            ("index.html", "key.pem", false),
            ("index.html", ".env", false),
            ("index.html", ".env.local", false),
            ("index.html", ".git/hooks.js", false),
            ("index.html", "docs/.cache/a.js", false),
            ("docs/.cache/a.html", "docs/.cache/a.js", true),
            ("docs/.cache/a.html", "docs/.cache/.b/c.js", false),
            ("docs/.cache/a.html", "docs/b.js", true),
            ("docs/.cache/a.html", ".git/hooks.js", false),
            ("data.json", "data.json", true),
            ("data.json", "config/credentials.json", false),
            ("nothing.html", ".git/hooks.js", false),
        ] {
            assert_eq!(file(&root, first, path).is_some(), gets, "{first} asks for {path}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join("data.json"), root.join("data.js")).unwrap();
            assert_eq!(file(&root, "index.html", "data.js"), None, "a link is what it leads to");
        }
        std::fs::remove_dir_all(root).unwrap();
        assert_eq!(named("app://page/sub/p%C3%A1gina.html?a=b#c").as_deref(), Some("sub/página.html"));
        assert_eq!(named("http://localhost/"), None);
    }

    #[test]
    fn a_site_is_written_as_the_host_writes_it() {
        for (address, is) in [
            ("https://Shop.example:8443/a?b", Some("https://shop.example:8443")),
            ("https://shop.example:443/", Some("https://shop.example")),
            ("http://[::1]:5173/", Some("http://[::1]:5173")),
            ("app://page/a.html", Some("app://page")),
            ("about:blank", None),
            ("", None),
        ] {
            assert_eq!(site(address).as_deref(), is, "{address}");
        }
    }
}
