use ngtr_text::mentions::{parts, put, remove, taken};
use serde_json::{Value, json};

#[test]
fn pictures_are_named_as_the_web_app_names_them() {
    let rows: Vec<Value> = serde_json::from_str(include_str!("../../../fixtures/mentions.json")).unwrap();
    assert!(rows.len() > 8);
    let words = |v: &Value| -> Vec<String> { serde_json::from_value(v.clone()).unwrap() };
    for row in rows {
        let (text, names) = (row["text"].as_str().unwrap(), words(&row["names"]));
        let known: Vec<&str> = names.iter().map(String::as_str).collect();
        let cut: Vec<Value> = parts(text, &known).into_iter().map(|(t, n)| json!([t, n])).collect();
        assert_eq!(json!(cut), row["parts"], "{text:?}");
        assert_eq!(remove(text, &names[0]), row["without"].as_str().unwrap(), "{text:?}");
        let at = usize::try_from(row["at"].as_u64().unwrap()).unwrap();
        let (before, after) = text.split_at(at);
        assert_eq!(
            format!("{before}{}{after}", put(before, after, &names)),
            row["written"].as_str().unwrap(),
            "{text:?} at {at}"
        );
    }
}

#[test]
fn a_name_taken_out_whole_takes_its_picture_unless_it_is_named_again() {
    let names = ["a.png", "b.png"];
    assert_eq!(taken("see @a.png now", "see now", &names), Some("a.png"));
    assert_eq!(taken("see @a.png now", "see  now", &names), Some("a.png"));
    assert_eq!(taken("@b.png", "", &names), Some("b.png"));
    assert_eq!(taken("@a.png or @a.png ", "@a.png or ", &names), None);
    assert_eq!(taken("see @a.png now", "see @a.png no", &names), None);
    assert_eq!(taken("see @a.png now", "", &names), None);
}
