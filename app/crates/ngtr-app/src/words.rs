//! The words of the interface, from the web app's own catalogs (`web/src/messages`, docs/product/i18n.md): ICU messages with
//! arguments, numbers, plurals and choices, which is all the catalogs use.

use serde_json::Value;

macro_rules! catalogs {
    ([$($locale:literal),*], $names:tt) => {
        const CATALOGS: &[(&str, &[(&str, &str)])] = &[$(($locale, catalogs!(@files $locale, $names))),*];
    };
    (@files $locale:literal, [$($name:literal),*]) => {
        &[$(($name, include_str!(concat!("../../../../web/src/messages/", $locale, "/", $name, ".json")))),*]
    };
}
// The first language is the fallback. The catalogs of the app's own screens; the website's and the console's stay out.
catalogs!(
    ["en", "de", "fr", "es", "pt-BR", "ja", "zh-Hans"],
    [
        "account",
        "anywhere",
        "chat",
        "code",
        "common",
        "composer",
        "desktop",
        "errors",
        "localModels",
        "pairing",
        "settings",
        "share",
        "shortcuts",
        "sidebar",
        "ui",
        "updates"
    ]
);

#[derive(Debug, Clone)]
pub enum Arg {
    Text(String),
    Number(i64),
}
impl From<&str> for Arg {
    fn from(s: &str) -> Self {
        Arg::Text(s.to_owned())
    }
}
impl From<&String> for Arg {
    fn from(s: &String) -> Self {
        Arg::Text(s.clone())
    }
}
impl From<usize> for Arg {
    fn from(n: usize) -> Self {
        Arg::Number(i64::try_from(n).unwrap_or(i64::MAX))
    }
}
impl Arg {
    fn plain(&self) -> String {
        match self {
            Arg::Text(s) => s.clone(),
            Arg::Number(n) => n.to_string(),
        }
    }
}

pub struct Words {
    locale: &'static str,
    catalogs: Vec<(&'static str, Value)>,
}

impl Words {
    pub fn locales() -> impl Iterator<Item = &'static str> {
        CATALOGS.iter().map(|c| c.0)
    }

    /// The language that fits a tag of the system's (`de-AT`, `pt_PT`, `zh-CN`) best.
    pub fn pick(tag: &str) -> &'static str {
        let tag = tag.replace('_', "-").to_lowercase();
        let first = |t: &str| t.split('-').next().unwrap_or_default().to_owned();
        let exact = Words::locales().find(|l| l.to_lowercase() == tag);
        exact
            .or_else(|| Words::locales().find(|l| first(&l.to_lowercase()) == first(&tag)))
            .unwrap_or(CATALOGS[0].0)
    }

    /// The language picked in Settings, as the host keeps it in the app's data folder (`desktop/src/app-locale.ts`);
    /// none for the system's.
    pub fn chosen(data: &std::path::Path) -> Option<&'static str> {
        let kept: Value = serde_json::from_slice(&std::fs::read(data.join("language.json")).ok()?).ok()?;
        let chosen = kept["language"].as_str()?;
        Words::locales().find(|l| *l == chosen)
    }

    pub fn new(tag: &str) -> Words {
        let locale = Words::pick(tag);
        let (_, files) = CATALOGS.iter().find(|c| c.0 == locale).unwrap_or(&CATALOGS[0]);
        let read = |(name, text): &(&'static str, &str)| (*name, serde_json::from_str(text).expect("a catalog the web app's tests read"));
        Words {
            locale,
            catalogs: files.iter().map(read).collect(),
        }
    }

    /// A message by its full name, `code.toolCard.exit`. An unknown one shows its name, as on the website.
    pub fn say(&self, key: &str, args: &[(&str, Arg)]) -> String {
        let (catalog, path) = key.split_once('.').unwrap_or((key, ""));
        let found = self.catalogs.iter().find(|c| c.0 == catalog);
        let message = found
            .and_then(|(_, v)| path.split('.').try_fold(v, |v, part| v.get(part)))
            .and_then(Value::as_str);
        message.map_or_else(|| key.to_owned(), |m| self.format(m, args))
    }

    /// The language they are in.
    pub fn locale(&self) -> &str {
        self.locale
    }

    pub fn t(&self, key: &str) -> String {
        self.say(key, &[])
    }

    fn format(&self, message: &str, args: &[(&str, Arg)]) -> String {
        let chars: Vec<char> = message.chars().collect();
        let mut out = String::new();
        self.write(&chars, args, None, &mut out);
        out
    }

    fn write(&self, m: &[char], args: &[(&str, Arg)], count: Option<i64>, out: &mut String) {
        let mut i = 0;
        while i < m.len() {
            match m[i] {
                // '' is an apostrophe; '{...' and '<...' are text up to the next one.
                '\'' if m.get(i + 1) == Some(&'\'') => {
                    out.push('\'');
                    i += 1;
                }
                '\'' if matches!(m.get(i + 1), Some('{' | '}' | '<' | '>')) || (count.is_some() && m.get(i + 1) == Some(&'#')) => {
                    i += 1;
                    while i < m.len() && m[i] != '\'' {
                        out.push(m[i]);
                        i += 1;
                    }
                }
                '#' if count.is_some() => out.push_str(&self.number(count.unwrap_or_default())),
                '{' => {
                    let end = closing(m, i);
                    self.argument(&m[i + 1..end], args, count, out);
                    i = end;
                }
                c => out.push(c),
            }
            i += 1;
        }
    }

    fn argument(&self, inside: &[char], args: &[(&str, Arg)], count: Option<i64>, out: &mut String) {
        let text: String = inside.iter().collect();
        let mut parts = text.splitn(3, ',').map(str::trim);
        let name = parts.next().unwrap_or_default();
        let kind = parts.next();
        let Some(arg) = args.iter().find(|a| a.0 == name).map(|a| &a.1) else {
            // Better a hole one can see than a wrong sentence.
            out.push_str(&format!("{{{name}}}"));
            return;
        };
        let number = match arg {
            Arg::Number(n) => Some(*n),
            Arg::Text(s) => s.parse().ok(),
        };
        match (kind, number) {
            (Some("number"), Some(n)) => {
                let short = parts.next() == Some("compact");
                out.push_str(&if short {
                    self.compact(usize::try_from(n).unwrap_or_default())
                } else {
                    self.number(n)
                });
            }
            (Some("plural"), Some(n)) => {
                let cases = cases(parts.next().unwrap_or_default());
                let wanted = [
                    format!("={n}"),
                    if self.is_one(n) { "one" } else { "other" }.to_owned(),
                    "other".to_owned(),
                ];
                let case = wanted.iter().find_map(|w| cases.iter().find(|c| c.0 == *w));
                self.write(case.map_or(&[], |c| &c.1), args, Some(n), out);
            }
            (Some("select"), _) => {
                let cases = cases(parts.next().unwrap_or_default());
                let wanted = arg.plain();
                let case = cases
                    .iter()
                    .find(|c| c.0 == wanted)
                    .or_else(|| cases.iter().find(|c| c.0 == "other"));
                self.write(case.map_or(&[], |c| &c.1), args, count, out);
            }
            _ => out.push_str(&arg.plain()),
        }
    }

    fn is_one(&self, n: i64) -> bool {
        match self.locale {
            "ja" | "zh-Hans" => false,
            "fr" | "pt-BR" => n == 0 || n == 1,
            _ => n == 1,
        }
    }

    /// A number with one digit after the point.
    pub fn tenth(&self, n: f64) -> String {
        let tenths = (n * 10.0).round() as i64;
        let whole = self.number(tenths / 10);
        let point = if matches!(self.locale, "de" | "es" | "fr" | "pt-BR") {
            ","
        } else {
            "."
        };
        format!("{whole}{point}{}", tenths.abs() % 10)
    }

    /// A number as the website writes one that may have a tenth: "7", "5.7", "1,204".
    pub fn amount(&self, n: f64) -> String {
        let tenths = (n * 10.0).round();
        if tenths % 10.0 == 0.0 {
            self.number((tenths / 10.0) as i64)
        } else {
            self.tenth(n)
        }
    }

    /// A share of the whole.
    pub fn percent(&self, share: f64) -> String {
        let n = self.number((share * 100.0).round() as i64);
        match self.locale {
            "de" | "es" => format!("{n}\u{a0}%"),
            "fr" => format!("{n}\u{202f}%"),
            _ => format!("{n}%"),
        }
    }

    /// A count in few characters, as `Intl.NumberFormat` writes it with `notation: "compact"`.
    pub fn compact(&self, n: usize) -> String {
        let n = n as f64;
        let units: &[(f64, &str)] = match self.locale {
            // German has no short word for thousands.
            "de" => &[(1e6, "\u{a0}Mio.")],
            "fr" => &[(1e6, "\u{a0}M"), (1e3, "\u{a0}k")],
            "es" => &[(1e6, "\u{a0}M"), (1e3, "\u{a0}mil")],
            "pt-BR" => &[(1e6, "\u{a0}mi"), (1e3, "\u{a0}mil")],
            "ja" | "zh-Hans" => &[(1e4, "\u{4e07}")],
            _ => &[(1e6, "M"), (1e3, "K")],
        };
        let Some((unit, name)) = units.iter().find(|u| n >= u.0) else {
            return self.number(n as i64);
        };
        let part = n / unit;
        // Two digits that count, as long as that leaves none out before the point.
        let part = if part < 10.0 {
            self.amount(part)
        } else {
            self.number(part.round() as i64)
        };
        format!("{part}{name}")
    }

    /// The day of an ISO time, in digits.
    pub fn short_date(&self, iso: &str) -> String {
        let day = iso.split('T').next().unwrap_or_default();
        let parts: Vec<&str> = day.split('-').collect();
        let [y, m, d] = parts[..] else { return day.to_owned() };
        let (yy, m1, d1) = (y.get(2..).unwrap_or(y), m.trim_start_matches('0'), d.trim_start_matches('0'));
        match self.locale {
            "de" => format!("{d}.{m}.{yy}"),
            "fr" | "pt-BR" => format!("{d}/{m}/{y}"),
            "es" => format!("{d1}/{m1}/{yy}"),
            "ja" => format!("{y}/{m}/{d}"),
            "zh-Hans" => format!("{y}/{m1}/{d1}"),
            _ => format!("{m1}/{d1}/{yy}"),
        }
    }

    /// A month over its calendar, as `Intl` writes it with `month: "long"` and a year.
    pub fn month_of(&self, y: i64, m: i64) -> String {
        let named = |names: &'static str| names.split(' ').nth(m as usize - 1).unwrap_or_default();
        match self.locale {
            "de" => format!(
                "{} {y}",
                named("Januar Februar März April Mai Juni Juli August September Oktober November Dezember")
            ),
            "fr" => format!(
                "{} {y}",
                named("janvier février mars avril mai juin juillet août septembre octobre novembre décembre")
            ),
            "es" => format!(
                "{} de {y}",
                named("enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre")
            ),
            "pt-BR" => format!(
                "{} de {y}",
                named("janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro")
            ),
            "ja" | "zh-Hans" => format!("{y}年{m}月"),
            _ => format!(
                "{} {y}",
                named("January February March April May June July August September October November December")
            ),
        }
    }

    /// The days of the week from Sunday, as `weekday: "short"` writes them, and which one a week begins with.
    pub fn weekdays(&self) -> ([&'static str; 7], usize) {
        match self.locale {
            "de" => (["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"], 1),
            "fr" => (["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."], 1),
            "es" => (["dom", "lun", "mar", "mié", "jue", "vie", "sáb"], 1),
            "pt-BR" => (["dom.", "seg.", "ter.", "qua.", "qui.", "sex.", "sáb."], 0),
            "ja" => (["日", "月", "火", "水", "木", "金", "土"], 0),
            "zh-Hans" => (["周日", "周一", "周二", "周三", "周四", "周五", "周六"], 1),
            _ => (["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], 0),
        }
    }

    /// [`Self::named_date`] of a day such as `2026-12-01`.
    pub fn named_day(&self, iso: &str) -> String {
        noon(iso).map_or_else(|| iso.to_owned(), |ms| self.named_date(ms))
    }

    /// A day as the web app's `short` format writes it (`web/src/lib/i18n/formats.ts`), with the name of the month. The time
    /// has the time zone in it already.
    pub fn named_date(&self, ms: i64) -> String {
        let (y, m, d) = day(ms);
        let month = "Jan. Feb. März Apr. Mai Juni Juli Aug. Sept. Okt. Nov. Dez.";
        match self.locale {
            "de" => format!("{d}. {} {y}", month.split(' ').nth(m as usize - 1).unwrap_or_default()),
            "ja" => format!("{y}年{m}月{d}日"),
            _ => self.medium_date(ms),
        }
    }

    /// A day as `dateStyle: "medium"` writes it, of a time in milliseconds that has the time zone in it already.
    pub fn medium_date(&self, ms: i64) -> String {
        let (y, m, d) = day(ms);
        let named = |names: &'static str| names.split(' ').nth(m as usize - 1).unwrap_or_default();
        match self.locale {
            "de" => format!("{d:02}.{m:02}.{y}"),
            "fr" => format!(
                "{d} {} {y}",
                named("janv. févr. mars avr. mai juin juil. août sept. oct. nov. déc.")
            ),
            "es" => format!("{d} {} {y}", named("ene feb mar abr may jun jul ago sept oct nov dic")),
            "pt-BR" => format!("{d} de {}. de {y}", named("jan fev mar abr mai jun jul ago set out nov dez")),
            "ja" => format!("{y}/{m:02}/{d:02}"),
            "zh-Hans" => format!("{y}年{m}月{d}日"),
            _ => format!("{} {d}, {y}", named("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec")),
        }
    }

    /// The time of day as `timeStyle: "short"` writes it, of a time in milliseconds that has the time zone in it already.
    pub fn short_time(&self, ms: i64) -> String {
        let minutes = ms.div_euclid(60_000).rem_euclid(24 * 60);
        let (h, m) = (minutes / 60, minutes % 60);
        match self.locale {
            "en" => format!("{}:{m:02} {}", (h + 11) % 12 + 1, if h < 12 { "AM" } else { "PM" }),
            "es" | "ja" => format!("{h}:{m:02}"),
            _ => format!("{h:02}:{m:02}"),
        }
    }

    /// Bytes as the browser's downloads show them: whole kilobytes, then megabytes with a tenth.
    pub fn bytes(&self, n: u64) -> String {
        let mb = 1024.0 * 1024.0;
        let (n, unit) = if (n as f64) < mb {
            let kb = (n as f64 / 1024.0).round() as i64;
            (
                self.number(kb.max(i64::from(n > 0))),
                match self.locale {
                    "fr" => "ko",
                    "ja" => "KB",
                    _ => "kB",
                },
            )
        } else {
            (self.amount(n as f64 / mb), if self.locale == "fr" { "Mo" } else { "MB" })
        };
        let gap = if self.locale == "fr" { "\u{202f}" } else { " " };
        format!("{n}{gap}{unit}")
    }

    pub fn number(&self, n: i64) -> String {
        let digits = n.unsigned_abs().to_string();
        let (between, from) = match self.locale {
            "de" | "pt-BR" => (".", 4),
            // Spanish groups from five digits on.
            "es" => (".", 5),
            "fr" => ("\u{202f}", 4),
            _ => (",", 4),
        };
        let mut out = if n < 0 { "-".to_owned() } else { String::new() };
        for (i, d) in digits.chars().enumerate() {
            if i > 0 && digits.len() >= from && (digits.len() - i).is_multiple_of(3) {
                out.push_str(between);
            }
            out.push(d);
        }
        out
    }
}

/// Where the brace that opens at `from` closes.
fn closing(m: &[char], from: usize) -> usize {
    let mut depth = 0;
    let mut i = from;
    while i < m.len() {
        match m[i] {
            '\'' if matches!(m.get(i + 1), Some('{' | '}' | '<' | '>')) => {
                i += 1;
                while i < m.len() && m[i] != '\'' {
                    i += 1;
                }
            }
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return i;
                }
            }
            _ => {}
        }
        i += 1;
    }
    m.len()
}

/// `one {...} other {...}`
fn cases(text: &str) -> Vec<(String, Vec<char>)> {
    let m: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(open) = m[i..].iter().position(|c| *c == '{').map(|p| p + i) {
        let end = closing(&m, open);
        let name: String = m[i..open].iter().collect();
        out.push((name.trim().to_owned(), m[open + 1..end].to_vec()));
        i = (end + 1).min(m.len());
    }
    out
}

/// Noon of a day such as `2026-12-01`, in milliseconds: the other way round than [`day`].
pub(crate) fn noon(iso: &str) -> Option<i64> {
    let mut parts = iso.split('-').map(|p| p.parse::<i64>().ok());
    let (y, m, d) = (parts.next()??, parts.next()??, parts.next()??);
    if !(0..=9999).contains(&y) || !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let year = y - i64::from(m <= 2);
    let (era, of_era) = (year.div_euclid(400), year.rem_euclid(400));
    let of_year = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    let days = era * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year - 719_468;
    Some(days * 86_400_000 + 43_200_000)
}

/// A day as `2026-12-01`.
pub(crate) fn iso_day(y: i64, m: i64, d: i64) -> String {
    format!("{y:04}-{m:02}-{d:02}")
}

/// A time as a log has it: `2026-12-01T09:30:00.000Z`.
pub fn log_time(ms: i64) -> String {
    let ((y, m, d), of_day) = (day(ms), ms.rem_euclid(86_400_000));
    let (h, min, s) = (of_day / 3_600_000, of_day / 60_000 % 60, of_day / 1000 % 60);
    format!("{}T{h:02}:{min:02}:{s:02}.{:03}Z", iso_day(y, m, d), of_day % 1000)
}

/// The year, month and day of a time in milliseconds.
pub(crate) fn day_of(ms: i64) -> (i64, i64, i64) {
    day(ms)
}

fn day(ms: i64) -> (i64, i64, i64) {
    // Days since 0000-03-01 to a date, over eras of 400 years.
    let days = ms.div_euclid(86_400_000) + 719_468;
    let (era, of_era) = (days.div_euclid(146_097), days.rem_euclid(146_097));
    let year = (of_era - of_era / 1_460 + of_era / 36_524 - of_era / 146_096) / 365;
    let of_year = of_era - (365 * year + year / 4 - year / 100);
    let from_march = (5 * of_year + 2) / 153;
    let d = of_year - (153 * from_march + 2) / 5 + 1;
    let m = if from_march < 10 { from_march + 3 } else { from_march - 9 };
    (year + era * 400 + i64::from(m <= 2), m, d)
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_language_picked_in_settings_is_read_at_the_start() {
        let data = std::env::temp_dir().join(format!("ngtr-words-{}", std::process::id()));
        std::fs::create_dir_all(&data).unwrap();
        let mut reads = Vec::new();
        for kept in ["{\"language\":\"pt-BR\"}", "{\"language\":null}", "{\"language\":\"xx\"}", "{"] {
            std::fs::write(data.join("language.json"), kept).unwrap();
            reads.push(Words::chosen(&data));
        }
        std::fs::remove_dir_all(&data).unwrap();
        assert_eq!(reads, [Some("pt-BR"), None, None, None]);
        assert_eq!(Words::chosen(&data), None, "nothing kept yet");
    }

    #[test]
    fn a_day_goes_to_its_time_and_back() {
        for iso in ["1970-01-01", "2000-02-29", "2026-12-31", "2027-03-01", "2100-02-28"] {
            let (y, m, d) = super::day(super::noon(iso).unwrap());
            assert_eq!(format!("{y:04}-{m:02}-{d:02}"), iso);
        }
        assert_eq!([super::noon("soon"), super::noon("2026-13-01"), super::noon("2026-12")], [None; 3]);
    }

    #[test]
    fn a_month_and_its_weeks_read_as_the_browser_writes_them() {
        // From `Intl` in Node, in the order of `CATALOGS`; the first day of a week with it, Sunday as 0.
        let march = [
            "March 2026",
            "März 2026",
            "mars 2026",
            "marzo de 2026",
            "março de 2026",
            "2026年3月",
            "2026年3月",
        ];
        let begins = ["Sun", "Mo", "lun.", "lun", "dom.", "日", "周一"];
        for (((locale, _), said), day) in super::CATALOGS.iter().zip(march).zip(begins) {
            let w = Words::new(locale);
            let (names, first) = w.weekdays();
            assert_eq!((w.month_of(2026, 3).as_str(), names[first]), (said, day), "{locale}");
        }
    }

    #[test]
    fn a_day_with_the_name_of_its_month_reads_as_the_browser_writes_it() {
        // From `Intl` in Node, in the order of `CATALOGS`.
        let march = [
            "Mar 5, 2026",
            "5. März 2026",
            "5 mars 2026",
            "5 mar 2026",
            "5 de mar. de 2026",
            "2026年3月5日",
            "2026年3月5日",
        ];
        for ((locale, _), said) in super::CATALOGS.iter().zip(march) {
            assert_eq!(super::Words::new(locale).named_date(1_772_668_800_000), said, "{locale}");
        }
    }

    use super::*;

    #[test]
    fn quoted_braces_and_tags_read_without_their_quotes() {
        let said = Words::new("en").t("share.codeShare.notes.removed");
        assert!(said.contains("becomes <project>, home") && said.contains("computer's"), "{said}");
        let args = [("n", Arg::from(2usize))];
        let said = Words::new("en").format("{n, plural, one {'<a>'} other {'<b}>' it''s}} don't", &args);
        assert_eq!(said, "<b}> it's don't");
    }

    #[test]
    fn times_and_sizes_read_as_the_browser_writes_them() {
        // From `Intl` in Node, in the order of `CATALOGS`.
        let said = [
            ("9:04 AM", "12:03 AM", "12 kB", "1.5 MB"),
            ("09:04", "00:03", "12 kB", "1,5 MB"),
            ("09:04", "00:03", "12\u{202f}ko", "1,5\u{202f}Mo"),
            ("9:04", "0:03", "12 kB", "1,5 MB"),
            ("09:04", "00:03", "12 kB", "1,5 MB"),
            ("9:04", "0:03", "12 KB", "1.5 MB"),
            ("09:04", "00:03", "12 kB", "1.5 MB"),
        ];
        for ((locale, _), (morning, night, kb, mb)) in CATALOGS.iter().zip(said) {
            let w = Words::new(locale);
            let got = [
                w.short_time((9 * 60 + 4) * 60_000),
                w.short_time(3 * 60_000),
                w.bytes(12 << 10),
                w.bytes(3 << 19),
            ];
            assert_eq!(got, [morning, night, kb, mb], "{locale}");
            assert_eq!(w.bytes(1), w.bytes(1024), "never none of something");
        }
        assert_eq!(Words::new("en").short_time(15 * 3_600_000 + 5 * 60_000), "3:05 PM");
    }

    #[test]
    fn messages_read_as_on_the_website() {
        let en = Words::new("en-GB");
        assert_eq!(en.say("code.toolCard.stepCount", &[("count", 1.into())]), "1 step");
        assert_eq!(en.say("code.toolCard.stepCount", &[("count", 1200.into())]), "1,200 steps");
        assert_eq!(
            en.say("code.activity.paused", &[("open", 2.into()), ("total", 5.into())]),
            "Paused, 2 of 5 steps left"
        );
        assert_eq!(
            en.say("code.codeWorkspace.drafting.write", &[("path", "none".into())]),
            "Writing a file…"
        );
        assert_eq!(
            en.say("code.codeWorkspace.drafting.write", &[("path", "a.ts".into())]),
            "Writing a.ts…"
        );
        assert_eq!(
            en.t("code.codeWorkspace.destination.ours"),
            "Sends your task and the code it reads to NeuralGTR's model servers."
        );
        let de = Words::new("de_AT");
        assert_eq!(de.number(1_234_567), "1.234.567");
        // 5 September 2026 and 29 February 2024, as Intl.DateTimeFormat writes them.
        let day = |tag| Words::new(tag).medium_date(1_788_566_400_000);
        assert_eq!(
            ["en", "de", "fr", "es", "pt-BR", "ja", "zh-Hans"].map(day),
            [
                "Sep 5, 2026",
                "05.09.2026",
                "5 sept. 2026",
                "5 sept 2026",
                "5 de set. de 2026",
                "2026/09/05",
                "2026年9月5日"
            ]
        );
        assert_eq!(en.medium_date(1_709_164_800_000), "Feb 29, 2024");
        assert_eq!(
            (Words::pick("pt-PT"), Words::pick("zh-CN"), Words::pick("ko")),
            ("pt-BR", "zh-Hans", "en")
        );
    }

    #[test]
    fn numbers_read_as_the_browser_writes_them() {
        // From `Intl` in Node, in the order of `CATALOGS`.
        let compact = [
            "48K",
            "48.210",
            "48\u{a0}k",
            "48\u{a0}mil",
            "48\u{a0}mil",
            "4.8\u{4e07}",
            "4.8\u{4e07}",
        ];
        let percent = ["42%", "42\u{a0}%", "42\u{202f}%", "42\u{a0}%", "42%", "42%", "42%"];
        let date = [
            "12/2/26",
            "02.12.26",
            "02/12/2026",
            "2/12/26",
            "02/12/2026",
            "2026/12/02",
            "2026/12/2",
        ];
        for (i, locale) in Words::locales().enumerate() {
            let w = Words::new(locale);
            assert_eq!(w.compact(48_210), compact[i], "{locale}");
            assert_eq!(w.percent(0.42), percent[i], "{locale}");
            assert_eq!(w.short_date("2026-12-02T10:00:00.000Z"), date[i], "{locale}");
        }
        let w = Words::new("en");
        assert_eq!(
            [w.amount(7.0), w.amount(5.68), w.compact(1_240), w.compact(12)],
            ["7", "5.7", "1.2K", "12"]
        );
    }

    #[test]
    fn a_log_has_its_times_as_the_host_writes_them() {
        assert_eq!(log_time(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(log_time(1_709_210_096_007), "2024-02-29T12:34:56.007Z");
    }

    /// Every message this crate names is in every language, and none is left with a hole in it.
    #[test]
    fn every_language_has_the_words_the_window_uses() {
        let sources = [
            include_str!("desk.rs"),
            include_str!("view.rs"),
            include_str!("talk.rs"),
            include_str!("markdown.rs"),
            include_str!("chats.rs"),
            include_str!("chats_view.rs"),
            include_str!("chats_settings_view.rs"),
            include_str!("chats_account.rs"),
            include_str!("handover.rs"),
            include_str!("local_models_view.rs"),
            include_str!("own_models.rs"),
            include_str!("local_import.rs"),
            include_str!("local_api_settings.rs"),
            include_str!("models_settings_view.rs"),
            include_str!("knowledge_settings.rs"),
            include_str!("connectors_settings.rs"),
            include_str!("plugins_settings.rs"),
            include_str!("devices_settings.rs"),
            include_str!("anywhere_settings.rs"),
            include_str!("joins.rs"),
            include_str!("plan_settings.rs"),
            include_str!("shares_settings.rs"),
            include_str!("voice_settings.rs"),
            include_str!("code_settings.rs"),
            include_str!("code_lists_settings.rs"),
            include_str!("presets_settings.rs"),
            include_str!("shortcuts_settings.rs"),
            include_str!("about_settings.rs"),
            include_str!("projects_view.rs"),
            include_str!("project_dialog.rs"),
            include_str!("share_view.rs"),
            include_str!("skills_settings.rs"),
            include_str!("schedules.rs"),
            include_str!("canvas.rs"),
            include_str!("screen_setup.rs"),
            include_str!("dictation.rs"),
            include_str!("aloud.rs"),
            include_str!("voice_mode.rs"),
            include_str!("browser.rs"),
            include_str!("browser_view.rs"),
            include_str!("waiting.rs"),
        ];
        let keys: Vec<&str> = sources
            .iter()
            .flat_map(|s| s.split('"'))
            .filter(|s| {
                [
                    "code.",
                    "chat.",
                    "sidebar.",
                    "composer.",
                    "common.",
                    "ui.",
                    "settings.",
                    "account.",
                    "localModels.",
                    "anywhere.",
                    "shortcuts.",
                ]
                .iter()
                .any(|c| s.starts_with(c))
            })
            .filter(|s| !s.contains([' ', '/', '{']) && !s.ends_with('.'))
            .collect();
        assert!(keys.len() > 30, "{keys:?}");
        for locale in Words::locales() {
            let words = Words::new(locale);
            for key in &keys {
                // `projects_view.rs` names its own without what they all start with.
                let whole = format!("chat.projectHome.{key}");
                assert!(words.t(key) != **key || words.t(&whole) != whole, "{locale}: {key}");
            }
        }
    }
}
