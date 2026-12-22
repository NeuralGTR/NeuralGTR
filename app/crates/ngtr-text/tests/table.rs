//! Tables against what the web app's code made of the same ones (`web/src/lib/agent/app-fixtures.test.ts`).

use ngtr_text::table::{cell_number, csv, is_numeric, order, tsv};
use serde_json::Value;

fn texts(row: &Value) -> Vec<String> {
    row.as_array().unwrap().iter().map(|c| c.as_str().unwrap().to_owned()).collect()
}

#[test]
fn tables_are_the_web_apps() {
    let all: Value = serde_json::from_str(include_str!("../../../fixtures/tables.json")).unwrap();
    for pair in all["cells"].as_array().unwrap() {
        assert_eq!(cell_number(pair[0].as_str().unwrap()), pair[1].as_f64(), "{pair}");
    }
    let rows: Vec<_> = all["rows"].as_array().unwrap().iter().map(texts).collect();
    for (i, numeric) in all["numeric"].as_array().unwrap().iter().enumerate() {
        assert_eq!(is_numeric(&rows, i), numeric.as_bool().unwrap(), "column {i}");
    }
    for case in all["orders"].as_array().unwrap() {
        let column = usize::try_from(case["column"].as_u64().unwrap()).unwrap();
        let got = order(&rows, column, case["up"] == true);
        assert_eq!(serde_json::json!(got), case["order"], "{case}");
    }
    let whole: Vec<_> = std::iter::once(texts(&all["head"])).chain(rows).collect();
    assert_eq!(csv(&whole), all["csv"]);
    assert_eq!(tsv(&whole), all["tsv"]);
}
