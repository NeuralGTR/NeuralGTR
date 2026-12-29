//! Days and times to pick beside a field where one can be typed too: a month as a calendar, and a clock's hours and minutes
//! (what a browser opens for `<input type="date">`, `type="time"` and `type="datetime-local"`).

use std::rc::Rc;

use everglass::prelude::*;

use crate::desk::Msg;
use crate::style::{self, Pic, hover, pic};
use crate::view::round;
use crate::words::{Words, day_of, iso_day, noon};

/// How wide and tall one day or hour is, and how much room each has where the screen is touched.
const CELL: f32 = 40.0;
const FINGER: f32 = 44.0;
/// Minutes that can be pressed; every other one is typed.
const STEP: usize = 5;

/// A field, named `of`, whose end opens something to pick from. What is typed in it counts as before.
fn beside(t: &Theme, of: &str, field: El<Msg>, icon: Pic, opens: String, radius: f64, make: impl Fn() -> El<Msg> + 'static) -> El<Msg> {
    let open = row()
        .key("pick")
        .fixed()
        .center()
        .size(36.0, 36.0)
        .radius(style::ROUND)
        .color(t.muted)
        .hover_fill(hover(t))
        .target()
        .role(Role::Button)
        .label(format!("{of}: {opens}"))
        .tooltip(opens)
        .popup(Side::Below, make)
        .popup_at_end()
        .popup_fits()
        .child(pic(icon, 18.0));
    row()
        .align(Align::Center)
        .radius(radius)
        .border(1.0, t.border)
        .focus_border(t.muted)
        .fill(t.background)
        .child(field.border(0.0, t.border).grow())
        .child(open)
}

fn cell(t: &Theme, words: String, name: String, on: bool, put: Msg) -> El<Msg> {
    row()
        .center()
        .h(CELL)
        .min_w(CELL)
        .radius(style::ROUND)
        .when(on, |r| r.fill(t.text).color(t.background))
        .when(!on, |r| r.hover_fill(hover(t)))
        .target()
        .role(Role::Button)
        .checked(on)
        .label(name)
        .on_press(put)
        .child(text(words).font_size(14.0))
}

fn card(t: &Theme, name: String) -> El<Msg> {
    crate::chats_view::menu(t, name, 7.0 * FINGER + 26.0)
        .role(Role::Group)
        .p(12.0)
        .gap(8.0)
}

/// The hour and minute of a text such as `18:30`.
fn clock_of(value: &str) -> Option<(usize, usize)> {
    let (h, m) = value.split_once(':')?;
    let (h, m) = (h.parse().ok()?, m.get(..2)?.parse().ok()?);
    (h < 24 && m < 60).then_some((h, m))
}

fn clock(t: &Theme, w: &Words, value: &str, put: impl Fn(String) -> Msg) -> El<Msg> {
    let now = clock_of(value);
    let (h, m) = now.unwrap_or((12, 0));
    let part = |key: &str, cells: Vec<El<Msg>>| {
        let name = w.t(key);
        let head = text(name.clone()).font_size(12.0).color(t.muted);
        col()
            .align(Align::Stretch)
            .gap(4.0)
            .role(Role::Group)
            .label(name)
            .child(head)
            .child(grid(6).children(cells))
    };
    let time = |h: usize, m: usize| w.short_time(((h * 60 + m) * 60_000) as i64);
    let hours = (0..24).map(|i| {
        cell(
            t,
            format!("{i:02}"),
            time(i, m),
            now.is_some_and(|n| n.0 == i),
            put(format!("{i:02}:{m:02}")),
        )
    });
    let minutes = (0..60).step_by(STEP).map(|i| {
        cell(
            t,
            format!("{i:02}"),
            time(h, i),
            now.is_some_and(|n| n.1 == i),
            put(format!("{h:02}:{i:02}")),
        )
    });
    col()
        .align(Align::Stretch)
        .gap(8.0)
        .stays_open()
        .child(part("desktop.when.hour", hours.collect()))
        .child(part("desktop.when.minute", minutes.collect()))
}

/// A field for a time of day, `18:30`.
pub(crate) fn time(
    t: &Theme,
    w: &Rc<Words>,
    of: &str,
    field: El<Msg>,
    value: &str,
    put: impl Fn(String) -> Msg + Clone + 'static,
) -> El<Msg> {
    let (theme, words, value, name) = (*t, w.clone(), value.to_owned(), w.t("desktop.when.pickTime"));
    let opens = name.clone();
    beside(t, of, field, Pic::Clock, opens, 8.0, move || {
        card(&theme, name.clone()).child(clock(&theme, &words, &value, put.clone()))
    })
}

/// What the calendar shows beside its field.
pub(crate) struct Calendar {
    /// The field's name.
    pub name: String,
    /// The year and month the user turned to; without one it is the picked day's, or today's.
    pub month: Option<(i64, i64)>,
    /// Today, by the user's clock.
    pub today: (i64, i64, i64),
    /// A time of day belongs to it: `2026-12-24T18:30`.
    pub timed: bool,
}

/// A field for a day, `2026-12-24`.
pub(crate) fn date(
    t: &Theme,
    w: &Rc<Words>,
    field: El<Msg>,
    value: &str,
    shows: Calendar,
    turn: impl Fn((i64, i64)) -> Msg + 'static,
    put: impl Fn(String) -> Msg + Clone + 'static,
) -> El<Msg> {
    let (day, hour) = value.split_once('T').unwrap_or((value, ""));
    let on = noon(day).map(day_of);
    let (y, m) = shows
        .month
        .unwrap_or_else(|| on.map_or((shows.today.0, shows.today.1), |d| (d.0, d.1)));
    let (theme, words, hour, name) = (*t, w.clone(), hour.to_owned(), w.t("desktop.when.pickDate"));
    let (opens, of) = (name.clone(), shows.name.clone());
    let make = move || {
        let (t, w) = (&theme, &words);
        let (names, first) = w.weekdays();
        // The month before and after, which years the field can hold.
        let to = |by: i64| (y + (m - 1 + by).div_euclid(12), (m - 1 + by).rem_euclid(12) + 1);
        let turn = |by: i64, icon, key: &str| {
            let there = to(by);
            round(t, icon, 18.0, w.t(key), turn(there))
                .key(if by < 0 { "month-before" } else { "month-after" })
                .size(CELL, CELL)
                .stays_open()
                .when(!(1..=9999).contains(&there.0), style::pale(0.4))
        };
        let head = row()
            .align(Align::Center)
            .child(turn(-1, Pic::Before, "desktop.when.previousMonth"))
            .child(
                row()
                    .grow()
                    .justify(Justify::Center)
                    .child(text(w.month_of(y, m)).font_size(14.0).weight(500.0).role(Role::Heading)),
            )
            .child(turn(1, Pic::Next, "desktop.when.nextMonth"));
        let start = noon(&iso_day(y, m, 1)).unwrap_or_default();
        let (ny, nm) = to(1);
        let long = noon(&iso_day(ny, nm, 1)).map_or(31, |end| (end - start) / 86_400_000);
        // 1970-01-01 was a Thursday; Sunday is 0.
        let weekday = (start.div_euclid(86_400_000) + 4).rem_euclid(7);
        let empty = (weekday - first as i64).rem_euclid(7);
        let heads = (0..7).map(|i| {
            let name = names[(first + i) % 7];
            row().center().min_h(24.0).child(text(name).font_size(12.0).color(t.muted))
        });
        let time = if clock_of(&hour).is_some() { hour.as_str() } else { "12:00" };
        let days = (1..=long).map(|d| {
            let iso = iso_day(y, m, d);
            let picked = if shows.timed { format!("{iso}T{time}") } else { iso.clone() };
            cell(t, d.to_string(), w.named_day(&iso), on == Some((y, m, d)), put(picked))
                .key(format!("day-of-month-{d}"))
                .when(shows.today == (y, m, d) && on != Some(shows.today), |c| c.border(1.0, t.muted))
                .when(shows.timed, El::stays_open)
        });
        let blanks = (0..empty).map(|_| row().h(CELL));
        let of_day = on.filter(|_| shows.timed).map(|(y, m, d)| {
            let put = put.clone();
            clock(t, w, time, move |c| put(format!("{}T{c}", iso_day(y, m, d))))
        });
        card(t, name.clone())
            .child(head)
            .child(grid(7).children(heads).children(blanks).children(days))
            .maybe(of_day)
            .scroll()
    };
    beside(t, &of, field, Pic::Calendar, opens, 12.0, make)
}
