//! Markdown as blocks, finished and at every moment while it streams in.

use ngtr_text::markdown::{Align, Block, Callout, Inline, parse, parse_streaming, plain};

fn text(t: &str) -> Inline {
    Inline::Text(t.to_owned())
}

fn paragraph(t: &str) -> Block {
    Block::Paragraph(vec![text(t)])
}

/// Every inline of the blocks, with those inside others.
fn inlines(blocks: &[Block]) -> Vec<Inline> {
    fn into(content: &[Inline], out: &mut Vec<Inline>) {
        for i in content {
            out.push(i.clone());
            if let Inline::Emphasis(c) | Inline::Strong(c) | Inline::Strikethrough(c) | Inline::Link { content: c, .. } = i {
                into(c, out);
            }
        }
    }
    let mut out = Vec::new();
    for b in blocks {
        match b {
            Block::Paragraph(c) | Block::Heading { content: c, .. } => into(c, &mut out),
            Block::Quote(b) | Block::Callout { blocks: b, .. } | Block::Footnote { blocks: b, .. } => out.extend(inlines(b)),
            Block::List { items, .. } => out.extend(items.iter().flat_map(|i| inlines(&i.blocks))),
            Block::Table { head, rows, .. } => head.iter().chain(rows.iter().flatten()).for_each(|c| into(c, &mut out)),
            Block::Code { .. } | Block::Math { .. } | Block::Rule | Block::Html(_) => {}
        }
    }
    out
}

fn links(source: &str) -> Vec<String> {
    let hrefs = inlines(&parse(source)).into_iter().filter_map(|i| match i {
        Inline::Link { href, .. } => Some(href),
        Inline::Image { src, .. } => Some(src),
        _ => None,
    });
    hrefs.collect()
}

#[test]
fn reads_what_a_reply_is_made_of() {
    let blocks = parse(
        "# Plan **B**\n\nOne `x`\\\ntwo ~~no~~ *yes*\n\n3. a\n4. b\n\n- [x] done\n- [ ] open\n\n> quoted\n\n> [!WARNING] Careful\n> Hot\n\n\
         ```rust title=x\nfn a() {}\n```\n\n| a | b |\n|:-:|--:|\n| 1 | 2 |\n\n$$\nx^2\n$$\n\n---\n\n<div>raw</div>\n",
    );
    let row = |a: &str, b: &str| vec![vec![text(a)], vec![text(b)]];
    assert_eq!(
        blocks[0],
        Block::Heading {
            level: 1,
            content: vec![text("Plan "), Inline::Strong(vec![text("B")])]
        }
    );
    let Block::Paragraph(words) = &blocks[1] else {
        panic!("{blocks:?}")
    };
    assert_eq!(plain(words), "One x\ntwo no yes");
    assert!(words.contains(&Inline::Code("x".to_owned())) && words.contains(&Inline::Strikethrough(vec![text("no")])));
    assert!(matches!(&blocks[2], Block::List { start: Some(3), tight: true, items } if items.len() == 2 && items[0].checked.is_none()));
    assert!(
        matches!(&blocks[3], Block::List { start: None, items, .. } if items[0].checked == Some(true) && items[1].checked == Some(false))
    );
    assert_eq!(blocks[4], Block::Quote(vec![paragraph("quoted")]));
    assert_eq!(
        blocks[5],
        Block::Callout {
            kind: Callout::Warning,
            title: Some("Careful".to_owned()),
            blocks: vec![paragraph("Hot")]
        }
    );
    assert_eq!(
        blocks[6],
        Block::Code {
            language: Some("rust".to_owned()),
            text: "fn a() {}".to_owned(),
            closed: true
        }
    );
    assert_eq!(
        blocks[7],
        Block::Table {
            columns: vec![Align::Center, Align::Right],
            head: row("a", "b"),
            rows: vec![row("1", "2")]
        }
    );
    assert!(matches!(&blocks[8], Block::Math { tex, closed: true } if tex.trim() == "x^2"));
    assert_eq!(blocks[9], Block::Rule);
    assert!(matches!(&blocks[10], Block::Html(h) if h.contains("<div>raw</div>")));
}

#[test]
fn prices_are_not_math_and_math_is() {
    assert_eq!(parse("From $5 to $10."), [paragraph("From $5 to $10.")]);
    assert_eq!(parse("`$HOME`"), [Block::Paragraph(vec![Inline::Code("$HOME".to_owned())])]);
    let math: Vec<_> = inlines(&parse(r"So \(a+b\) and $$c$$."))
        .into_iter()
        .filter(|i| matches!(i, Inline::Math { .. }))
        .collect();
    assert_eq!(math.len(), 2, "{math:?}");
}

#[test]
fn only_safe_addresses_are_links() {
    assert_eq!(
        links("[a](https://x.dev/a) https://y.dev [m](mailto:a@example.com) [f](src/app.ts:12) [g](app.ts:12)").len(),
        5
    );
    for bad in [
        "javascript:alert(1)",
        "JaVaScRiPt:alert(1)",
        "java&#115;cript:alert(1)",
        "data:text/html,x",
        "file:///etc/passwd",
        "vbscript:x",
        "//evil.example",
        "ngtr:x",
    ] {
        assert_eq!(links(&format!("[a]({bad}) ![b]({bad}) <{bad}>")), Vec::<String>::new(), "{bad}");
        assert!(plain(&inlines(&parse(&format!("[words]({bad})")))).contains("words"));
    }
}

#[test]
fn very_deep_nesting_ends_somewhere() {
    let blocks = parse(&format!("{} deep", ">".repeat(20_000)));
    assert!(format!("{blocks:?}").len() < 10_000);
    parse_streaming(&format!("{}x", "*_".repeat(5_000)));
    parse_streaming(&"[".repeat(20_000));
}

#[test]
fn a_half_written_text_shows_what_it_is_going_to_be() {
    let bold = |t: &str| Block::Paragraph(vec![text("a "), Inline::Strong(vec![text(t)])]);
    for (half, shown) in [
        ("a **bo", vec![bold("bo")]),
        ("a **bold*", vec![bold("bold")]),
        ("a **", vec![paragraph("a")]),
        ("a `co", vec![Block::Paragraph(vec![text("a "), Inline::Code("co".to_owned())])]),
        ("a `", vec![paragraph("a")]),
        ("see [the docs](https://exa", vec![paragraph("see the docs")]),
        ("see [the docs]", vec![paragraph("see the docs")]),
        ("see [the docs] first", vec![paragraph("see [the docs] first")]),
        ("see [the do", vec![paragraph("see the do")]),
        ("see ![a pic](https://exa", vec![paragraph("see")]),
        // The next line may make it a table, or a heading.
        ("| a | b |", vec![]),
        ("text\n---", vec![paragraph("text")]),
        ("text\n-", vec![paragraph("text")]),
        ("2 * 3 and snake_case", vec![paragraph("2 * 3 and snake_case")]),
        ("a **bo\n\n", vec![paragraph("a **bo")]),
        (
            "```js\nlet a",
            vec![Block::Code {
                language: Some("js".to_owned()),
                text: "let a".to_owned(),
                closed: false,
            }],
        ),
    ] {
        assert_eq!(parse_streaming(half), shown, "{half:?}");
    }
}

/// What a model writes, in the forms that show raw marks when they are cut.
const REPLIES: [&str; 5] = [
    "## Fixed the **login** bug\n\nThe check in `src/auth.ts` compared *before* trimming, see [the docs](https://example.com/a_b?c=1) and ***both***.\n\n1. Trim it\n2. Compare\n   - nested ~~old~~ new\n\n```ts\nconst a = `x${b}`; // **not bold**\n```\n\nDone 🎉, naïve café **日本語**です。",
    "| Name | Value |\n| --- | :-: |\n| **a** | `1` |\n| b | [x](https://e.com) |\n\nAfter.",
    "> [!NOTE]\n> Mind the `gap` and **bold words** here\n\n> plain quote\n\nEnd ![pic](https://e.com/a.png) of it.",
    "Costs $5 to $10, but \\(x^2\\) and $$\\frac{a}{b}$$ are math.\n\n$$\ny = 2\n$$\n\nEnd.",
    "- [x] one\n- [ ] two **three**\n\nTitle\n-----\n\nText[^1].\n\n[^1]: A note.",
];

#[test]
fn no_moment_of_a_streamed_reply_shows_its_marks() {
    for reply in REPLIES {
        for (end, _) in reply.char_indices() {
            let half = &reply[..end];
            for i in inlines(&parse_streaming(half)) {
                let Inline::Text(t) = i else { continue };
                for mark in ["**", "`", "~~", "](", "![", "[x]", "\\(", "$$", "| ", "\u{fdd0}"] {
                    assert!(!t.contains(mark), "{mark} shows in {t:?} of {half:?}");
                }
            }
        }
        assert_eq!(
            parse_streaming(&format!("{reply}\n\n")),
            parse(reply),
            "finished, both read the same"
        );
    }
}

#[test]
fn what_was_shown_stays_while_more_comes() {
    // The words of finished blocks never change again, so an interface redraws only the last one.
    for reply in REPLIES {
        let finished = parse(reply);
        for (end, _) in reply.char_indices().filter(|(at, _)| reply[..*at].ends_with("\n\n")) {
            let now = parse_streaming(&reply[..end]);
            let kept = now.len().saturating_sub(1);
            assert_eq!(now[..kept], finished[..kept], "{:?}", &reply[..end]);
        }
    }
}

#[test]
fn a_callout_without_its_quote_marks_is_one_as_in_the_web_app() {
    let rows: Vec<serde_json::Value> = serde_json::from_str(include_str!("../../../fixtures/callouts.json")).unwrap();
    for row in rows {
        let (text, quoted) = (row["text"].as_str().unwrap(), row["quoted"].as_str().unwrap());
        assert_eq!(parse(text), parse(quoted), "{text}");
    }
    let first = parse("[!NOTE] Mind the gap.");
    assert!(matches!(&first[..], [Block::Callout { .. }]), "{first:?}");
}

#[test]
fn a_formula_stands_where_the_web_app_puts_it() {
    let math = |tex: &str| Block::Math {
        tex: tex.into(),
        closed: true,
    };
    let words = |s: &str| Block::Paragraph(vec![Inline::Text(s.into())]);
    assert_eq!(parse("\\[ x^2 \\]"), [math("x^2")]);
    assert_eq!(parse("So \\[x\\] and on."), [words("So"), math("x"), words("and on.")]);
    assert_eq!(parse("- one\n  \\[x\\]\n").len(), 1);
    // Brackets that are no formula are only that.
    assert_eq!(parse("a \\[b"), [words("a [b")]);
    for line in ["$$x$$", "\\(x\\)"] {
        let blocks = parse(line);
        assert!(
            matches!(&blocks[..], [Block::Paragraph(l)] if matches!(&l[..], [Inline::Math { display: false, .. }])),
            "{blocks:?}"
        );
    }
}
