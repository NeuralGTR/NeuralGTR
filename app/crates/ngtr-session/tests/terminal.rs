//! The terminal panel's rules, against what the web app's give (`terminal.json`).

use ngtr_session::terminal::{Held, at_cursor, clean, key_bytes, push_history, rows, short_cwd, trim_output};
use pretty_assertions::assert_eq;
use serde_json::Value;

#[test]
fn it_does_what_the_web_app_does() {
    let text = |v: &Value| v.as_str().unwrap().to_owned();
    let file = include_str!("../../../fixtures/terminal.json");
    let mut seen = 0;
    for row in file
        .lines()
        .filter_map(|l| serde_json::from_str::<Value>(l.trim_end_matches(',')).ok())
    {
        let (what, gives) = (&row["in"], &row["out"]);
        seen += 1;
        match row["what"].as_str().unwrap() {
            "clean" => assert_eq!(clean(what.as_str().unwrap(), None), text(gives), "{what}"),
            "clean-in" => {
                let cols = what["cols"].as_u64().map(|n| n as usize);
                assert_eq!(clean(what["text"].as_str().unwrap(), cols), text(gives), "{what}");
            }
            "trim" => assert_eq!(
                trim_output(what["text"].as_str().unwrap(), what["max"].as_u64().unwrap() as usize),
                text(gives),
                "{what}"
            ),
            "cwd" => assert_eq!(
                short_cwd(what["cwd"].as_str().unwrap(), what["root"].as_str().unwrap()),
                text(gives),
                "{what}"
            ),
            "history" => {
                let mut list = Vec::new();
                what.as_array()
                    .unwrap()
                    .iter()
                    .for_each(|l| push_history(&mut list, l.as_str().unwrap()));
                assert_eq!(Value::from(list), *gives);
            }
            "key" => {
                let held = |k: &str| what[k] == true;
                let mods = Held {
                    ctrl: held("ctrlKey"),
                    alt: held("altKey"),
                    meta: held("metaKey"),
                    shift: held("shiftKey"),
                };
                assert_eq!(
                    key_bytes(what["key"].as_str().unwrap(), mods),
                    gives.as_str().map(str::to_owned),
                    "{what}"
                );
            }
            other => panic!("{other}?"),
        }
    }
    assert!(seen > 60, "{seen}");
}

#[test]
fn long_lines_go_on_in_the_next_row() {
    let shown = |s: &str, cols| rows(s, cols).into_iter().map(|r| (r.text, r.goes_on)).collect::<Vec<_>>();
    let is = |all: &[(&str, bool)]| all.iter().map(|(s, on)| ((*s).to_owned(), *on)).collect::<Vec<_>>();
    assert_eq!(
        shown("abcdef\n\nxy", 4),
        is(&[("abcd", true), ("ef", false), ("", false), ("xy", false)])
    );
    // A wide letter never hangs over the edge, and one that joins the letter before stays with it.
    assert_eq!(shown("a日本", 4), is(&[("a日", true), ("本", false)]));
    assert_eq!(shown("abce\u{301}f", 4), is(&[("abce\u{301}", true), ("f", false)]));
    assert_eq!(shown("a\tb", 20), is(&[("a       b", false)]));
    assert_eq!(shown("日", 1), is(&[("日", false)]));
}

#[test]
fn the_cursor_is_found_by_columns() {
    assert_eq!(at_cursor("a日b", 0), ("", "a", "日b"));
    assert_eq!(at_cursor("a日b", 2), ("a", "日", "b"));
    assert_eq!(at_cursor("a日b", 3), ("a日", "b", ""));
    assert_eq!(at_cursor("ab", 5), ("ab", " ", ""));
}
