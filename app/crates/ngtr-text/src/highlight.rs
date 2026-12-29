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
    /// Whether it is written as `int sum(int a)`: a function is named after the type it gives.
    typed: bool,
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
    typed: false,
};
const C_LIKE: Language = Language {
    line: &["//"],
    block: Some(("/*", "*/")),
    ..PLAIN
};

/// The words of Java and the languages like it.
const CLASSES: &str = "abstract as async await base break case catch class companion const constructor continue data \
     default defer delegate do else enum event extends extension final finally for foreach fun func \
     get guard if implements import in init inner interface internal is it lateinit lazy let namespace native new \
     nil null object open operator out override package params private protected protocol public readonly record return \
     sealed self set static struct super suspend switch synchronized this throw throws true false try typealias \
     typeof using val var virtual volatile when where while yield";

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
                   source type ulimit set true false cp ln ls mkdir mktemp mv rm rmdir touch base64 cat cut head join md5sum paste sha256sum \
                   sort split tail tr uniq wc basename chmod chown date df dirname du env expr id nice nohup nproc realpath \
                   readlink seq sleep stat tee timeout uname whoami yes",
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
        names: &["java", "groovy", "gradle", "kt", "kotlin", "cs", "csharp", "c#"],
        keywords: CLASSES,
        kinds: "bool boolean byte char decimal double float int long short string void",
        typed: true,
        ..C_LIKE
    },
    Language {
        names: &["swift", "dart", "scala"],
        keywords: CLASSES,
        kinds: "bool boolean byte char decimal double float int long short string void",
        types: true,
        typed: true,
        ..C_LIKE
    },
    Language {
        names: &["c", "h"],
        keywords: "alignas alignof auto break case catch class constexpr const_cast continue decltype default delete do \
                   dynamic_cast else enum explicit export extern false for friend goto if inline mutable \
                   namespace new noexcept nullptr NULL operator override private protected public register reinterpret_cast return \
                   sizeof static_cast struct switch template this throw true try typedef typeid typename union \
                   using virtual volatile while std printf",
        kinds: "bool char const double float int long short signed size_t static unsigned void",
        typed: true,
        ..C_LIKE
    },
    Language {
        names: &[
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
        typed: true,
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
        "html" | "xml" | "svg" | "xhtml" | "vue" | "svelte" | "astro" | "plist" => {
            let mut parts = Parts::new(code);
            markup(&mut parts, code.len(), true);
            return Some(parts.out);
        }
        "diff" | "patch" => return Some(patch(code)),
        "css" | "scss" | "less" | "sass" => return Some(style(code)),
        "yaml" | "yml" => return Some(yaml(code)),
        "toml" | "ini" => return Some(settings(code)),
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
        let is = |name| self.names.contains(&name);
        let (script, shell, python, rust) = (is("tsx"), is("bash"), is("python"), is("rust"));
        let c_family = is("c") || is("cpp");
        // The brackets are part of what a function takes.
        let whole = self.typed || is("go");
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
            } else if script && pattern(&code[..at], rest) > 0 {
                parts.add(Kind::Text, at + pattern(&code[..at], rest));
                before = "";
            } else if c_family && c == '#' && (at == 0 || code[..at].trim_end_matches([' ', '\t']).ends_with('\n')) {
                // `#include <stdio.h>`: the line is for the compiler.
                parts.add(Kind::Remark, at + 1);
                let word = rest[1..].find(|c| !is_word(c)).map_or(rest.len(), |e| e + 1);
                parts.add(Kind::Keyword, at + word);
                let line = rest.find('\n').unwrap_or(rest.len());
                if let Some(from) = rest[word..line].find(['<', '"']).filter(|_| &rest[1..word] == "include") {
                    parts.add(Kind::Remark, at + word + from);
                    parts.add(Kind::Text, at + line);
                }
                parts.add(Kind::Remark, at + line);
            } else if c == '@' && (python || self.typed) && rest[1..].starts_with(is_word) {
                let end = rest[1..].find(|c| !is_word(c) && c != '.').map_or(rest.len(), |e| e + 1);
                parts.add(Kind::Remark, at + end);
            } else if shell && c == '$' && variable(rest) > 0 {
                parts.add(Kind::Field, at + variable(rest));
            } else if shell && c == '"' {
                // The variables in it have their own color.
                let end = at + self.quoted(rest, c);
                while let Some(from) = code[parts.at..end].find('$') {
                    let from = parts.at + from;
                    let long = variable(&code[from..end]).min(end - from);
                    parts.add(Kind::Text, from);
                    let kind = if long > 0 { Kind::Field } else { Kind::Text };
                    parts.add(kind, from + long.max(1));
                }
                parts.add(Kind::Text, end);
                before = "";
            } else if python && alone && prefix(rest) > 0 {
                let long = prefix(rest);
                let quote = rest[long..].chars().next().unwrap_or('"');
                parts.add(Kind::Text, at + long + self.quoted(&rest[long..], quote));
            } else if script && c == '<' && element(&code[..at], rest) > 0 {
                let end = at + element(&code[..at], rest);
                markup(&mut parts, end, false);
                before = "";
            } else if rust && c == '\'' && letter(rest) > 0 {
                parts.add(Kind::Text, at + letter(rest));
            } else if rust && c == '\'' && rest[1..].starts_with(is_word) {
                // A lifetime.
                parts.add(Kind::Number, at + rest[1..].find(|c| !is_word(c)).map_or(rest.len(), |e| e + 1));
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
                let macro_word = rust && code[end..].starts_with("!(") && MACROS.contains(&word);
                let kind = self.word(word, before, &code[..at], &code[end..]);
                made |= makes_one(before) || kind == Kind::Name && self.typed;
                let named = rust && matches!(before, "let" | "let mut");
                if macro_word {
                    parts.add(Kind::Keyword, end + 1);
                } else {
                    parts.add(
                        if kind == Kind::Plain && (deep > 0 && !rust || named) {
                            Kind::Field
                        } else {
                            kind
                        },
                        end,
                    );
                }
                before = if before == "let" && word == "mut" { "let mut" } else { word };
            } else {
                let said = before;
                if c == '?' {
                    before = "?";
                } else if !c.is_whitespace() {
                    before = "";
                }
                let end = at + c.len_utf8();
                let was = deep;
                match c {
                    '(' if made || deep > 0 || script && arrow(rest) || said == "func" && is("go") => {
                        deep += 1;
                        made = false;
                    }
                    ')' => deep = deep.saturating_sub(1),
                    '{' => made = false,
                    _ => {}
                }
                let inside = !rust && (deep > 0 && !matches!(c, '(' | ')') || whole && (was > 0 || deep > 0));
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
        let script = self.names.contains(&"tsx");
        // `className="a"` in a tag, `a.length`, `MOST`.
        let named = script
            && !used
            && (ahead.starts_with("=\"") || ahead.starts_with("={") || of_something || !known && word.len() > 1 && is_constant(word));
        // `int sum(`: after a type, or what ends one, on the same line.
        let line = behind.rsplit('\n').next().unwrap_or_default();
        let after = line.trim_end_matches([' ', '*', '&']);
        let given = self.typed
            && ahead.starts_with('(')
            && after.len() < line.len()
            && after.ends_with(|c| is_word(c) || c == '>' || c == ']')
            && !matches!(before, "return" | "new" | "else" | "throw" | "in" | "case" | "await" | "yield");
        // `int count = 3`: a type and what is made of it.
        let java = self.names.contains(&"java");
        let made = |s: &str| s.starts_with(' ') && s.trim_start().starts_with('=') && !s.trim_start().starts_with("==");
        let next = ahead.trim_start();
        let next = next.find(|c| !is_word(c)).unwrap_or(0);
        if java && ahead.starts_with(' ') && next > 0 && made(&ahead.trim_start()[next..]) && word != "else" {
            Kind::Type
        } else if java && !before.is_empty() && made(ahead) || self.fields && !known && before != "?" && names_a_field(ahead) {
            Kind::Field
        } else if known && !of_something && !(used && matches!(word, "Some" | "Ok" | "Err")) {
            Kind::Keyword
        } else if named || word == "self" && self.names.contains(&"python") {
            Kind::Field
        } else if kind && !of_something
            || matches!(
                before,
                "class" | "struct" | "enum" | "interface" | "trait" | "impl" | "extends" | "protocol"
            )
            || before == "new" && self.names.contains(&"java")
        {
            Kind::Type
        } else if makes_one(before) || given || self.calls && used {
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

/// HTML and its kin: names of tags, their settings and the settings' values. `page` is whether scripts and styles in it are read too.
fn markup(parts: &mut Parts, to: usize, page: bool) {
    let code = &parts.code[..to];
    // The tag that is open here, and whether a value comes next.
    let mut open: Option<&str> = None;
    let mut value = false;
    while parts.at < to {
        let at = parts.at;
        let rest = &code[at..];
        let c = rest.chars().next().unwrap_or(' ');
        if open.is_none() && rest.starts_with("<!--") {
            parts.add(Kind::Remark, at + rest.find("-->").map_or(rest.len(), |e| e + 3));
        } else if open.is_none() && (rest.starts_with("<!") || rest.starts_with("<?")) {
            let end = at + rest.find('>').map_or(rest.len(), |e| e + 1);
            let word = rest.find(' ').map_or(end, |e| at + e + 1).min(end);
            parts.add(Kind::Remark, word);
            if rest.starts_with("<!") {
                let name = code[word..end].find(|c| !is_word(c)).map_or(end, |e| word + e);
                parts.add(Kind::Keyword, name);
            }
            parts.add(Kind::Remark, end);
        } else if c == '<' && rest[1..].starts_with(|n: char| n.is_alphabetic() || n == '/') {
            let from = if rest.starts_with("</") { 2 } else { 1 };
            let name = rest[from..].find(|n| !of_a_tag(n)).map_or(rest.len(), |e| from + e);
            parts.add(Kind::Plain, at + from);
            parts.add(Kind::Field, at + name);
            open = Some(if from == 1 { &rest[1..name] } else { "" });
            value = false;
        } else if let Some(tag) = open.filter(|_| c == '>') {
            open = None;
            parts.add(Kind::Plain, at + 1);
            let inner = match tag {
                "script" => "js",
                "style" => "css",
                _ => continue,
            };
            if page && !code[..at].ends_with('/') {
                let end = code[at + 1..].find(&format!("</{tag}")).map_or(to, |e| at + 1 + e);
                for (kind, s) in highlight(inner, &code[at + 1..end]).unwrap_or_default() {
                    parts.add(kind, parts.at + s.len());
                }
            }
        } else if open.is_some() && value && (c == '"' || c == '\'') {
            parts.add(Kind::Text, at + rest[1..].find(c).map_or(rest.len(), |e| e + 2));
            value = false;
        } else if open.is_some() && value && !c.is_whitespace() && !"=<>`".contains(c) {
            let end = rest
                .find(|n: char| n.is_whitespace() || "\"'=<>`".contains(n))
                .unwrap_or(rest.len());
            parts.add(Kind::Text, at + end);
            value = false;
        } else if open.is_some() && (of_a_tag(c) || c == '@') {
            let end = rest[1.min(c.len_utf8())..].find(|n| !of_a_tag(n)).map_or(rest.len(), |e| e + 1);
            parts.add(Kind::Field, at + end);
        } else {
            value = open.is_some() && (c == '=' || value && c.is_whitespace());
            parts.add(Kind::Plain, at + c.len_utf8());
        }
    }
}

/// Whether a letter may stand in the name of a tag or of its setting.
fn of_a_tag(c: char) -> bool {
    c.is_alphanumeric() || "-:_.".contains(c)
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

/// Such as `MOST_LINES`.
fn is_constant(word: &str) -> bool {
    word.starts_with(|c: char| c.is_ascii_uppercase()) && word.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

/// How long the shell's variable is that begins here: `$a`, `$1`, `${a:-b}`. 0 when there is none.
fn variable(s: &str) -> usize {
    let name = |c: char| c.is_ascii_alphanumeric() || c == '_';
    match s[1..].chars().next() {
        Some('{') => {
            let mut deep = 0;
            for (i, c) in s.char_indices() {
                match c {
                    '{' => deep += 1,
                    '}' if deep == 1 => return i + 1,
                    '}' => deep -= 1,
                    _ => {}
                }
            }
            s.len()
        }
        Some(c) if name(c) => s[1..].find(|c| !name(c)).map_or(s.len(), |e| e + 1),
        Some('@' | '#' | '?' | '*' | '$' | '!') => 2,
        _ => 0,
    }
}

/// How many letters stand before a text in Python that belong to it, as in `rb"…"`.
fn prefix(s: &str) -> usize {
    let long = s.bytes().take_while(|b| b"rbfuRBFU".contains(b)).count();
    let quoted = s[long..].starts_with(['"', '\'']);
    if quoted && long <= 2 { long } else { 0 }
}

/// Whether the brackets that begin here are what an arrow function takes, `(a: T) => …`.
fn arrow(s: &str) -> bool {
    let mut deep = 0_usize;
    // Nobody writes them longer, and it is asked at every bracket.
    for (i, c) in s.char_indices().take(500) {
        match c {
            '(' => deep += 1,
            ')' if deep == 1 => return s[i + 1..].trim_start().starts_with("=>"),
            ')' => deep -= 1,
            _ => {}
        }
    }
    false
}

/// How long the pattern is that begins here, `/a+/g`. 0 for a division: a pattern stands where a value begins.
fn pattern(behind: &str, s: &str) -> usize {
    if !s.starts_with('/') {
        return 0;
    }
    let before = behind.trim_end();
    let word = before
        .rfind(|c| !is_word(c))
        .map_or(before, |e| before[e..].trim_start_matches(|c| !is_word(c)));
    if !before.ends_with(|c| "!%&*+,-/:;<=>?[{(^|~".contains(c)) && !matches!(word, "return" | "case" | "throw") {
        return 0;
    }
    // A slash in `[…]` or after a `\` doesn't end it.
    let (mut skip, mut any) = (false, false);
    for (i, c) in s.char_indices().skip(1) {
        match c {
            '\n' => return 0,
            _ if skip => skip = false,
            '\\' => skip = true,
            '[' => any = true,
            ']' => any = false,
            '/' if !any => {
                let flags = s[i + 1..].bytes().take_while(|b| b"gimuy".contains(b)).count();
                return i + 1 + flags;
            }
            _ => {}
        }
    }
    0
}

/// How far an element in a script goes, from `<div` to the `</div>` that ends it. 0 for what is smaller, or a type's (`List<string>`).
fn element(behind: &str, s: &str) -> usize {
    let before = behind.trim_end();
    let last = before.chars().next_back().unwrap_or('(');
    let said = ["return", "case", "throw", "default"].iter().any(|w| before.ends_with(w)) && before.len() < behind.len();
    let fragment = s.starts_with("<>");
    let named = s[1..].starts_with(|c: char| c.is_ascii_alphabetic());
    if !(named || fragment) || !said && !"(>{}?:&|,;=[".contains(last) {
        return 0;
    }
    let name = s[1..].find(|c| !of_a_tag(c)).map_or(s.len(), |e| e + 1);
    let ahead = &s[name..];
    // `<T,>(a: T)`, `<T extends A>` and `<T>(a: T)` are types.
    let types = ahead.starts_with([',', '<']) || ahead.trim_start().starts_with("extends ");
    if types || ahead.starts_with('>') && !ahead.contains(&format!("</{}", &s[1..name])) {
        return 0;
    }
    let mut deep = 0_usize;
    let mut at = 0;
    while let Some(next) = s[at..].find(['<', '/']) {
        at += next;
        let rest = &s[at..];
        if rest.starts_with("</") || rest.starts_with("/>") {
            let end = rest.find('>').map_or(s.len(), |e| at + e + 1);
            deep = deep.saturating_sub(1);
            if deep == 0 {
                return end;
            }
            at = end;
        } else {
            if rest[1..].starts_with(|c: char| c.is_ascii_alphabetic() || c == '>') {
                deep += 1;
            }
            at += 1;
        }
    }
    s.len()
}

/// How long a letter in Rust is that begins here, `'x'` or `'\n'`. 0 when it is a lifetime.
fn letter(s: &str) -> usize {
    let mut all = s.char_indices().skip(1);
    match all.next() {
        Some((_, '\\')) => all.skip(1).find(|c| c.1 == '\'').map_or(0, |c| c.0 + 1),
        Some(_) => all.next().filter(|c| c.1 == '\'').map_or(0, |c| c.0 + 1),
        None => 0,
    }
}

/// How far a text in quotes goes, at most to the end of its line.
fn in_quotes(s: &str) -> usize {
    let quote = s.chars().next().unwrap_or('"');
    let mut skip = false;
    for (i, c) in s.char_indices().skip(1) {
        match c {
            '\n' => return i,
            _ if skip => skip = false,
            '\\' if quote == '"' => skip = true,
            _ if c == quote => return i + 1,
            _ => {}
        }
    }
    s.len()
}

/// Whether a value is a number, a date or a version's part.
fn is_number(s: &str) -> bool {
    let s = s.strip_prefix(['-', '+']).unwrap_or(s);
    s.starts_with(|c: char| c.is_ascii_digit())
        && s.chars().all(|c| c.is_ascii_hexdigit() || "._xo+-:TZ".contains(c))
        && s.matches('.').count() < 2
}

/// TOML and INI: sections, names and their values.
fn settings(code: &str) -> Vec<(Kind, &str)> {
    let mut parts = Parts::new(code);
    // A text of several lines, or a list, that goes on.
    let mut long: Option<&str> = None;
    let mut lists = 0_usize;
    for line in code.split_inclusive('\n') {
        let start = parts.at;
        let end = start + line.len();
        let mut at = start;
        if let Some(quote) = long {
            let Some(e) = line.find(quote) else {
                parts.add(Kind::Text, end);
                continue;
            };
            at += e + 3;
            parts.add(Kind::Text, at);
            long = None;
        } else if lists == 0 {
            let trimmed = line.trim_start();
            at += line.len() - trimmed.len();
            parts.add(Kind::Plain, at);
            if trimmed.starts_with('[') {
                at += trimmed.rfind(']').map_or(trimmed.trim_end().len(), |e| e + 1);
                parts.add(Kind::Name, at);
            } else if let Some(e) = trimmed.find('=').filter(|_| !trimmed.starts_with(['#', ';'])) {
                parts.add(Kind::Field, at + trimmed[..e].trim_end().len());
                at += e + 1;
                parts.add(Kind::Plain, at);
            }
        }
        while at < end {
            let rest = &code[at..end];
            let c = rest.chars().next().unwrap_or(' ');
            let triple = ["\"\"\"", "\'\'\'"].into_iter().find(|q| rest.starts_with(q));
            let word = rest
                .find(|c: char| c.is_whitespace() || "=,[]{}#\"\'".contains(c))
                .unwrap_or(rest.len());
            let (kind, to) = if let Some(quote) = triple {
                match rest[3..].find(quote) {
                    Some(e) => (Kind::Text, e + 6),
                    None => {
                        long = Some(quote);
                        (Kind::Text, rest.len())
                    }
                }
            } else if c == '"' || c == '\'' {
                (Kind::Text, in_quotes(rest))
            } else if c == '#' || c == ';' {
                (Kind::Remark, rest.trim_end_matches('\n').len())
            } else if word == 0 {
                match c {
                    '[' => lists += 1,
                    ']' => lists = lists.saturating_sub(1),
                    _ => {}
                }
                (Kind::Plain, c.len_utf8())
            } else if matches!(&rest[..word], "true" | "false" | "on" | "off" | "yes" | "no") {
                (Kind::Keyword, word)
            } else if is_number(&rest[..word]) {
                (Kind::Number, word)
            } else {
                (Kind::Plain, word)
            };
            at += to.max(1);
            parts.add(kind, at);
        }
    }
    parts.out
}

/// How far the name of a field in YAML goes, with its colon.
fn yaml_name(s: &str) -> Option<usize> {
    let from = if s.starts_with(['"', '\'']) { in_quotes(s) } else { 0 };
    let colon = s[from..].char_indices().find(|&(i, c)| {
        let next = s[from + i + c.len_utf8()..].chars().next();
        c == ':' && next.is_none_or(char::is_whitespace)
    })?;
    let to = from + colon.0;
    let fits = |c: char| c.is_alphanumeric() || "_*@ :()./-$<".contains(c);
    (to > 0 && (from == to || from == 0 && s[..to].chars().all(fits))).then_some(to + 1)
}

fn yaml(code: &str) -> Vec<(Kind, &str)> {
    let mut parts = Parts::new(code);
    // How far in the line stands whose text the next lines are (`run: |`).
    let mut text: Option<usize> = None;
    for line in code.split_inclusive('\n') {
        let start = parts.at;
        let end = start + line.trim_end_matches(['\n', '\r']).len();
        let trimmed = line.trim_start();
        let inside = line.len() - trimmed.len();
        if text.is_some_and(|t| trimmed.is_empty() || inside > t) {
            parts.add(Kind::Text, parts.at + line.len());
            continue;
        }
        text = None;
        let mut at = parts.at + inside.min(end - parts.at);
        parts.add(Kind::Plain, at);
        if code[at..end].starts_with("---") {
            parts.add(Kind::Remark, end);
            at = end;
        }
        while code[at..end].starts_with("- ") || &code[at..end] == "-" {
            parts.add(Kind::Number, at + 1);
            at = end - code[at + 1..end].trim_start().len();
            parts.add(Kind::Plain, at);
        }
        // Its text is further in than its name, which may stand after a dash.
        let mut column = inside;
        if let Some(name) = yaml_name(&code[at..end]) {
            column = at - start;
            parts.add(Kind::Field, at + name);
            at = end - code[at + name..end].trim_start().len();
            parts.add(Kind::Plain, at);
        }
        if code[at..end].starts_with(['|', '>']) {
            text = Some(column);
            parts.add(Kind::Text, end);
        }
        // In `[a, b]` and `{ a: 1 }` a value ends at a comma.
        let list = code[at..end].starts_with(['[', '{']);
        while parts.at < end {
            let at = parts.at;
            let rest = &code[at..end];
            let c = rest.chars().next().unwrap_or(' ');
            let word = if list {
                rest.find(|c| ",[]{}".contains(c)).unwrap_or(rest.len())
            } else {
                rest.find(" #").unwrap_or(rest.len())
            };
            let value = rest[..word].trim_end();
            let (kind, to) = if c.is_whitespace() || list && word == 0 {
                (Kind::Plain, c.len_utf8())
            } else if c == '#' {
                (Kind::Remark, rest.len())
            } else if c == '"' || c == '\'' {
                (Kind::Text, in_quotes(rest))
            } else if c == '&' || c == '*' || c == '!' {
                (Kind::Remark, rest.find(char::is_whitespace).unwrap_or(rest.len()))
            } else if let Some(name) = yaml_name(&rest[..word]).filter(|_| list) {
                (Kind::Field, name)
            } else if matches!(value, "true" | "false" | "yes" | "no" | "null") {
                (Kind::Keyword, value.len())
            } else if is_number(value) {
                (Kind::Number, value.len())
            } else {
                (Kind::Text, value.len())
            };
            parts.add(kind, at + to.max(1));
        }
        parts.add(Kind::Plain, end + line.len() - line.trim_end_matches(['\n', '\r']).len());
    }
    parts.out
}

/// CSS and its kin: what a rule is for, its settings and their values.
fn style(code: &str) -> Vec<(Kind, &str)> {
    let mut parts = Parts::new(code);
    let is_name = |c: char| c.is_alphanumeric() || c == '-' || c == '_';
    // Whether this is a value, after a setting's colon.
    let mut value = false;
    // Whether what comes is a setting (`color: red;`), not what a rule is for (`a:hover {`).
    let mut setting = false;
    let mut begins = true;
    while parts.at < code.len() {
        let at = parts.at;
        let rest = &code[at..];
        let c = rest.chars().next().unwrap_or(' ');
        if begins && !c.is_whitespace() && !rest.starts_with("/*") {
            begins = false;
            value = false;
            let ends = rest.find([';', '{', '}']);
            setting = !rest.starts_with('@') && ends.is_none_or(|e| !rest[e..].starts_with('{') || rest[..e].ends_with('#'));
        }
        let word = rest.find(|c| !is_name(c)).unwrap_or(rest.len());
        let after = |n: usize| 1 + rest[1..].find(|c| !is_name(c)).unwrap_or(rest.len() - 1).max(n);
        let (kind, to) = if rest.starts_with("/*") {
            (Kind::Remark, rest.find("*/").map_or(rest.len(), |e| e + 2))
        } else if rest.starts_with("//") && !value {
            (Kind::Remark, rest.find('\n').unwrap_or(rest.len()))
        } else if c == '"' || c == '\'' {
            (Kind::Text, in_quotes(rest))
        } else if matches!(c, ';' | '{' | '}') {
            begins = true;
            (Kind::Plain, 1)
        } else if c == ':' {
            value |= setting;
            (Kind::Plain, 1)
        } else if c == '@' {
            (Kind::Keyword, after(0))
        } else if c == '$' {
            (Kind::Field, after(0))
        } else if c == '!' {
            (Kind::Remark, after(0))
        } else if c == '.' && !setting {
            (Kind::Field, after(0))
        } else if c == '#' {
            (if value { Kind::Number } else { Kind::Plain }, after(0))
        } else if c.is_ascii_digit() || matches!(c, '.' | '-') && value && rest[1..].starts_with(|c: char| c.is_ascii_digit()) {
            let end = rest[1..].find(|c: char| !(c.is_ascii_alphanumeric() || c == '.' || c == '%'));
            (Kind::Number, end.map_or(rest.len(), |e| e + 1))
        } else if word == 0 {
            (Kind::Plain, c.len_utf8())
        } else if rest.starts_with("--") && !value {
            (Kind::Field, word)
        } else if value {
            (
                if rest[word..].starts_with('(') {
                    Kind::Keyword
                } else {
                    Kind::Plain
                },
                word,
            )
        } else if setting {
            (Kind::Field, word)
        } else {
            // A tag; not the name after a colon (`:hover`), nor what stands in brackets.
            let last = code[..at].chars().next_back().unwrap_or(' ');
            let is_tag = last.is_whitespace() || matches!(last, ',' | '>' | '+' | '~' | '}');
            (if is_tag { Kind::Keyword } else { Kind::Plain }, word)
        };
        parts.add(kind, at + to.max(1));
    }
    parts.out
}
