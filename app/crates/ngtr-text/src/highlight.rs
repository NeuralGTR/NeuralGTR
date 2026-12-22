//! Colours for code in a reply. The web app uses highlight.js; this knows the parts its colours stand for (words of the
//! language, texts, numbers, remarks, names) in the languages replies are mostly written in. What it doesn't know stays plain.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Plain,
    Keyword,
    Text,
    Number,
    Remark,
    /// The name of a function, where it is made or used.
    Name,
    Type,
    /// The name of a field, a setting or a tag.
    Field,
    Added,
    Removed,
}

struct Language {
    names: &'static [&'static str],
    keywords: &'static str,
    /// The types it brings.
    kinds: &'static str,
    /// What starts a remark that ends with its line.
    line: &'static [&'static str],
    /// What a remark over several lines is between.
    block: Option<(&'static str, &'static str)>,
    quotes: &'static str,
    /// Quotes that may go over lines.
    long: &'static str,
    /// Whether a name before a bracket is a function that is used.
    calls: bool,
    /// Whether a name with a capital letter is a type.
    types: bool,
    /// Whether a name before a colon is a field.
    fields: bool,
    /// Whether capitals don't matter in its words.
    any_case: bool,
}

const PLAIN: Language = Language {
    names: &[],
    keywords: "",
    kinds: "",
    line: &[],
    block: None,
    quotes: "\"'",
    long: "",
    calls: false,
    types: false,
    fields: false,
    any_case: false,
};
const C_LIKE: Language = Language {
    line: &["//"],
    block: Some(("/*", "*/")),
    ..PLAIN
};

const LANGUAGES: &[Language] = &[
    Language {
        names: &["js", "javascript", "jsx", "mjs", "cjs", "ts", "typescript", "tsx", "mts", "cts"],
        keywords: "as in of if for while finally var new function do return void else break catch instanceof with throw case \
                   default try switch continue typeof delete let yield const class debugger async await static import from \
                   export extends true false null undefined NaN Infinity type namespace interface public private protected \
                   implements declare abstract readonly enum override satisfies any unknown never string number boolean object symbol bigint",
        quotes: "\"'`",
        long: "`",
        calls: true,
        types: true,
        fields: true,
        ..C_LIKE
    },
    Language {
        names: &["json", "jsonc", "json5"],
        keywords: "true false null",
        fields: true,
        ..C_LIKE
    },
    Language {
        names: &["py", "python", "gyp", "ipython"],
        keywords: "and as assert async await break case class continue def del elif else except finally for from global if import in \
                   is lambda match nonlocal not or pass raise return try while with yield True False None print len range open \
                   str int float bool list dict set tuple sum min max sorted enumerate zip map filter isinstance super type abs any all \
                   input round",
        line: &["#"],
        types: false,
        ..PLAIN
    },
    Language {
        names: &["sh", "bash", "zsh", "shell", "console", "shellsession"],
        keywords: "if then else elif fi for while until in do done case esac function select break cd continue eval exec exit export \
                   getopts hash pwd readonly return shift test times trap umask unset alias declare echo let local logout printf read \
                   source type ulimit set true false",
        line: &["#"],
        long: "\"'",
        ..PLAIN
    },
    Language {
        names: &["rs", "rust"],
        keywords: "abstract as async await become box break const continue crate do dyn else enum extern false final fn for if impl in \
                   let loop macro match mod move mut override priv pub ref return self Self static struct super trait true try type \
                   typeof union unsafe unsized use virtual where while yield Some None Ok Err",
        kinds: "i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 str char bool Box Option Result String Vec",
        quotes: "\"",
        long: "\"",
        calls: true,
        types: true,
        ..C_LIKE
    },
    Language {
        names: &["go", "golang"],
        keywords: "break case chan const continue default defer else fallthrough for func go goto if import interface map package range \
                   return select struct switch type var true false iota nil append cap close complex copy imag len make new panic \
                   print println real recover delete",
        kinds: "bool byte error string int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 uintptr rune float32 float64 any",
        quotes: "\"'`",
        long: "`",
        ..C_LIKE
    },
    Language {
        names: &[
            "java", "kt", "kotlin", "cs", "csharp", "c#", "swift", "dart", "scala", "groovy", "gradle",
        ],
        keywords: "abstract as async await base break case catch class companion const constructor continue data \
                   default defer delegate do else enum event extends extension final finally for foreach fun func \
                   get guard if implements import in init inner interface internal is it lateinit lazy let namespace native new \
                   nil null object open operator out override package params private protected protocol public readonly record return \
                   sealed self set static struct super suspend switch synchronized this throw throws true false try typealias \
                   typeof using val var virtual volatile when where while yield",
        kinds: "bool boolean byte char decimal double float int long short string void",
        types: true,
        ..C_LIKE
    },
    Language {
        names: &[
            "c",
            "h",
            "cpp",
            "cc",
            "cxx",
            "c++",
            "hpp",
            "hh",
            "objc",
            "objectivec",
            "objective-c",
            "arduino",
            "ino",
        ],
        keywords: "alignas alignof auto break case catch class const constexpr const_cast continue decltype default delete do \
                   dynamic_cast else enum explicit export extern false for friend goto if inline mutable \
                   namespace new noexcept nullptr NULL operator override private protected public register reinterpret_cast return \
                   sizeof static static_cast struct switch template this throw true try typedef typeid typename union \
                   using virtual volatile while std printf",
        kinds: "bool char double float int long short signed size_t unsigned void",
        ..C_LIKE
    },
    Language {
        names: &["php"],
        keywords: "abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty \
                   enum extends false final finally fn for foreach function global if implements include include_once instanceof \
                   interface isset match namespace new null or private protected public readonly require require_once return self \
                   static switch this throw trait true try unset use var while xor yield",
        line: &["//", "#"],
        types: true,
        any_case: true,
        ..C_LIKE
    },
    Language {
        names: &["rb", "ruby", "gemspec"],
        keywords: "alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo \
                   require rescue retry return self super then true undef unless until when while yield puts attr_accessor attr_reader",
        line: &["#"],
        types: true,
        ..PLAIN
    },
    Language {
        names: &["sql", "postgresql", "postgres", "mysql", "sqlite"],
        keywords: "select from where and or not null insert into values update set delete create table alter drop index view join left \
                   right inner outer full on as order by group having limit offset union all distinct case when then else end is in \
                   like between exists primary key foreign references default unique check constraint begin commit rollback with \
                   returning asc desc true false int integer text varchar boolean date timestamp numeric count sum avg min max coalesce",
        line: &["--"],
        any_case: true,
        ..C_LIKE
    },
    Language {
        names: &["css", "scss", "less", "sass"],
        keywords: "important",
        line: &[],
        fields: true,
        ..C_LIKE
    },
    Language {
        names: &["yaml", "yml"],
        keywords: "true false null yes no",
        line: &["#"],
        fields: true,
        ..PLAIN
    },
    Language {
        names: &["toml", "ini"],
        keywords: "true false on off yes no",
        line: &["#", ";"],
        ..PLAIN
    },
    Language {
        names: &["lua"],
        keywords: "and break do else elseif end false for function goto if in local nil not or repeat return then true until while print \
                   pairs ipairs require tostring tonumber",
        line: &["--"],
        ..PLAIN
    },
    Language {
        names: &["make", "makefile", "mk", "dockerfile", "docker", "r", "perl", "pl"],
        keywords: "if else for while in function return next break TRUE FALSE NULL NA my our use sub print define endef include ifeq \
                   ifneq endif export from run copy add workdir cmd entrypoint env expose arg user",
        line: &["#"],
        ..PLAIN
    },
];

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '$'
}

/// The code's parts, in order; together they are the code. None for a language that isn't known, or no name of one.
pub fn highlight<'a>(name: &str, code: &'a str) -> Option<Vec<(Kind, &'a str)>> {
    let name = name.to_ascii_lowercase();
    match name.as_str() {
        "html" | "xml" | "svg" | "xhtml" | "vue" | "svelte" | "astro" | "plist" => return Some(markup(code)),
        "diff" | "patch" => return Some(patch(code)),
        _ => {}
    }
    let language = LANGUAGES.iter().find(|l| l.names.contains(&name.as_str()))?;
    Some(language.read(code))
}

/// Parts of the same kind next to each other are one.
struct Parts<'a> {
    code: &'a str,
    /// Up to here it is in `out`.
    at: usize,
    out: Vec<(Kind, &'a str)>,
}

impl<'a> Parts<'a> {
    fn new(code: &'a str) -> Parts<'a> {
        Parts {
            code,
            at: 0,
            out: Vec::new(),
        }
    }

    fn add(&mut self, kind: Kind, to: usize) {
        if to <= self.at {
            return;
        }
        let from = match self.out.last() {
            Some((k, s)) if *k == kind => {
                let from = self.at - s.len();
                self.out.pop();
                from
            }
            _ => self.at,
        };
        self.out.push((kind, &self.code[from..to]));
        self.at = to;
    }
}

impl Language {
    fn read<'a>(&self, code: &'a str) -> Vec<(Kind, &'a str)> {
        let mut parts = Parts::new(code);
        // The word before this one: `fn` and `class` say what the next one is.
        let mut before = "";
        // How deep in the brackets after the name of a function that is made here.
        let mut made = false;
        let mut deep = 0_usize;
        while parts.at < code.len() {
            let at = parts.at;
            let rest = &code[at..];
            let c = rest.chars().next().unwrap_or(' ');
            let alone = !code[..at].ends_with(is_word);
            if self.line.iter().any(|l| rest.starts_with(l)) && (c != '#' || !code[..at].ends_with(|b: char| !b.is_whitespace())) {
                parts.add(Kind::Remark, at + rest.find('\n').unwrap_or(rest.len()));
            } else if let Some((open, close)) = self.block.filter(|b| rest.starts_with(b.0)) {
                let end = rest[open.len()..].find(close).map_or(rest.len(), |e| open.len() + e + close.len());
                parts.add(Kind::Remark, at + end);
            } else if self.quotes.contains(c) {
                let end = at + self.quoted(rest, c);
                let field = self.fields && c != '`' && names_a_field(&code[end..]) && !before.starts_with('?');
                parts.add(if field { Kind::Field } else { Kind::Text }, end);
                before = "";
            } else if c.is_ascii_digit() && alone {
                let more = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '.';
                let end = rest.find(|c| !more(c)).unwrap_or(rest.len());
                // `1..3` is two numbers.
                let end = rest[..end].find("..").unwrap_or(end);
                parts.add(Kind::Number, at + end.max(1));
            } else if is_word(c) {
                let end = at + rest.find(|c| !is_word(c)).unwrap_or(rest.len());
                let word = &code[at..end];
                let macro_word = self.names.contains(&"rust") && code[end..].starts_with("!(") && MACROS.contains(&word);
                let kind = self.word(word, before, &code[..at], &code[end..]);
                made |= makes_one(before);
                let named = self.names.contains(&"rust") && matches!(before, "let" | "let mut");
                if macro_word {
                    parts.add(Kind::Keyword, end + 1);
                } else {
                    parts.add(
                        if kind == Kind::Plain && (deep > 0 || named) {
                            Kind::Field
                        } else {
                            kind
                        },
                        end,
                    );
                }
                before = if before == "let" && word == "mut" { "let mut" } else { word };
            } else {
                if c == '?' {
                    before = "?";
                } else if !c.is_whitespace() {
                    before = "";
                }
                let end = at + c.len_utf8();
                match c {
                    '(' if made || deep > 0 => {
                        deep += 1;
                        made = false;
                    }
                    ')' => deep = deep.saturating_sub(1),
                    '{' => made = false,
                    _ => {}
                }
                let inside = deep > 0 && !matches!(c, '(' | ')');
                parts.add(if inside { Kind::Field } else { Kind::Plain }, end);
            }
        }
        parts.out
    }

    fn word(&self, word: &str, before: &str, behind: &str, ahead: &str) -> Kind {
        let of_something = behind.ends_with('.') && !behind.ends_with("..");
        let known = self
            .keywords
            .split_whitespace()
            .any(|k| if self.any_case { k.eq_ignore_ascii_case(word) } else { k == word });
        let kind = self.kinds.split_whitespace().any(|k| k == word);
        let used = ahead.starts_with('(') || ahead.starts_with("!(");
        if self.fields && !known && before != "?" && names_a_field(ahead) {
            Kind::Field
        } else if known && !of_something {
            Kind::Keyword
        } else if kind && !of_something
            || matches!(
                before,
                "class" | "struct" | "enum" | "interface" | "trait" | "impl" | "extends" | "protocol"
            )
        {
            Kind::Type
        } else if makes_one(before) || self.calls && used {
            Kind::Name
        } else if self.types && word.starts_with(|c: char| c.is_uppercase()) && word.contains(|c: char| c.is_lowercase()) {
            Kind::Type
        } else {
            Kind::Plain
        }
    }

    /// How far a quoted text goes.
    fn quoted(&self, s: &str, quote: char) -> usize {
        let three: String = [quote; 3].iter().collect();
        if self.names.contains(&"python") && s.starts_with(&three) {
            return s[3..].find(&three).map_or(s.len(), |e| e + 6);
        }
        let mut skip = false;
        for (i, c) in s.char_indices().skip(1) {
            if skip {
                skip = false;
            } else if c == '\\' {
                skip = true;
            } else if c == quote {
                return i + 1;
            } else if c == '\n' && !self.long.contains(quote) {
                return i;
            }
        }
        s.len()
    }
}

const MACROS: [&str; 16] = [
    "assert",
    "assert_eq",
    "assert_ne",
    "debug_assert",
    "eprint",
    "eprintln",
    "format",
    "include_str",
    "matches",
    "panic",
    "print",
    "println",
    "todo",
    "unreachable",
    "vec",
    "write",
];

/// Whether the word before a name says that a function is made there.
fn makes_one(word: &str) -> bool {
    matches!(word, "fn" | "def" | "func" | "fun" | "function" | "sub")
}

fn names_a_field(ahead: &str) -> bool {
    let next = ahead.trim_start_matches([' ', '\t']);
    next.starts_with(':') && !next.starts_with("::")
}

/// HTML and its kin: names of tags, their settings and the settings' values.
fn markup(code: &str) -> Vec<(Kind, &str)> {
    let mut parts = Parts::new(code);
    let mut inside = false;
    while parts.at < code.len() {
        let at = parts.at;
        let rest = &code[at..];
        let c = rest.chars().next().unwrap_or(' ');
        if rest.starts_with("<!--") {
            parts.add(Kind::Remark, at + rest.find("-->").map_or(rest.len(), |e| e + 3));
        } else if c == '<' && rest[1..].starts_with(|n: char| n.is_alphabetic() || n == '/' || n == '!' || n == '?') {
            inside = true;
            let open = 1 + rest[1..].len() - rest[1..].trim_start_matches(['/', '!', '?']).len();
            parts.add(Kind::Plain, at + open);
            let name = rest[open..]
                .find(|n: char| !(n.is_alphanumeric() || "-:_.".contains(n)))
                .map_or(rest.len(), |e| open + e);
            parts.add(Kind::Field, at + name);
        } else if inside && c == '>' {
            inside = false;
            parts.add(Kind::Plain, at + 1);
        } else if inside && (c == '"' || c == '\'') {
            parts.add(Kind::Text, at + rest[1..].find(c).map_or(rest.len(), |e| e + 2));
        } else if inside && (c.is_alphabetic() || c == '@' || c == ':') {
            let end = rest.find(|n: char| n.is_whitespace() || "=>/\"'".contains(n)).unwrap_or(rest.len());
            parts.add(Kind::Field, at + end.max(1));
        } else {
            parts.add(Kind::Plain, at + c.len_utf8());
        }
    }
    parts.out
}

fn patch(code: &str) -> Vec<(Kind, &str)> {
    let mut parts = Parts::new(code);
    for line in code.split_inclusive('\n') {
        let kind = match line.as_bytes().first() {
            _ if line.starts_with("+++") || line.starts_with("---") || line.starts_with("@@") || line.starts_with("diff ") => Kind::Remark,
            Some(b'+') => Kind::Added,
            Some(b'-') => Kind::Removed,
            _ => Kind::Plain,
        };
        parts.add(kind, parts.at + line.len());
    }
    parts.out
}
