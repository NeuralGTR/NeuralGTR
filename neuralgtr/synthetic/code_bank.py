"""More Python tasks for the coding rows (v8 plan A1), on top of ``coding.PY_TASKS``.

Two kinds, both run and checked like the rest of the bank (``coding.verify_py_tasks``):

- ``record_tasks()``: the everyday data work real code is full of (totals, averages, counts,
  top-k and filters over a list of records), across several domains. Each expected value in
  the tests is computed a second way here, not by running the solution, so the tests check it.
- ``HAND_TASKS``: hand-written functions (strings, lists, dicts, dates, parsing, algorithms).

Their bugs come from ``coding.mutation_bugs``: one-token mistakes of the solution that the
task's own tests catch, so every "fix" row shows a real symptom. Names and wording stay apart
from the ``code`` eval (``skill_evals.py``).
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from neuralgtr.synthetic.coding import PyTask, _d

# --------------------------------------------------------------------------
# record families
# --------------------------------------------------------------------------


@dataclass(frozen=True)
class Domain:
    plural: str  # "orders"
    item: str  # "order"
    key: str  # the field records are grouped by
    num: str  # the numeric field
    label: str  # the field that names a record
    rows: tuple[dict, ...]  # test data


DOMAINS = (
    Domain(
        "orders",
        "order",
        "customer",
        "amount",
        "id",
        (
            {"id": "A1", "customer": "Ana", "amount": 30},
            {"id": "A2", "customer": "Bo", "amount": 45},
            {"id": "A3", "customer": "Ana", "amount": 15},
            {"id": "A4", "customer": "Chen", "amount": 45},
            {"id": "A5", "customer": "Bo", "amount": 5},
        ),
    ),
    Domain(
        "students",
        "student",
        "grade",
        "score",
        "name",
        (
            {"name": "Mia", "grade": "7", "score": 88},
            {"name": "Leo", "grade": "8", "score": 92},
            {"name": "Ivy", "grade": "7", "score": 75},
            {"name": "Sam", "grade": "8", "score": 92},
            {"name": "Zoe", "grade": "9", "score": 60},
        ),
    ),
    Domain(
        "employees",
        "employee",
        "team",
        "salary",
        "name",
        (
            {"name": "Rosa", "team": "ops", "salary": 52000},
            {"name": "Ken", "team": "eng", "salary": 81000},
            {"name": "Ada", "team": "eng", "salary": 95000},
            {"name": "Tom", "team": "ops", "salary": 47000},
            {"name": "Uma", "team": "sales", "salary": 81000},
        ),
    ),
    Domain(
        "products",
        "product",
        "category",
        "stock",
        "sku",
        (
            {"sku": "P-10", "category": "tools", "stock": 4},
            {"sku": "P-11", "category": "garden", "stock": 0},
            {"sku": "P-12", "category": "tools", "stock": 12},
            {"sku": "P-13", "category": "paint", "stock": 7},
            {"sku": "P-14", "category": "garden", "stock": 12},
        ),
    ),
    Domain(
        "trips",
        "trip",
        "driver",
        "km",
        "ref",
        (
            {"ref": "T-1", "driver": "Omar", "km": 120},
            {"ref": "T-2", "driver": "Lin", "km": 35},
            {"ref": "T-3", "driver": "Omar", "km": 80},
            {"ref": "T-4", "driver": "Kai", "km": 200},
            {"ref": "T-5", "driver": "Lin", "km": 35},
        ),
    ),
    Domain(
        "books",
        "book",
        "author",
        "pages",
        "title",
        (
            {"title": "Dunes", "author": "Hale", "pages": 410},
            {"title": "Embers", "author": "Ito", "pages": 280},
            {"title": "Fjords", "author": "Hale", "pages": 150},
            {"title": "Glass", "author": "Moss", "pages": 410},
            {"title": "Harbor", "author": "Ito", "pages": 95},
        ),
    ),
)


def _sums(d: Domain, rows) -> dict:
    out: dict = {}
    for r in rows:
        out[r[d.key]] = out.get(r[d.key], 0) + r[d.num]
    return out


# Each op: (name, sig, desc, code, expected(d, rows, *args) -> value, args for the tests, explain).
# Names, fields and wording come from the domain, so every task's code is its own.
Op = tuple[str, str, str, str, Callable, tuple, str]


def _ops(d: Domain) -> list[Op]:
    P, It, K, N, L = d.plural, d.item, d.key, d.num, d.label
    mid = sorted(r[N] for r in d.rows)[2]
    return [
        (
            f"total_{N}_by_{K}",
            f"total_{N}_by_{K}({P}: list[dict]) -> dict",
            f"takes a list of {It} dicts and returns a dict mapping each {K} to the sum of its `{N}` values",
            _d(f'''
                def total_{N}_by_{K}({P}: list[dict]) -> dict:
                    """Sum `{N}` per `{K}`."""
                    totals = {{}}
                    for {It} in {P}:
                        totals[{It}["{K}"]] = totals.get({It}["{K}"], 0) + {It}["{N}"]
                    return totals
            '''),
            lambda rows: _sums(d, rows),
            (),
            f"`dict.get(key, 0)` starts each {K} at zero the first time it appears, so there's no separate "
            f"check for new keys. One pass, O(n). `collections.defaultdict(int)` would do the same.",
        ),
        (
            f"average_{N}_by_{K}",
            f"average_{N}_by_{K}({P}: list[dict]) -> dict",
            f"returns a dict mapping each {K} to the average `{N}` of its {P}, rounded to 2 decimals",
            _d(f'''
                def average_{N}_by_{K}({P}: list[dict]) -> dict:
                    """Average `{N}` per `{K}`, rounded to 2 decimals."""
                    sums, counts = {{}}, {{}}
                    for {It} in {P}:
                        k = {It}["{K}"]
                        sums[k] = sums.get(k, 0) + {It}["{N}"]
                        counts[k] = counts.get(k, 0) + 1
                    return {{k: round(sums[k] / counts[k], 2) for k in sums}}
            '''),
            lambda rows: {
                k: round(sum(r[N] for r in rows if r[K] == k) / sum(1 for r in rows if r[K] == k), 2)
                for k in dict.fromkeys(r[K] for r in rows)
            },
            (),
            f"It keeps a running sum and a count per {K} in one pass, then divides at the end. Every {K} in "
            "the result has at least one record, so there's no division by zero.",
        ),
        (
            f"{P}_with_{N}_at_least",
            f"{P}_with_{N}_at_least({P}: list[dict], minimum) -> list",
            f"returns the `{L}` of every {It} whose `{N}` is at least `minimum`, in the original order",
            _d(f'''
                def {P}_with_{N}_at_least({P}: list[dict], minimum) -> list:
                    """The `{L}` of each {It} with `{N}` >= minimum, in input order."""
                    return [{It}["{L}"] for {It} in {P} if {It}["{N}"] >= minimum]
            '''),
            lambda rows, m: [r[L] for r in rows if r[N] >= m],
            (mid,),
            f"A list comprehension filters and picks the field in one step, keeping the input order. "
            f"`>=` includes {P} exactly at the minimum.",
        ),
        (
            f"top_{P}_by_{N}",
            f"top_{P}_by_{N}({P}: list[dict], k: int) -> list",
            f"returns the `{L}` of the `k` {P} with the highest `{N}`, highest first, ties broken by `{L}` "
            "in alphabetical order",
            _d(f'''
                def top_{P}_by_{N}({P}: list[dict], k: int) -> list:
                    """`{L}` of the k {P} with the highest `{N}`; ties by `{L}`."""
                    ranked = sorted({P}, key=lambda {It}: (-{It}["{N}"], {It}["{L}"]))
                    return [{It}["{L}"] for {It} in ranked[:k]]
            '''),
            lambda rows, k: [r[L] for r in sorted(rows, key=lambda r: (r[N] * -1, r[L]))][:k],
            (3,),
            f"Sorting by the tuple `(-{N}, {L})` puts the largest `{N}` first and breaks ties alphabetically "
            "in a single sort. Slicing `[:k]` is safe when k is larger than the list. O(n log n).",
        ),
        (
            f"count_{P}_per_{K}",
            f"count_{P}_per_{K}({P}: list[dict]) -> dict",
            f"returns a dict mapping each {K} to how many {P} it has",
            _d(f'''
                def count_{P}_per_{K}({P}: list[dict]) -> dict:
                    """How many {P} each `{K}` has."""
                    counts = {{}}
                    for {It} in {P}:
                        counts[{It}["{K}"]] = counts.get({It}["{K}"], 0) + 1
                    return counts
            '''),
            lambda rows: {k: sum(1 for r in rows if r[K] == k) for k in dict.fromkeys(r[K] for r in rows)},
            (),
            f"Each {It} adds one to its {K}'s count; `get(..., 0)` handles the first one. "
            "`collections.Counter(o['" + K + "'] for o in " + P + ")` is the one-line equivalent.",
        ),
        (
            f"largest_{It}",
            f"largest_{It}({P}: list[dict])",
            f"returns the `{L}` of the {It} with the largest `{N}` (the first one on a tie), or None for an empty list",
            _d(f'''
                def largest_{It}({P}: list[dict]):
                    """`{L}` of the {It} with the largest `{N}`; the first on a tie; None if empty."""
                    best = None
                    for {It} in {P}:
                        if best is None or {It}["{N}"] > best["{N}"]:
                            best = {It}
                    return best["{L}"] if best is not None else None
            '''),
            lambda rows: sorted(rows, key=lambda r: -r[N])[0][L] if rows else None,
            (),
            "It walks the list once, keeping the best record so far. The strict `>` keeps the first one on a "
            f"tie, and starting from `None` handles the empty list. `max({P}, key=...)` also keeps the first.",
        ),
        (
            f"{K}_with_most_{N}",
            f"{K}_with_most_{N}({P}: list[dict])",
            f"returns the {K} whose {P} add up to the most `{N}` (alphabetically first on a tie), or None "
            "for an empty list",
            _d(f'''
                def {K}_with_most_{N}({P}: list[dict]):
                    """The `{K}` with the largest total `{N}`; alphabetical on ties; None if empty."""
                    totals = {{}}
                    for {It} in {P}:
                        totals[{It}["{K}"]] = totals.get({It}["{K}"], 0) + {It}["{N}"]
                    if not totals:
                        return None
                    return min(totals, key=lambda k: (-totals[k], k))
            '''),
            lambda rows: sorted(_sums(d, rows).items(), key=lambda kv: (kv[1] * -1, kv[0]))[0][0] if rows else None,
            (),
            f"First it totals `{N}` per {K}, then picks the winner with `min` over `(-total, name)`: the largest "
            "total, and on a tie the alphabetically first name. The empty case returns `None` before `min` "
            "would fail.",
        ),
    ]


def _call(name: str, rows, args: tuple) -> str:
    return f"{name}({list(rows)!r}" + "".join(f", {a!r}" for a in args) + ")"


def record_tasks() -> list[PyTask]:
    tasks: list[PyTask] = []
    for d in DOMAINS:
        for name, sig, desc, code, expected, args, explain in _ops(d):
            rows = list(d.rows)
            subsets = [rows, rows[:3], rows[1:2]]
            tests = [f"assert {_call(name, s, args)} == {expected(s, *args)!r}" for s in subsets]
            tests.append(f"assert {_call(name, [], args)} == {expected([], *args)!r}")
            tasks.append(PyTask(name, sig, desc, code, tuple(tests), explain, tags=("records",)))
    return tasks


# --------------------------------------------------------------------------
# hand-written tasks
# --------------------------------------------------------------------------


def _t(name: str, sig: str, desc: str, code: str, tests: tuple[str, ...], explain: str) -> PyTask:
    return PyTask(name, sig, desc, _d(code), tests, explain)


HAND_TASKS: list[PyTask] = [
    _t(
        "acronym",
        "acronym(phrase: str) -> str",
        "returns the upper-case first letters of each word, treating hyphens as word breaks",
        '''
        def acronym(phrase: str) -> str:
            """'portable network-graphics' -> 'PNG'."""
            words = phrase.replace("-", " ").split()
            return "".join(word[0].upper() for word in words)
        ''',
        (
            "assert acronym('portable network graphics') == 'PNG'",
            "assert acronym('read-only memory') == 'ROM'",
            "assert acronym('') == ''",
            "assert acronym('  as soon  as possible ') == 'ASAP'",
        ),
        "Replacing hyphens with spaces makes them word breaks, and `split()` with no argument also drops "
        "extra spaces, so no empty words reach `word[0]`.",
    ),
    _t(
        "camel_to_snake",
        "camel_to_snake(name: str) -> str",
        "converts a camelCase or PascalCase identifier to snake_case",
        '''
        import re


        def camel_to_snake(name: str) -> str:
            """'parseHTTPResponse' -> 'parse_http_response'."""
            name = re.sub(r"([A-Z]+)([A-Z][a-z])", r"\\1_\\2", name)
            name = re.sub(r"([a-z0-9])([A-Z])", r"\\1_\\2", name)
            return name.lower()
        ''',
        (
            "assert camel_to_snake('userId') == 'user_id'",
            "assert camel_to_snake('ParseHTTPResponse') == 'parse_http_response'",
            "assert camel_to_snake('already_snake') == 'already_snake'",
            "assert camel_to_snake('version2Name') == 'version2_name'",
        ),
        "Two passes: the first splits a run of capitals from the next word (`HTTPResponse` -> `HTTP_Response`), "
        "the second puts an underscore between a lower-case letter or digit and a capital. Lower-casing comes last.",
    ),
    _t(
        "snake_to_camel",
        "snake_to_camel(name: str) -> str",
        "converts a snake_case identifier to camelCase, ignoring leading, trailing and doubled underscores",
        '''
        def snake_to_camel(name: str) -> str:
            """'max_retry_count' -> 'maxRetryCount'."""
            parts = [p for p in name.split("_") if p]
            if not parts:
                return ""
            return parts[0].lower() + "".join(p.capitalize() for p in parts[1:])
        ''',
        (
            "assert snake_to_camel('max_retry_count') == 'maxRetryCount'",
            "assert snake_to_camel('_private__name_') == 'privateName'",
            "assert snake_to_camel('single') == 'single'",
            "assert snake_to_camel('___') == ''",
        ),
        "Splitting on `_` and dropping empty parts handles stray underscores. The first part stays lower case "
        "and the rest are capitalized.",
    ),
    _t(
        "mask_secret",
        "mask_secret(value: str, keep: int = 4) -> str",
        "replaces every character except the last `keep` with `*`",
        '''
        def mask_secret(value: str, keep: int = 4) -> str:
            """Hide all but the last `keep` characters."""
            if keep <= 0:
                return "*" * len(value)
            return "*" * max(0, len(value) - keep) + value[-keep:]
        ''',
        (
            "assert mask_secret('abcdefgh') == '****efgh'",
            "assert mask_secret('abc') == 'abc'",
            "assert mask_secret('abcdef', 2) == '****ef'",
            "assert mask_secret('abc', 0) == '***'",
        ),
        "`max(0, ...)` stops the star count going negative for short strings, and `keep <= 0` needs its own "
        "case because `value[-0:]` is the whole string, not an empty one.",
    ),
    _t(
        "longest_word",
        "longest_word(text: str) -> str",
        "returns the longest word in the text (the first one on a tie), ignoring punctuation; '' for no words",
        '''
        import re


        def longest_word(text: str) -> str:
            """The longest word, the first on a tie; '' if there are none."""
            words = re.findall(r"[A-Za-z']+", text)
            best = ""
            for word in words:
                if len(word) > len(best):
                    best = word
            return best
        ''',
        (
            "assert longest_word('The quick brown fox!') == 'quick'",
            "assert longest_word('a bb cc') == 'bb'",
            "assert longest_word('...') == ''",
            'assert longest_word("don\'t stop") == "don\'t"',
        ),
        "The regex picks out runs of letters (and apostrophes), so punctuation never counts toward length. "
        "The strict `>` keeps the first word on a tie.",
    ),
    _t(
        "is_pangram",
        "is_pangram(text: str) -> bool",
        "says whether the text uses every letter of the English alphabet at least once, ignoring case",
        '''
        import string


        def is_pangram(text: str) -> bool:
            """True if every letter a-z appears in `text`."""
            return set(string.ascii_lowercase) <= set(text.lower())
        ''',
        (
            "assert is_pangram('The quick brown fox jumps over the lazy dog')",
            "assert not is_pangram('Hello world')",
            "assert is_pangram('ABCDEFGHIJKLMNOPQRSTUVWXYZ')",
            "assert not is_pangram('')",
        ),
        "`<=` on sets is the subset test: every lower-case letter must be among the text's characters. "
        "Lower-casing first makes it case-insensitive.",
    ),
    _t(
        "char_histogram",
        "char_histogram(text: str) -> list[tuple[str, int]]",
        "counts the letters in the text, case-insensitively, and returns (letter, count) pairs from most to "
        "least common, alphabetical on ties",
        '''
        from collections import Counter


        def char_histogram(text: str) -> list[tuple[str, int]]:
            """Letter counts, most common first, alphabetical on ties."""
            counts = Counter(ch for ch in text.lower() if ch.isalpha())
            return sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
        ''',
        (
            "assert char_histogram('Banana') == [('a', 3), ('n', 2), ('b', 1)]",
            "assert char_histogram('') == []",
            "assert char_histogram('ab BA!') == [('a', 2), ('b', 2)]",
        ),
        "`Counter` does the counting; the sort key `(-count, letter)` gives most common first and "
        "alphabetical order among equal counts. Non-letters are skipped with `isalpha()`.",
    ),
    _t(
        "reverse_words",
        "reverse_words(sentence: str) -> str",
        "reverses the order of the words, collapsing runs of spaces to one",
        '''
        def reverse_words(sentence: str) -> str:
            """'one  two three' -> 'three two one'."""
            return " ".join(reversed(sentence.split()))
        ''',
        (
            "assert reverse_words('one two three') == 'three two one'",
            "assert reverse_words('  hello   world ') == 'world hello'",
            "assert reverse_words('') == ''",
        ),
        "`split()` with no argument splits on any run of whitespace and drops the ends, so joining the "
        "reversed list with single spaces normalizes the spacing too.",
    ),
    _t(
        "compress_spaces",
        "compress_spaces(text: str) -> str",
        "replaces every run of whitespace with a single space and trims both ends",
        '''
        import re


        def compress_spaces(text: str) -> str:
            """Collapse whitespace runs to one space and strip the ends."""
            return re.sub(r"\\s+", " ", text).strip()
        ''',
        (
            "assert compress_spaces('  a \\t b\\n\\nc  ') == 'a b c'",
            "assert compress_spaces('') == ''",
            "assert compress_spaces('x') == 'x'",
        ),
        "`\\s+` matches spaces, tabs and newlines in any run, so one substitution handles all of them; "
        "`strip()` removes what's left at the ends.",
    ),
    _t(
        "count_substring",
        "count_substring(text: str, sub: str) -> int",
        "counts occurrences of `sub` in `text`, including overlapping ones",
        '''
        def count_substring(text: str, sub: str) -> int:
            """Occurrences of `sub` in `text`, overlaps included ('aaa', 'aa' -> 2)."""
            if not sub:
                return 0
            count = 0
            start = text.find(sub)
            while start != -1:
                count += 1
                start = text.find(sub, start + 1)
            return count
        ''',
        (
            "assert count_substring('aaaa', 'aa') == 3",
            "assert count_substring('banana', 'ana') == 2",
            "assert count_substring('abc', 'x') == 0",
            "assert count_substring('abc', '') == 0",
        ),
        "`str.count` skips overlaps, so this searches again from one character after each match. An empty "
        "`sub` would match everywhere and loop forever, so it's handled first.",
    ),
    _t(
        "word_wrap_count",
        "lines_needed(text: str, width: int) -> int",
        "returns how many lines of at most `width` characters the words of `text` need, breaking only "
        "between words (a word longer than `width` gets a line of its own)",
        '''
        def lines_needed(text: str, width: int) -> int:
            """Lines of at most `width` chars needed to wrap `text` at word breaks."""
            lines = 0
            current = 0
            for word in text.split():
                if current and current + 1 + len(word) <= width:
                    current += 1 + len(word)
                else:
                    lines += 1
                    current = len(word)
            return lines
        ''',
        (
            "assert lines_needed('the quick brown fox', 10) == 2",
            "assert lines_needed('a b c', 5) == 1",
            "assert lines_needed('', 5) == 0",
            "assert lines_needed('extraordinary', 5) == 1",
            "assert lines_needed('ab cd', 5) == 1",
        ),
        "It tracks the current line's length. A word fits if the line has room for a space plus the word; "
        "otherwise it starts a new line. `current` of 0 means no line has started yet.",
    ),
    _t(
        "pad_table",
        "format_table(rows: list[list[str]]) -> str",
        "lays out rows of strings as left-aligned columns separated by two spaces, each column as wide as "
        "its widest cell, with no trailing spaces",
        '''
        def format_table(rows: list[list[str]]) -> str:
            """Left-aligned columns, two spaces apart, no trailing spaces."""
            if not rows:
                return ""
            widths = [max(len(row[i]) for row in rows if i < len(row)) for i in range(max(map(len, rows)))]
            lines = []
            for row in rows:
                cells = [cell.ljust(widths[i]) for i, cell in enumerate(row)]
                lines.append("  ".join(cells).rstrip())
            return "\\n".join(lines)
        ''',
        (
            "assert format_table([['name', 'qty'], ['apple', '3']]) == 'name   qty\\napple  3'",
            "assert format_table([]) == ''",
            "assert format_table([['a']]) == 'a'",
        ),
        "First pass: each column's width is its longest cell. Second pass: pad every cell with `ljust` and "
        "join with two spaces; `rstrip` removes the padding after the last column.",
    ),
    _t(
        "bigram_counts",
        "bigram_counts(text: str) -> dict[tuple[str, str], int]",
        "counts each pair of adjacent words (lower-cased) in the text",
        '''
        def bigram_counts(text: str) -> dict[tuple[str, str], int]:
            """Counts of adjacent word pairs, lower-cased."""
            words = text.lower().split()
            counts: dict[tuple[str, str], int] = {}
            for pair in zip(words, words[1:]):
                counts[pair] = counts.get(pair, 0) + 1
            return counts
        ''',
        (
            "assert bigram_counts('a b a b') == {('a', 'b'): 2, ('b', 'a'): 1}",
            "assert bigram_counts('one') == {}",
            "assert bigram_counts('To be To BE') == {('to', 'be'): 2, ('be', 'to'): 1}",
        ),
        "`zip(words, words[1:])` pairs each word with the next one and stops at the shorter list, so the "
        "last word isn't paired with anything.",
    ),
    _t(
        "rolling_max",
        "rolling_max(values: list[int]) -> list[int]",
        "returns a list where each position holds the largest value seen so far",
        '''
        def rolling_max(values: list[int]) -> list[int]:
            """[3, 1, 4, 1, 5] -> [3, 3, 4, 4, 5]."""
            out = []
            best = None
            for v in values:
                best = v if best is None else max(best, v)
                out.append(best)
            return out
        ''',
        (
            "assert rolling_max([3, 1, 4, 1, 5]) == [3, 3, 4, 4, 5]",
            "assert rolling_max([]) == []",
            "assert rolling_max([-2, -5, -1]) == [-2, -2, -1]",
        ),
        "Keeping the best so far in one variable makes it O(n). Starting from `None` rather than 0 matters "
        "for all-negative input. `itertools.accumulate(values, max)` is the one-liner.",
    ),
    _t(
        "diff_lists",
        "diff_lists(old: list, new: list) -> tuple[list, list]",
        "returns (added, removed): items in `new` but not `old`, and in `old` but not `new`, each in the "
        "order they appear",
        '''
        def diff_lists(old: list, new: list) -> tuple[list, list]:
            """(added, removed), each in its list's order."""
            old_set, new_set = set(old), set(new)
            added = [x for x in new if x not in old_set]
            removed = [x for x in old if x not in new_set]
            return added, removed
        ''',
        (
            "assert diff_lists([1, 2, 3], [2, 3, 4]) == ([4], [1])",
            "assert diff_lists([], ['a']) == (['a'], [])",
            "assert diff_lists(['x', 'y'], ['y', 'x']) == ([], [])",
        ),
        "Sets make each membership check O(1), while the list comprehensions keep the original order, which "
        "a plain set difference would lose.",
    ),
    _t(
        "interleave",
        "interleave(a: list, b: list) -> list",
        "alternates items from two lists, starting with `a`, and appends what's left of the longer one",
        '''
        def interleave(a: list, b: list) -> list:
            """[1, 2, 3], ['x'] -> [1, 'x', 2, 3]."""
            out = []
            for x, y in zip(a, b):
                out.extend((x, y))
            shorter = min(len(a), len(b))
            out.extend(a[shorter:] or b[shorter:])
            return out
        ''',
        (
            "assert interleave([1, 2, 3], ['x']) == [1, 'x', 2, 3]",
            "assert interleave([], [1, 2]) == [1, 2]",
            "assert interleave(['a', 'b'], ['c', 'd']) == ['a', 'c', 'b', 'd']",
        ),
        "`zip` pairs items until the shorter list ends; then the rest of whichever list is longer is appended "
        "(at most one of the two tails is non-empty).",
    ),
    _t(
        "partition",
        "partition(items: list, pred) -> tuple[list, list]",
        "splits items into (matching, not matching) by a predicate, keeping order",
        '''
        def partition(items: list, pred) -> tuple[list, list]:
            """(items where pred is true, the rest), in order."""
            yes, no = [], []
            for item in items:
                (yes if pred(item) else no).append(item)
            return yes, no
        ''',
        (
            "assert partition([1, 2, 3, 4], lambda n: n % 2 == 0) == ([2, 4], [1, 3])",
            "assert partition([], bool) == ([], [])",
            "assert partition(['', 'a'], bool) == (['a'], [''])",
        ),
        "One pass, calling the predicate once per item (two list comprehensions would call it twice).",
    ),
    _t(
        "nth_largest",
        "nth_largest(values: list[int], n: int)",
        "returns the n-th largest value counting duplicates (n=1 is the maximum), or None if there are "
        "fewer than n values",
        '''
        import heapq


        def nth_largest(values: list[int], n: int):
            """n-th largest value, duplicates counted; None if out of range."""
            if n < 1 or n > len(values):
                return None
            return heapq.nlargest(n, values)[-1]
        ''',
        (
            "assert nth_largest([5, 1, 5, 3], 2) == 5",
            "assert nth_largest([5, 1, 5, 3], 3) == 3",
            "assert nth_largest([1], 2) is None",
            "assert nth_largest([4, 2], 1) == 4",
        ),
        "`heapq.nlargest(n, values)` returns the n largest in descending order in O(len · log n); the last "
        "of them is the answer. Out-of-range n is checked first.",
    ),
    _t(
        "majority_element",
        "majority(values: list)",
        "returns the value that appears in more than half of the positions, or None if there isn't one",
        '''
        def majority(values: list):
            """The value in more than half the positions, else None (Boyer-Moore vote)."""
            candidate, count = None, 0
            for v in values:
                if count == 0:
                    candidate = v
                count += 1 if v == candidate else -1
            if values and values.count(candidate) * 2 > len(values):
                return candidate
            return None
        ''',
        (
            "assert majority([2, 2, 1, 2, 3, 2]) == 2",
            "assert majority([1, 2, 3]) is None",
            "assert majority([]) is None",
            "assert majority([1, 1, 2, 2]) is None",
        ),
        "The Boyer-Moore vote finds the only possible majority in one pass and O(1) memory; a second pass "
        "with `count` confirms it, since the vote returns a candidate even when there is no majority.",
    ),
    _t(
        "remove_adjacent_dupes",
        "squeeze(items: list) -> list",
        "collapses runs of equal adjacent items into one",
        '''
        def squeeze(items: list) -> list:
            """[1, 1, 2, 1, 1] -> [1, 2, 1]."""
            out = []
            for item in items:
                if not out or out[-1] != item:
                    out.append(item)
            return out
        ''',
        (
            "assert squeeze([1, 1, 2, 1, 1]) == [1, 2, 1]",
            "assert squeeze([]) == []",
            "assert squeeze(list('aaabccdd')) == list('abcd')",
        ),
        "Comparing with the last kept item (`out[-1]`) only removes repeats that are next to each other; "
        "`not out` handles the first item. `itertools.groupby` does the same.",
    ),
    _t(
        "running_balance",
        "running_balance(start: float, changes: list[float]) -> list[float]",
        "returns the balance after each change, rounded to 2 decimals",
        '''
        def running_balance(start: float, changes: list[float]) -> list[float]:
            """Balance after each change, rounded to cents."""
            balance = start
            out = []
            for change in changes:
                balance += change
                out.append(round(balance, 2))
            return out
        ''',
        (
            "assert running_balance(100, [-20, 5.5, -0.1]) == [80, 85.5, 85.4]",
            "assert running_balance(0, []) == []",
            "assert running_balance(10, [0.1, 0.2]) == [10.1, 10.3]",
        ),
        "Rounding each reported value hides float noise such as 10.299999999999999 for 10.3. For real money, "
        "`decimal.Decimal` avoids the binary rounding issue entirely.",
    ),
    _t(
        "find_duplicates",
        "find_duplicates(items: list) -> list",
        "returns each value that appears more than once, in the order of its second appearance",
        '''
        def find_duplicates(items: list) -> list:
            """Values seen more than once, in order of their second appearance."""
            seen, reported = set(), set()
            out = []
            for item in items:
                if item in seen and item not in reported:
                    out.append(item)
                    reported.add(item)
                seen.add(item)
            return out
        ''',
        (
            "assert find_duplicates([3, 1, 3, 1, 3]) == [3, 1]",
            "assert find_duplicates([1, 2, 3]) == []",
            "assert find_duplicates(['b', 'a', 'a', 'b']) == ['a', 'b']",
        ),
        "`seen` records everything so far and `reported` stops a value being listed twice when it appears "
        "three or more times. One pass, O(n).",
    ),
    _t(
        "zip_dict",
        "zip_to_dict(keys: list, values: list, fill=None) -> dict",
        "pairs keys with values; missing values become `fill`, extra values are ignored",
        '''
        def zip_to_dict(keys: list, values: list, fill=None) -> dict:
            """{key: value}; keys without a value get `fill`."""
            out = {}
            for i, key in enumerate(keys):
                out[key] = values[i] if i < len(values) else fill
            return out
        ''',
        (
            "assert zip_to_dict(['a', 'b', 'c'], [1, 2]) == {'a': 1, 'b': 2, 'c': None}",
            "assert zip_to_dict(['a'], [1, 2, 3]) == {'a': 1}",
            "assert zip_to_dict(['x', 'y'], [], 0) == {'x': 0, 'y': 0}",
        ),
        "It walks the keys, so extra values are ignored, and the index check gives `fill` to keys past the "
        "end of `values`. `itertools.zip_longest` plus a slice is the alternative.",
    ),
    _t(
        "merge_counts",
        "merge_counts(*counts: dict) -> dict",
        "adds up any number of {key: number} dicts into one",
        '''
        def merge_counts(*counts: dict) -> dict:
            """Sum dicts of counts key by key."""
            total: dict = {}
            for c in counts:
                for key, n in c.items():
                    total[key] = total.get(key, 0) + n
            return total
        ''',
        (
            "assert merge_counts({'a': 1, 'b': 2}, {'a': 3}) == {'a': 4, 'b': 2}",
            "assert merge_counts() == {}",
            "assert merge_counts({'x': 0}, {'x': 5}, {'y': 1}) == {'x': 5, 'y': 1}",
        ),
        "`*counts` accepts any number of dicts; each value is added to the running total with `get(key, 0)` "
        "as the start. `collections.Counter` addition would drop zero and negative counts, which this keeps.",
    ),
    _t(
        "filter_dict",
        "pick(d: dict, keys: list) -> dict",
        "returns a new dict with only the given keys that exist in `d`, in the order of `keys`",
        '''
        def pick(d: dict, keys: list) -> dict:
            """Only `keys` that are in `d`, in the order given."""
            return {k: d[k] for k in keys if k in d}
        ''',
        (
            "assert pick({'a': 1, 'b': 2, 'c': 3}, ['c', 'a']) == {'c': 3, 'a': 1}",
            "assert list(pick({'a': 1, 'b': 2}, ['b', 'a'])) == ['b', 'a']",
            "assert pick({'a': 1}, ['z']) == {}",
        ),
        "A dict comprehension over `keys` keeps their order (dicts preserve insertion order) and the `in` "
        "check skips keys that aren't there instead of raising `KeyError`.",
    ),
    _t(
        "nested_set",
        "set_path(d: dict, path: str, value) -> dict",
        "sets a value at a dotted path like 'a.b.c', creating dicts on the way, and returns `d`",
        '''
        def set_path(d: dict, path: str, value) -> dict:
            """set_path({}, 'a.b', 1) -> {'a': {'b': 1}}."""
            node = d
            *parents, last = path.split(".")
            for key in parents:
                node = node.setdefault(key, {})
            node[last] = value
            return d
        ''',
        (
            "assert set_path({}, 'a.b.c', 1) == {'a': {'b': {'c': 1}}}",
            "assert set_path({'a': {'x': 0}}, 'a.y', 2) == {'a': {'x': 0, 'y': 2}}",
            "assert set_path({}, 'k', 'v') == {'k': 'v'}",
        ),
        "`*parents, last = ...` separates the path's last key; `setdefault` walks down, creating an empty "
        "dict only where a level is missing, so existing siblings are kept.",
    ),
    _t(
        "flatten_dict",
        "flatten_dict(d: dict, sep: str = '.') -> dict",
        "flattens nested dicts into one level with joined keys, like {'a': {'b': 1}} -> {'a.b': 1}",
        '''
        def flatten_dict(d: dict, sep: str = ".") -> dict:
            """{'a': {'b': 1}, 'c': 2} -> {'a.b': 1, 'c': 2}."""
            out = {}

            def walk(node: dict, prefix: str) -> None:
                for key, value in node.items():
                    name = f"{prefix}{sep}{key}" if prefix else str(key)
                    if isinstance(value, dict) and value:
                        walk(value, name)
                    else:
                        out[name] = value

            walk(d, "")
            return out
        ''',
        (
            "assert flatten_dict({'a': {'b': 1, 'c': {'d': 2}}, 'e': 3}) == {'a.b': 1, 'a.c.d': 2, 'e': 3}",
            "assert flatten_dict({'a': {}}) == {'a': {}}",
            "assert flatten_dict({'x': {'y': 1}}, '/') == {'x/y': 1}",
        ),
        "A nested helper recurses into dict values and builds the key path as it goes. An empty dict is kept "
        "as a value so it doesn't silently vanish.",
    ),
    _t(
        "invert_multi",
        "invert_multi(d: dict) -> dict",
        "inverts a dict whose values may repeat, mapping each value to the sorted list of keys that had it",
        '''
        def invert_multi(d: dict) -> dict:
            """{'a': 1, 'b': 1, 'c': 2} -> {1: ['a', 'b'], 2: ['c']}."""
            out: dict = {}
            for key, value in d.items():
                out.setdefault(value, []).append(key)
            return {value: sorted(keys) for value, keys in out.items()}
        ''',
        (
            "assert invert_multi({'b': 1, 'a': 1, 'c': 2}) == {1: ['a', 'b'], 2: ['c']}",
            "assert invert_multi({}) == {}",
        ),
        "`setdefault(value, [])` creates each list the first time a value is seen, so no key is lost when two "
        "keys share a value, as they would be with a plain `{v: k for k, v in d.items()}`.",
    ),
    _t(
        "parse_query",
        "parse_query(qs: str) -> dict[str, list[str]]",
        "parses a URL query string like 'a=1&b=2&a=3' into {'a': ['1', '3'], 'b': ['2']}, decoding %XX and '+'",
        '''
        from urllib.parse import unquote_plus


        def parse_query(qs: str) -> dict[str, list[str]]:
            """'a=1&b=x+y&a=3' -> {'a': ['1', '3'], 'b': ['x y']}."""
            out: dict[str, list[str]] = {}
            for part in qs.lstrip("?").split("&"):
                if not part:
                    continue
                key, _, value = part.partition("=")
                out.setdefault(unquote_plus(key), []).append(unquote_plus(value))
            return out
        ''',
        (
            "assert parse_query('a=1&b=2&a=3') == {'a': ['1', '3'], 'b': ['2']}",
            "assert parse_query('?q=hello+world%21') == {'q': ['hello world!']}",
            "assert parse_query('') == {}",
            "assert parse_query('flag') == {'flag': ['']}",
        ),
        "`partition('=')` never fails, even without an `=`, and `unquote_plus` decodes both `%21` and `+`. "
        "In real code `urllib.parse.parse_qs(qs, keep_blank_values=True)` does this.",
    ),
    _t(
        "parse_csv_line",
        "parse_csv_line(line: str) -> list[str]",
        "splits one CSV line on commas, honouring double-quoted fields with commas and doubled quotes inside",
        '''
        def parse_csv_line(line: str) -> list[str]:
            """Split one CSV line; quoted fields may hold commas and doubled quotes."""
            fields, field, quoted, i = [], [], False, 0
            while i < len(line):
                ch = line[i]
                if quoted:
                    if ch == '"' and i + 1 < len(line) and line[i + 1] == '"':
                        field.append('"')
                        i += 1
                    elif ch == '"':
                        quoted = False
                    else:
                        field.append(ch)
                elif ch == '"':
                    quoted = True
                elif ch == ",":
                    fields.append("".join(field))
                    field = []
                else:
                    field.append(ch)
                i += 1
            fields.append("".join(field))
            return fields
        ''',
        (
            "assert parse_csv_line('a,b,c') == ['a', 'b', 'c']",
            "assert parse_csv_line('a,\"b,c\",d') == ['a', 'b,c', 'd']",
            'assert parse_csv_line(\'"say ""hi""",x\') == [\'say "hi"\', \'x\']',
            "assert parse_csv_line('') == ['']",
            "assert parse_csv_line('a,') == ['a', '']",
        ),
        'A small state machine: inside quotes a comma is plain text and `""` is an escaped quote; outside, '
        "a comma ends the field. The last field is added after the loop. In practice use the `csv` module.",
    ),
    _t(
        "parse_semver",
        "compare_versions(a: str, b: str) -> int",
        "compares dotted version strings like '1.10.0' and '1.9', returning -1, 0 or 1; missing parts count as 0",
        '''
        def compare_versions(a: str, b: str) -> int:
            """-1 if a < b, 0 if equal, 1 if a > b ('1.10' > '1.9')."""
            pa = [int(x) for x in a.split(".")]
            pb = [int(x) for x in b.split(".")]
            n = max(len(pa), len(pb))
            pa += [0] * (n - len(pa))
            pb += [0] * (n - len(pb))
            return (pa > pb) - (pa < pb)
        ''',
        (
            "assert compare_versions('1.10.0', '1.9') == 1",
            "assert compare_versions('2.0', '2') == 0",
            "assert compare_versions('0.9.9', '1.0') == -1",
        ),
        "Comparing as integers fixes the string trap where '10' < '9'. Padding with zeros makes '2' equal "
        "'2.0', and list comparison is lexicographic, so `(a > b) - (a < b)` gives -1, 0 or 1.",
    ),
    _t(
        "parse_size",
        "parse_size(text: str) -> int",
        "converts sizes like '512', '1.5KB', '20 MB' or '2GiB' to bytes (KB/MB/GB are powers of 1000, "
        "KiB/MiB/GiB of 1024); raises ValueError otherwise",
        '''
        import re

        _UNITS = {"": 1, "b": 1, "kb": 10**3, "mb": 10**6, "gb": 10**9, "kib": 2**10, "mib": 2**20, "gib": 2**30}


        def parse_size(text: str) -> int:
            """'1.5KB' -> 1500, '2GiB' -> 2147483648."""
            m = re.fullmatch(r"\\s*(\\d+(?:\\.\\d+)?)\\s*([a-zA-Z]*)\\s*", text)
            if not m or m.group(2).lower() not in _UNITS:
                raise ValueError(f"not a size: {text!r}")
            return int(float(m.group(1)) * _UNITS[m.group(2).lower()])
        ''',
        (
            "assert parse_size('512') == 512",
            "assert parse_size('1.5KB') == 1500",
            "assert parse_size(' 20 mb ') == 20_000_000",
            "assert parse_size('2GiB') == 2 * 1024**3",
            "try:\n    parse_size('ten MB')\n    raise AssertionError('no error')\nexcept ValueError:\n    pass",
        ),
        "`fullmatch` makes the whole string match (so 'ten MB' fails), and a unit table keeps decimal and "
        "binary prefixes apart instead of a chain of `if`s.",
    ),
    _t(
        "format_duration",
        "format_duration(seconds: int) -> str",
        "formats seconds as a short human string like '1h 5m 3s', leaving out zero parts ('0s' for zero)",
        '''
        def format_duration(seconds: int) -> str:
            """3903 -> '1h 5m 3s'; 60 -> '1m'; 0 -> '0s'."""
            if seconds == 0:
                return "0s"
            parts = []
            for unit, size in (("d", 86400), ("h", 3600), ("m", 60), ("s", 1)):
                count, seconds = divmod(seconds, size)
                if count:
                    parts.append(f"{count}{unit}")
            return " ".join(parts)
        ''',
        (
            "assert format_duration(3903) == '1h 5m 3s'",
            "assert format_duration(60) == '1m'",
            "assert format_duration(0) == '0s'",
            "assert format_duration(90061) == '1d 1h 1m 1s'",
        ),
        "`divmod` gives the count of each unit and the remainder for the next, largest unit first; zero "
        "counts are skipped, and zero itself is special-cased so the result is never empty.",
    ),
    _t(
        "ordinal",
        "ordinal(n: int) -> str",
        "returns the English ordinal for a non-negative integer: 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st, ...",
        '''
        def ordinal(n: int) -> str:
            """1 -> '1st', 12 -> '12th', 23 -> '23rd'."""
            if 10 <= n % 100 <= 20:
                suffix = "th"
            else:
                suffix = {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
            return f"{n}{suffix}"
        ''',
        (
            "assert [ordinal(n) for n in (1, 2, 3, 4)] == ['1st', '2nd', '3rd', '4th']",
            "assert [ordinal(n) for n in (11, 12, 13)] == ['11th', '12th', '13th']",
            "assert ordinal(21) == '21st'",
            "assert ordinal(112) == '112th'",
            "assert ordinal(0) == '0th'",
        ),
        "The teens (11-13, and here everything 10-20) always take 'th', so that check on `n % 100` comes "
        "first; otherwise the last digit decides.",
    ),
    _t(
        "human_number",
        "human_number(n: int) -> str",
        "abbreviates large numbers: 950 -> '950', 1200 -> '1.2K', 3_400_000 -> '3.4M', 2_000_000_000 -> '2B'",
        '''
        def human_number(n: int) -> str:
            """1200 -> '1.2K', 2_000_000 -> '2M'."""
            sign = "-" if n < 0 else ""
            n = abs(n)
            for size, suffix in ((10**9, "B"), (10**6, "M"), (10**3, "K")):
                if n >= size:
                    value = f"{n / size:.1f}".rstrip("0").rstrip(".")
                    return f"{sign}{value}{suffix}"
            return f"{sign}{n}"
        ''',
        (
            "assert human_number(950) == '950'",
            "assert human_number(1200) == '1.2K'",
            "assert human_number(3_400_000) == '3.4M'",
            "assert human_number(2_000_000_000) == '2B'",
            "assert human_number(-1500) == '-1.5K'",
        ),
        "It checks the largest unit first, formats with one decimal and strips a trailing '.0', so '2.0M' "
        "becomes '2M'. The sign is handled separately so negatives work.",
    ),
    _t(
        "is_leap_year",
        "is_leap_year(year: int) -> bool",
        "says whether a Gregorian year is a leap year",
        '''
        def is_leap_year(year: int) -> bool:
            """Divisible by 4, except centuries, except every 400 years."""
            return year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)
        ''',
        (
            "assert is_leap_year(2024)",
            "assert not is_leap_year(2023)",
            "assert not is_leap_year(1900)",
            "assert is_leap_year(2000)",
        ),
        "Every fourth year is a leap year, except centuries, which are leap years only when divisible by 400. "
        "`calendar.isleap` does the same.",
    ),
    _t(
        "days_in_month",
        "days_in_month(year: int, month: int) -> int",
        "returns the number of days in a month of a given year",
        '''
        def days_in_month(year: int, month: int) -> int:
            """February depends on leap years."""
            if month == 2:
                leap = year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)
                return 29 if leap else 28
            return 30 if month in (4, 6, 9, 11) else 31
        ''',
        (
            "assert days_in_month(2024, 2) == 29",
            "assert days_in_month(2100, 2) == 28",
            "assert days_in_month(2026, 4) == 30",
            "assert days_in_month(2026, 12) == 31",
        ),
        "Only February varies, by the leap-year rule; the rest is the fixed 30/31 pattern. "
        "`calendar.monthrange(year, month)[1]` gives the same answer.",
    ),
    _t(
        "add_business_days",
        "add_business_days(start: str, days: int) -> str",
        "adds a number of working days (Monday to Friday) to an ISO date string and returns the new ISO date",
        '''
        from datetime import date, timedelta


        def add_business_days(start: str, days: int) -> str:
            """'2026-11-20' (a Friday) + 1 -> '2026-11-23' (Monday)."""
            d = date.fromisoformat(start)
            remaining = days
            while remaining > 0:
                d += timedelta(days=1)
                if d.weekday() < 5:
                    remaining -= 1
            return d.isoformat()
        ''',
        (
            "assert add_business_days('2026-11-20', 1) == '2026-11-23'",
            "assert add_business_days('2026-11-23', 5) == '2026-11-30'",
            "assert add_business_days('2026-11-24', 0) == '2026-11-24'",
            "assert add_business_days('2026-11-21', 1) == '2026-11-23'",
        ),
        "It steps one day at a time and only counts days whose `weekday()` is 0-4 (Monday-Friday). Public "
        "holidays would need a set of dates to skip as well.",
    ),
    _t(
        "age_on",
        "age_on(birth: str, today: str) -> int",
        "returns a person's age in whole years on a date, given ISO birth and current dates",
        '''
        from datetime import date


        def age_on(birth: str, today: str) -> int:
            """Whole years between two ISO dates."""
            b, t = date.fromisoformat(birth), date.fromisoformat(today)
            return t.year - b.year - ((t.month, t.day) < (b.month, b.day))
        ''',
        (
            "assert age_on('1990-06-15', '2026-06-14') == 35",
            "assert age_on('1990-06-15', '2026-06-15') == 36",
            "assert age_on('2000-02-29', '2026-03-01') == 26",
        ),
        "Subtract the years, then take one off if this year's birthday hasn't come yet: the tuple comparison "
        "of (month, day) is `True` (1) or `False` (0).",
    ),
    _t(
        "week_ranges",
        "iso_week(day: str) -> str",
        "returns the ISO year and week of an ISO date as 'YYYY-Www'",
        '''
        from datetime import date


        def iso_week(day: str) -> str:
            """'2026-12-31' -> '2026-W53'."""
            year, week, _ = date.fromisoformat(day).isocalendar()
            return f"{year}-W{week:02d}"
        ''',
        (
            "assert iso_week('2026-11-24') == '2026-W48'",
            "assert iso_week('2027-01-01') == '2026-W53'",
            "assert iso_week('2026-01-05') == '2026-W02'",
        ),
        "`isocalendar()` gives the ISO year, which can differ from the calendar year around New Year (1 Jan "
        "2027 belongs to week 53 of 2026), so it's used instead of `date.year`.",
    ),
    _t(
        "overlap_minutes",
        "overlap_minutes(a: tuple[str, str], b: tuple[str, str]) -> int",
        "returns how many minutes two same-day time ranges like ('09:00', '10:30') overlap",
        '''
        def overlap_minutes(a: tuple[str, str], b: tuple[str, str]) -> int:
            """Minutes shared by two 'HH:MM' ranges on the same day."""

            def minutes(t: str) -> int:
                h, m = t.split(":")
                return int(h) * 60 + int(m)

            start = max(minutes(a[0]), minutes(b[0]))
            end = min(minutes(a[1]), minutes(b[1]))
            return max(0, end - start)
        ''',
        (
            "assert overlap_minutes(('09:00', '10:30'), ('10:00', '11:00')) == 30",
            "assert overlap_minutes(('09:00', '10:00'), ('10:00', '11:00')) == 0",
            "assert overlap_minutes(('08:15', '12:00'), ('09:00', '09:45')) == 45",
            "assert overlap_minutes(('13:00', '14:00'), ('09:00', '10:00')) == 0",
        ),
        "The overlap starts at the later start and ends at the earlier end; if that's negative, the ranges "
        "don't meet, and `max(0, ...)` returns 0.",
    ),
    _t(
        "luhn_valid",
        "luhn_valid(number: str) -> bool",
        "checks a digit string (spaces allowed) with the Luhn checksum used by card and ID numbers",
        '''
        def luhn_valid(number: str) -> bool:
            """Luhn check; spaces are ignored, anything else non-digit fails."""
            digits = number.replace(" ", "")
            if not digits.isdigit() or len(digits) < 2:
                return False
            total = 0
            for i, ch in enumerate(reversed(digits)):
                d = int(ch)
                if i % 2 == 1:
                    d *= 2
                    if d > 9:
                        d -= 9
                total += d
            return total % 10 == 0
        ''',
        (
            "assert luhn_valid('4539 1488 0343 6467')",
            "assert not luhn_valid('4539 1488 0343 6468')",
            "assert luhn_valid('79927398713')",
            "assert not luhn_valid('7a')",
            "assert not luhn_valid('0')",
        ),
        "From the right, every second digit is doubled and, if that's over 9, reduced by 9 (the same as "
        "adding its digits). The number is valid when the sum ends in 0.",
    ),
    _t(
        "valid_ipv4",
        "is_ipv4(text: str) -> bool",
        "checks that a string is a dotted IPv4 address: four decimal parts 0-255 with no leading zeros",
        '''
        def is_ipv4(text: str) -> bool:
            """'192.168.0.1' -> True; '256.1.1.1', '01.2.3.4' -> False."""
            parts = text.split(".")
            if len(parts) != 4:
                return False
            for part in parts:
                if not part.isdigit() or (len(part) > 1 and part[0] == "0") or int(part) > 255:
                    return False
            return True
        ''',
        (
            "assert is_ipv4('192.168.0.1')",
            "assert not is_ipv4('256.1.1.1')",
            "assert not is_ipv4('1.2.3')",
            "assert not is_ipv4('01.2.3.4')",
            "assert is_ipv4('0.0.0.0')",
            "assert not is_ipv4('1.2.3.-4')",
        ),
        "Exactly four parts, each all digits, no leading zero (except '0' itself) and at most 255. "
        "`ipaddress.IPv4Address` in the standard library does the same check.",
    ),
    _t(
        "strong_password",
        "password_problems(pw: str) -> list[str]",
        "returns what a password is missing from: 'length' (12+ characters), 'digit', 'upper', 'lower', "
        "'symbol'; an empty list means it passes",
        '''
        def password_problems(pw: str) -> list[str]:
            """The rules a password fails, in a fixed order."""
            problems = []
            if len(pw) < 12:
                problems.append("length")
            if not any(c.isdigit() for c in pw):
                problems.append("digit")
            if not any(c.isupper() for c in pw):
                problems.append("upper")
            if not any(c.islower() for c in pw):
                problems.append("lower")
            if all(c.isalnum() for c in pw):
                problems.append("symbol")
            return problems
        ''',
        (
            "assert password_problems('Tr0ub4dor&3xyz') == []",
            "assert password_problems('short') == ['length', 'digit', 'upper', 'symbol']",
            "assert password_problems('ALLUPPERCASE1!') == ['lower']",
        ),
        "Each rule is a separate check, so the caller can say exactly what's missing. `any`/`all` stop at the "
        "first character that decides the answer.",
    ),
    _t(
        "binary_to_gray",
        "gray_code(n: int) -> list[str]",
        "returns the n-bit Gray code sequence as bit strings, where neighbours differ in exactly one bit",
        '''
        def gray_code(n: int) -> list[str]:
            """n=2 -> ['00', '01', '11', '10']."""
            return [format(i ^ (i >> 1), f"0{n}b") for i in range(2**n)] if n > 0 else [""]
        ''',
        (
            "assert gray_code(2) == ['00', '01', '11', '10']",
            "assert gray_code(1) == ['0', '1']",
            "assert len(gray_code(4)) == 16",
            "assert all(sum(a != b for a, b in zip(x, y)) == 1 for x, y in zip(gray_code(3), gray_code(3)[1:]))",
        ),
        "The i-th Gray code is `i ^ (i >> 1)`: XOR with itself shifted right makes consecutive values differ "
        "in one bit. `format(..., '03b')` pads to n bits.",
    ),
    _t(
        "count_bits",
        "bit_counts(n: int) -> list[int]",
        "returns, for every integer 0..n, how many 1-bits it has",
        '''
        def bit_counts(n: int) -> list[int]:
            """[popcount(0), ..., popcount(n)] in O(n)."""
            out = [0] * (n + 1)
            for i in range(1, n + 1):
                out[i] = out[i >> 1] + (i & 1)
            return out
        ''',
        (
            "assert bit_counts(5) == [0, 1, 1, 2, 1, 2]",
            "assert bit_counts(0) == [0]",
            "assert bit_counts(8)[-1] == 1",
        ),
        "Each number has the bits of `i >> 1` (itself shifted right) plus its lowest bit `i & 1`, so every "
        "entry comes from an earlier one: O(n) without counting bits one by one.",
    ),
    _t(
        "gcd_list",
        "gcd_all(values: list[int]) -> int",
        "returns the greatest common divisor of a list of integers (0 for an empty list)",
        '''
        from functools import reduce
        from math import gcd


        def gcd_all(values: list[int]) -> int:
            """GCD of every value; gcd_all([]) == 0."""
            return reduce(gcd, values, 0)
        ''',
        (
            "assert gcd_all([12, 18, 24]) == 6",
            "assert gcd_all([7]) == 7",
            "assert gcd_all([]) == 0",
            "assert gcd_all([0, 5]) == 5",
        ),
        "`gcd(0, x) == x`, so 0 is the neutral start for `reduce` and also the natural answer for no values. "
        "`math.gcd(*values)` accepts many arguments too.",
    ),
    _t(
        "digit_sum_root",
        "digital_root(n: int) -> int",
        "repeatedly sums the digits of a non-negative integer until one digit is left",
        '''
        def digital_root(n: int) -> int:
            """493193 -> 4+9+3+1+9+3 = 29 -> 11 -> 2."""
            while n >= 10:
                n = sum(int(d) for d in str(n))
            return n
        ''',
        (
            "assert digital_root(493193) == 2",
            "assert digital_root(0) == 0",
            "assert digital_root(9) == 9",
            "assert digital_root(10) == 1",
        ),
        "Loop until one digit remains. The closed form is `0 if n == 0 else 1 + (n - 1) % 9`, the same result "
        "in constant time.",
    ),
    _t(
        "to_base",
        "to_base(n: int, base: int) -> str",
        "converts a non-negative integer to a string in any base from 2 to 36, using digits then letters",
        '''
        DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz"


        def to_base(n: int, base: int) -> str:
            """to_base(255, 16) -> 'ff'."""
            if not 2 <= base <= 36:
                raise ValueError("base must be between 2 and 36")
            if n == 0:
                return "0"
            out = []
            while n:
                n, r = divmod(n, base)
                out.append(DIGITS[r])
            return "".join(reversed(out))
        ''',
        (
            "assert to_base(255, 16) == 'ff'",
            "assert to_base(5, 2) == '101'",
            "assert to_base(0, 7) == '0'",
            "assert int(to_base(123456, 36), 36) == 123456",
        ),
        "`divmod` peels off the lowest digit each step, so the digits come out in reverse and are flipped at "
        "the end. Zero needs its own case because the loop wouldn't run.",
    ),
    _t(
        "collatz_steps",
        "collatz_steps(n: int) -> int",
        "returns how many steps of the Collatz rule (n/2 if even, 3n+1 if odd) it takes to reach 1",
        '''
        def collatz_steps(n: int) -> int:
            """Steps to reach 1; collatz_steps(1) == 0."""
            if n < 1:
                raise ValueError("n must be positive")
            steps = 0
            while n != 1:
                n = n // 2 if n % 2 == 0 else 3 * n + 1
                steps += 1
            return steps
        ''',
        (
            "assert collatz_steps(1) == 0",
            "assert collatz_steps(6) == 8",
            "assert collatz_steps(27) == 111",
        ),
        "A direct loop over the rule, counting steps. `//` keeps n an integer (with `/` it would become a "
        "float and grow imprecise). Non-positive n would never reach 1, so it's rejected.",
    ),
    _t(
        "pascal_row",
        "pascal_row(n: int) -> list[int]",
        "returns row n of Pascal's triangle (row 0 is [1])",
        '''
        def pascal_row(n: int) -> list[int]:
            """pascal_row(4) -> [1, 4, 6, 4, 1]."""
            row = [1]
            for _ in range(n):
                row = [1] + [a + b for a, b in zip(row, row[1:])] + [1]
            return row
        ''',
        (
            "assert pascal_row(0) == [1]",
            "assert pascal_row(4) == [1, 4, 6, 4, 1]",
            "assert sum(pascal_row(10)) == 2**10",
        ),
        "Each row is the sums of neighbouring pairs of the previous row, with a 1 at each end. "
        "`math.comb(n, k)` gives any single entry directly.",
    ),
    _t(
        "flood_fill",
        "flood_fill(grid: list[list[int]], r: int, c: int, color: int) -> list[list[int]]",
        "repaints the connected region (up/down/left/right) of the cell (r, c) with `color` and returns a new grid",
        '''
        def flood_fill(grid: list[list[int]], r: int, c: int, color: int) -> list[list[int]]:
            """Repaint the 4-connected region containing (r, c); the input is not changed."""
            out = [row[:] for row in grid]
            old = out[r][c]
            if old == color:
                return out
            stack = [(r, c)]
            while stack:
                i, j = stack.pop()
                if 0 <= i < len(out) and 0 <= j < len(out[0]) and out[i][j] == old:
                    out[i][j] = color
                    stack.extend(((i + 1, j), (i - 1, j), (i, j + 1), (i, j - 1)))
            return out
        ''',
        (
            "assert flood_fill([[1, 1, 0], [1, 0, 0], [1, 1, 1]], 0, 0, 2) == [[2, 2, 0], [2, 0, 0], [2, 2, 2]]",
            "assert flood_fill([[0, 0], [0, 0]], 1, 1, 0) == [[0, 0], [0, 0]]",
            "assert flood_fill([[5]], 0, 0, 7) == [[7]]",
        ),
        "An explicit stack avoids recursion limits on big grids. Painting a cell before pushing its neighbours "
        "marks it visited. If the new colour equals the old one, the loop would never end, so that returns early.",
    ),
    _t(
        "shortest_path_grid",
        "shortest_path(grid: list[str]) -> int",
        "returns the fewest steps from 'S' to 'E' in a grid of strings where '#' is a wall (up/down/left/right "
        "moves), or -1 if E can't be reached",
        '''
        from collections import deque


        def shortest_path(grid: list[str]) -> int:
            """Breadth-first search from S to E; -1 if unreachable."""
            rows, cols = len(grid), len(grid[0])
            start = next((r, c) for r in range(rows) for c in range(cols) if grid[r][c] == "S")
            queue = deque([(start, 0)])
            seen = {start}
            while queue:
                (r, c), dist = queue.popleft()
                if grid[r][c] == "E":
                    return dist
                for nr, nc in ((r + 1, c), (r - 1, c), (r, c + 1), (r, c - 1)):
                    if 0 <= nr < rows and 0 <= nc < cols and grid[nr][nc] != "#" and (nr, nc) not in seen:
                        seen.add((nr, nc))
                        queue.append(((nr, nc), dist + 1))
            return -1
        ''',
        (
            "assert shortest_path(['S.#', '..#', '#.E']) == 4",
            "assert shortest_path(['S#E']) == -1",
            "assert shortest_path(['SE']) == 1",
        ),
        "Breadth-first search visits cells in order of distance, so the first time it reaches E is the "
        "shortest path. Marking cells as seen when they're queued keeps each cell visited once: O(rows · cols).",
    ),
    _t(
        "topo_sort",
        "build_order(deps: dict[str, list[str]]) -> list[str]",
        "returns an order to build tasks so that each comes after its dependencies (alphabetical among ready "
        "tasks), or raises ValueError on a cycle",
        '''
        import heapq


        def build_order(deps: dict[str, list[str]]) -> list[str]:
            """Kahn's algorithm; ready tasks in alphabetical order."""
            nodes = set(deps) | {d for ds in deps.values() for d in ds}
            waiting = {n: len(set(deps.get(n, []))) for n in nodes}
            users: dict[str, list[str]] = {n: [] for n in nodes}
            for n, ds in deps.items():
                for d in set(ds):
                    users[d].append(n)
            ready = [n for n in nodes if waiting[n] == 0]
            heapq.heapify(ready)
            order = []
            while ready:
                n = heapq.heappop(ready)
                order.append(n)
                for u in users[n]:
                    waiting[u] -= 1
                    if waiting[u] == 0:
                        heapq.heappush(ready, u)
            if len(order) != len(nodes):
                raise ValueError("dependency cycle")
            return order
        ''',
        (
            "assert build_order({'app': ['lib', 'ui'], 'ui': ['lib'], 'lib': []}) == ['lib', 'ui', 'app']",
            "assert build_order({'b': [], 'a': []}) == ['a', 'b']",
            "try:\n    build_order({'x': ['y'], 'y': ['x']})\n    raise AssertionError('no error')\n"
            "except ValueError:\n    pass",
        ),
        "Kahn's algorithm: count each task's unmet dependencies, start with the ones at zero, and as each is "
        "built, release the tasks waiting on it. A heap keeps the ready set alphabetical. If some tasks are "
        "never released, there's a cycle.",
    ),
    _t(
        "knapsack",
        "best_value(items: list[tuple[int, int]], capacity: int) -> int",
        "solves the 0/1 knapsack problem: items are (weight, value) pairs, each used at most once; returns the "
        "best total value within the capacity",
        '''
        def best_value(items: list[tuple[int, int]], capacity: int) -> int:
            """0/1 knapsack by dynamic programming over capacities."""
            best = [0] * (capacity + 1)
            for weight, value in items:
                for c in range(capacity, weight - 1, -1):
                    best[c] = max(best[c], best[c - weight] + value)
            return best[capacity]
        ''',
        (
            "assert best_value([(1, 1), (3, 4), (4, 5), (5, 7)], 7) == 9",
            "assert best_value([], 10) == 0",
            "assert best_value([(5, 10)], 4) == 0",
            "assert best_value([(2, 3), (2, 3)], 4) == 6",
        ),
        "`best[c]` is the best value with capacity c. Going through capacities from high to low means each "
        "item is counted at most once per pass (low to high would let an item be reused). O(n · capacity).",
    ),
    _t(
        "coin_change",
        "fewest_coins(coins: list[int], amount: int) -> int",
        "returns the fewest coins (unlimited supply of each) that add up to `amount`, or -1 if impossible",
        '''
        def fewest_coins(coins: list[int], amount: int) -> int:
            """Dynamic programming: fewest coins for every total up to `amount`."""
            INF = amount + 1
            best = [0] + [INF] * amount
            for total in range(1, amount + 1):
                for coin in coins:
                    if coin <= total:
                        best[total] = min(best[total], best[total - coin] + 1)
            return best[amount] if best[amount] < INF else -1
        ''',
        (
            "assert fewest_coins([1, 5, 10, 25], 63) == 6",
            "assert fewest_coins([2], 3) == -1",
            "assert fewest_coins([1], 0) == 0",
            "assert fewest_coins([1, 3, 4], 6) == 2",
        ),
        "Greedy fails for coins like [1, 3, 4] and 6 (it takes 4+1+1), so this builds the answer for every "
        "smaller total. `amount + 1` works as infinity since no answer can use more coins than that.",
    ),
    _t(
        "longest_common_prefix",
        "common_prefix(words: list[str]) -> str",
        "returns the longest prefix shared by all the words ('' for no words)",
        '''
        def common_prefix(words: list[str]) -> str:
            """['flower', 'flow', 'flight'] -> 'fl'."""
            if not words:
                return ""
            shortest, longest = min(words), max(words)
            i = 0
            while i < len(shortest) and shortest[i] == longest[i]:
                i += 1
            return shortest[:i]
        ''',
        (
            "assert common_prefix(['flower', 'flow', 'flight']) == 'fl'",
            "assert common_prefix(['dog', 'car']) == ''",
            "assert common_prefix([]) == ''",
            "assert common_prefix(['same', 'same']) == 'same'",
        ),
        "The alphabetically smallest and largest words differ the most, so their common prefix is everyone's "
        "common prefix: two words to compare instead of all of them.",
    ),
    _t(
        "longest_increasing_run",
        "longest_rising_run(values: list[int]) -> int",
        "returns the length of the longest run of strictly increasing consecutive values",
        '''
        def longest_rising_run(values: list[int]) -> int:
            """[1, 2, 2, 3, 4, 1] -> 3 (2, 3, 4)."""
            if not values:
                return 0
            best = current = 1
            for prev, cur in zip(values, values[1:]):
                current = current + 1 if cur > prev else 1
                best = max(best, current)
            return best
        ''',
        (
            "assert longest_rising_run([1, 2, 2, 3, 4, 1]) == 3",
            "assert longest_rising_run([]) == 0",
            "assert longest_rising_run([5, 4, 3]) == 1",
            "assert longest_rising_run([1, 2, 3]) == 3",
        ),
        "Walking neighbouring pairs, the current run grows while each value is larger than the one before and "
        "resets to 1 otherwise; the best run seen is the answer.",
    ),
    _t(
        "max_subarray",
        "max_subarray_sum(values: list[int]) -> int",
        "returns the largest sum of any non-empty contiguous slice",
        '''
        def max_subarray_sum(values: list[int]) -> int:
            """Kadane's algorithm; raises ValueError for an empty list."""
            if not values:
                raise ValueError("empty list")
            best = current = values[0]
            for v in values[1:]:
                current = max(v, current + v)
                best = max(best, current)
            return best
        ''',
        (
            "assert max_subarray_sum([-2, 1, -3, 4, -1, 2, 1, -5, 4]) == 6",
            "assert max_subarray_sum([-3, -1, -2]) == -1",
            "assert max_subarray_sum([5]) == 5",
        ),
        "Kadane's algorithm: at each position, either extend the best slice ending just before it or start "
        "fresh, whichever is larger. Starting from the first value (not 0) gives the right answer when every "
        "value is negative.",
    ),
    _t(
        "two_sum_sorted",
        "pair_indexes(sorted_values: list[int], target: int)",
        "for a sorted list, returns the index pair (i, j), i < j, of two values adding up to target, or None",
        '''
        def pair_indexes(sorted_values: list[int], target: int):
            """Two pointers from both ends of a sorted list."""
            i, j = 0, len(sorted_values) - 1
            while i < j:
                s = sorted_values[i] + sorted_values[j]
                if s == target:
                    return (i, j)
                if s < target:
                    i += 1
                else:
                    j -= 1
            return None
        ''',
        (
            "assert pair_indexes([1, 3, 4, 6, 9], 10) == (0, 4)",
            "assert pair_indexes([1, 3, 4, 6, 8], 10) == (2, 3)",
            "assert pair_indexes([1, 2], 4) is None",
            "assert pair_indexes([], 0) is None",
            "assert pair_indexes([2, 2, 5], 4) == (0, 1)",
        ),
        "Because the list is sorted, a sum that's too small can only grow by moving the left pointer right, "
        "and one that's too big only shrinks by moving the right pointer left. O(n), no extra memory.",
    ),
    _t(
        "sliding_window_max",
        "window_sums(values: list[int], k: int) -> list[int]",
        "returns the sum of every window of k consecutive values",
        '''
        def window_sums(values: list[int], k: int) -> list[int]:
            """Sums of each length-k window, in O(n)."""
            if k <= 0 or k > len(values):
                return []
            s = sum(values[:k])
            out = [s]
            for i in range(k, len(values)):
                s += values[i] - values[i - k]
                out.append(s)
            return out
        ''',
        (
            "assert window_sums([1, 2, 3, 4, 5], 2) == [3, 5, 7, 9]",
            "assert window_sums([1, 2], 3) == []",
            "assert window_sums([4], 1) == [4]",
            "assert window_sums([1, 2, 3], 3) == [6]",
        ),
        "Each new window adds the value entering on the right and subtracts the one leaving on the left, so "
        "every sum costs O(1) instead of O(k).",
    ),
    _t(
        "valid_sudoku_row",
        "valid_sudoku(board: list[list[int]]) -> bool",
        "checks a 9x9 sudoku board (0 = empty) for repeated digits in any row, column or 3x3 box",
        '''
        def valid_sudoku(board: list[list[int]]) -> bool:
            """No digit repeats in a row, column or 3x3 box (0 means empty)."""
            seen = set()
            for r in range(9):
                for c in range(9):
                    d = board[r][c]
                    if d == 0:
                        continue
                    keys = (("row", r, d), ("col", c, d), ("box", r // 3, c // 3, d))
                    if any(k in seen for k in keys):
                        return False
                    seen.update(keys)
            return True
        ''',
        (
            "assert valid_sudoku([[0] * 9 for _ in range(9)])",
            "assert not valid_sudoku([[5, 5] + [0] * 7] + [[0] * 9 for _ in range(8)])",
            "assert not valid_sudoku([[1] + [0] * 8, [0] * 9, [0, 1] + [0] * 7] + [[0] * 9 for _ in range(6)])",
            "assert valid_sudoku([[1] + [0] * 8, [0] * 9, [0] * 3 + [1] + [0] * 5] + [[0] * 9 for _ in range(6)])",
        ),
        "One set holds a key for each digit's row, column and box (`r // 3, c // 3` names the box). A key "
        "seen twice means a repeat. One pass over the 81 cells.",
    ),
    _t(
        "rate_limiter",
        "class RateLimiter",
        "allows at most `limit` calls of `allow(now)` within any `window` seconds (a sliding window), "
        "returning True or False",
        '''
        from collections import deque


        class RateLimiter:
            """Sliding-window limiter: at most `limit` allowed calls per `window` seconds."""

            def __init__(self, limit: int, window: float):
                self.limit = limit
                self.window = window
                self.calls = deque()

            def allow(self, now: float) -> bool:
                while self.calls and self.calls[0] <= now - self.window:
                    self.calls.popleft()
                if len(self.calls) < self.limit:
                    self.calls.append(now)
                    return True
                return False
        ''',
        (
            "rl = RateLimiter(2, 10)\nassert [rl.allow(t) for t in (0, 1, 2)] == [True, True, False]",
            "rl = RateLimiter(2, 10)\n"
            "assert [rl.allow(t) for t in (0, 1, 10, 11, 12)] == [True, True, True, True, False]",
            "rl = RateLimiter(1, 5)\nassert rl.allow(0) and not rl.allow(4.9) and rl.allow(5)",
        ),
        "The deque holds the times of allowed calls; times older than the window are dropped from the left "
        "before each check, so it never holds more than `limit` entries. Rejected calls aren't recorded.",
    ),
    _t(
        "event_emitter",
        "class EventBus",
        "lets callers `on(name, handler)` to subscribe, `off(name, handler)` to unsubscribe and "
        "`emit(name, *args)` to call every handler for that event in subscription order, returning how many ran",
        '''
        class EventBus:
            """Minimal publish/subscribe."""

            def __init__(self):
                self._handlers: dict[str, list] = {}

            def on(self, name: str, handler) -> None:
                self._handlers.setdefault(name, []).append(handler)

            def off(self, name: str, handler) -> None:
                handlers = self._handlers.get(name, [])
                if handler in handlers:
                    handlers.remove(handler)

            def emit(self, name: str, *args) -> int:
                handlers = list(self._handlers.get(name, []))
                for handler in handlers:
                    handler(*args)
                return len(handlers)
        ''',
        (
            "bus = EventBus()\nseen = []\nbus.on('x', seen.append)\nbus.on('x', lambda v: seen.append(v * 2))\n"
            "assert bus.emit('x', 3) == 2 and seen == [3, 6]",
            "bus = EventBus()\nseen = []\nbus.on('x', seen.append)\nbus.off('x', seen.append)\n"
            "assert bus.emit('x', 1) == 0 and seen == []",
            "bus = EventBus()\nassert bus.emit('nothing') == 0",
        ),
        "Handlers are kept per event name in subscription order. `emit` iterates over a copy, so a handler "
        "that unsubscribes itself while running doesn't make the loop skip the next one.",
    ),
    _t(
        "ttl_cache",
        "class TTLCache",
        "stores values with `set(key, value, now)` and returns them from `get(key, now)` only while they are "
        "younger than `ttl` seconds (None otherwise)",
        '''
        class TTLCache:
            """A dict whose entries expire `ttl` seconds after they were set."""

            def __init__(self, ttl: float):
                self.ttl = ttl
                self._data: dict = {}

            def set(self, key, value, now: float) -> None:
                self._data[key] = (value, now + self.ttl)

            def get(self, key, now: float):
                item = self._data.get(key)
                if item is None:
                    return None
                value, expires = item
                if now >= expires:
                    del self._data[key]
                    return None
                return value
        ''',
        (
            "c = TTLCache(10)\nc.set('a', 1, now=0)\nassert c.get('a', now=9.9) == 1 and c.get('a', now=10) is None",
            "c = TTLCache(5)\nassert c.get('missing', now=0) is None",
            "c = TTLCache(5)\nc.set('a', 1, 0)\nc.set('a', 2, 4)\nassert c.get('a', 8) == 2",
        ),
        "Each entry stores its expiry time; `get` deletes and ignores expired ones. Passing `now` in (instead "
        "of calling `time.time()` inside) makes the class easy to test.",
    ),
    _t(
        "matrix_rotate",
        "rotate_clockwise(m: list[list]) -> list[list]",
        "returns a matrix rotated 90 degrees clockwise",
        '''
        def rotate_clockwise(m: list[list]) -> list[list]:
            """[[1, 2], [3, 4]] -> [[3, 1], [4, 2]]."""
            return [list(row) for row in zip(*m[::-1])]
        ''',
        (
            "assert rotate_clockwise([[1, 2], [3, 4]]) == [[3, 1], [4, 2]]",
            "assert rotate_clockwise([[1, 2, 3]]) == [[1], [2], [3]]",
            "assert rotate_clockwise([]) == []",
        ),
        "Reversing the rows and then transposing with `zip(*...)` is a clockwise rotation; it works for "
        "non-square matrices too.",
    ),
    _t(
        "histogram_bins",
        "bin_counts(values: list[float], width: float) -> dict[float, int]",
        "groups numbers into bins of the given width (keyed by each bin's lower edge) and counts each bin",
        '''
        import math


        def bin_counts(values: list[float], width: float) -> dict[float, int]:
            """bin_counts([1, 2, 7], 5) -> {0: 2, 5: 1}."""
            counts: dict[float, int] = {}
            for v in values:
                edge = math.floor(v / width) * width
                counts[edge] = counts.get(edge, 0) + 1
            return dict(sorted(counts.items()))
        ''',
        (
            "assert bin_counts([1, 2, 7], 5) == {0: 2, 5: 1}",
            "assert bin_counts([-1, 0, 4.9, 5], 5) == {-5: 1, 0: 2, 5: 1}",
            "assert bin_counts([], 1) == {}",
        ),
        "`math.floor(v / width) * width` is the bin's lower edge; `floor` (not `int`) puts -1 in the bin "
        "starting at -5 rather than at 0.",
    ),
    _t(
        "percentile",
        "percentile(values: list[float], p: float) -> float",
        "returns the p-th percentile (0-100) with linear interpolation between the two nearest ranks",
        '''
        def percentile(values: list[float], p: float) -> float:
            """Linear interpolation, like numpy's default."""
            if not values:
                raise ValueError("no values")
            xs = sorted(values)
            pos = (len(xs) - 1) * p / 100
            lo = int(pos)
            hi = min(lo + 1, len(xs) - 1)
            return xs[lo] + (xs[hi] - xs[lo]) * (pos - lo)
        ''',
        (
            "assert percentile([1, 2, 3, 4], 50) == 2.5",
            "assert percentile([10, 20, 30], 0) == 10",
            "assert percentile([10, 20, 30], 100) == 30",
            "assert percentile([5, 1, 3], 25) == 2",
        ),
        "After sorting, the percentile's position is `(n - 1) * p / 100`. Between the two neighbouring values "
        "it interpolates linearly, the same method as numpy's default.",
    ),
    _t(
        "zscore_outliers",
        "outliers(values: list[float], limit: float = 2.0) -> list[float]",
        "returns the values more than `limit` standard deviations (population) from the mean, in order",
        '''
        import statistics


        def outliers(values: list[float], limit: float = 2.0) -> list[float]:
            """Values with |z| > limit (population standard deviation)."""
            if len(values) < 2:
                return []
            mean = statistics.fmean(values)
            sd = statistics.pstdev(values)
            if sd == 0:
                return []
            return [v for v in values if abs(v - mean) / sd > limit]
        ''',
        (
            "assert outliers([10, 11, 9, 10, 12, 10, 50]) == [50]",
            "assert outliers([5, 5, 5]) == []",
            "assert outliers([1]) == []",
            "assert outliers([1, 2, 3, 4, 100], limit=1.5) == [100]",
        ),
        "A z-score says how many standard deviations a value is from the mean. A spread of zero would divide "
        "by zero, and then nothing is an outlier anyway.",
    ),
    _t(
        "linear_regression",
        "fit_line(xs: list[float], ys: list[float]) -> tuple[float, float]",
        "fits y = a*x + b by least squares and returns (a, b) rounded to 4 decimals",
        '''
        def fit_line(xs: list[float], ys: list[float]) -> tuple[float, float]:
            """Least-squares slope and intercept."""
            n = len(xs)
            if n < 2 or n != len(ys):
                raise ValueError("need two or more (x, y) pairs")
            mx, my = sum(xs) / n, sum(ys) / n
            sxx = sum((x - mx) ** 2 for x in xs)
            if sxx == 0:
                raise ValueError("all x values are equal")
            a = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sxx
            return round(a, 4), round(my - a * mx, 4)
        ''',
        (
            "assert fit_line([0, 1, 2], [1, 3, 5]) == (2.0, 1.0)",
            "assert fit_line([1, 2, 3, 4], [2, 4, 5, 8]) == (1.9, 0.0)",
            "try:\n    fit_line([1, 1], [2, 3])\n    raise AssertionError('no error')\nexcept ValueError:\n    pass",
        ),
        "The slope is the covariance of x and y over the variance of x; the line passes through the means, "
        "which gives the intercept. Equal x values have no slope, so that's an error.",
    ),
    _t(
        "weighted_average",
        "weighted_average(pairs: list[tuple[float, float]]) -> float",
        "returns the average of (value, weight) pairs weighted by weight; raises ValueError when the weights sum to 0",
        '''
        def weighted_average(pairs: list[tuple[float, float]]) -> float:
            """sum(value * weight) / sum(weight)."""
            total_weight = sum(w for _, w in pairs)
            if total_weight == 0:
                raise ValueError("weights sum to zero")
            return sum(v * w for v, w in pairs) / total_weight
        ''',
        (
            "assert weighted_average([(90, 2), (60, 1)]) == 80",
            "assert weighted_average([(5, 1)]) == 5",
            "try:\n    weighted_average([])\n    raise AssertionError('no error')\nexcept ValueError:\n    pass",
        ),
        "Each value counts in proportion to its weight. An empty list or all-zero weights would divide by zero, "
        "so that raises a clear error instead of `ZeroDivisionError`.",
    ),
    _t(
        "compound_growth",
        "years_to_double(rate_percent: float) -> int",
        "returns how many whole years of compound growth at the given yearly percentage it takes to at least double",
        '''
        def years_to_double(rate_percent: float) -> int:
            """Whole years until (1 + r)^n >= 2."""
            if rate_percent <= 0:
                raise ValueError("rate must be positive")
            value, years = 1.0, 0
            while value < 2:
                value *= 1 + rate_percent / 100
                years += 1
            return years
        ''',
        (
            "assert years_to_double(7) == 11",
            "assert years_to_double(100) == 1",
            "assert years_to_double(3) == 24",
        ),
        "It compounds year by year until the value reaches 2. The 'rule of 72' (72 / rate) is the quick "
        "estimate: about 10.3 years at 7%. A rate of 0 or less never doubles, so it's rejected.",
    ),
    _t(
        "loan_payment",
        "monthly_payment(principal: float, annual_rate: float, years: int) -> float",
        "returns the fixed monthly payment of an amortizing loan, rounded to cents (annual_rate in percent)",
        '''
        def monthly_payment(principal: float, annual_rate: float, years: int) -> float:
            """Standard amortization formula; a 0% loan is principal / months."""
            months = years * 12
            r = annual_rate / 100 / 12
            if r == 0:
                return round(principal / months, 2)
            return round(principal * r / (1 - (1 + r) ** -months), 2)
        ''',
        (
            "assert monthly_payment(200_000, 6, 30) == 1199.1",
            "assert monthly_payment(12_000, 0, 1) == 1000.0",
            "assert monthly_payment(10_000, 5, 5) == 188.71",
        ),
        "The payment is `P·r / (1 − (1 + r)^−n)` with the monthly rate r and n months. At 0% that formula "
        "divides by zero, so it's simply the principal spread over the months.",
    ),
    _t(
        "split_bill",
        "split_bill(total_cents: int, people: int) -> list[int]",
        "splits an amount in cents as evenly as possible; the first people pay one cent more when it doesn't divide",
        '''
        def split_bill(total_cents: int, people: int) -> list[int]:
            """1000 cents among 3 -> [334, 333, 333]; the parts always add up."""
            if people < 1:
                raise ValueError("need at least one person")
            share, extra = divmod(total_cents, people)
            return [share + 1 if i < extra else share for i in range(people)]
        ''',
        (
            "assert split_bill(1000, 3) == [334, 333, 333]",
            "assert sum(split_bill(9999, 7)) == 9999",
            "assert split_bill(5, 5) == [1, 1, 1, 1, 1]",
            "assert split_bill(0, 2) == [0, 0]",
        ),
        "Working in whole cents avoids float rounding, and `divmod` gives the even share plus the leftover "
        "cents, which go one each to the first people, so the parts always add up to the total.",
    ),
    _t(
        "tax_brackets",
        "income_tax(income: float, brackets: list[tuple[float, float]]) -> float",
        "computes progressive tax: brackets are (upper limit, rate percent) in increasing order, with the last "
        "limit float('inf'); returns the tax rounded to cents",
        '''
        def income_tax(income: float, brackets: list[tuple[float, float]]) -> float:
            """Each slice of income is taxed at its own bracket's rate."""
            tax, lower = 0.0, 0.0
            for upper, rate in brackets:
                if income <= lower:
                    break
                tax += (min(income, upper) - lower) * rate / 100
                lower = upper
            return round(tax, 2)
        ''',
        (
            "B = [(10_000, 0), (40_000, 20), (float('inf'), 40)]\nassert income_tax(50_000, B) == 10_000",
            "B = [(10_000, 0), (40_000, 20), (float('inf'), 40)]\nassert income_tax(8_000, B) == 0",
            "B = [(10_000, 0), (40_000, 20), (float('inf'), 40)]\nassert income_tax(25_000, B) == 3_000",
        ),
        "Only the part of the income inside each bracket is taxed at that bracket's rate: `min(income, upper) - "
        "lower` is that slice. Moving to a higher bracket never raises the tax on income already counted.",
    ),
]


def bank_tasks() -> list[PyTask]:
    """Every task in this module: the record families and the hand-written ones."""
    return record_tasks() + HAND_TASKS
