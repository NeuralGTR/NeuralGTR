//! What an MCP server asks the user for while one of its tools runs (`mcp-form-dialog.tsx`, `mcp-form-machine.ts`).
//! The host checks the answer again; without one the tool waits.

use std::collections::VecDeque;

use everglass::prelude::*;
use serde::Deserialize;
use serde_json::{Map, Value, json};

use crate::chats_view::say;
use crate::desk::{Desk, Msg, Out, Tag};
use crate::knowledge_settings::small;
use crate::project_dialog::{Frame, trouble};
use crate::style;
use crate::when::{self, Calendar};

#[derive(Debug, Clone, Deserialize)]
struct Field {
    name: String,
    /// "string", "number", "integer" or "boolean".
    #[serde(rename = "type")]
    kind: String,
    title: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    required: bool,
    options: Option<Vec<String>>,
    labels: Option<Vec<String>>,
    format: Option<String>,
    default: Option<Value>,
}

#[derive(Debug, Clone, Deserialize)]
struct Asked {
    id: String,
    server: String,
    message: String,
    fields: Vec<Field>,
}

#[derive(Debug, Clone)]
pub enum Answer {
    /// What is typed or picked in the field at this place.
    Put(usize, String),
    /// The month that the calendar of this field turned to.
    Month(usize, (i64, i64)),
    Tick(usize),
    Accept,
    Decline,
    Cancel,
}

/// The form that is shown is the first.
#[derive(Default)]
pub(crate) struct Forms {
    queue: VecDeque<Asked>,
    /// A yes is "true".
    values: Vec<String>,
    /// Where the calendar of a field was turned to, until a day is picked or typed.
    month: Option<(usize, (i64, i64))>,
    sending: bool,
    trouble: Option<String>,
}

const YES: &str = "true";

/// `initialValues`
fn start(form: &Asked) -> Vec<String> {
    let text = |f: &Field| match &f.default {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    };
    form.fields.iter().map(text).collect()
}

/// `contentOf`: numbers as numbers, empty fields left out.
fn content(form: &Asked, values: &[String]) -> Value {
    let mut out = Map::new();
    for (f, v) in form.fields.iter().zip(values) {
        let value = match &*f.kind {
            "boolean" => json!(v == YES),
            _ if v.is_empty() => continue,
            // What isn't a number goes as it is: the host says what is wrong with it.
            "integer" | "number" => v
                .trim()
                .parse::<i64>()
                .map(Value::from)
                .or_else(|_| v.trim().parse::<f64>().map(Value::from))
                .unwrap_or_else(|_| json!(v)),
            _ => json!(v),
        };
        out.insert(f.name.clone(), value);
    }
    Value::Object(out)
}

/// A field under its name and what it is for.
fn labelled(name: String, hint: Option<El<Msg>>, field: El<Msg>) -> El<Msg> {
    col()
        .align(Align::Stretch)
        .gap(4.0)
        .child(say(name).weight(500.0))
        .maybe(hint)
        .child(field)
}

impl Forms {
    fn show(&mut self) {
        (self.sending, self.trouble, self.month) = (false, None, None);
        self.values = self.queue.front().map(start).unwrap_or_default();
    }

    fn gone(&mut self, id: &str) {
        let first = self.queue.front().is_some_and(|f| f.id == id);
        self.queue.retain(|f| f.id != id);
        if first {
            self.show();
        }
    }
}

impl Desk {
    pub(crate) fn form_told(&mut self, data: Value, cx: &mut Cx<Msg>) {
        let Some(id) = data["id"].as_str().map(str::to_owned) else { return };
        if data["closed"] == true {
            self.forms.gone(&id);
        } else if let Ok(form) = serde_json::from_value::<Asked>(data) {
            self.forms.queue.push_back(form);
            if self.forms.queue.len() > 1 {
                return;
            }
            self.forms.show();
        } else {
            // One that can't be shown would keep its tool waiting.
            let answer = json!({ "id": id, "action": "decline" });
            self.out(Out::Call(Tag::Done, "mcp:form-answer", Some(answer)));
            return;
        }
        if !self.forms.queue.is_empty() {
            cx.focus("server-form-0");
        }
    }

    pub(crate) fn form_answer(&mut self, what: Answer) {
        let forms = &mut self.forms;
        let Some(form) = forms.queue.front().filter(|_| !forms.sending) else {
            return;
        };
        let action = match what {
            Answer::Month(at, to) => {
                forms.month = Some((at, to));
                return;
            }
            Answer::Put(at, text) => {
                (forms.trouble, forms.month) = (None, None);
                if let Some(v) = forms.values.get_mut(at) {
                    *v = text;
                }
                return;
            }
            Answer::Tick(at) => {
                forms.trouble = None;
                if let Some(v) = forms.values.get_mut(at) {
                    *v = if v == YES { String::new() } else { YES.to_owned() };
                }
                return;
            }
            Answer::Accept => "accept",
            Answer::Decline => "decline",
            Answer::Cancel => "cancel",
        };
        let mut answer = json!({ "id": form.id, "action": action });
        if action == "accept" {
            answer["content"] = content(form, &forms.values);
        }
        let tag = Tag::ServerForm(form.id.clone());
        forms.sending = true;
        self.out(Out::Call(tag, "mcp:form-answer", Some(answer)));
    }

    pub(crate) fn form_sent(&mut self, id: &str, reply: Result<Value, String>) {
        match reply {
            Ok(_) => self.forms.gone(id),
            Err(error) if self.forms.queue.front().is_some_and(|f| f.id == id) => {
                (self.forms.sending, self.forms.trouble) = (false, Some(error));
            }
            Err(_) => {}
        }
    }

    pub(crate) fn server_form(&self, env: &Env) -> Option<El<Msg>> {
        let (t, w) = (&env.theme, &*self.words);
        let form = self.forms.queue.front()?;
        let word = |key: &str| w.t(&format!("chat.mcpFormDialog.{key}"));
        let server = [("server", (&form.server).into())];
        let frame = Frame {
            key: "server-form",
            title: w.say("chat.mcpFormDialog.asks", &server),
            wide: 512.0,
            close: Msg::ServerForm(Answer::Cancel),
            size: (env.size.width, env.size.height),
            t,
            w,
        };
        let fields = form.fields.iter().zip(&self.forms.values).enumerate().map(|(at, (f, value))| {
            let name = if f.required {
                f.title.clone()
            } else {
                w.say("chat.mcpFormDialog.optional", &[("field", (&f.title).into())])
            };
            let hint = (!f.description.is_empty()).then(|| small(t, f.description.clone()));
            let key = format!("server-form-{at}");
            if f.kind == "boolean" {
                let tick = ui::checkbox(t, value == YES, name, Msg::ServerForm(Answer::Tick(at)));
                return col()
                    .align(Align::Stretch)
                    .child(tick.key(key))
                    .maybe(hint.map(|h| row().px(28.0).child(h.grow())));
            }
            let put = move |s: String| Msg::ServerForm(Answer::Put(at, s));
            let field = match &f.options {
                Some(options) => {
                    let label = |i: usize, o: &String| f.labels.as_ref().and_then(|l| l.get(i)).unwrap_or(o).clone();
                    // Nothing is an answer only where one isn't needed.
                    let blank = match (f.required, value.is_empty()) {
                        (false, _) => Some(word("none")),
                        (true, true) => Some(word("pickOne")),
                        (true, false) => None,
                    };
                    let before = usize::from(blank.is_some());
                    let on = options.iter().position(|o| o == value).map_or(0, |i| i + before);
                    let all = options.iter().enumerate().map(|(i, o)| (label(i, o), put(o.clone())));
                    let blank = blank.map(|b| (b, put(String::new())));
                    style::pick(t, name.clone(), blank.into_iter().chain(all).collect(), on)
                }
                None => {
                    let shape = match f.format.as_deref() {
                        Some("date") => "2026-12-24",
                        Some("date-time") => "2026-12-24T18:30",
                        _ => "",
                    };
                    let typed = style::blank(t, value, name.clone(), shape.to_owned())
                        .radius(12.0)
                        .on_input(put)
                        .on_submit(Msg::ServerForm(Answer::Accept));
                    if shape.is_empty() {
                        typed
                    } else {
                        let shows = Calendar {
                            name: name.clone(),
                            month: self.forms.month.filter(|m| m.0 == at).map(|m| m.1),
                            today: self.chats.today(),
                            timed: f.format.as_deref() == Some("date-time"),
                        };
                        let turn = move |to| Msg::ServerForm(Answer::Month(at, to));
                        let field = when::date(t, &self.words, typed.key(key), value, shows, turn, put);
                        return labelled(name, hint, field);
                    }
                }
            };
            labelled(name, hint, field.key(key))
        });
        let inside = col()
            .align(Align::Stretch)
            .gap(12.0)
            .px(24.0)
            .pt(8.0)
            .pb(16.0)
            .child(say(form.message.clone()))
            .child(small(t, w.say("chat.mcpFormDialog.theMcpServerAsks", &server)))
            .children(fields)
            .maybe(self.forms.trouble.as_ref().map(|e| trouble(t, e)));
        let busy = self.forms.sending;
        let decline = style::outline(t, word("decline"), Msg::ServerForm(Answer::Decline)).key("server-form-decline");
        let send = style::ink_button(t, word("send"), Msg::ServerForm(Answer::Accept)).key("server-form-send");
        let foot = row()
            .fixed()
            .wrap()
            .justify(Justify::End)
            .gap(8.0)
            .px(24.0)
            .pt(4.0)
            .pb(24.0)
            .child(style::off(decline, busy, 1.0))
            .child(style::off(send, busy, 0.5));
        Some(frame.around(inside, Some(foot)))
    }
}
