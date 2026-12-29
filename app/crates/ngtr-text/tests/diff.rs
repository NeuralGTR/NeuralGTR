//! Diffs, against what the TypeScript code gave for the same texts (`web/src/lib/agent/app-fixtures.test.ts`), and git's
//! less common output.

use ngtr_text::diff::{CONTEXT, FileChange, Line, LineKind, RawKind, changed_words, diff, parse_git_diff, raw_files};
use serde_json::{Value, json};

fn read(fixture: &str) -> Vec<Value> {
    serde_json::from_str(fixture).unwrap()
}

#[test]
fn edits_have_the_same_changes_and_the_lines_of_both_texts() {
    for case in read(include_str!("../../../fixtures/edits.json")) {
        let (before, after) = (case["before"].as_str().unwrap(), case["after"].as_str().unwrap());
        let d = diff(before, after, CONTEXT);
        let hunks: Vec<Value> = d
            .hunks
            .iter()
            .map(|h| json!({"oldStart": h.old_start, "newStart": h.new_start, "lines": h.lines.len()}))
            .collect();
        assert_eq!(
            json!([d.added, d.removed, hunks]),
            json!([case["added"], case["removed"], case["hunks"]]),
            "{before:?} to {after:?}"
        );

        // With everything around the changes shown, the two texts are in it again, each line under its number.
        let whole = diff(before, after, usize::MAX);
        for (text, number) in [(before, (|l| l.old) as fn(&Line) -> Option<usize>), (after, |l| l.new)] {
            let lines: Vec<(usize, &str)> = whole
                .hunks
                .iter()
                .flat_map(|h| &h.lines)
                .filter_map(|l| Some((number(l)?, l.text.as_str())))
                .collect();
            if before != after {
                let wanted: Vec<(usize, &str)> = if text.is_empty() {
                    vec![]
                } else {
                    (1..).zip(text.split('\n')).collect()
                };
                assert_eq!(lines, wanted);
            }
        }
    }
}

#[test]
fn git_output_gives_the_same_files_and_numbers() {
    for case in read(include_str!("../../../fixtures/git-diffs.json")) {
        let files = parse_git_diff(case["text"].as_str().unwrap());
        let shown: Vec<Value> = files
            .iter()
            .map(|f| json!({"path": f.path, "added": f.diff.added, "removed": f.diff.removed}))
            .collect();
        let mut wanted = case["files"].clone();
        let raw = raw_files(case["text"].as_str().unwrap()).into_iter().map(|f| {
            let kinds = f.lines.iter().map(|(kind, _)| match kind {
                RawKind::Plain => Value::Null,
                RawKind::Hunk => json!("hunk"),
                RawKind::Added => json!("add"),
                RawKind::Removed => json!("del"),
            });
            json!({"path": f.path, "added": f.added, "removed": f.removed, "kinds": kinds.collect::<Vec<_>>()})
        });
        assert_eq!(json!(raw.collect::<Vec<_>>()), wanted);
        for f in wanted.as_array_mut().unwrap() {
            f.as_object_mut().unwrap().remove("kinds");
        }
        assert_eq!(json!(shown), wanted);
        let mut each: Vec<Option<usize>> = Vec::new();
        for f in raw_files(case["text"].as_str().unwrap()) {
            // The nothing after the last line break belongs to the next file.
            each.extend(&f.numbers()[..f.lines.len() - 1]);
        }
        let of = case["numbers"].as_array().unwrap();
        assert_eq!(json!(each), json!(of[..of.len() - 1]));
        // The TypeScript code numbers the nothing after the last line break too.
        let text = case["text"].as_str().unwrap();
        let wanted: Vec<_> = text
            .lines()
            .zip(case["numbers"].as_array().unwrap())
            .map(|(_, n)| n.clone())
            .filter(|n| !n.is_null())
            .collect();
        let numbers: Vec<Value> = files
            .iter()
            .flat_map(|f| &f.diff.hunks)
            .flat_map(|h| &h.lines)
            .filter_map(|l| l.new)
            .map(|n| json!(n))
            .collect();
        assert_eq!(numbers, wanted);
    }
}

#[test]
fn git_output_that_looks_like_something_else() {
    let text = "\
diff --git a/q.sql b/q.sql
--- a/q.sql
+++ b/q.sql
@@ -1,3 +1,2 @@ select
 a
--- a comment
-diff --git a/x b/x
+++ b
diff --git \"a/caf\\303\\251 \\\"x\\\".txt\" \"b/caf\\303\\251 \\\"x\\\".txt\"
index 1..2 100644
--- \"a/caf\\303\\251 \\\"x\\\".txt\"
+++ \"b/caf\\303\\251 \\\"x\\\".txt\"
@@ -1 +1 @@
-a
+b
diff --git a/old name.rs b/new.rs
similarity index 100%
rename from old name.rs
rename to new.rs
diff --git a/gone.txt b/gone.txt
deleted file mode 100644
--- a/gone.txt
+++ /dev/null
@@ -1 +0,0 @@
-x
diff --git a/my pic.png b/my pic.png
new file mode 100644
Binary files /dev/null and b/my pic.png differ
diff --git a/cut.txt b/cut.txt
--- a/cut.txt
+++ b/cut.txt
@@ -1,9 +1,9 @@
 one
-tw";
    let files = parse_git_diff(text);
    let shown: Vec<_> = files
        .iter()
        .map(|f| (f.path.as_str(), f.change, f.binary, f.diff.added, f.diff.removed))
        .collect();
    assert_eq!(
        shown,
        [
            ("q.sql", FileChange::Changed, false, 1, 2),
            ("café \"x\".txt", FileChange::Changed, false, 1, 1),
            ("new.rs", FileChange::Renamed, false, 0, 0),
            ("gone.txt", FileChange::Deleted, false, 0, 1),
            ("my pic.png", FileChange::Added, true, 0, 0),
            ("cut.txt", FileChange::Changed, false, 0, 1),
        ]
    );
    assert_eq!(files[2].old_path.as_deref(), Some("old name.rs"));
    assert_eq!(files[0].diff.hunks[0].heading, "select");
    assert_eq!(files[0].diff.hunks[0].lines[1].text, "-- a comment");
}

#[test]
fn two_columns_put_a_changed_line_beside_the_one_it_replaced() {
    let d = diff("a\nb\nc\nd", "a\nB\nd\ne", CONTEXT);
    let rows: Vec<_> = d.hunks[0]
        .side_by_side()
        .iter()
        .map(|p| [p.left, p.right].map(|l| l.map(|l| (l.text.clone(), l.kind))))
        .collect();
    let cell = |text: &str, kind| Some((text.to_owned(), kind));
    use LineKind::{Added, Removed, Same};
    assert_eq!(
        rows,
        [
            [cell("a", Same), cell("a", Same)],
            [cell("b", Removed), cell("B", Added)],
            [cell("c", Removed), None],
            [cell("d", Same), cell("d", Same)],
            [None, cell("e", Added)],
        ]
    );
}

#[test]
fn marks_the_words_that_changed_in_a_line() {
    let (before, after) = ("let total = sum(é, b);", "let total = add(é, b);");
    let (old, new) = changed_words(before, after);
    let cut = |text: &str, ranges: Vec<std::ops::Range<usize>>| ranges.into_iter().map(|r| text[r].to_owned()).collect::<String>();
    assert!(cut(before, old).contains("sum") && cut(after, new).contains("add"));
    let nothing = (vec![], vec![]);
    assert_eq!(changed_words("alpha beta", "something else entirely"), nothing);
    assert_eq!(changed_words(&"a ".repeat(5_000), "a"), nothing);
}

#[test]
fn a_large_rewrite_does_not_hang() {
    let text = |seed: usize| (0..60_000).map(|i| format!("{}\n", (i * seed) % 7_919)).collect::<String>();
    let start = std::time::Instant::now();
    assert!(diff(&text(31), &text(37), CONTEXT).added > 0);
    assert!(start.elapsed().as_secs() < 10);
}
