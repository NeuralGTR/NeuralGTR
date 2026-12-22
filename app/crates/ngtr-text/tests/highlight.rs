//! Colours of code against highlight.js, which the web app uses (`web/src/lib/agent/app-fixtures.test.ts`).

use ngtr_text::highlight::{Kind, highlight};
use serde_json::Value;

/// The colour the web app gives a class of highlight.js (`globals.css`).
fn kind(class: &str) -> Kind {
    match class {
        "hljs-keyword" | "hljs-literal" | "hljs-built_in" => Kind::Keyword,
        "hljs-string" => Kind::Text,
        "hljs-number" => Kind::Number,
        "hljs-comment" | "hljs-meta" => Kind::Remark,
        "hljs-title" | "hljs-title function_" => Kind::Name,
        "hljs-type" | "hljs-title class_" => Kind::Type,
        "hljs-attr" | "hljs-params" | "hljs-name" | "hljs-variable" => Kind::Field,
        "hljs-addition" => Kind::Added,
        "hljs-deletion" => Kind::Removed,
        "" | "hljs-punctuation" | "hljs-tag" | "hljs-operator" | "hljs-function" => Kind::Plain,
        other => panic!("{other} has no colour here"),
    }
}

/// Each letter with its colour. Of brackets and dots nobody sees one.
fn letters<'a>(parts: impl Iterator<Item = (Kind, &'a str)>) -> Vec<(char, Kind)> {
    parts
        .flat_map(|(k, s)| s.chars().filter(|c| c.is_alphanumeric()).map(move |c| (c, k)))
        .collect()
}

#[test]
fn code_has_the_web_apps_colours() {
    let all: Vec<Value> = serde_json::from_str(include_str!("../../../fixtures/code.json")).unwrap();
    for case in all {
        let (language, code) = (case["language"].as_str().unwrap(), case["code"].as_str().unwrap());
        let want = case["parts"].as_array().unwrap();
        let want = letters(want.iter().map(|p| (kind(p[0].as_str().unwrap()), p[1].as_str().unwrap())));
        assert_eq!(letters(highlight(language, code).unwrap().into_iter()), want, "{code}");
    }
}

#[test]
fn nothing_of_the_code_is_lost() {
    let odd = "\"open é\n'x 1..2 /* never ends // `a\\` <b c='d --> #x $y ##\n+++ @@ fn( ))) \u{1F600}\"\"\"";
    for language in [
        "ts", "py", "sh", "rust", "go", "java", "cpp", "php", "ruby", "sql", "css", "yaml", "toml", "lua", "make", "html", "diff",
    ] {
        for end in odd.char_indices().map(|(i, _)| i) {
            let parts = highlight(language, &odd[..end]).unwrap();
            assert_eq!(parts.iter().map(|p| p.1).collect::<String>(), &odd[..end], "{language}");
        }
    }
    assert_eq!(highlight("nothing-known", "let x"), None);
}
