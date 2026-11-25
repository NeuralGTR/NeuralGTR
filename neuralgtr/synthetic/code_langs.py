"""Coding rows in C, C++, Rust, shell and TypeScript (v8 plan A1), checked by really building and running them.

Each task has a solution, a check program that exercises it (asserts, exit code 0 on success) and,
usually, one realistic bug. ``verify_lang_tasks`` compiles and runs everything with the real
toolchain: a task is used only if its solution passes, and a "fix" row only if the bug really
fails; the error the user pastes into the row is the compiler's or program's actual output.
Toolchains that aren't installed are skipped, so nothing unchecked gets in.
"""

from __future__ import annotations

import os
import random
import re
import shutil
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import cache

from neuralgtr.synthetic.coding import Conversation, _d


@dataclass(frozen=True)
class LangTask:
    lang: str  # c, cpp, rust, bash, typescript
    name: str
    ask: str  # "a C function `int sum(...)` that ..."
    code: str
    check: str  # appended to the code; exits non-zero on a failure
    explain: str
    bug: str | None = None
    why: str = ""


LANGS = {
    # lang: (fence, file name, file label in prose)
    "c": ("c", "main.c", "C"),
    "cpp": ("cpp", "main.cpp", "C++"),
    "rust": ("rust", "main.rs", "Rust"),
    "bash": ("bash", "main.sh", "Bash"),
    "typescript": ("typescript", "main.ts", "TypeScript"),
}


def _tool(lang: str) -> str | None:
    return {"c": "cc", "cpp": "c++", "rust": "rustc", "bash": "bash", "typescript": "node"}[lang]


def _commands(lang: str) -> list[list[str]]:
    if lang == "c":
        return [["cc", "-std=c17", "-Wall", "-Werror", "-O1", "main.c", "-o", "main"], ["./main"]]
    if lang == "cpp":
        return [["c++", "-std=c++20", "-Wall", "-Werror", "-O1", "main.cpp", "-o", "main"], ["./main"]]
    if lang == "rust":
        return [["rustc", "--edition", "2021", "-O", "main.rs", "-o", "main"], ["./main"]]
    if lang == "bash":
        return [["bash", "main.sh"]]
    return [["node", "--no-warnings", "main.ts"]]


def available(lang: str) -> bool:
    tool = _tool(lang)
    if tool is None or shutil.which(tool) is None:
        return False
    if lang == "typescript":  # type stripping is built into Node 22.18+ / 23.6+
        p = subprocess.run(["node", "-e", "process.exit(process.features.typescript ? 0 : 1)"], capture_output=True)
        return p.returncode == 0
    return True


def run_lang(lang: str, source: str, timeout: float = 60, run_timeout: float = 4) -> tuple[bool, str]:
    """Build and run ``source``; (passed, combined output with temp paths removed)."""
    fname = LANGS[lang][1]
    with tempfile.TemporaryDirectory() as tmp:
        with open(os.path.join(tmp, fname), "w") as f:
            f.write(source)
        out = []
        cmds = _commands(lang)
        for step, cmd in enumerate(cmds):
            last = step == len(cmds) - 1
            try:
                p = subprocess.run(
                    cmd, cwd=tmp, capture_output=True, text=True, timeout=run_timeout if last else timeout
                )
            except subprocess.TimeoutExpired:
                return False, "(no output: the program never finished and had to be stopped)"
            out.append(_clean(p.stdout + p.stderr, tmp))
            if p.returncode != 0:
                if p.returncode < 0 or p.returncode in (134, 139):
                    out.append(_signal_note(p.returncode))
                return False, _trim("".join(out))
        return True, _trim("".join(out))


def _clean(text: str, tmp: str) -> str:
    """Drop machine-specific bits: temp paths (both spellings on macOS) and thread ids."""
    for root in sorted({tmp, os.path.realpath(tmp)}, key=len, reverse=True):
        text = text.replace(root + "/", "").replace(root, ".")
    text = text.replace("file://", "")
    text = "\n".join(line for line in text.splitlines() if "node:internal" not in line)
    return re.sub(r"thread '(\w+)' \(\d+\)", r"thread '\1'", text)


def _signal_note(code: int) -> str:
    sig = -code if code < 0 else code - 128
    return {6: "Abort trap: 6\n", 11: "Segmentation fault: 11\n"}.get(sig, f"(killed by signal {sig})\n")


def _trim(text: str, lines: int = 18) -> str:
    rows = [r.rstrip() for r in text.strip().splitlines()]
    rows = [r for r in rows if r]
    return "\n".join(rows[:lines])


# --------------------------------------------------------------------------
# tasks
# --------------------------------------------------------------------------

C_INC = "#include <assert.h>\n#include <stdio.h>\n#include <string.h>\n#include <stdlib.h>\n#include <ctype.h>\n\n"

LANG_TASKS: list[LangTask] = [
    # ---------------- C ----------------
    LangTask(
        "c",
        "c_reverse",
        "a C function `void reverse_in_place(char *s)` that reverses a NUL-terminated string in place",
        C_INC
        + _d("""
            void reverse_in_place(char *s) {
                size_t n = strlen(s);
                if (n < 2) return;
                for (size_t i = 0, j = n - 1; i < j; i++, j--) {
                    char tmp = s[i];
                    s[i] = s[j];
                    s[j] = tmp;
                }
            }
        """),
        _d("""
            int main(void) {
                char a[] = "hello";
                reverse_in_place(a);
                assert(strcmp(a, "olleh") == 0);
                char b[] = "";
                reverse_in_place(b);
                assert(strcmp(b, "") == 0);
                char c[] = "ab";
                reverse_in_place(c);
                assert(strcmp(c, "ba") == 0);
                puts("ok");
                return 0;
            }
        """),
        "Two indexes walk towards each other from both ends and swap characters until they meet. The "
        "`n < 2` check matters: for an empty string `n - 1` would wrap around to a huge `size_t`.",
        bug=C_INC
        + _d("""
            void reverse_in_place(char *s) {
                size_t n = strlen(s);
                for (size_t i = 0, j = n; i < j; i++, j--) {
                    char tmp = s[i];
                    s[i] = s[j];
                    s[j] = tmp;
                }
            }
        """),
        why="`j` starts at `n`, which is the NUL terminator, not the last character. The first swap moves "
        "the `'\\0'` to the front, so the result looks like an empty string. Start at `n - 1`, and return "
        "early for strings shorter than 2 so `n - 1` can't wrap around.",
    ),
    LangTask(
        "c",
        "c_count_words",
        "a C function `int count_words(const char *s)` that counts words separated by any whitespace",
        C_INC
        + _d("""
            int count_words(const char *s) {
                int count = 0;
                int in_word = 0;
                for (; *s; s++) {
                    if (isspace((unsigned char)*s)) {
                        in_word = 0;
                    } else if (!in_word) {
                        in_word = 1;
                        count++;
                    }
                }
                return count;
            }
        """),
        _d("""
            int main(void) {
                assert(count_words("one two  three") == 3);
                assert(count_words("   ") == 0);
                assert(count_words("") == 0);
                assert(count_words("\\tlead and trail \\n") == 3);
                puts("ok");
                return 0;
            }
        """),
        "A word starts when a non-space character follows a space (or the start), so the function counts "
        "those transitions with an `in_word` flag. The cast to `unsigned char` is needed because `isspace` "
        "is undefined for negative `char` values.",
        bug=C_INC
        + _d("""
            int count_words(const char *s) {
                int count = 0;
                for (; *s; s++) {
                    if (*s == ' ') count++;
                }
                return count + 1;
            }
        """),
        why="Counting spaces and adding one only works for exactly one space between words. Repeated "
        "spaces, tabs, and leading or trailing spaces all give the wrong count, and an empty string gives "
        "1. Count the starts of words instead: a non-space character right after whitespace.",
    ),
    LangTask(
        "c",
        "c_max_array",
        "a C function `int max_of(const int *a, size_t n, int *out)` that writes the largest element to "
        "`*out` and returns 0, or returns -1 for an empty array",
        C_INC
        + _d("""
            int max_of(const int *a, size_t n, int *out) {
                if (n == 0) return -1;
                int best = a[0];
                for (size_t i = 1; i < n; i++) {
                    if (a[i] > best) best = a[i];
                }
                *out = best;
                return 0;
            }
        """),
        _d("""
            int main(void) {
                int xs[] = {3, -1, 7, 2};
                int m = 0;
                assert(max_of(xs, 4, &m) == 0 && m == 7);
                int neg[] = {-5, -2, -9};
                assert(max_of(neg, 3, &m) == 0 && m == -2);
                assert(max_of(xs, 0, &m) == -1);
                puts("ok");
                return 0;
            }
        """),
        "It starts from the first element rather than 0, so all-negative arrays work. Returning a status "
        'code and writing the result through a pointer is the usual C way to report "no answer" for an '
        "empty array.",
        bug=C_INC
        + _d("""
            int max_of(const int *a, size_t n, int *out) {
                if (n == 0) return -1;
                int best = 0;
                for (size_t i = 0; i < n; i++) {
                    if (a[i] > best) best = a[i];
                }
                *out = best;
                return 0;
            }
        """),
        why="`best` starts at 0, so when every element is negative nothing beats it and the function "
        "reports 0, a value that isn't in the array. Start from `a[0]`.",
    ),
    LangTask(
        "c",
        "c_strdup_upper",
        "a C function `char *upper_copy(const char *s)` that returns a newly allocated upper-case copy of "
        "a string (the caller frees it), or NULL if allocation fails",
        C_INC
        + _d("""
            char *upper_copy(const char *s) {
                size_t n = strlen(s);
                char *out = malloc(n + 1);
                if (!out) return NULL;
                for (size_t i = 0; i < n; i++) {
                    out[i] = (char)toupper((unsigned char)s[i]);
                }
                out[n] = '\\0';
                return out;
            }
        """),
        _d("""
            int main(void) {
                char *a = upper_copy("Hello, World");
                assert(a && strcmp(a, "HELLO, WORLD") == 0);
                free(a);
                char *b = upper_copy("");
                assert(b && strcmp(b, "") == 0);
                free(b);
                puts("ok");
                return 0;
            }
        """),
        "It allocates `n + 1` bytes, one more than the length, for the terminating `'\\0'`, converts "
        "each character and adds the terminator. Checking `malloc`'s result and documenting that the caller "
        "frees the copy are both part of the contract.",
        bug=C_INC
        + _d("""
            char *upper_copy(const char *s) {
                size_t n = strlen(s);
                char out[256];
                for (size_t i = 0; i < n; i++) {
                    out[i] = (char)toupper((unsigned char)s[i]);
                }
                out[n] = '\\0';
                return out;
            }
        """),
        why="`out` is a local array, so it stops existing when the function returns; the caller gets a "
        "dangling pointer. The compiler flags it. Allocate the copy with `malloc(n + 1)` instead (which "
        "also removes the 255-character limit) and have the caller `free` it.",
    ),
    LangTask(
        "c",
        "c_binary_search",
        "a C function `long find_sorted(const int *a, size_t n, int target)` that binary-searches a sorted "
        "array and returns the index of `target`, or -1",
        C_INC
        + _d("""
            long find_sorted(const int *a, size_t n, int target) {
                size_t lo = 0, hi = n;
                while (lo < hi) {
                    size_t mid = lo + (hi - lo) / 2;
                    if (a[mid] < target) {
                        lo = mid + 1;
                    } else if (a[mid] > target) {
                        hi = mid;
                    } else {
                        return (long)mid;
                    }
                }
                return -1;
            }
        """),
        _d("""
            int main(void) {
                int xs[] = {1, 3, 5, 7, 9, 11};
                for (int i = 0; i < 6; i++) assert(find_sorted(xs, 6, xs[i]) == i);
                assert(find_sorted(xs, 6, 4) == -1);
                assert(find_sorted(xs, 6, 12) == -1);
                assert(find_sorted(xs, 0, 1) == -1);
                puts("ok");
                return 0;
            }
        """),
        "The search keeps a half-open range `[lo, hi)` and halves it each step: O(log n). Computing "
        "`lo + (hi - lo) / 2` instead of `(lo + hi) / 2` avoids overflow on huge arrays, and the half-open "
        "range means an empty array needs no special case.",
        bug=C_INC
        + _d("""
            long find_sorted(const int *a, size_t n, int target) {
                size_t lo = 0, hi = n;
                while (lo < hi) {
                    size_t mid = lo + (hi - lo) / 2;
                    if (a[mid] < target) {
                        lo = mid;
                    } else if (a[mid] > target) {
                        hi = mid;
                    } else {
                        return (long)mid;
                    }
                }
                return -1;
            }
        """),
        why="When `a[mid] < target` it sets `lo = mid`, so once the range is two elements wide `mid` equals "
        "`lo` forever and the loop never ends. Set `lo = mid + 1`: `mid` has already been ruled out.",
    ),
    LangTask(
        "c",
        "c_stack",
        "a small fixed-capacity integer stack in C with `push`, `pop` and `peek` that report overflow and "
        "underflow instead of crashing",
        C_INC
        + _d("""
            #define CAP 4

            typedef struct {
                int items[CAP];
                size_t len;
            } Stack;

            int push(Stack *s, int v) {
                if (s->len == CAP) return -1;
                s->items[s->len++] = v;
                return 0;
            }

            int pop(Stack *s, int *out) {
                if (s->len == 0) return -1;
                *out = s->items[--s->len];
                return 0;
            }

            int peek(const Stack *s, int *out) {
                if (s->len == 0) return -1;
                *out = s->items[s->len - 1];
                return 0;
            }
        """),
        _d("""
            int main(void) {
                Stack s = {0};
                int v;
                assert(pop(&s, &v) == -1);
                for (int i = 1; i <= 4; i++) assert(push(&s, i) == 0);
                assert(push(&s, 5) == -1);
                assert(peek(&s, &v) == 0 && v == 4);
                assert(pop(&s, &v) == 0 && v == 4);
                assert(pop(&s, &v) == 0 && v == 3);
                puts("ok");
                return 0;
            }
        """),
        "`len` is both the count and the index of the next free slot: `items[len++] = v` pushes and "
        "`items[--len]` pops. Each function returns -1 when the stack is full or empty, so the caller can "
        "handle it instead of reading or writing past the array.",
        bug=C_INC
        + _d("""
            #define CAP 4

            typedef struct {
                int items[CAP];
                size_t len;
            } Stack;

            int push(Stack *s, int v) {
                if (s->len == CAP) return -1;
                s->items[s->len++] = v;
                return 0;
            }

            int pop(Stack *s, int *out) {
                if (s->len == 0) return -1;
                *out = s->items[s->len--];
                return 0;
            }

            int peek(const Stack *s, int *out) {
                if (s->len == 0) return -1;
                *out = s->items[s->len - 1];
                return 0;
            }
        """),
        why="`items[s->len--]` reads at the old `len` and only then decrements, so it reads the slot one "
        "past the top (past the end of the array when the stack is full). Pre-decrement instead: "
        "`items[--s->len]`.",
    ),
    LangTask(
        "c",
        "c_parse_int",
        "a C function `int parse_int(const char *s, long *out)` that parses a whole string as a base-10 "
        "integer with `strtol`, returning 0 on success and -1 for empty input, trailing junk or overflow",
        C_INC
        + _d("""
            #include <errno.h>

            int parse_int(const char *s, long *out) {
                char *end;
                errno = 0;
                long v = strtol(s, &end, 10);
                if (end == s || *end != '\\0' || errno == ERANGE) return -1;
                *out = v;
                return 0;
            }
        """),
        _d("""
            int main(void) {
                long v;
                assert(parse_int("42", &v) == 0 && v == 42);
                assert(parse_int("-7", &v) == 0 && v == -7);
                assert(parse_int("", &v) == -1);
                assert(parse_int("12abc", &v) == -1);
                assert(parse_int("99999999999999999999999", &v) == -1);
                puts("ok");
                return 0;
            }
        """),
        "`strtol` reports where it stopped through `end`: if it didn't move, there was no number; if it "
        "stopped before the end, there's trailing junk. Overflow sets `errno` to `ERANGE`, so `errno` is "
        "cleared first. `atoi` can report none of these.",
        bug=C_INC
        + _d("""
            int parse_int(const char *s, long *out) {
                *out = atoi(s);
                return 0;
            }
        """),
        why="`atoi` has no way to report failure: it returns 0 for an empty string and stops quietly at "
        'junk (`"12abc"` gives 12), and overflow is undefined behaviour. Use `strtol` with its end '
        "pointer and `errno` to reject those inputs.",
    ),
    # ---------------- C++ ----------------
    LangTask(
        "cpp",
        "cpp_word_freq",
        "a C++ function `std::map<std::string, int> word_counts(const std::string& text)` that counts "
        "whitespace-separated words",
        _d("""
            #include <cassert>
            #include <map>
            #include <sstream>
            #include <string>

            std::map<std::string, int> word_counts(const std::string& text) {
                std::map<std::string, int> counts;
                std::istringstream in(text);
                std::string word;
                while (in >> word) {
                    ++counts[word];
                }
                return counts;
            }
        """),
        _d("""
            int main() {
                auto c = word_counts("a b a  c a");
                assert(c["a"] == 3 && c["b"] == 1 && c["c"] == 1 && c.size() == 3);
                assert(word_counts("").empty());
                return 0;
            }
        """),
        "`in >> word` reads one whitespace-separated word at a time and skips any amount of whitespace. "
        "`counts[word]` creates a zero entry the first time a word appears, so `++` works directly. "
        "`std::map` keeps the words sorted; `std::unordered_map` is faster if order doesn't matter.",
    ),
    LangTask(
        "cpp",
        "cpp_remove_evens",
        "a C++ function `void remove_even(std::vector<int>& v)` that removes every even number in place",
        _d("""
            #include <algorithm>
            #include <cassert>
            #include <vector>

            void remove_even(std::vector<int>& v) {
                v.erase(std::remove_if(v.begin(), v.end(), [](int x) { return x % 2 == 0; }), v.end());
            }
        """),
        _d("""
            int main() {
                std::vector<int> v{1, 2, 4, 5, 6, 7};
                remove_even(v);
                assert((v == std::vector<int>{1, 5, 7}));
                std::vector<int> e;
                remove_even(e);
                assert(e.empty());
                std::vector<int> all{2, 4};
                remove_even(all);
                assert(all.empty());
                return 0;
            }
        """),
        "This is the erase-remove idiom: `remove_if` moves the kept elements to the front and returns the "
        "new logical end, and `erase` cuts off the rest. It's O(n) and never uses an iterator that has been "
        "invalidated. In C++20, `std::erase_if(v, pred)` does both steps.",
        bug=_d("""
            #include <algorithm>
            #include <cassert>
            #include <vector>

            void remove_even(std::vector<int>& v) {
                for (auto it = v.begin(); it != v.end(); ++it) {
                    if (*it % 2 == 0) v.erase(it);
                }
            }
        """),
        why="`v.erase(it)` invalidates `it`, and the loop then increments it anyway: that's undefined "
        "behaviour, and in practice it skips the element after each removed one (two evens in a row) or runs "
        "past the end. Use the value `erase` returns (`it = v.erase(it)` without the `++`), or the "
        "erase-remove idiom.",
    ),
    LangTask(
        "cpp",
        "cpp_split",
        "a C++ function `std::vector<std::string> split(const std::string& s, char sep)` that splits on a "
        "separator and keeps empty fields",
        _d("""
            #include <cassert>
            #include <string>
            #include <vector>

            std::vector<std::string> split(const std::string& s, char sep) {
                std::vector<std::string> parts;
                std::size_t start = 0;
                while (true) {
                    std::size_t pos = s.find(sep, start);
                    if (pos == std::string::npos) {
                        parts.push_back(s.substr(start));
                        return parts;
                    }
                    parts.push_back(s.substr(start, pos - start));
                    start = pos + 1;
                }
            }
        """),
        _d("""
            int main() {
                assert((split("a,b,c", ',') == std::vector<std::string>{"a", "b", "c"}));
                assert((split("a,,b,", ',') == std::vector<std::string>{"a", "", "b", ""}));
                assert((split("", ',') == std::vector<std::string>{""}));
                return 0;
            }
        """),
        "Each step finds the next separator from `start` and takes the text before it. When there's no "
        'separator left, the rest of the string is the last field, which can be empty, so `"a,"` gives '
        "two fields, the same as most CSV readers.",
    ),
    LangTask(
        "cpp",
        "cpp_raii_counter",
        "a C++ class `ScopedCounter` that increments a shared counter while it is alive and decrements it "
        "when destroyed, and can't be copied",
        _d("""
            #include <cassert>

            class ScopedCounter {
            public:
                explicit ScopedCounter(int& count) : count_(count) { ++count_; }
                ~ScopedCounter() { --count_; }
                ScopedCounter(const ScopedCounter&) = delete;
                ScopedCounter& operator=(const ScopedCounter&) = delete;

            private:
                int& count_;
            };
        """),
        _d("""
            int main() {
                int active = 0;
                {
                    ScopedCounter a(active);
                    assert(active == 1);
                    {
                        ScopedCounter b(active);
                        assert(active == 2);
                    }
                    assert(active == 1);
                }
                assert(active == 0);
                return 0;
            }
        """),
        "This is RAII: the constructor takes the resource (here, one count) and the destructor gives it "
        "back, so the count is right even when a scope exits early through `return` or an exception. "
        "Copying is deleted because a copy would decrement twice.",
    ),
    LangTask(
        "cpp",
        "cpp_top_k",
        "a C++ function `std::vector<int> top_k(std::vector<int> v, std::size_t k)` that returns the k "
        "largest values, largest first",
        _d("""
            #include <algorithm>
            #include <cassert>
            #include <functional>
            #include <vector>

            std::vector<int> top_k(std::vector<int> v, std::size_t k) {
                k = std::min(k, v.size());
                std::partial_sort(v.begin(), v.begin() + k, v.end(), std::greater<int>());
                v.resize(k);
                return v;
            }
        """),
        _d("""
            int main() {
                assert((top_k({5, 1, 9, 3, 7}, 3) == std::vector<int>{9, 7, 5}));
                assert((top_k({2, 1}, 5) == std::vector<int>{2, 1}));
                assert(top_k({}, 2).empty());
                return 0;
            }
        """),
        "`std::partial_sort` sorts only the first k positions (O(n log k)), which is cheaper than sorting "
        "everything when k is small. Clamping k to the size keeps `begin() + k` inside the vector. Taking "
        "`v` by value lets the function sort its own copy.",
    ),
    # ---------------- Rust ----------------
    LangTask(
        "rust",
        "rust_word_count",
        "a Rust function `fn word_counts(text: &str) -> HashMap<String, usize>` that counts words case-insensitively",
        _d("""
            use std::collections::HashMap;

            fn word_counts(text: &str) -> HashMap<String, usize> {
                let mut counts = HashMap::new();
                for word in text.split_whitespace() {
                    *counts.entry(word.to_lowercase()).or_insert(0) += 1;
                }
                counts
            }
        """),
        _d("""
            fn main() {
                let c = word_counts("The cat the DOG the");
                assert_eq!(c["the"], 3);
                assert_eq!(c["dog"], 1);
                assert_eq!(c.len(), 3);
                assert!(word_counts("").is_empty());
            }
        """),
        "`split_whitespace` handles any run of spaces, tabs or newlines. The entry API looks the key up "
        "once: `or_insert(0)` gives a mutable reference to the count, new or existing, and `+= 1` updates it "
        "in place.",
    ),
    LangTask(
        "rust",
        "rust_longest",
        "a Rust function `fn longest<'a>(a: &'a str, b: &'a str) -> &'a str` that returns the longer of two "
        "string slices (the first on a tie)",
        _d("""
            fn longest<'a>(a: &'a str, b: &'a str) -> &'a str {
                if b.len() > a.len() { b } else { a }
            }
        """),
        _d("""
            fn main() {
                assert_eq!(longest("apple", "fig"), "apple");
                assert_eq!(longest("ab", "xyz"), "xyz");
                assert_eq!(longest("ab", "cd"), "ab");
            }
        """),
        "The lifetime `'a` tells the compiler the result borrows from one of the inputs and lives no "
        "longer than either, so callers can't keep it after the strings are gone. Note `len()` counts bytes, "
        "not characters; use `chars().count()` if that matters.",
        bug=_d("""
            fn longest(a: &str, b: &str) -> &str {
                if b.len() > a.len() { b } else { a }
            }
        """),
        why="With two reference parameters the compiler can't tell which one the returned reference "
        "borrows from, so it asks for a lifetime. Name one lifetime for both inputs and the output: "
        "`fn longest<'a>(a: &'a str, b: &'a str) -> &'a str`.",
    ),
    LangTask(
        "rust",
        "rust_parse_pairs",
        "a Rust function `fn parse_pairs(s: &str) -> Result<Vec<(String, i64)>, String>` that parses "
        "`key=value` pairs separated by commas, returning an error message for a bad pair",
        _d("""
            fn parse_pairs(s: &str) -> Result<Vec<(String, i64)>, String> {
                let mut out = Vec::new();
                for part in s.split(',').map(str::trim).filter(|p| !p.is_empty()) {
                    let (key, value) = part
                        .split_once('=')
                        .ok_or_else(|| format!("missing '=' in {part:?}"))?;
                    let n: i64 = value
                        .trim()
                        .parse()
                        .map_err(|e| format!("bad number in {part:?}: {e}"))?;
                    out.push((key.trim().to_string(), n));
                }
                Ok(out)
            }
        """),
        _d("""
            fn main() {
                assert_eq!(
                    parse_pairs("a=1, b = -2").unwrap(),
                    vec![("a".to_string(), 1), ("b".to_string(), -2)]
                );
                assert!(parse_pairs("a").unwrap_err().contains("missing '='"));
                assert!(parse_pairs("a=x").unwrap_err().contains("bad number"));
                assert!(parse_pairs("").unwrap().is_empty());
            }
        """),
        "`split_once('=')` gives the key and value or `None`; `ok_or_else` turns `None` into an error and "
        "`?` returns it early. `map_err` does the same for the number parse, so every failure comes back as "
        "a readable `Err(String)` instead of a panic.",
        bug=_d("""
            fn parse_pairs(s: &str) -> Result<Vec<(String, i64)>, String> {
                let mut out = Vec::new();
                for part in s.split(',').map(str::trim).filter(|p| !p.is_empty()) {
                    let (key, value) = part.split_once('=').unwrap();
                    let n: i64 = value.trim().parse().unwrap();
                    out.push((key.trim().to_string(), n));
                }
                Ok(out)
            }
        """),
        why="The two `unwrap()` calls panic on bad input instead of returning the `Err` the signature "
        "promises, so a pair without `=` crashes the program. Convert each failure into an error and return "
        "it with `?`: `.ok_or_else(|| ...)?` for the split and `.map_err(|e| ...)?` for the parse.",
    ),
    LangTask(
        "rust",
        "rust_dedup",
        "a Rust function `fn dedup_keep_order(items: &[i32]) -> Vec<i32>` that removes duplicates, keeping "
        "the first occurrence of each value in order",
        _d("""
            use std::collections::HashSet;

            fn dedup_keep_order(items: &[i32]) -> Vec<i32> {
                let mut seen = HashSet::new();
                items.iter().copied().filter(|x| seen.insert(*x)).collect()
            }
        """),
        _d("""
            fn main() {
                assert_eq!(dedup_keep_order(&[3, 1, 3, 2, 1]), vec![3, 1, 2]);
                assert_eq!(dedup_keep_order(&[]), Vec::<i32>::new());
                assert_eq!(dedup_keep_order(&[5, 5, 5]), vec![5]);
            }
        """),
        "`HashSet::insert` returns `true` only when the value wasn't there yet, so it works directly as the "
        "filter. `Vec::dedup` alone only removes duplicates that are next to each other.",
        bug=_d("""
            fn dedup_keep_order(items: &[i32]) -> Vec<i32> {
                let mut v = items.to_vec();
                v.dedup();
                v
            }
        """),
        why="`Vec::dedup` only removes consecutive repeats, so `[3, 1, 3]` stays as it is. Track the values "
        "already seen in a `HashSet` and keep each item only the first time.",
    ),
    LangTask(
        "rust",
        "rust_borrow",
        "a Rust function `fn push_squares(v: &mut Vec<i64>)` that appends the square of every element "
        "currently in the vector",
        _d("""
            fn push_squares(v: &mut Vec<i64>) {
                let squares: Vec<i64> = v.iter().map(|x| x * x).collect();
                v.extend(squares);
            }
        """),
        _d("""
            fn main() {
                let mut v = vec![1, 2, 3];
                push_squares(&mut v);
                assert_eq!(v, vec![1, 2, 3, 1, 4, 9]);
                let mut e: Vec<i64> = vec![];
                push_squares(&mut e);
                assert!(e.is_empty());
            }
        """),
        "The squares are collected into a separate vector first, which ends the shared borrow of `v`; "
        "only then is `v` borrowed mutably to extend it. Pushing while iterating would also loop forever, "
        "since each push adds a new element to iterate over.",
        bug=_d("""
            fn push_squares(v: &mut Vec<i64>) {
                for x in v.iter() {
                    v.push(x * x);
                }
            }
        """),
        why="The loop borrows `v` immutably for the iteration, and `v.push` needs a mutable borrow at the "
        "same time, which Rust forbids (pushing can reallocate the vector under the iterator). Collect the "
        "squares first, then `extend` `v` with them.",
    ),
    LangTask(
        "rust",
        "rust_option_avg",
        "a Rust function `fn average(xs: &[f64]) -> Option<f64>` that returns the mean, or `None` for an empty slice",
        _d("""
            fn average(xs: &[f64]) -> Option<f64> {
                if xs.is_empty() {
                    None
                } else {
                    Some(xs.iter().sum::<f64>() / xs.len() as f64)
                }
            }
        """),
        _d("""
            fn main() {
                assert_eq!(average(&[1.0, 2.0, 3.0]), Some(2.0));
                assert_eq!(average(&[]), None);
                assert_eq!(average(&[-4.0]), Some(-4.0));
            }
        """),
        'Returning `Option` makes "no average" part of the type, so callers have to handle it. '
        "`sum::<f64>()` needs the type spelled out, and `len()` is a `usize` that has to be cast to `f64` "
        "before dividing.",
        bug=_d("""
            fn average(xs: &[f64]) -> Option<f64> {
                Some(xs.iter().sum::<f64>() / xs.len())
            }
        """),
        why="Rust doesn't convert number types implicitly: `sum::<f64>()` is an `f64` and `xs.len()` is a "
        "`usize`, so they can't be divided. Cast with `xs.len() as f64`, and return `None` for an empty "
        "slice, which this version doesn't handle (it would give NaN).",
    ),
    # ---------------- Bash ----------------
    LangTask(
        "bash",
        "bash_backup_name",
        "a Bash function `backup_name FILE` that prints the file name with today's date before the "
        "extension (`report.txt` -> `report-2026-11-25.txt`), taking the date from `$TODAY` if it is set",
        _d("""
            backup_name() {
                local file="$1"
                local today="${TODAY:-$(date +%F)}"
                local base="${file%.*}"
                local ext="${file##*.}"
                if [[ "$base" == "$file" || -z "$base" ]]; then
                    printf '%s-%s\\n' "$file" "$today"
                else
                    printf '%s-%s.%s\\n' "$base" "$today" "$ext"
                fi
            }
        """),
        _d("""
            fail() { echo "FAIL: $*" >&2; exit 1; }
            export TODAY=2026-11-25
            [[ "$(backup_name report.txt)" == "report-2026-11-25.txt" ]] || fail "report.txt"
            [[ "$(backup_name archive.tar.gz)" == "archive.tar-2026-11-25.gz" ]] || fail "tar.gz"
            [[ "$(backup_name Makefile)" == "Makefile-2026-11-25" ]] || fail "no extension"
            [[ "$(backup_name 'my notes.md')" == "my notes-2026-11-25.md" ]] || fail "spaces"
            [[ "$(backup_name .bashrc)" == ".bashrc-2026-11-25" ]] || fail "dotfile"
            echo ok
        """),
        "`${file%.*}` strips the shortest `.something` from the end and `${file##*.}` keeps only what comes "
        "after the last dot. If stripping changed nothing, or left nothing (a dotfile like `.bashrc`), there "
        "is no extension and the date goes at the end. `${TODAY:-...}` falls back to `date +%F`, which makes "
        "the function easy to test. Quoting every expansion keeps names with spaces intact.",
    ),
    LangTask(
        "bash",
        "bash_count_ext",
        "a Bash function `count_by_ext DIR` that prints how many files of each extension are under a "
        "directory, as `count ext` lines, most common first",
        _d("""
            count_by_ext() {
                find "$1" -type f -name '*.*' -print0 |
                    while IFS= read -r -d '' path; do
                        printf '%s\\n' "${path##*.}"
                    done |
                    sort | uniq -c | sort -k1,1nr -k2,2 | awk '{print $1, $2}'
            }
        """),
        _d("""
            fail() { echo "FAIL: $*" >&2; exit 1; }
            dir=files
            mkdir -p "$dir/sub dir"
            touch "$dir/a.py" "$dir/b.py" "$dir/sub dir/c.py" "$dir/notes.md" "$dir/README"
            got=$(count_by_ext "$dir")
            [[ "$got" == $'3 py\\n1 md' ]] || fail "got: $got"
            echo ok
        """),
        "`find -print0` with `read -d ''` handles any file name, including ones with spaces or newlines. "
        "`${path##*.}` keeps the extension, `sort | uniq -c` counts, and the last sort orders by count "
        "(descending, numeric) and then by name. Files without a dot are skipped by `-name '*.*'`.",
        bug=_d("""
            count_by_ext() {
                for path in $(find $1 -type f -name '*.*'); do
                    printf '%s\\n' "${path##*.}"
                done | sort | uniq -c | sort -k1,1nr -k2,2 | awk '{print $1, $2}'
            }
        """),
        why="`for path in $(find ...)` splits find's output on whitespace, so `sub dir/c.py` becomes two "
        "words, `sub` and `dir/c.py`; `sub` has no dot and gets counted as an extension of its own. Read "
        "find's output with `-print0` and `while IFS= read -r -d '' path`, and quote `\"$1\"`.",
    ),
    LangTask(
        "bash",
        "bash_retry",
        "a Bash function `retry N CMD...` that runs a command up to N times until it succeeds, returning "
        "the last exit code",
        _d("""
            retry() {
                local attempts="$1"
                shift
                local i status=0
                for ((i = 1; i <= attempts; i++)); do
                    "$@" && return 0
                    status=$?
                    echo "attempt $i/$attempts failed (exit $status)" >&2
                done
                return "$status"
            }
        """),
        _d("""
            fail() { echo "FAIL: $*" >&2; exit 1; }
            n=0
            flaky() { n=$((n + 1)); [[ $n -ge 3 ]]; }
            retry 5 flaky 2>/dev/null || fail "should succeed on the third try"
            [[ $n -eq 3 ]] || fail "ran $n times"
            retry 2 false 2>/dev/null && fail "false should fail"
            retry 2 sh -c 'exit 7' 2>/dev/null
            [[ $? -eq 7 ]] || fail "exit code"
            echo ok
        """),
        '`"$@"` runs the remaining arguments as the command with their quoting kept, so arguments with '
        "spaces survive. The loop returns 0 on the first success; otherwise it remembers the exit code, "
        "logs to stderr (so stdout stays clean) and returns the last code after the final attempt.",
        bug=_d("""
            retry() {
                local attempts="$1"
                shift
                local i status=0
                for ((i = 1; i <= attempts; i++)); do
                    "$@" && return 0
                    echo "attempt $i/$attempts failed (exit $?)" >&2
                    status=$?
                done
                return "$status"
            }
        """),
        why="`$?` is the exit code of the most recent command. By the time `status=$?` runs, the most recent "
        "command is the `echo`, which succeeded, so `status` is always 0 and the function reports success "
        "after every attempt failed. Save `$?` right after the command, before anything else runs.",
    ),
    LangTask(
        "bash",
        "bash_csv_sum",
        "a Bash one-function script `sum_column FILE COL` that sums a numeric column of a CSV file with a "
        "header row, using awk",
        _d("""
            sum_column() {
                awk -F',' -v col="$2" 'NR > 1 && $col != "" { total += $col } END { print total + 0 }' "$1"
            }
        """),
        _d("""
            fail() { echo "FAIL: $*" >&2; exit 1; }
            f=$(mktemp)
            trap 'rm -f "$f"' EXIT
            printf 'name,qty,price\\napple,3,1.5\\npear,,2\\nfig,4,0.25\\n' > "$f"
            [[ "$(sum_column "$f" 2)" == "7" ]] || fail "qty"
            [[ "$(sum_column "$f" 3)" == "3.75" ]] || fail "price"
            printf 'only,header\\n' > "$f"
            [[ "$(sum_column "$f" 1)" == "0" ]] || fail "empty"
            printf 'region,2024\\nnorth,10\\nsouth,5\\n' > "$f"
            [[ "$(sum_column "$f" 2)" == "15" ]] || fail "numeric header: got $(sum_column "$f" 2)"
            echo ok
        """),
        "`-F','` splits on commas and `-v col=\"$2\"` passes the column number into awk safely. `NR > 1` "
        "skips the header and empty cells are ignored. `total + 0` prints 0 instead of an empty line when "
        "there are no rows. This simple split doesn't handle quoted fields that contain commas.",
        bug=_d("""
            sum_column() {
                awk -F',' -v col="$2" '{ total += $col } END { print total + 0 }' "$1"
            }
        """),
        why="Without `NR > 1` the header row is summed too. A text header counts as 0, so it often looks "
        "right, but a numeric header such as `2024` gets added to the total. Skip the first line with "
        "`NR > 1` (and ignore empty cells).",
    ),
    # ---------------- TypeScript ----------------
    LangTask(
        "typescript",
        "ts_group_by",
        "a TypeScript function `groupBy<T, K extends PropertyKey>(items: T[], key: (item: T) => K): Record<K, T[]>`",
        _d("""
            import assert from "node:assert/strict";

            function groupBy<T, K extends PropertyKey>(items: T[], key: (item: T) => K): Record<K, T[]> {
              const out = {} as Record<K, T[]>;
              for (const item of items) {
                (out[key(item)] ??= []).push(item);
              }
              return out;
            }
        """),
        _d("""
            const byLetter = groupBy(["apple", "avocado", "fig"], (s) => s[0]);
            assert.deepEqual(byLetter, { a: ["apple", "avocado"], f: ["fig"] });
            assert.deepEqual(groupBy([] as number[], (n) => n % 2), {});
            console.log("ok");
        """),
        "The generics keep the types: the result's keys have the type the key function returns and the "
        "values are arrays of the input type. `??=` creates each group's array the first time its key "
        "appears.",
    ),
    LangTask(
        "typescript",
        "ts_retry_async",
        "a TypeScript function `retryAsync<T>(fn: () => Promise<T>, attempts: number): Promise<T>` that "
        "retries a failing async call and rethrows the last error",
        _d("""
            import assert from "node:assert/strict";

            async function retryAsync<T>(fn: () => Promise<T>, attempts: number): Promise<T> {
              let lastError: unknown;
              for (let i = 0; i < attempts; i++) {
                try {
                  return await fn();
                } catch (err) {
                  lastError = err;
                }
              }
              throw lastError;
            }
        """),
        _d("""
            let calls = 0;
            const flaky = async () => {
              calls++;
              if (calls < 3) throw new Error(`fail ${calls}`);
              return "done";
            };
            assert.equal(await retryAsync(flaky, 5), "done");
            assert.equal(calls, 3);
            await assert.rejects(retryAsync(async () => { throw new Error("always"); }, 2), /always/);
            console.log("ok");
        """),
        "`return await fn()` matters: the `await` makes a rejected promise throw inside the `try`, so the "
        "`catch` sees it. Without `await`, the promise is returned as is and its rejection skips the retry "
        "loop entirely. The last error is kept and rethrown when every attempt fails.",
        bug=_d("""
            import assert from "node:assert/strict";

            async function retryAsync<T>(fn: () => Promise<T>, attempts: number): Promise<T> {
              let lastError: unknown;
              for (let i = 0; i < attempts; i++) {
                try {
                  return fn();
                } catch (err) {
                  lastError = err;
                }
              }
              throw lastError;
            }
        """),
        why="`return fn()` hands back the promise without awaiting it, so when it rejects, the rejection "
        "happens outside the `try` and the `catch` never runs: the first failure goes straight to the caller "
        "and there are no retries. Write `return await fn();`.",
    ),
    LangTask(
        "typescript",
        "ts_parse_duration",
        "a TypeScript function `parseDuration(text: string): number` that turns strings like `1h30m`, "
        "`45s` or `2m 5s` into seconds and throws on anything else",
        _d("""
            import assert from "node:assert/strict";

            const UNIT_SECONDS: Record<string, number> = { h: 3600, m: 60, s: 1 };

            function parseDuration(text: string): number {
              const compact = text.replace(/\\s+/g, "");
              if (!/^(\\d+[hms])+$/.test(compact)) throw new Error(`not a duration: ${text}`);
              let total = 0;
              for (const [, n, unit] of compact.matchAll(/(\\d+)([hms])/g)) {
                total += Number(n) * UNIT_SECONDS[unit];
              }
              return total;
            }
        """),
        _d("""
            assert.equal(parseDuration("1h30m"), 5400);
            assert.equal(parseDuration("45s"), 45);
            assert.equal(parseDuration("2m 5s"), 125);
            assert.throws(() => parseDuration("10 minutes"));
            assert.throws(() => parseDuration(""));
            console.log("ok");
        """),
        "The whole-string check `^(\\d+[hms])+$` rejects anything that isn't a sequence of number-unit "
        "pairs, so typos fail loudly. `matchAll` then walks the pairs, and a lookup table converts each unit "
        "to seconds.",
        bug=_d("""
            import assert from "node:assert/strict";

            const UNIT_SECONDS: Record<string, number> = { h: 3600, m: 60, s: 1 };

            function parseDuration(text: string): number {
              let total = 0;
              for (const [, n, unit] of text.matchAll(/(\\d+)([hms])/g)) {
                total += Number(n) * UNIT_SECONDS[unit];
              }
              return total;
            }
        """),
        why="Without a check on the whole string, `matchAll` just skips text it doesn't understand: "
        '`"10 minutes"` contains no digit directly followed by a unit, so it returns 0 instead of an error. '
        "Validate the whole input first (`/^(\\d+[hms])+$/` after removing spaces) and throw if it doesn't "
        "match.",
    ),
    LangTask(
        "typescript",
        "ts_lru",
        "a TypeScript class `LruCache<K, V>` with `get` and `set` that evicts the least recently used entry "
        "beyond a capacity",
        _d("""
            import assert from "node:assert/strict";

            class LruCache<K, V> {
              private map = new Map<K, V>();
              private capacity: number;

              constructor(capacity: number) {
                this.capacity = capacity;
              }

              get(key: K): V | undefined {
                if (!this.map.has(key)) return undefined;
                const value = this.map.get(key) as V;
                this.map.delete(key);
                this.map.set(key, value);
                return value;
              }

              set(key: K, value: V): void {
                this.map.delete(key);
                this.map.set(key, value);
                if (this.map.size > this.capacity) {
                  this.map.delete(this.map.keys().next().value as K);
                }
              }
            }
        """),
        _d("""
            const c = new LruCache<string, number>(2);
            c.set("a", 1);
            c.set("b", 2);
            assert.equal(c.get("a"), 1);
            c.set("c", 3);
            assert.equal(c.get("b"), undefined);
            assert.equal(c.get("a"), 1);
            assert.equal(c.get("c"), 3);
            console.log("ok");
        """),
        "A `Map` remembers insertion order, so deleting and re-inserting a key on every use moves it to the "
        "end; the first key is then always the least recently used, and evicting it is O(1).",
        bug=_d("""
            import assert from "node:assert/strict";

            class LruCache<K, V> {
              private map = new Map<K, V>();
              private capacity: number;

              constructor(capacity: number) {
                this.capacity = capacity;
              }

              get(key: K): V | undefined {
                return this.map.get(key);
              }

              set(key: K, value: V): void {
                this.map.delete(key);
                this.map.set(key, value);
                if (this.map.size > this.capacity) {
                  this.map.delete(this.map.keys().next().value as K);
                }
              }
            }
        """),
        why="`get` reads the value but doesn't move the key to the end of the `Map`, so reading an entry "
        "doesn't count as using it: the cache evicts by insertion order (FIFO), not by last use. In `get`, "
        "delete the key and set it again before returning the value.",
    ),
]


# --------------------------------------------------------------------------
# verification
# --------------------------------------------------------------------------


@dataclass(frozen=True)
class LangResult:
    ok: bool
    bug_output: str | None  # None: no bug, or the bug didn't fail


def _check_one(t: LangTask) -> LangResult:
    ok, _ = run_lang(t.lang, t.code + "\n" + t.check)
    if not ok or t.bug is None:
        return LangResult(ok, None)
    bug_ok, out = run_lang(t.lang, t.bug + "\n" + t.check)
    return LangResult(ok, None if bug_ok or not out else out)


@cache
def verify_lang_tasks() -> dict[str, LangResult]:
    """Build and run every task whose toolchain is installed (in parallel)."""
    tasks = [t for t in LANG_TASKS if available(t.lang)]
    with ThreadPoolExecutor(max_workers=min(8, os.cpu_count() or 2)) as pool:
        results = list(pool.map(_check_one, tasks))
    return {t.name: r for t, r in zip(tasks, results, strict=True)}


# --------------------------------------------------------------------------
# rows
# --------------------------------------------------------------------------


def _fence(t: LangTask, code: str) -> str:
    return f"```{LANGS[t.lang][0]}\n{code.rstrip()}\n```"


_WRITE = ["Write {a}.", "Can you write {a}?", "I need {a}.", "Implement {a}, please.", "Show me {a}."]
_FIX = [
    "This {L} code doesn't work. Here's what I get:\n\n```\n{out}\n```\n\n{code}",
    "{code}\n\nRunning it gives me this:\n\n```\n{out}\n```\n\nWhat's wrong?",
    "Can you find the bug? It should be {a}.\n\n{code}\n\nOutput:\n\n```\n{out}\n```",
]
_EXPLAIN = ["What does this {L} code do?\n\n{code}", "Can you explain this?\n\n{code}", "{code}\n\nHow does this work?"]


def write_row(t: LangTask, r: random.Random) -> Conversation:
    ask = r.choice(_WRITE).format(a=t.ask)
    reply = f"{_fence(t, t.code)}\n\n**How it works:** {t.explain}"
    if r.random() < 0.5:
        reply += f"\n\nA quick check:\n\n{_fence(t, t.check)}"
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": reply}]


def fix_row(t: LangTask, out: str, r: random.Random) -> Conversation:
    assert t.bug is not None
    ask = r.choice(_FIX).format(L=LANGS[t.lang][2], out=out, code=_fence(t, t.bug), a=t.ask)
    reply = f"{t.why}\n\nFixed version:\n\n{_fence(t, t.code)}"
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": reply}]


def explain_row(t: LangTask, r: random.Random) -> Conversation:
    ask = r.choice(_EXPLAIN).format(L=LANGS[t.lang][2], code=_fence(t, t.code))
    what = re.sub(r"^an? ", "", t.ask)
    reply = f"It's {('an ' if what[0].lower() in 'aeiou' else 'a ')}{what}.\n\n{t.explain}"
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": reply}]
