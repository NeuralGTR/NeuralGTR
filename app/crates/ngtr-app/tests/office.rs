//! Word, Excel and PowerPoint files in the Files tab, with what the host's reader really gives for them
//! (`fixtures/office.json`, recorded by `desktop/src/app-host/office.test.ts`).

use everglass::agent::Session;
use everglass::{Input, Vec2, WheelUnit};
use ngtr_app::sample;

/// The sample's project with this file shown, in the panel beside a session.
fn show(name: &str) -> Session {
    let mut view = sample::view();
    view["running"] = serde_json::json!({});
    let mut s = everglass::test(sample::desk("en", view).0);
    s.set("size 1280x1200").unwrap();
    s.wait(0.1);
    s.settle();
    s.click("#side-files").unwrap();
    s.settle();
    s.click(&format!("button \"Preview {name}\"")).unwrap();
    s.settle();
    s
}

fn clean(s: &mut Session) {
    for set in ["dark on", "text 1.5", "size 375x900"] {
        s.set(set).unwrap();
        s.wait(0.4);
        let flaws = s.audit();
        assert!(flaws.is_empty(), "{set}: {flaws:?}");
    }
}

#[test]
fn a_word_file_is_its_text_tables_and_pictures() {
    let mut s = show("docs/plan.docx");
    s.find("heading \"Shop plan\"").unwrap();
    s.find("image \"The front door\"").unwrap();
    let seen = s.look();
    for part in [
        "The shop adds tax to the total, not to gift cards or shipping.",
        "Paid each month",
        "Rent",
        "900",
    ] {
        assert!(seen.contains(part), "{part}: {seen}");
    }
    assert!(
        seen.contains("This file can't be read."),
        "a damaged picture says so in its place: {seen}"
    );
    clean(&mut s);
}

#[test]
fn a_workbook_has_its_sheets_and_builds_only_the_rows_in_sight() {
    let mut s = show("docs/costs.xlsx");
    let seen = s.look();
    assert!(seen.contains("Item 1\"") && !seen.contains("Item 199"), "{seen}");
    let (a, five) = (s.find("#column-A").unwrap().rect, s.find("label \"Item 1\"").unwrap().rect);
    assert!(a.x0 < five.x0 && five.x0 < a.x1, "a cell stands under its letter: {a:?} {five:?}");
    // Scrolled sideways, the numbers of the rows and the corner over them stay.
    // The file is narrow, so the window has to be narrower.
    s.set("size 150x900").unwrap();
    s.settle();
    let corner = s.find("#corner").unwrap().rect;
    let (a, over) = (s.find("#column-A").unwrap().rect, s.find("label \"Item 1\"").unwrap().rect);
    // The numbers end where the corner does.
    let numbers = |s: &mut Session| {
        let of = |n: &&everglass::NodeInfo| n.name == "5" && n.rect.x0 >= corner.x0 && n.rect.x1 <= corner.x1;
        s.nodes().iter().filter(of).count()
    };
    assert_eq!(numbers(&mut s), 1);
    s.app().handle(Input::Wheel {
        at: over.center(),
        by: Vec2::new(30.0, 0.0),
        unit: WheelUnit::Pixels,
    });
    s.settle();
    let moved = s.find("#column-A").unwrap().rect;
    assert!(moved.x0 < a.x0 - 20.0, "the columns go by: {a:?} {moved:?}");
    assert_eq!(s.find("#corner").unwrap().rect.x0, corner.x0);
    assert_eq!(numbers(&mut s), 1);
    s.set("size 1280x1200").unwrap();
    s.settle();
    s.click("tab \"Notes\"").unwrap();
    s.settle();
    assert!(s.look().contains("A long note that goes on."));
    s.click("tab \"Empty\"").unwrap();
    s.settle();
    assert!(s.look().contains("Nothing to show in this file."));
    s.click("tab \"Costs\"").unwrap();
    s.settle();
    clean(&mut s);
}

#[test]
fn a_presentation_is_its_slides_in_order() {
    let mut s = show("docs/opening.pptx");
    let seen = s.look();
    let at = |words: &str| seen.find(words).unwrap_or_else(|| panic!("{words}: {seen}"));
    assert!(at("Slide 1 of 2") < at("Opening day") && at("Opening day") < at("Doors at nine"));
    assert!(at("Doors at nine") < at("Slide 2 of 2") && at("Slide 2 of 2") < at("After that"));
    clean(&mut s);
}
