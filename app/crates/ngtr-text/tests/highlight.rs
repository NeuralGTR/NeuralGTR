//! Colours of code against highlight.js, which the web app uses (`web/src/lib/agent/app-fixtures.test.ts`).

use ngtr_text::highlight::{Kind, highlight};
use serde_json::Value;

/// The colour the web app gives a class of highlight.js (`globals.css`).
fn kind(class: &str) -> Kind {
    match class {
        "hljs-keyword" | "hljs-literal" | "hljs-built_in" | "hljs-selector-tag" => Kind::Keyword,
        // A letter written as `\n` has the colour of the text it is in.
        "hljs-string" | "hljs-regexp" | "hljs-subst" | "hljs-char escape_" => Kind::Text,
        "hljs-number" | "hljs-bullet" | "hljs-symbol" => Kind::Number,
        "hljs-comment" | "hljs-meta" => Kind::Remark,
        "hljs-title" | "hljs-title function_" | "hljs-title function_ invoke__" | "hljs-section" => Kind::Name,
        "hljs-type" | "hljs-title class_" => Kind::Type,
        "hljs-attr"
        | "hljs-attribute"
        | "hljs-params"
        | "hljs-name"
        | "hljs-property"
        | "hljs-selector-class"
        | "hljs-variable"
        | "hljs-variable constant_"
        | "hljs-variable language_" => Kind::Field,
        "hljs-addition" => Kind::Added,
        "hljs-deletion" => Kind::Removed,
        "" | "hljs-punctuation" | "hljs-tag" | "hljs-operator" | "hljs-function" | "xml" | "css" | "javascript" => Kind::Plain,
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
        let got = letters(highlight(language, code).unwrap().into_iter());
        let other = got.iter().zip(&want).position(|(a, b)| a != b);
        let at = other.map(|i| (&got[i], &want[i], got[i..].iter().take(12).map(|l| l.0).collect::<String>()));
        assert_eq!((at, got.len()), (None, want.len()), "{language}: {code}");
    }
}

#[test]
fn nothing_of_the_code_is_lost() {
    let odd = "\"open é\n'x 1..2 /* never ends // `a\\` <b c='d --> #x $y ##\n+++ @@ fn( ))) \u{1F600}\"\"\"";
    for language in [
        "ts", "py", "sh", "rust", "go", "java", "cpp", "php", "ruby", "sql", "css", "yaml", "toml", "lua", "make", "html", "diff", "tsx",
        "c",
    ] {
        for end in odd.char_indices().map(|(i, _)| i) {
            let parts = highlight(language, &odd[..end]).unwrap();
            assert_eq!(parts.iter().map(|p| p.1).collect::<String>(), &odd[..end], "{language}");
        }
    }
    assert_eq!(highlight("nothing-known", "let x"), None);
}
