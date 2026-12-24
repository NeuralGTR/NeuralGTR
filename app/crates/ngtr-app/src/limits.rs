//! How near a session is to the caps set in Settings → Code (`web/src/lib/agent/limits.ts`). The host is what stops a turn
//! at one; the window says it when one is close.

use std::sync::Arc;

use ngtr_chat::CodeLimits;
use ngtr_protocol::Item;

use crate::words::Words;

/// From this share of a cap on, it is said.
const NEAR: f64 = 0.8;

/// Tokens and dollars of these steps, and of the subagents under them.
fn used(items: &[Arc<Item>]) -> (f64, f64) {
    items.iter().fold((0.0, 0.0), |(tokens, cost), item| {
        let more = match &**item {
            Item::Assistant(a) => a
                .usage
                .map_or((0.0, 0.0), |u| ((u.input + u.output) as f64, a.cost.unwrap_or_default())),
            Item::Tool(t) => used(&t.sub),
            _ => (0.0, 0.0),
        };
        (tokens + more.0, cost + more.1)
    })
}

/// As `toFixed` writes it: exactly half goes up, where Rust goes to the even digit.
fn fixed(n: f64, digits: usize) -> String {
    let half = (n * 8.0).fract() == 0.0;
    format!("{:.digits$}", if half { n.next_up() } else { n })
}

fn tokens(n: f64) -> String {
    let short = |n: f64| fixed(n, 1).trim_end_matches(".0").to_owned();
    match n {
        n if n >= 1e6 => format!("{}M", short(n / 1e6)),
        n if n >= 1e5 => format!("{}K", (n / 1e3).round()),
        n if n >= 1e3 => format!("{}K", short(n / 1e3)),
        n => n.to_string(),
    }
}

fn dollars(n: f64) -> String {
    if n < 10.0 {
        format!("${}", fixed(n, 2))
    } else {
        format!("${}", n.round())
    }
}

/// The cap that is closest, in words; nothing while none is, or once one is reached.
pub(crate) fn near(w: &Words, items: &[Arc<Item>], caps: &CodeLimits) -> Option<String> {
    if caps.turn_tokens <= 0.0 && caps.session_tokens <= 0.0 && caps.session_cost <= 0.0 {
        return None;
    }
    // A turn starts at the last message the user typed.
    let start = items.iter().rposition(|i| matches!(&**i, Item::User(u) if u.auto.is_none()));
    let (turn, _) = used(&items[start.unwrap_or_default()..]);
    let (all, cost) = used(items);
    let caps = [
        ("turn", "tokens", turn, caps.turn_tokens),
        ("session", "tokens", all, caps.session_tokens),
        ("session", "usd", cost, caps.session_cost),
    ];
    let set = || caps.iter().filter(|c| c.3 > 0.0);
    if set().any(|c| c.2 >= c.3) {
        return None;
    }
    // The first of those that are as close.
    let (what, unit, used, cap) = set()
        .filter(|c| c.2 >= c.3 * NEAR)
        .rev()
        .max_by(|a, b| (a.2 / a.3).total_cmp(&(b.2 / b.3)))?;
    let show = if *unit == "usd" { dollars } else { tokens };
    let args = [
        ("what", (*what).into()),
        ("unit", (*unit).into()),
        ("share", (&w.percent(used / cap)).into()),
        ("used", (&show(*used)).into()),
        ("cap", (&show(*cap)).into()),
    ];
    Some(w.say("code.limits.near", &args))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_said_is_what_the_web_app_says() {
        #[derive(serde::Deserialize)]
        struct Case {
            items: Vec<Arc<Item>>,
            limits: CodeLimits,
            near: Option<String>,
        }
        let cases: Vec<Case> = serde_json::from_str(include_str!("../../../fixtures/limits.json")).unwrap();
        assert!(cases.iter().filter(|c| c.near.is_some()).count() > 5);
        let w = Words::new("en");
        for case in cases {
            pretty_assertions::assert_eq!(near(&w, &case.items, &case.limits), case.near, "{:?}", case.limits);
        }
    }
}
