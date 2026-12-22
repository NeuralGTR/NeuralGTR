//! A reply's table as the web app shows it (`web/src/lib/visuals/visuals.ts`): which columns are numbers, rows in the order
//! of a column, and the table as text for elsewhere.

use std::cmp::Ordering;

/// A number in a cell ("1,234", "$5.2", "-3%", "12 ms"), or none for words (`cellNumber`).
pub fn cell_number(cell: &str) -> Option<f64> {
    let mut s = cell.trim();
    if let Some(rest) = s.strip_prefix(['~', '≈', '<', '>']) {
        s = rest.strip_prefix('=').unwrap_or(rest).trim_start();
    }
    let minus = s.starts_with(['-', '−']);
    s = s.strip_prefix(['-', '+', '−']).unwrap_or(s);
    s = s.strip_prefix(['$', '€', '£', '¥']).unwrap_or(s).trim_start();
    let end = s.find(|c: char| !(c.is_ascii_digit() || c == ',' || c == '.')).unwrap_or(s.len());
    let (number, unit) = (&s[..end], s[end..].trim_start());
    let is_unit = unit.chars().count() <= 4 && unit.chars().all(|c| c.is_ascii_alphabetic() || "µ/°".contains(c));
    let (_, after_point) = number.split_once('.').unwrap_or(("", number));
    if !(unit.is_empty() || unit == "%" || is_unit) || !after_point.ends_with(|c: char| c.is_ascii_digit()) || after_point.contains('.') {
        return None;
    }
    // A comma after the point isn't a number.
    if number.contains('.') && after_point.contains(',') {
        return None;
    }
    let n: f64 = number.replace(',', "").parse().ok()?;
    let times = match unit {
        "k" | "K" => 1e3,
        "m" | "M" => 1e6,
        "b" | "B" => 1e9,
        _ => 1.0,
    };
    Some(if minus { -n * times } else { n * times })
}

/// Whether most cells of a column that say something are numbers (`isNumericColumn`).
pub fn is_numeric(rows: &[Vec<String>], column: usize) -> bool {
    let cells = rows.iter().map(|r| r.get(column).map_or("", |c| c.trim()));
    let cells: Vec<_> = cells.filter(|c| !matches!(*c, "" | "-" | "—")).collect();
    let numbers = cells.iter().filter(|c| cell_number(c).is_some()).count();
    !cells.is_empty() && numbers * 5 >= cells.len() * 4
}

/// The rows' places in the order of a column: numbers as numbers, words with their numbers as numbers, blanks last (`sortRows`).
pub fn order(rows: &[Vec<String>], column: usize, up: bool) -> Vec<usize> {
    let numeric = is_numeric(rows, column);
    let cell = |i: usize| rows[i].get(column).map_or("", |c| c.trim());
    let turn = |o: Ordering| if up { o } else { o.reverse() };
    let mut all: Vec<usize> = (0..rows.len()).collect();
    all.sort_by(|&a, &b| {
        let (x, y) = (cell(a), cell(b));
        match (x.is_empty(), y.is_empty()) {
            (true, true) => return Ordering::Equal,
            (true, false) => return Ordering::Greater,
            (false, true) => return Ordering::Less,
            _ => {}
        }
        if numeric {
            match (cell_number(x), cell_number(y)) {
                (Some(m), Some(n)) if m != n => return turn(m.total_cmp(&n)),
                (None, Some(_)) => return Ordering::Greater,
                (_, None) => return Ordering::Less,
                _ => {}
            }
        }
        turn(natural(x, y))
    });
    all
}

/// Words as a person sorts them: capitals don't matter, and "item 2" comes before "item 10".
fn natural(a: &str, b: &str) -> Ordering {
    let (a, b) = (a.to_lowercase(), b.to_lowercase());
    let (mut a, mut b) = (a.as_str(), b.as_str());
    loop {
        let digits = |s: &str| s.find(|c: char| !c.is_ascii_digit()).unwrap_or(s.len());
        let (m, n) = (digits(a), digits(b));
        if m > 0 && n > 0 {
            let (x, y) = (a[..m].trim_start_matches('0'), b[..n].trim_start_matches('0'));
            let found = x.len().cmp(&y.len()).then_with(|| x.cmp(y));
            if found.is_ne() {
                return found;
            }
            (a, b) = (&a[m..], &b[n..]);
            continue;
        }
        let (mut x, mut y) = (a.chars(), b.chars());
        match (x.next(), y.next()) {
            (Some(c), Some(d)) if c == d => (a, b) = (x.as_str(), y.as_str()),
            (c, d) => return c.cmp(&d),
        }
    }
}

/// For a file: cells with a comma, a quote or a new line in quotes (`tableCsv`).
pub fn csv(rows: &[Vec<String>]) -> String {
    let cell = |c: &String| {
        if c.contains([',', '"', '\n', '\r']) {
            format!("\"{}\"", c.replace('"', "\"\""))
        } else {
            c.clone()
        }
    };
    let line = |r: &Vec<String>| r.iter().map(cell).collect::<Vec<_>>().join(",");
    rows.iter().map(line).collect::<Vec<_>>().join("\n")
}

/// For a spreadsheet: a paste keeps the columns (`tableTsv`).
pub fn tsv(rows: &[Vec<String>]) -> String {
    let cell = |c: &String| {
        let mut out = String::with_capacity(c.len());
        let mut blank = false;
        for l in c.chars() {
            let gap = matches!(l, '\t' | '\n');
            match (gap, blank) {
                (true, true) => {}
                (true, false) => out.push(' '),
                (false, _) => out.push(l),
            }
            blank = gap;
        }
        out
    };
    let line = |r: &Vec<String>| r.iter().map(cell).collect::<Vec<_>>().join("\t");
    rows.iter().map(line).collect::<Vec<_>>().join("\n")
}
