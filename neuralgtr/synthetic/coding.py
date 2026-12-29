"""Synthetic coding conversations for SFT, every one execution-verified (v8 plan A1).

A bank of programming tasks, each with a reference solution, tests, an explanation and
realistic bugs, turns into several kinds of rows:

- ``write``: a spec in, a solution with a short explanation out.
- ``fix``: buggy code and the symptom (the real error or wrong result, captured by running
  it) in, the cause and the fixed code out.
- ``tests``: a function in, assert-based tests out (they pass on the function and fail on a
  known bug, the way the ``code`` eval scores them).
- ``refactor``: a clumsy but working version in, a clean one with the same behaviour out.
- ``explain``: code in, a plain explanation out.
- ``extend``: a two-turn chat where the user adds a requirement after the first answer.
- ``sql`` and ``javascript``: queries run against an in-memory SQLite database, and
  JavaScript run with Node when it is installed.

Nothing is kept on trust: every program a row shows (solution, bug, clumsy version, tests)
is run first, and a row whose code does not behave as the row says is dropped, the way the
major labs build code data. The prompts and the tests are also what the self-distilled
reasoning traces (A4) need, so ``code_tasks`` exposes them.

Task names and wording are kept apart from the ``code`` eval (``skill_evals.py``); the
export's overlap check (``decontam.py``) drops anything that still comes close.
"""

from __future__ import annotations

import json
import random
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import textwrap
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from functools import cache

Conversation = list[dict[str, str]]


def _d(s: str) -> str:
    return textwrap.dedent(s).strip("\n") + "\n"


@dataclass(frozen=True)
class Bug:
    code: str  # a whole buggy version of the solution
    call: str  # an expression that shows the bug
    why: str  # what is wrong and how the fix works


@dataclass(frozen=True)
class Extension:
    ask: str  # the user's follow-up requirement
    code: str
    tests: tuple[str, ...]
    note: str  # what changed


@dataclass(frozen=True)
class PyTask:
    name: str
    sig: str
    desc: str  # completes "a function that ..."
    code: str
    tests: tuple[str, ...]
    explain: str
    bugs: tuple[Bug, ...] = ()
    clumsy: str | None = None
    extension: Extension | None = None
    tags: tuple[str, ...] = field(default_factory=tuple)


# --------------------------------------------------------------------------
# the Python bank (names and wording apart from the code eval)
# --------------------------------------------------------------------------

PY_TASKS: list[PyTask] = [
    PyTask(
        "dedupe",
        "dedupe(items: list) -> list",
        "returns the items with duplicates removed, keeping the first occurrence of each in its original order",
        _d('''
            def dedupe(items: list) -> list:
                """Return items without duplicates, keeping first occurrences in order."""
                seen = set()
                out = []
                for item in items:
                    if item not in seen:
                        seen.add(item)
                        out.append(item)
                return out
        '''),
        (
            "assert dedupe([3, 1, 3, 2, 1]) == [3, 1, 2]",
            "assert dedupe([]) == []",
            "assert dedupe(['a', 'a', 'a']) == ['a']",
            "assert dedupe([1, 2, 3]) == [1, 2, 3]",
        ),
        "A set remembers what has been seen, so each membership check is O(1) on average, and the output "
        "list keeps the original order. The whole pass is O(n). The items have to be hashable.",
        (
            Bug(
                _d("""
                    def dedupe(items: list) -> list:
                        return list(set(items))
                """),
                "dedupe([3, 1, 3, 2, 1])",
                "`set()` removes duplicates but does not keep insertion order, so the result comes back in "
                "whatever order the set iterates. Track what you have seen in a set, but build the result in a list.",
            ),
        ),
        clumsy=_d("""
            def dedupe(items: list) -> list:
                out = []
                for i in range(len(items)):
                    found = False
                    for j in range(len(out)):
                        if out[j] == items[i]:
                            found = True
                    if found == False:
                        out.append(items[i])
                return out
        """),
        extension=Extension(
            "Nice. Can it also take an optional `key` function, so I can dedupe dicts by one field?",
            _d('''
                def dedupe(items: list, key=None) -> list:
                    """Remove duplicates, keeping first occurrences; `key` picks what counts as equal."""
                    seen = set()
                    out = []
                    for item in items:
                        k = key(item) if key else item
                        if k not in seen:
                            seen.add(k)
                            out.append(item)
                    return out
            '''),
            (
                "assert dedupe([3, 1, 3]) == [3, 1]",
                "rows = [{'id': 1, 'v': 'a'}, {'id': 2}, {'id': 1, 'v': 'b'}]\n"
                "assert dedupe(rows, key=lambda r: r['id']) == [{'id': 1, 'v': 'a'}, {'id': 2}]",
            ),
            "Sure. The set now stores whatever `key(item)` returns, so the items themselves no longer have to "
            "be hashable (dicts work), only the keys. Without a key it behaves exactly as before.",
        ),
    ),
    PyTask(
        "flatten",
        "flatten(nested: list) -> list",
        "flattens a list that may contain lists nested to any depth into one flat list",
        _d('''
            def flatten(nested: list) -> list:
                """Flatten arbitrarily nested lists into one list."""
                out = []
                for item in nested:
                    if isinstance(item, list):
                        out.extend(flatten(item))
                    else:
                        out.append(item)
                return out
        '''),
        (
            "assert flatten([1, [2, [3, [4]], 5]]) == [1, 2, 3, 4, 5]",
            "assert flatten([]) == []",
            "assert flatten([[], [[]]]) == []",
            "assert flatten(['a', ['b']]) == ['a', 'b']",
        ),
        "It recurses into every element that is a list and appends everything else, so any depth works. "
        "Strings are left alone because only `list` instances are expanded. For extremely deep nesting "
        "(thousands of levels) Python's recursion limit would be the constraint; an explicit stack avoids it.",
        (
            Bug(
                _d("""
                    def flatten(nested: list) -> list:
                        out = []
                        for item in nested:
                            if isinstance(item, list):
                                out.extend(item)
                            else:
                                out.append(item)
                        return out
                """),
                "flatten([1, [2, [3, [4]], 5]])",
                "It only flattens one level: `out.extend(item)` copies the inner list's elements as they are, "
                "including any lists inside it. Call `flatten` on the inner list so every level is expanded.",
            ),
        ),
    ),
    PyTask(
        "word_lengths",
        "word_lengths(text: str) -> dict[str, int]",
        "maps each distinct word in the text (split on whitespace, lowercased) to its length",
        _d('''
            def word_lengths(text: str) -> dict[str, int]:
                """Map each distinct lowercased word to its length."""
                return {word: len(word) for word in text.lower().split()}
        '''),
        (
            "assert word_lengths('The cat sat') == {'the': 3, 'cat': 3, 'sat': 3}",
            "assert word_lengths('') == {}",
            "assert word_lengths('Hello hello WORLD') == {'hello': 5, 'world': 5}",
        ),
        "`str.split()` with no argument splits on any run of whitespace and ignores leading and trailing "
        "spaces, and the dict comprehension keeps one entry per distinct word.",
    ),
    PyTask(
        "running_total",
        "running_total(nums: list[float]) -> list[float]",
        "returns the cumulative sums of the list (the i-th output is the sum of the first i+1 numbers)",
        _d('''
            def running_total(nums: list[float]) -> list[float]:
                """Cumulative sums: out[i] == sum(nums[:i + 1])."""
                out = []
                total = 0
                for x in nums:
                    total += x
                    out.append(total)
                return out
        '''),
        (
            "assert running_total([1, 2, 3, 4]) == [1, 3, 6, 10]",
            "assert running_total([]) == []",
            "assert running_total([5]) == [5]",
            "assert running_total([2, -2, 2]) == [2, 0, 2]",
        ),
        "One pass with an accumulator, O(n). The standard library has the same thing as `itertools.accumulate(nums)`.",
        (
            Bug(
                _d("""
                    def running_total(nums: list[float]) -> list[float]:
                        out = []
                        total = 0
                        for x in nums:
                            out.append(total)
                            total += x
                        return out
                """),
                "running_total([1, 2, 3, 4])",
                "The total is appended before the current number is added, so every value is one step behind "
                "(it starts at 0 and never includes the last number). Add first, then append.",
            ),
        ),
        clumsy=_d("""
            def running_total(nums: list[float]) -> list[float]:
                out = []
                for i in range(len(nums)):
                    s = 0
                    for j in range(i + 1):
                        s = s + nums[j]
                    out.append(s)
                return out
        """),
    ),
    PyTask(
        "is_anagram",
        "is_anagram(a: str, b: str) -> bool",
        "checks whether two strings are anagrams of each other, ignoring case and spaces",
        _d('''
            from collections import Counter


            def is_anagram(a: str, b: str) -> bool:
                """True if a and b use the same letters, ignoring case and spaces."""
                def norm(s: str) -> Counter:
                    return Counter(s.lower().replace(" ", ""))

                return norm(a) == norm(b)
        '''),
        (
            "assert is_anagram('Listen', 'Silent')",
            "assert is_anagram('Dormitory', 'dirty room')",
            "assert not is_anagram('abc', 'abd')",
            "assert not is_anagram('aab', 'abb')",
            "assert is_anagram('', '')",
        ),
        "Comparing letter counts (`collections.Counter`) is O(n) and handles repeated letters correctly; "
        "lowercasing and removing spaces first makes 'Dormitory' and 'dirty room' match.",
        (
            Bug(
                _d("""
                    def is_anagram(a: str, b: str) -> bool:
                        a = a.lower().replace(" ", "")
                        b = b.lower().replace(" ", "")
                        return set(a) == set(b)
                """),
                "is_anagram('aab', 'abb')",
                "Comparing sets only checks which letters appear, not how many times, so 'aab' and 'abb' look "
                "equal. Compare counts instead, with `collections.Counter` or `sorted()`.",
            ),
        ),
    ),
    PyTask(
        "chunk_sum",
        "pairwise_sums(nums: list[int]) -> list[int]",
        "returns the sums of each pair of neighbouring numbers (a list one shorter than the input)",
        _d('''
            def pairwise_sums(nums: list[int]) -> list[int]:
                """Sums of neighbouring pairs: [a+b, b+c, ...]."""
                return [a + b for a, b in zip(nums, nums[1:])]
        '''),
        (
            "assert pairwise_sums([1, 2, 3, 4]) == [3, 5, 7]",
            "assert pairwise_sums([5]) == []",
            "assert pairwise_sums([]) == []",
        ),
        "`zip(nums, nums[1:])` pairs every element with the next one and stops at the shorter list, so the "
        "result is one shorter and empty or single-element input gives `[]` without a special case.",
        (
            Bug(
                _d("""
                    def pairwise_sums(nums: list[int]) -> list[int]:
                        return [nums[i] + nums[i + 1] for i in range(len(nums))]
                """),
                "pairwise_sums([1, 2, 3, 4])",
                "The loop runs to the last index, where `nums[i + 1]` is past the end of the list. Stop one "
                "earlier with `range(len(nums) - 1)`, or pair the list with itself shifted by one using `zip`.",
            ),
        ),
    ),
    PyTask(
        "count_vowels",
        "count_vowels(text: str) -> int",
        "counts the vowels (a, e, i, o, u, upper or lower case) in a string",
        _d('''
            def count_vowels(text: str) -> int:
                """Number of a, e, i, o, u in text, any case."""
                return sum(1 for ch in text.lower() if ch in "aeiou")
        '''),
        (
            "assert count_vowels('Hello World') == 3",
            "assert count_vowels('') == 0",
            "assert count_vowels('AEIOU') == 5",
            "assert count_vowels('rhythm') == 0",
        ),
        "It lowercases once and counts characters found in the vowel string with a generator, so no list is built.",
        (
            Bug(
                _d("""
                    def count_vowels(text: str) -> int:
                        return sum(1 for ch in text if ch in "aeiou")
                """),
                "count_vowels('AEIOU')",
                "Only lowercase vowels match, so capitals are missed. Lowercase the text (or include 'AEIOU' in "
                "the vowel set) before checking.",
            ),
        ),
        extension=Extension(
            "Can you add an option to count 'y' as a vowel too? Off by default.",
            _d('''
                def count_vowels(text: str, include_y: bool = False) -> int:
                    """Number of vowels in text, any case; 'y' counts only if include_y."""
                    vowels = "aeiouy" if include_y else "aeiou"
                    return sum(1 for ch in text.lower() if ch in vowels)
            '''),
            (
                "assert count_vowels('rhythm') == 0",
                "assert count_vowels('rhythm', include_y=True) == 1",
                "assert count_vowels('Yay', include_y=True) == 3",
            ),
            "Added an `include_y` flag that switches the vowel set. It defaults to False, so existing calls "
            "behave the same.",
        ),
    ),
    PyTask(
        "safe_divide",
        "safe_divide(a: float, b: float, default: float = 0.0) -> float",
        "divides a by b, returning default instead of raising when b is zero",
        _d('''
            def safe_divide(a: float, b: float, default: float = 0.0) -> float:
                """a / b, or default when b is zero."""
                if b == 0:
                    return default
                return a / b
        '''),
        (
            "assert safe_divide(10, 4) == 2.5",
            "assert safe_divide(1, 0) == 0.0",
            "assert safe_divide(1, 0, default=-1) == -1",
            "assert safe_divide(0, 5) == 0",
        ),
        "Checking for zero first is clearer than catching `ZeroDivisionError` here, and it doesn't hide "
        "other errors such as passing a string.",
    ),
    PyTask(
        "group_by_first_letter",
        "group_by_initial(words: list[str]) -> dict[str, list[str]]",
        "groups words by their first letter (lowercased), keeping the words in their original order",
        _d('''
            from collections import defaultdict


            def group_by_initial(words: list[str]) -> dict[str, list[str]]:
                """Group non-empty words by lowercased first letter, preserving order."""
                groups: dict[str, list[str]] = defaultdict(list)
                for word in words:
                    if word:
                        groups[word[0].lower()].append(word)
                return dict(groups)
        '''),
        (
            "assert group_by_initial(['apple', 'Avocado', 'banana']) == {'a': ['apple', 'Avocado'], 'b': ['banana']}",
            "assert group_by_initial([]) == {}",
            "assert group_by_initial(['', 'x']) == {'x': ['x']}",
        ),
        "`defaultdict(list)` creates each group the first time its letter appears, empty strings are "
        "skipped (they have no first letter), and the result is converted back to a plain dict.",
        (
            Bug(
                _d("""
                    def group_by_initial(words: list[str]) -> dict[str, list[str]]:
                        groups = {}
                        for word in words:
                            groups[word[0].lower()].append(word)
                        return groups
                """),
                "group_by_initial(['apple', 'banana'])",
                "`groups[key].append(...)` fails with a KeyError the first time a letter is seen, because the "
                "list doesn't exist yet. Use `groups.setdefault(key, [])` or `collections.defaultdict(list)`; "
                "the fixed version also skips empty strings, which have no first letter.",
            ),
        ),
    ),
    PyTask(
        "rotate_list",
        "rotate(items: list, k: int) -> list",
        "rotates a list to the right by k positions (k may be larger than the length or negative)",
        _d('''
            def rotate(items: list, k: int) -> list:
                """Rotate right by k; k may exceed len(items) or be negative."""
                if not items:
                    return []
                k %= len(items)
                return items[-k:] + items[:-k] if k else items[:]
        '''),
        (
            "assert rotate([1, 2, 3, 4, 5], 2) == [4, 5, 1, 2, 3]",
            "assert rotate([1, 2, 3], 4) == [3, 1, 2]",
            "assert rotate([1, 2, 3], -1) == [2, 3, 1]",
            "assert rotate([], 3) == []",
            "assert rotate([1, 2], 0) == [1, 2]",
        ),
        "`k % len(items)` folds big and negative shifts into the range 0..n-1, and two slices build the "
        "result. `k == 0` is handled separately because `items[-0:]` is the whole list.",
        (
            Bug(
                _d("""
                    def rotate(items: list, k: int) -> list:
                        return items[-k:] + items[:-k]
                """),
                "rotate([1, 2, 3], 4)",
                "Without reducing `k` modulo the length, a shift larger than the list slices past the start and "
                "duplicates elements. Reduce `k %= len(items)` first (and guard the empty list, where that "
                "would divide by zero).",
            ),
        ),
    ),
    PyTask(
        "parse_kv",
        "parse_kv(text: str) -> dict[str, str]",
        "parses lines of the form `key=value` into a dict, ignoring blank lines and lines starting with #, "
        "and stripping spaces around keys and values",
        _d('''
            def parse_kv(text: str) -> dict[str, str]:
                """Parse key=value lines; skip blanks and # comments."""
                out = {}
                for line in text.splitlines():
                    line = line.strip()
                    if not line or line.startswith("#") or "=" not in line:
                        continue
                    key, value = line.split("=", 1)
                    out[key.strip()] = value.strip()
                return out
        '''),
        (
            "assert parse_kv('a=1\\nb = two') == {'a': '1', 'b': 'two'}",
            "assert parse_kv('# comment\\n\\nurl=http://x?a=b') == {'url': 'http://x?a=b'}",
            "assert parse_kv('') == {}",
        ),
        "`split('=', 1)` splits only on the first `=`, so values that contain `=` (like URLs with query "
        "strings) survive. Lines without `=` are skipped rather than crashing.",
        (
            Bug(
                _d("""
                    def parse_kv(text: str) -> dict[str, str]:
                        out = {}
                        for line in text.splitlines():
                            line = line.strip()
                            if not line or line.startswith("#"):
                                continue
                            key, value = line.split("=")
                            out[key.strip()] = value.strip()
                        return out
                """),
                "parse_kv('url=http://x?a=b')",
                "`line.split('=')` splits on every `=`, so a value containing one gives three parts and the "
                "unpacking fails with a ValueError. Split once with `line.split('=', 1)`.",
            ),
        ),
    ),
    PyTask(
        "median",
        "median(nums: list[float]) -> float",
        "returns the median of a non-empty list of numbers (the mean of the two middle values for even length)",
        _d('''
            def median(nums: list[float]) -> float:
                """Median of a non-empty list."""
                if not nums:
                    raise ValueError("median() of an empty list")
                s = sorted(nums)
                mid = len(s) // 2
                if len(s) % 2:
                    return s[mid]
                return (s[mid - 1] + s[mid]) / 2
        '''),
        (
            "assert median([3, 1, 2]) == 2",
            "assert median([4, 1, 3, 2]) == 2.5",
            "assert median([7]) == 7",
            "try:\n    median([])\n    raise AssertionError('no error')\nexcept ValueError:\n    pass",
        ),
        "Sort a copy (the caller's list is untouched), then take the middle element, or the average of the "
        "two middle ones for an even count. An empty list raises a clear ValueError instead of an IndexError. "
        "`statistics.median` does the same.",
        (
            Bug(
                _d("""
                    def median(nums: list[float]) -> float:
                        nums.sort()
                        return nums[len(nums) // 2]
                """),
                "median([4, 1, 3, 2])",
                "For an even number of values it returns the upper middle value instead of the mean of the two "
                "middle ones, and `nums.sort()` also reorders the caller's list. Sort a copy with `sorted()` "
                "and average the two middle values when the length is even.",
            ),
        ),
    ),
    PyTask(
        "word_freq",
        "most_common_word(text: str) -> str | None",
        "returns the most frequent word in the text (case-insensitive, punctuation ignored), the earliest "
        "one on ties, or None for text with no words",
        _d('''
            import re
            from collections import Counter


            def most_common_word(text: str) -> str | None:
                """Most frequent word (case-insensitive); earliest wins ties."""
                words = re.findall(r"[a-z']+", text.lower())
                if not words:
                    return None
                counts = Counter(words)
                best = max(counts.values())
                return next(w for w in words if counts[w] == best)
        '''),
        (
            "assert most_common_word('the cat and the hat') == 'the'",
            "assert most_common_word('b a a b') == 'b'",
            "assert most_common_word('Dog! dog? DOG.') == 'dog'",
            "assert most_common_word('...') is None",
        ),
        "A regex pulls out the words after lowercasing, `Counter` counts them, and walking the words in "
        "order picks the first one that reaches the top count, which settles ties by first appearance.",
    ),
    PyTask(
        "balanced_brackets",
        "is_balanced(s: str) -> bool",
        "checks whether every (, [ and { in the string is closed by the matching bracket in the right order; "
        "other characters are ignored",
        _d('''
            def is_balanced(s: str) -> bool:
                """True if (), [] and {} are properly nested and closed."""
                pairs = {")": "(", "]": "[", "}": "{"}
                stack = []
                for ch in s:
                    if ch in "([{":
                        stack.append(ch)
                    elif ch in pairs:
                        if not stack or stack.pop() != pairs[ch]:
                            return False
                return not stack
        '''),
        (
            "assert is_balanced('a(b[c]{d})')",
            "assert not is_balanced('(]')",
            "assert not is_balanced('((')",
            "assert not is_balanced(')(')",
            "assert is_balanced('')",
        ),
        "A stack holds the open brackets; each closing bracket must match the most recent open one. At the "
        "end the stack must be empty, otherwise something was left open.",
        (
            Bug(
                _d("""
                    def is_balanced(s: str) -> bool:
                        pairs = {")": "(", "]": "[", "}": "{"}
                        stack = []
                        for ch in s:
                            if ch in "([{":
                                stack.append(ch)
                            elif ch in pairs:
                                if not stack or stack.pop() != pairs[ch]:
                                    return False
                        return True
                """),
                "is_balanced('((')",
                "It returns True at the end even when brackets are still open on the stack, so '((' passes. "
                "Return `not stack` so leftover open brackets count as unbalanced.",
            ),
            Bug(
                _d("""
                    def is_balanced(s: str) -> bool:
                        pairs = {")": "(", "]": "[", "}": "{"}
                        stack = []
                        for ch in s:
                            if ch in "([{":
                                stack.append(ch)
                            elif ch in pairs:
                                if stack.pop() != pairs[ch]:
                                    return False
                        return not stack
                """),
                "is_balanced(')(')",
                "A closing bracket with nothing open calls `pop()` on an empty list, which raises IndexError. "
                "Check `if not stack` first and return False in that case.",
            ),
        ),
    ),
    PyTask(
        "fizzbuzz_custom",
        "fizz_words(n: int, rules: dict[int, str]) -> list[str]",
        "returns the strings for 1..n where each number is replaced by the concatenated words of every rule "
        "divisor that divides it (in ascending divisor order), or the number itself if none do",
        _d('''
            def fizz_words(n: int, rules: dict[int, str]) -> list[str]:
                """Generalised FizzBuzz for 1..n with {divisor: word} rules."""
                out = []
                for i in range(1, n + 1):
                    word = "".join(rules[d] for d in sorted(rules) if i % d == 0)
                    out.append(word or str(i))
                return out
        '''),
        (
            "assert fizz_words(5, {3: 'Fizz', 5: 'Buzz'}) == ['1', '2', 'Fizz', '4', 'Buzz']",
            "assert fizz_words(15, {5: 'Buzz', 3: 'Fizz'})[-1] == 'FizzBuzz'",
            "assert fizz_words(0, {2: 'x'}) == []",
            "assert fizz_words(4, {2: 'Even'}) == ['1', 'Even', '3', 'Even']",
        ),
        "For each number it joins the words of all matching divisors, sorted so the output doesn't depend "
        "on the dict's order; an empty join falls back to the number.",
    ),
    PyTask(
        "title_case",
        "smart_title(text: str, small: set[str] | None = None) -> str",
        "title-cases a phrase but keeps small words (a, an, the, of, and, in, on, to by default) lowercase "
        "unless they are the first word",
        _d('''
            def smart_title(text: str, small: set[str] | None = None) -> str:
                """Title case, keeping small words lowercase except at the start."""
                small = small if small is not None else {"a", "an", "the", "of", "and", "in", "on", "to"}
                words = text.lower().split()
                return " ".join(
                    w if i > 0 and w in small else w[:1].upper() + w[1:] for i, w in enumerate(words)
                )
        '''),
        (
            "assert smart_title('the lord of the rings') == 'The Lord of the Rings'",
            "assert smart_title('a tale OF two cities') == 'A Tale of Two Cities'",
            "assert smart_title('') == ''",
        ),
        "Everything is lowercased first, then each word is capitalised unless it's in the small-word set and "
        "not the first word. `w[:1].upper() + w[1:]` is used instead of `str.title()`, which would also "
        "capitalise letters after apostrophes ('don'T').",
    ),
    PyTask(
        "binary_to_int",
        "bits_to_int(bits: str) -> int",
        "converts a string of 0s and 1s to the integer it represents, raising ValueError for any other character",
        _d('''
            def bits_to_int(bits: str) -> int:
                """Convert a binary string like '1011' to an int."""
                if not bits or any(ch not in "01" for ch in bits):
                    raise ValueError(f"not a binary string: {bits!r}")
                value = 0
                for ch in bits:
                    value = value * 2 + (ch == "1")
                return value
        '''),
        (
            "assert bits_to_int('1011') == 11",
            "assert bits_to_int('0') == 0",
            "assert bits_to_int('11111111') == 255",
            "try:\n    bits_to_int('102')\n    raise AssertionError('no error')\nexcept ValueError:\n    pass",
        ),
        "Reading left to right, each step doubles the value and adds the new bit (Horner's rule). In real "
        "code `int(bits, 2)` does the same; the explicit loop shows how it works and gives a clearer error.",
        (
            Bug(
                _d("""
                    def bits_to_int(bits: str) -> int:
                        value = 0
                        for i, ch in enumerate(bits):
                            if ch == "1":
                                value += 2 ** i
                        return value
                """),
                "bits_to_int('1011')",
                "It weights the bits from the left, so the first character is treated as the 1s place; '1011' "
                "comes out as 13 instead of 11. The leftmost bit is the most significant, so double the value "
                "and add each bit as you go (or use `2 ** (len(bits) - 1 - i)`). The fix also rejects strings "
                "that aren't binary.",
            ),
        ),
    ),
    PyTask(
        "matrix_transpose",
        "transpose(matrix: list[list[int]]) -> list[list[int]]",
        "returns the transpose of a rectangular matrix given as a list of rows",
        _d('''
            def transpose(matrix: list[list[int]]) -> list[list[int]]:
                """Rows become columns."""
                return [list(col) for col in zip(*matrix)]
        '''),
        (
            "assert transpose([[1, 2, 3], [4, 5, 6]]) == [[1, 4], [2, 5], [3, 6]]",
            "assert transpose([[1]]) == [[1]]",
            "assert transpose([]) == []",
        ),
        "`zip(*matrix)` passes each row as a separate argument, so zip yields the first elements of every "
        "row, then the second elements, and so on: the columns. Each tuple is turned back into a list.",
        (
            Bug(
                _d("""
                    def transpose(matrix: list[list[int]]) -> list[list[int]]:
                        n = len(matrix)
                        return [[matrix[j][i] for j in range(n)] for i in range(n)]
                """),
                "transpose([[1, 2, 3], [4, 5, 6]])",
                "It uses the number of rows for both dimensions, which only works for square matrices; a 2x3 "
                "matrix loses its third column. Loop over the column count `len(matrix[0])` for the outer "
                "list, or use `zip(*matrix)`.",
            ),
        ),
    ),
    PyTask(
        "days_between",
        "days_between(start: str, end: str) -> int",
        "returns the number of days from start to end, both ISO dates like '2025-03-01' (negative if end is earlier)",
        _d('''
            from datetime import date


            def days_between(start: str, end: str) -> int:
                """Days from start to end (ISO dates); negative if end is earlier."""
                return (date.fromisoformat(end) - date.fromisoformat(start)).days
        '''),
        (
            "assert days_between('2024-02-28', '2024-03-01') == 2",
            "assert days_between('2023-02-28', '2023-03-01') == 1",
            "assert days_between('2025-01-10', '2025-01-01') == -9",
            "assert days_between('2025-05-05', '2025-05-05') == 0",
        ),
        "`date.fromisoformat` parses the strings and subtracting two dates gives a `timedelta` whose `.days` "
        "is the difference. The calendar logic (leap years like 2024) comes from the standard library.",
    ),
    PyTask(
        "chunk_string",
        "wrap_words(text: str, width: int) -> list[str]",
        "wraps text into lines of at most width characters without breaking words (a word longer than width "
        "gets its own line)",
        _d('''
            def wrap_words(text: str, width: int) -> list[str]:
                """Greedy word wrap; words longer than width get their own line."""
                lines: list[str] = []
                current = ""
                for word in text.split():
                    if not current:
                        current = word
                    elif len(current) + 1 + len(word) <= width:
                        current += " " + word
                    else:
                        lines.append(current)
                        current = word
                if current:
                    lines.append(current)
                return lines
        '''),
        (
            "assert wrap_words('the quick brown fox', 10) == ['the quick', 'brown fox']",
            "assert wrap_words('', 5) == []",
            "assert wrap_words('extraordinary day', 5) == ['extraordinary', 'day']",
            "assert wrap_words('a b c', 3) == ['a b', 'c']",
        ),
        "Greedy wrapping: keep adding words to the current line while it fits (counting the space), "
        "otherwise start a new line. The last line is added after the loop. `textwrap.wrap(text, width, "
        "break_long_words=False)` gives the same result.",
        (
            Bug(
                _d("""
                    def wrap_words(text: str, width: int) -> list[str]:
                        lines = []
                        current = ""
                        for word in text.split():
                            if not current:
                                current = word
                            elif len(current) + 1 + len(word) <= width:
                                current += " " + word
                            else:
                                lines.append(current)
                                current = word
                        return lines
                """),
                "wrap_words('the quick brown fox', 10)",
                "The last line is never appended: the loop only adds a line when the next word doesn't fit, so "
                "whatever is left in `current` at the end is lost. Append it after the loop if it's not empty.",
            ),
        ),
    ),
    PyTask(
        "second_smallest_index",
        "index_of_min(nums: list[float]) -> int",
        "returns the index of the smallest value (the first one if it appears more than once), or -1 for an empty list",
        _d('''
            def index_of_min(nums: list[float]) -> int:
                """Index of the first smallest value, -1 if empty."""
                if not nums:
                    return -1
                return min(range(len(nums)), key=nums.__getitem__)
        '''),
        (
            "assert index_of_min([4, 2, 7, 2]) == 1",
            "assert index_of_min([]) == -1",
            "assert index_of_min([-1]) == 0",
        ),
        "`min` over the indices with the values as the key returns the first index holding the minimum, "
        "because `min` keeps the first of equal items.",
    ),
    PyTask(
        "stack_class",
        "class MinStack",
        "is a stack class with push(x), pop(), top() and get_min(), where get_min returns the smallest "
        "element currently on the stack in O(1)",
        _d('''
            class MinStack:
                """A stack that also returns its minimum in O(1)."""

                def __init__(self):
                    self._items = []
                    self._mins = []

                def push(self, x):
                    self._items.append(x)
                    self._mins.append(x if not self._mins else min(x, self._mins[-1]))

                def pop(self):
                    self._mins.pop()
                    return self._items.pop()

                def top(self):
                    return self._items[-1]

                def get_min(self):
                    return self._mins[-1]
        '''),
        (
            "s = MinStack()\ns.push(5); s.push(2); s.push(8)\nassert s.get_min() == 2\nassert s.pop() == 8\n"
            "assert s.top() == 2\ns.pop()\nassert s.get_min() == 5",
            "s = MinStack()\ns.push(3); s.push(3); s.pop()\nassert s.get_min() == 3",
        ),
        "A second stack stores, at each level, the minimum of everything at or below it. Push and pop keep "
        "the two stacks in step, so `get_min` is just the top of the second stack.",
        (
            Bug(
                _d("""
                    class MinStack:
                        def __init__(self):
                            self._items = []
                            self._min = None

                        def push(self, x):
                            self._items.append(x)
                            if self._min is None or x < self._min:
                                self._min = x

                        def pop(self):
                            return self._items.pop()

                        def top(self):
                            return self._items[-1]

                        def get_min(self):
                            return self._min
                """),
                "(lambda s: (s.push(5), s.push(2), s.pop(), s.get_min())[-1])(MinStack())",
                "A single `_min` value can't be restored after the minimum is popped: push 5, push 2, pop, and "
                "`get_min` still says 2. Keep a parallel stack of running minimums and pop it together with "
                "the items.",
            ),
        ),
    ),
    PyTask(
        "unique_chars",
        "first_unique_char(s: str) -> int",
        "returns the index of the first character that appears exactly once in the string, or -1 if there is none",
        _d('''
            from collections import Counter


            def first_unique_char(s: str) -> int:
                """Index of the first non-repeating character, or -1."""
                counts = Counter(s)
                for i, ch in enumerate(s):
                    if counts[ch] == 1:
                        return i
                return -1
        '''),
        (
            "assert first_unique_char('swiss') == 1",
            "assert first_unique_char('aabb') == -1",
            "assert first_unique_char('') == -1",
            "assert first_unique_char('z') == 0",
        ),
        "Two passes: count every character, then return the first index whose count is 1. That's O(n) "
        "instead of calling `s.count(ch)` for each character, which is O(n^2).",
        clumsy=_d("""
            def first_unique_char(s: str) -> int:
                result = -1
                for i in range(len(s)):
                    if s.count(s[i]) == 1:
                        if result == -1:
                            result = i
                return result
        """),
    ),
    PyTask(
        "retry",
        "retry(func, attempts: int = 3, exceptions=(Exception,))",
        "calls func() and, if it raises one of the given exceptions, tries again up to attempts times in "
        "total, re-raising the last error if every attempt fails",
        _d('''
            def retry(func, attempts: int = 3, exceptions=(Exception,)):
                """Call func(), retrying on the given exceptions; re-raise the last one."""
                if attempts < 1:
                    raise ValueError("attempts must be at least 1")
                for i in range(attempts):
                    try:
                        return func()
                    except exceptions:
                        if i == attempts - 1:
                            raise
        '''),
        (
            "calls = []\ndef flaky():\n    calls.append(1)\n    if len(calls) < 3:\n        raise IOError('x')\n"
            "    return 'ok'\nassert retry(flaky) == 'ok' and len(calls) == 3",
            "def bad():\n    raise KeyError('k')\ntry:\n    retry(bad, attempts=2)\n"
            "    raise AssertionError('no error')\n"
            "except KeyError:\n    pass",
            "def typo():\n    raise TypeError('t')\ntry:\n    retry(typo, exceptions=(IOError,))\n"
            "    raise AssertionError('no error')\nexcept TypeError:\n    pass",
        ),
        "The loop returns as soon as a call succeeds. Only the listed exception types are retried, so "
        "unrelated bugs (like a TypeError) surface immediately, and a bare `raise` on the last attempt keeps "
        "the original traceback. In production you'd usually add a delay with backoff between attempts.",
    ),
    PyTask(
        "count_islands",
        "count_islands(grid: list[str]) -> int",
        "counts groups of '#' cells connected horizontally or vertically in a grid of '#' and '.' rows",
        _d('''
            def count_islands(grid: list[str]) -> int:
                """Number of 4-connected groups of '#' cells."""
                rows, cols = len(grid), len(grid[0]) if grid else 0
                seen = set()
                islands = 0
                for r in range(rows):
                    for c in range(cols):
                        if grid[r][c] != "#" or (r, c) in seen:
                            continue
                        islands += 1
                        stack = [(r, c)]
                        seen.add((r, c))
                        while stack:
                            y, x = stack.pop()
                            for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                                ny, nx = y + dy, x + dx
                                if 0 <= ny < rows and 0 <= nx < cols and grid[ny][nx] == "#" and (ny, nx) not in seen:
                                    seen.add((ny, nx))
                                    stack.append((ny, nx))
                return islands
        '''),
        (
            "assert count_islands(['##..', '#..#', '...#']) == 2",
            "assert count_islands(['#.#', '.#.', '#.#']) == 5",
            "assert count_islands([]) == 0",
            "assert count_islands(['....']) == 0",
        ),
        "Every unvisited '#' starts a new island, and a depth-first search with an explicit stack marks all "
        "cells connected to it so they aren't counted again. Each cell is visited once: O(rows x cols). The "
        "explicit stack avoids hitting Python's recursion limit on large grids.",
    ),
    PyTask(
        "merge_sorted",
        "merge_sorted(a: list[int], b: list[int]) -> list[int]",
        "merges two already-sorted lists into one sorted list in linear time",
        _d('''
            def merge_sorted(a: list[int], b: list[int]) -> list[int]:
                """Merge two sorted lists in O(len(a) + len(b))."""
                i = j = 0
                out = []
                while i < len(a) and j < len(b):
                    if a[i] <= b[j]:
                        out.append(a[i])
                        i += 1
                    else:
                        out.append(b[j])
                        j += 1
                out.extend(a[i:])
                out.extend(b[j:])
                return out
        '''),
        (
            "assert merge_sorted([1, 4, 9], [2, 3, 10]) == [1, 2, 3, 4, 9, 10]",
            "assert merge_sorted([], [1]) == [1]",
            "assert merge_sorted([1, 1], [1]) == [1, 1, 1]",
            "assert merge_sorted([], []) == []",
        ),
        "Two pointers walk both lists and always take the smaller head; when one list runs out, the rest of "
        "the other is already sorted and is appended as is. Using `<=` keeps the merge stable.",
        (
            Bug(
                _d("""
                    def merge_sorted(a: list[int], b: list[int]) -> list[int]:
                        i = j = 0
                        out = []
                        while i < len(a) and j < len(b):
                            if a[i] <= b[j]:
                                out.append(a[i])
                                i += 1
                            else:
                                out.append(b[j])
                                j += 1
                        return out
                """),
                "merge_sorted([1, 4, 9], [2, 3, 10])",
                "The loop stops as soon as either list runs out, and the leftover elements of the other list are "
                "dropped (here 9 and 10). Append `a[i:]` and `b[j:]` after the loop.",
            ),
        ),
    ),
    PyTask(
        "caesar",
        "caesar(text: str, shift: int) -> str",
        "applies a Caesar cipher, shifting letters by shift places (wrapping around, keeping case) and "
        "leaving other characters unchanged",
        _d('''
            def caesar(text: str, shift: int) -> str:
                """Shift letters by `shift`, preserving case; other characters unchanged."""
                out = []
                for ch in text:
                    if ch.isascii() and ch.isalpha():
                        base = ord("A") if ch.isupper() else ord("a")
                        out.append(chr(base + (ord(ch) - base + shift) % 26))
                    else:
                        out.append(ch)
                return "".join(out)
        '''),
        (
            "assert caesar('abc', 1) == 'bcd'",
            "assert caesar('XYZ', 3) == 'ABC'",
            "assert caesar('Hello, World!', 13) == 'Uryyb, Jbeyq!'",
            "assert caesar(caesar('Mixed Case', 7), -7) == 'Mixed Case'",
        ),
        "Each letter is converted to 0-25 relative to 'A' or 'a', shifted, wrapped with `% 26` (which also "
        "handles negative shifts in Python) and converted back. Punctuation and spaces pass through.",
        (
            Bug(
                _d("""
                    def caesar(text: str, shift: int) -> str:
                        return "".join(chr(ord(ch) + shift) if ch.isalpha() else ch for ch in text)
                """),
                "caesar('XYZ', 3)",
                "Adding the shift to the character code doesn't wrap around, so 'X' + 3 becomes '[' instead of "
                "'A'. Work relative to 'A' or 'a' and take the result modulo 26.",
            ),
        ),
    ),
    PyTask(
        "lru_like_counter",
        "top_n(counts: dict[str, int], n: int) -> list[tuple[str, int]]",
        "returns the n (key, count) pairs with the highest counts, highest first, ties broken by key alphabetically",
        _d('''
            def top_n(counts: dict[str, int], n: int) -> list[tuple[str, int]]:
                """n highest counts; ties by key."""
                return sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[:n]
        '''),
        (
            "assert top_n({'a': 3, 'b': 5, 'c': 3}, 2) == [('b', 5), ('a', 3)]",
            "assert top_n({'c': 3, 'b': 5, 'a': 3}, 2) == [('b', 5), ('a', 3)]",
            "assert top_n({}, 3) == []",
            "assert top_n({'x': 1}, 5) == [('x', 1)]",
        ),
        "Sorting by `(-count, key)` puts the biggest counts first and breaks ties alphabetically in one "
        "sort; slicing past the end is safe. For a huge dict and small n, `heapq.nsmallest(n, items, key=...)` "
        "avoids sorting everything.",
        (
            Bug(
                _d("""
                    def top_n(counts: dict[str, int], n: int) -> list[tuple[str, int]]:
                        return sorted(counts.items(), key=lambda kv: kv[1], reverse=True)[:n]
                """),
                "top_n({'c': 3, 'b': 5, 'a': 3}, 2)",
                "Sorting by count alone leaves ties in dictionary order, so 'c' beats 'a'. Sort by "
                "`(-count, key)` so equal counts are ordered alphabetically.",
            ),
        ),
    ),
    PyTask(
        "parse_duration",
        "parse_duration(text: str) -> int",
        "converts a duration like '1h30m', '45s' or '2h5s' into a number of seconds, raising ValueError for "
        "anything else",
        _d('''
            import re


            def parse_duration(text: str) -> int:
                """'1h30m15s' -> seconds. Units h, m, s; each at most once, in that order."""
                m = re.fullmatch(r"(?:(\\d+)h)?(?:(\\d+)m)?(?:(\\d+)s)?", text.strip())
                if not text.strip() or not m:
                    raise ValueError(f"bad duration: {text!r}")
                h, mins, s = (int(g) if g else 0 for g in m.groups())
                return h * 3600 + mins * 60 + s
        '''),
        (
            "assert parse_duration('1h30m') == 5400",
            "assert parse_duration('45s') == 45",
            "assert parse_duration('2h5s') == 7205",
            "try:\n    parse_duration('5x')\n    raise AssertionError('no error')\nexcept ValueError:\n    pass",
            "try:\n    parse_duration('')\n    raise AssertionError('no error')\nexcept ValueError:\n    pass",
        ),
        "`re.fullmatch` requires the whole string to match, with each unit optional, so typos like '5x' are "
        "rejected instead of silently ignored. The empty string would match the all-optional pattern, so it's "
        "checked separately.",
    ),
    PyTask(
        "deep_get",
        "deep_get(data: dict, path: str, default=None)",
        "reads a value from nested dicts using a dotted path like 'user.address.city', returning default if "
        "any key is missing",
        _d('''
            def deep_get(data: dict, path: str, default=None):
                """Follow a dotted path through nested dicts."""
                current = data
                for key in path.split("."):
                    if not isinstance(current, dict) or key not in current:
                        return default
                    current = current[key]
                return current
        '''),
        (
            "d = {'user': {'address': {'city': 'Oslo'}}}\nassert deep_get(d, 'user.address.city') == 'Oslo'",
            "assert deep_get({'a': 1}, 'a.b', 'none') == 'none'",
            "assert deep_get({}, 'x') is None",
            "assert deep_get({'a': {'b': 0}}, 'a.b', 5) == 0",
        ),
        "It walks one key at a time and returns the default as soon as a key is missing or the current value "
        "isn't a dict. A stored falsy value like 0 is returned as is, because the check is `key in current`, "
        "not truthiness.",
        (
            Bug(
                _d("""
                    def deep_get(data: dict, path: str, default=None):
                        current = data
                        for key in path.split("."):
                            current = current.get(key)
                            if not current:
                                return default
                        return current
                """),
                "deep_get({'a': {'b': 0}}, 'a.b', 5)",
                "`if not current` treats any falsy value (0, '', False, []) as missing, so a stored 0 returns "
                "the default. Check whether the key exists (`key in current`) instead of the value's truthiness.",
            ),
        ),
    ),
    PyTask(
        "primes_upto",
        "primes_up_to(n: int) -> list[int]",
        "returns all prime numbers less than or equal to n using the Sieve of Eratosthenes",
        _d('''
            def primes_up_to(n: int) -> list[int]:
                """All primes <= n (Sieve of Eratosthenes)."""
                if n < 2:
                    return []
                is_prime = [True] * (n + 1)
                is_prime[0] = is_prime[1] = False
                for p in range(2, int(n ** 0.5) + 1):
                    if is_prime[p]:
                        for multiple in range(p * p, n + 1, p):
                            is_prime[multiple] = False
                return [i for i, flag in enumerate(is_prime) if flag]
        '''),
        (
            "assert primes_up_to(10) == [2, 3, 5, 7]",
            "assert primes_up_to(2) == [2]",
            "assert primes_up_to(1) == []",
            "assert len(primes_up_to(1000)) == 168",
            "assert primes_up_to(49)[-1] == 47",
        ),
        "The sieve crosses out multiples of each prime starting at p*p (smaller multiples were already "
        "crossed out by smaller primes) and only needs primes up to sqrt(n). It runs in O(n log log n).",
        (
            Bug(
                _d("""
                    def primes_up_to(n: int) -> list[int]:
                        if n < 2:
                            return []
                        is_prime = [True] * (n + 1)
                        is_prime[0] = is_prime[1] = False
                        for p in range(2, int(n ** 0.5)):
                            if is_prime[p]:
                                for multiple in range(p * p, n + 1, p):
                                    is_prime[multiple] = False
                        return [i for i, flag in enumerate(is_prime) if flag]
                """),
                "primes_up_to(49)",
                "`range(2, int(n ** 0.5))` stops one short of the square root, so when n is a perfect square "
                "like 49 the prime 7 never sieves and 49 is reported as prime. The bound must include the root: "
                "`int(n ** 0.5) + 1`.",
            ),
        ),
    ),
    PyTask(
        "run_length",
        "rle_encode(s: str) -> str",
        "run-length encodes a string, writing each run as the count followed by the character (e.g. 'aaab' -> '3a1b')",
        _d('''
            from itertools import groupby


            def rle_encode(s: str) -> str:
                """'aaab' -> '3a1b'."""
                return "".join(f"{len(list(group))}{ch}" for ch, group in groupby(s))
        '''),
        (
            "assert rle_encode('aaab') == '3a1b'",
            "assert rle_encode('') == ''",
            "assert rle_encode('abc') == '1a1b1c'",
            "assert rle_encode('zzzzzzzzzzzz') == '12z'",
        ),
        "`itertools.groupby` yields consecutive runs of equal characters, so each run's length and character "
        "can be written directly. Runs longer than 9 just produce multi-digit counts.",
        (
            Bug(
                _d("""
                    def rle_encode(s: str) -> str:
                        out = ""
                        count = 1
                        for i in range(1, len(s)):
                            if s[i] == s[i - 1]:
                                count += 1
                            else:
                                out += str(count) + s[i - 1]
                                count = 1
                        return out
                """),
                "rle_encode('aaab')",
                "The final run is never written, because a run is only flushed when a different character "
                "follows it. After the loop, append the last count and character (when the string isn't "
                "empty), or use `itertools.groupby`.",
            ),
        ),
    ),
    PyTask(
        "validate_email_simple",
        "looks_like_email(s: str) -> bool",
        "does a basic sanity check that a string looks like an email address: exactly one @, a non-empty "
        "local part, and a domain containing a dot that doesn't start or end with one, and no spaces",
        _d('''
            def looks_like_email(s: str) -> bool:
                """A light sanity check, not full RFC 5322 validation."""
                if " " in s or s.count("@") != 1:
                    return False
                local, domain = s.split("@")
                return bool(local) and "." in domain and not domain.startswith(".") and not domain.endswith(".")
        '''),
        (
            "assert looks_like_email('ana@example.com')",
            "assert not looks_like_email('ana@@example.com')",
            "assert not looks_like_email('@example.com')",
            "assert not looks_like_email('ana@example')",
            "assert not looks_like_email('ana @example.com')",
            "assert not looks_like_email('ana@example.')",
        ),
        "It checks only the structure the spec asks for. Full validation per RFC 5322 is far more complex; "
        "in practice the reliable check is sending a confirmation email.",
    ),
    PyTask(
        "batched",
        "batched(items: list, size: int) -> list[list]",
        "splits a list into consecutive batches of the given size (the last batch may be smaller); "
        "size must be positive",
        _d('''
            def batched(items: list, size: int) -> list[list]:
                """Consecutive batches of `size`; the last may be shorter."""
                if size <= 0:
                    raise ValueError("size must be positive")
                return [items[i:i + size] for i in range(0, len(items), size)]
        '''),
        (
            "assert batched([1, 2, 3, 4, 5], 2) == [[1, 2], [3, 4], [5]]",
            "assert batched([], 3) == []",
            "assert batched([1, 2], 5) == [[1, 2]]",
            "try:\n    batched([1], 0)\n    raise AssertionError('no error')\nexcept ValueError:\n    pass",
        ),
        "Stepping the start index by `size` and slicing gives each batch; slicing past the end is safe, so "
        "the short last batch needs no special case. A size of 0 would make `range` raise a confusing error, "
        "so it's checked up front. Python 3.12 also has `itertools.batched`, which yields tuples.",
    ),
    PyTask(
        "matrix_spiral",
        "spiral(matrix: list[list[int]]) -> list[int]",
        "returns the elements of a matrix in clockwise spiral order starting at the top-left",
        _d('''
            def spiral(matrix: list[list[int]]) -> list[int]:
                """Clockwise spiral order."""
                out = []
                top, bottom = 0, len(matrix) - 1
                left, right = 0, (len(matrix[0]) - 1) if matrix else -1
                while top <= bottom and left <= right:
                    out.extend(matrix[top][c] for c in range(left, right + 1))
                    out.extend(matrix[r][right] for r in range(top + 1, bottom + 1))
                    if top < bottom:
                        out.extend(matrix[bottom][c] for c in range(right - 1, left - 1, -1))
                    if left < right:
                        out.extend(matrix[r][left] for r in range(bottom - 1, top, -1))
                    top, bottom, left, right = top + 1, bottom - 1, left + 1, right - 1
                return out
        '''),
        (
            "assert spiral([[1, 2, 3], [4, 5, 6], [7, 8, 9]]) == [1, 2, 3, 6, 9, 8, 7, 4, 5]",
            "assert spiral([[1, 2, 3, 4]]) == [1, 2, 3, 4]",
            "assert spiral([[1], [2], [3]]) == [1, 2, 3]",
            "assert spiral([]) == []",
        ),
        "Four boundaries shrink after each lap: top row left to right, right column down, bottom row right "
        "to left, left column up. The two `if` checks stop a single remaining row or column from being "
        "read twice.",
    ),
    PyTask(
        "two_sum",
        "pair_with_sum(nums: list[int], target: int) -> tuple[int, int] | None",
        "returns the indices (i, j) with i < j of the first pair of numbers that add up to target, or None",
        _d('''
            def pair_with_sum(nums: list[int], target: int) -> tuple[int, int] | None:
                """Indices of two numbers adding to target, in one pass."""
                seen: dict[int, int] = {}
                for j, x in enumerate(nums):
                    if target - x in seen:
                        return seen[target - x], j
                    seen.setdefault(x, j)
                return None
        '''),
        (
            "assert pair_with_sum([2, 7, 11, 15], 9) == (0, 1)",
            "assert pair_with_sum([3, 3], 6) == (0, 1)",
            "assert pair_with_sum([1, 2], 7) is None",
            "assert pair_with_sum([5, 1, 5], 10) == (0, 2)",
            "assert pair_with_sum([5, 1, 6], 10) is None",
        ),
        "A dict maps each value seen so far to its first index, so for each new number the needed partner "
        "is a single lookup: O(n) instead of checking every pair. The partner is looked up before the current "
        "number is stored, so a number is never paired with itself.",
        (
            Bug(
                _d("""
                    def pair_with_sum(nums: list[int], target: int) -> tuple[int, int] | None:
                        seen = {x: i for i, x in enumerate(nums)}
                        for i, x in enumerate(nums):
                            if target - x in seen:
                                return i, seen[target - x]
                        return None
                """),
                "pair_with_sum([5, 1, 6], 10)",
                "Building the whole dict first means a number can find itself: for target 10, the 5 at index 0 "
                "finds its own index and returns (0, 0). Check for the partner before storing the current "
                "number, in one pass.",
            ),
        ),
    ),
    PyTask(
        "slugify",
        "slugify(title: str) -> str",
        "turns a title into a URL slug: lowercase ASCII letters and digits separated by single hyphens, with "
        "no leading or trailing hyphen",
        _d('''
            import re
            import unicodedata


            def slugify(title: str) -> str:
                """'Héllo, World!' -> 'hello-world'."""
                ascii_text = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode()
                return re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-")
        '''),
        (
            "assert slugify('Hello, World!') == 'hello-world'",
            "assert slugify('  Crème Brûlée  ') == 'creme-brulee'",
            "assert slugify('a--b__c') == 'a-b-c'",
            "assert slugify('!!!') == ''",
        ),
        "NFKD normalisation splits accented letters into a base letter plus an accent, and encoding to ASCII "
        "with 'ignore' drops the accents. Then every run of other characters becomes one hyphen and hyphens "
        "at the ends are stripped.",
    ),
    PyTask(
        "moving_average",
        "moving_average(values: list[float], window: int) -> list[float]",
        "returns the averages of each full window of the given size, sliding one step at a time",
        _d('''
            def moving_average(values: list[float], window: int) -> list[float]:
                """Averages of each full sliding window, O(n)."""
                if window <= 0:
                    raise ValueError("window must be positive")
                out = []
                total = 0.0
                for i, v in enumerate(values):
                    total += v
                    if i >= window:
                        total -= values[i - window]
                    if i >= window - 1:
                        out.append(total / window)
                return out
        '''),
        (
            "assert moving_average([1, 2, 3, 4, 5], 2) == [1.5, 2.5, 3.5, 4.5]",
            "assert moving_average([1, 2], 3) == []",
            "assert moving_average([4], 1) == [4.0]",
        ),
        "A running sum adds the newest value and subtracts the one that left the window, so each step is "
        "O(1) instead of re-summing the whole window. Averages start once the first window is full.",
        (
            Bug(
                _d("""
                    def moving_average(values: list[float], window: int) -> list[float]:
                        return [sum(values[i:i + window]) / window for i in range(len(values))]
                """),
                "moving_average([1, 2, 3, 4, 5], 2)",
                "It also averages the partial windows at the end (the last slice has only one element but is "
                "still divided by 2), giving an extra wrong value. Only start windows where a full one fits: "
                "`range(len(values) - window + 1)`.",
            ),
        ),
    ),
    PyTask(
        "invert_dict",
        "invert(d: dict) -> dict",
        "inverts a dict so each value maps to a sorted list of the keys that had it",
        _d('''
            def invert(d: dict) -> dict:
                """{k: v} -> {v: sorted keys with that value}."""
                out: dict = {}
                for k, v in d.items():
                    out.setdefault(v, []).append(k)
                return {v: sorted(ks) for v, ks in out.items()}
        '''),
        (
            "assert invert({'a': 1, 'b': 2, 'c': 1}) == {1: ['a', 'c'], 2: ['b']}",
            "assert invert({}) == {}",
        ),
        "Values can repeat, so each one maps to a list of keys rather than a single key (a plain "
        "`{v: k for k, v in d.items()}` would silently keep only the last key).",
        (
            Bug(
                _d("""
                    def invert(d: dict) -> dict:
                        return {v: [k] for k, v in d.items()}
                """),
                "invert({'a': 1, 'b': 2, 'c': 1})",
                "When two keys share a value, the comprehension overwrites the first entry, so 'a' disappears. "
                "Collect keys per value with `setdefault(v, []).append(k)`.",
            ),
        ),
    ),
    PyTask(
        "read_csv_totals",
        "totals_by_column(csv_text: str, group: str, value: str) -> dict[str, float]",
        "parses CSV text with a header row and sums the numeric column `value` for each distinct entry of "
        "column `group`",
        _d('''
            import csv
            import io


            def totals_by_column(csv_text: str, group: str, value: str) -> dict[str, float]:
                """Sum `value` per distinct `group` in CSV text with a header."""
                totals: dict[str, float] = {}
                for row in csv.DictReader(io.StringIO(csv_text)):
                    totals[row[group]] = totals.get(row[group], 0.0) + float(row[value])
                return totals
        '''),
        (
            "data = 'region,sales\\nnorth,10\\nsouth,5\\nnorth,2.5\\n'\n"
            "assert totals_by_column(data, 'region', 'sales') == {'north': 12.5, 'south': 5.0}",
            "data = 'name,city,amount\\n\"Smith, J\",Rome,3\\nLee,Rome,4\\n'\n"
            "assert totals_by_column(data, 'city', 'amount') == {'Rome': 7.0}",
        ),
        '`csv.DictReader` handles the header and quoted fields (a name like "Smith, J" contains a comma), '
        "which splitting lines on ',' by hand would get wrong.",
        (
            Bug(
                _d("""
                    def totals_by_column(csv_text: str, group: str, value: str) -> dict[str, float]:
                        lines = csv_text.strip().splitlines()
                        header = lines[0].split(",")
                        gi, vi = header.index(group), header.index(value)
                        totals = {}
                        for line in lines[1:]:
                            parts = line.split(",")
                            totals[parts[gi]] = totals.get(parts[gi], 0.0) + float(parts[vi])
                        return totals
                """),
                "totals_by_column('name,city,amount\\n\"Smith, J\",Rome,3\\n', 'city', 'amount')",
                "Splitting each line on ',' breaks quoted fields that contain commas, so the columns shift. Use "
                "the `csv` module, which understands quoting.",
            ),
        ),
    ),
    PyTask(
        "memo_fib",
        "ways_to_climb(n: int) -> int",
        "returns the number of distinct ways to climb n stairs taking 1 or 2 steps at a time",
        _d('''
            def ways_to_climb(n: int) -> int:
                """Ways to climb n stairs with steps of 1 or 2 (iterative DP)."""
                if n < 0:
                    return 0
                a, b = 1, 1  # ways for 0 and 1 stairs
                for _ in range(n):
                    a, b = b, a + b
                return a
        '''),
        (
            "assert ways_to_climb(0) == 1",
            "assert ways_to_climb(1) == 1",
            "assert ways_to_climb(4) == 5",
            "assert ways_to_climb(40) == 165580141",
        ),
        "The last move is either 1 or 2 steps, so ways(n) = ways(n-1) + ways(n-2): the Fibonacci recurrence. "
        "Keeping only the last two values makes it O(n) time and O(1) memory; the naive recursive version is "
        "exponential and is far too slow for n = 40.",
        clumsy=_d("""
            def ways_to_climb(n: int) -> int:
                if n < 0:
                    return 0
                if n == 0 or n == 1:
                    return 1
                table = {}
                table[0] = 1
                table[1] = 1
                i = 2
                while i <= n:
                    table[i] = table[i - 1] + table[i - 2]
                    i = i + 1
                return table[n]
        """),
    ),
    PyTask(
        "compress_ranges",
        "summarize_ranges(nums: list[int]) -> list[str]",
        "summarises a sorted list of distinct integers as ranges, like [0,1,2,4,5,7] -> ['0-2', '4-5', '7']",
        _d('''
            def summarize_ranges(nums: list[int]) -> list[str]:
                """Sorted distinct ints -> ['a-b', 'c', ...]."""
                out = []
                i = 0
                while i < len(nums):
                    j = i
                    while j + 1 < len(nums) and nums[j + 1] == nums[j] + 1:
                        j += 1
                    out.append(str(nums[i]) if i == j else f"{nums[i]}-{nums[j]}")
                    i = j + 1
                return out
        '''),
        (
            "assert summarize_ranges([0, 1, 2, 4, 5, 7]) == ['0-2', '4-5', '7']",
            "assert summarize_ranges([]) == []",
            "assert summarize_ranges([3]) == ['3']",
            "assert summarize_ranges([-2, -1, 1]) == ['-2--1', '1']",
        ),
        "For each start, `j` extends while the next number is exactly one more; then the run from `i` to "
        "`j` is written as a single number or a range, and scanning continues after it.",
    ),
    PyTask(
        "date_weekday",
        "weekday_name(iso_date: str) -> str",
        "returns the English weekday name (e.g. 'Monday') for an ISO date string",
        _d('''
            from datetime import date

            DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


            def weekday_name(iso_date: str) -> str:
                """'2024-01-01' -> 'Monday'."""
                return DAYS[date.fromisoformat(iso_date).weekday()]
        '''),
        (
            "assert weekday_name('2024-01-01') == 'Monday'",
            "assert weekday_name('2000-02-29') == 'Tuesday'",
            "assert weekday_name('2026-11-24') == 'Tuesday'",
        ),
        "`date.weekday()` returns 0 for Monday through 6 for Sunday, which indexes the list. "
        "`strftime('%A')` would also work but depends on the locale.",
    ),
    PyTask(
        "matrix_multiply",
        "matmul(a: list[list[float]], b: list[list[float]]) -> list[list[float]]",
        "multiplies two matrices given as lists of rows, raising ValueError if the shapes don't match",
        _d('''
            def matmul(a: list[list[float]], b: list[list[float]]) -> list[list[float]]:
                """Matrix product a @ b."""
                if not a or not b or len(a[0]) != len(b):
                    raise ValueError("shapes do not match")
                cols = list(zip(*b))
                return [[sum(x * y for x, y in zip(row, col)) for col in cols] for row in a]
        '''),
        (
            "assert matmul([[1, 2], [3, 4]], [[5, 6], [7, 8]]) == [[19, 22], [43, 50]]",
            "assert matmul([[1, 2, 3]], [[1], [1], [1]]) == [[6]]",
            "try:\n    matmul([[1, 2]], [[1, 2]])\n    raise AssertionError('no error')\nexcept ValueError:\n    pass",
        ),
        "Each output cell is the dot product of a row of `a` with a column of `b`; transposing `b` once with "
        "`zip(*b)` makes the columns easy to iterate. The inner dimensions must agree, which is checked first. "
        "For real numeric work, NumPy's `a @ b` is much faster.",
        (
            Bug(
                _d("""
                    def matmul(a, b):
                        return [[sum(x * y for x, y in zip(ra, rb)) for rb in b] for ra in a]
                """),
                "matmul([[1, 2], [3, 4]], [[5, 6], [7, 8]])",
                "It multiplies rows of `a` with rows of `b`, but a matrix product needs rows of `a` with "
                "columns of `b`. Transpose `b` first (`cols = list(zip(*b))`) and pair rows with columns.",
            ),
        ),
    ),
    PyTask(
        "safe_int_list",
        "parse_ints(text: str) -> list[int]",
        "parses a comma-separated string of integers, ignoring empty items and surrounding spaces, and raising "
        "ValueError naming the first bad item",
        _d('''
            def parse_ints(text: str) -> list[int]:
                """'1, 2,,3' -> [1, 2, 3]; ValueError names the bad item."""
                out = []
                for item in text.split(","):
                    item = item.strip()
                    if not item:
                        continue
                    try:
                        out.append(int(item))
                    except ValueError:
                        raise ValueError(f"not an integer: {item!r}") from None
                return out
        '''),
        (
            "assert parse_ints('1, 2,,3') == [1, 2, 3]",
            "assert parse_ints('') == []",
            "assert parse_ints(' -4 ') == [-4]",
            "try:\n    parse_ints('1, x')\n    raise AssertionError('no error')\nexcept ValueError as e:\n"
            "    assert 'x' in str(e)",
        ),
        "Each item is stripped and empty ones skipped, so stray commas and spaces are fine. Re-raising with "
        "the offending item makes the error message useful, and `from None` hides the less helpful original.",
        extension=Extension(
            "Can it also accept ranges like '3-6' (inclusive)? Negative single numbers should still work.",
            _d('''
                import re

                _RANGE = re.compile(r"(-?\\d+)\\s*-\\s*(-?\\d+)")


                def parse_ints(text: str) -> list[int]:
                    """'1, 3-5' -> [1, 3, 4, 5]; ValueError names the bad item."""
                    out = []
                    for item in text.split(","):
                        item = item.strip()
                        if not item:
                            continue
                        m = _RANGE.fullmatch(item)
                        try:
                            if m:
                                lo, hi = int(m.group(1)), int(m.group(2))
                                if lo > hi:
                                    raise ValueError
                                out.extend(range(lo, hi + 1))
                            else:
                                out.append(int(item))
                        except ValueError:
                            raise ValueError(f"not an integer or range: {item!r}") from None
                    return out
            '''),
            (
                "assert parse_ints('1, 3-5') == [1, 3, 4, 5]",
                "assert parse_ints('-2') == [-2]",
                "assert parse_ints('-3--1') == [-3, -2, -1]",
                "try:\n    parse_ints('5-2')\n    raise AssertionError('no error')\nexcept ValueError:\n    pass",
            ),
            "A range is matched with a regex that allows a minus sign on either end, so '-2' is still read as "
            "a single negative number while '-3--1' is a range. A reversed range like '5-2' is rejected "
            "rather than silently returning nothing.",
        ),
    ),
    PyTask(
        "frequency_sort",
        "sort_by_frequency(items: list[str]) -> list[str]",
        "returns the distinct items sorted by how often they appear (most frequent first), ties alphabetical",
        _d('''
            from collections import Counter


            def sort_by_frequency(items: list[str]) -> list[str]:
                """Distinct items, most frequent first, ties alphabetical."""
                counts = Counter(items)
                return sorted(counts, key=lambda x: (-counts[x], x))
        '''),
        (
            "assert sort_by_frequency(['b', 'a', 'b', 'c', 'a', 'b']) == ['b', 'a', 'c']",
            "assert sort_by_frequency([]) == []",
            "assert sort_by_frequency(['y', 'x']) == ['x', 'y']",
        ),
        "`Counter` counts in one pass, and sorting the distinct keys by `(-count, item)` orders by frequency "
        "with alphabetical tie-breaking.",
    ),
    PyTask(
        "levenshtein",
        "edit_distance(a: str, b: str) -> int",
        "returns the Levenshtein distance between two strings (the minimum number of single-character "
        "insertions, deletions or substitutions)",
        _d('''
            def edit_distance(a: str, b: str) -> int:
                """Levenshtein distance with a two-row DP table."""
                prev = list(range(len(b) + 1))
                for i, ca in enumerate(a, 1):
                    cur = [i]
                    for j, cb in enumerate(b, 1):
                        cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
                    prev = cur
                return prev[-1]
        '''),
        (
            "assert edit_distance('kitten', 'sitting') == 3",
            "assert edit_distance('', 'abc') == 3",
            "assert edit_distance('same', 'same') == 0",
            "assert edit_distance('flaw', 'lawn') == 2",
        ),
        "Dynamic programming: cell (i, j) is the distance between the first i characters of `a` and the first "
        "j of `b`, taking the cheapest of delete, insert, or substitute (free when the characters match). "
        "Only the previous row is needed, so memory is O(len(b)) and time O(len(a) x len(b)).",
    ),
    PyTask(
        "bank_account",
        "class Account",
        "is a bank account class with deposit(amount), withdraw(amount) and a balance property; amounts must "
        "be positive and a withdrawal larger than the balance raises ValueError without changing the balance",
        _d('''
            class Account:
                """A minimal bank account."""

                def __init__(self, balance: float = 0.0):
                    if balance < 0:
                        raise ValueError("opening balance cannot be negative")
                    self._balance = balance

                @property
                def balance(self) -> float:
                    return self._balance

                def deposit(self, amount: float) -> None:
                    if amount <= 0:
                        raise ValueError("deposit must be positive")
                    self._balance += amount

                def withdraw(self, amount: float) -> None:
                    if amount <= 0:
                        raise ValueError("withdrawal must be positive")
                    if amount > self._balance:
                        raise ValueError("insufficient funds")
                    self._balance -= amount
        '''),
        (
            "a = Account(10)\na.deposit(5)\na.withdraw(3)\nassert a.balance == 12",
            "a = Account()\ntry:\n    a.withdraw(1)\n    raise AssertionError('no error')\nexcept ValueError:\n"
            "    pass\nassert a.balance == 0",
            "a = Account()\ntry:\n    a.deposit(-5)\n    raise AssertionError('no error')\n"
            "except ValueError:\n    pass",
        ),
        "The balance is stored in a private attribute and exposed through a read-only property, so callers "
        "can't set it directly. Every check happens before the balance changes, so a failed withdrawal leaves "
        "it untouched. For real money, use `decimal.Decimal` instead of floats to avoid rounding errors.",
    ),
]

# --------------------------------------------------------------------------
# SQL (verified by running against SQLite) and JavaScript (verified with Node)
# --------------------------------------------------------------------------

SQL_SCHEMA = _d("""
    CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, country TEXT NOT NULL);
    CREATE TABLE orders (
        id INTEGER PRIMARY KEY,
        customer_id INTEGER NOT NULL REFERENCES customers(id),
        ordered_on TEXT NOT NULL,
        total REAL NOT NULL
    );
""")

SQL_DATA = _d("""
    INSERT INTO customers VALUES (1, 'Ana', 'PT'), (2, 'Bo', 'SE'), (3, 'Chen', 'PT'), (4, 'Dara', 'IE');
    INSERT INTO orders VALUES
        (1, 1, '2025-01-05', 120.0), (2, 1, '2025-02-11', 80.0), (3, 2, '2025-02-20', 45.5),
        (4, 3, '2025-03-02', 300.0), (5, 3, '2025-03-15', 20.0), (6, 3, '2025-04-01', 60.0);
""")


@dataclass(frozen=True)
class SqlTask:
    ask: str
    query: str
    expected: tuple  # rows, in order
    explain: str


SQL_TASKS: list[SqlTask] = [
    SqlTask(
        "total amount spent per customer, including customers with no orders (as 0), highest first",
        _d("""
            SELECT c.name, COALESCE(SUM(o.total), 0) AS spent
            FROM customers AS c
            LEFT JOIN orders AS o ON o.customer_id = c.id
            GROUP BY c.id, c.name
            ORDER BY spent DESC, c.name;
        """),
        (("Chen", 380.0), ("Ana", 200.0), ("Bo", 45.5), ("Dara", 0)),
        "A LEFT JOIN keeps customers without orders (their order columns are NULL), and COALESCE turns the "
        "NULL sum into 0. Grouping by the id as well as the name keeps two customers with the same name apart.",
    ),
    SqlTask(
        "customers who have placed more than one order, with their order count",
        _d("""
            SELECT c.name, COUNT(*) AS orders
            FROM customers AS c
            JOIN orders AS o ON o.customer_id = c.id
            GROUP BY c.id, c.name
            HAVING COUNT(*) > 1
            ORDER BY orders DESC, c.name;
        """),
        (("Chen", 3), ("Ana", 2)),
        "WHERE filters rows before grouping; HAVING filters the groups after aggregation, which is what a "
        "condition on COUNT(*) needs.",
    ),
    SqlTask(
        "monthly revenue (month as YYYY-MM and the sum of order totals), in month order",
        _d("""
            SELECT substr(ordered_on, 1, 7) AS month, SUM(total) AS revenue
            FROM orders
            GROUP BY month
            ORDER BY month;
        """),
        (("2025-01", 120.0), ("2025-02", 125.5), ("2025-03", 320.0), ("2025-04", 60.0)),
        "Dates are stored as ISO text, so the first seven characters are the year and month. In PostgreSQL "
        "you'd write `to_char(ordered_on, 'YYYY-MM')` or `date_trunc('month', ordered_on)` on a date column.",
    ),
    SqlTask(
        "each customer's largest single order (name and amount), only for customers who have orders",
        _d("""
            SELECT c.name, MAX(o.total) AS largest
            FROM customers AS c
            JOIN orders AS o ON o.customer_id = c.id
            GROUP BY c.id, c.name
            ORDER BY largest DESC;
        """),
        (("Chen", 300.0), ("Ana", 120.0), ("Bo", 45.5)),
        "An inner JOIN drops customers without orders, and MAX per group gives each one's largest order.",
    ),
    SqlTask(
        "customers who have never placed an order",
        _d("""
            SELECT c.name
            FROM customers AS c
            WHERE NOT EXISTS (SELECT 1 FROM orders AS o WHERE o.customer_id = c.id)
            ORDER BY c.name;
        """),
        (("Dara",),),
        "NOT EXISTS checks for a matching order per customer. It's safer than `NOT IN (SELECT customer_id "
        "...)`, which returns no rows at all if the subquery ever produces a NULL.",
    ),
    SqlTask(
        "the number of customers and the total revenue per country, countries with the most revenue first",
        _d("""
            SELECT c.country, COUNT(DISTINCT c.id) AS customers, COALESCE(SUM(o.total), 0) AS revenue
            FROM customers AS c
            LEFT JOIN orders AS o ON o.customer_id = c.id
            GROUP BY c.country
            ORDER BY revenue DESC;
        """),
        (("PT", 2, 580.0), ("SE", 1, 45.5), ("IE", 1, 0)),
        "After the join, a customer with several orders appears on several rows, so COUNT(DISTINCT c.id) is "
        "needed to count customers rather than orders.",
    ),
    SqlTask(
        "each order with a running total of revenue in date order",
        _d("""
            SELECT id, ordered_on, total,
                   SUM(total) OVER (ORDER BY ordered_on, id) AS running_total
            FROM orders
            ORDER BY ordered_on, id;
        """),
        (
            (1, "2025-01-05", 120.0, 120.0),
            (2, "2025-02-11", 80.0, 200.0),
            (3, "2025-02-20", 45.5, 245.5),
            (4, "2025-03-02", 300.0, 545.5),
            (5, "2025-03-15", 20.0, 565.5),
            (6, "2025-04-01", 60.0, 625.5),
        ),
        "A window function sums over all rows up to the current one in the given order without collapsing "
        "rows the way GROUP BY does. Including `id` in the ORDER BY makes ties on the same date deterministic.",
    ),
    SqlTask(
        "each customer's most recent order date",
        _d("""
            SELECT c.name, MAX(o.ordered_on) AS last_order
            FROM customers AS c
            JOIN orders AS o ON o.customer_id = c.id
            GROUP BY c.id, c.name
            ORDER BY last_order DESC;
        """),
        (("Chen", "2025-04-01"), ("Bo", "2025-02-20"), ("Ana", "2025-02-11")),
        "ISO dates sort correctly as text, so MAX gives the latest date per customer.",
    ),
]


@dataclass(frozen=True)
class JsTask:
    ask: str
    code: str
    tests: str  # uses node's assert module
    explain: str


JS_TASKS: list[JsTask] = [
    JsTask(
        "a JavaScript function `groupBy(items, keyFn)` that returns an object mapping each key to the array of "
        "items that produced it",
        _d("""
            function groupBy(items, keyFn) {
              const groups = {};
              for (const item of items) {
                const key = keyFn(item);
                (groups[key] ??= []).push(item);
              }
              return groups;
            }
        """),
        "assert.deepStrictEqual(groupBy([1, 2, 3, 4], (n) => (n % 2 ? 'odd' : 'even')), "
        "{ odd: [1, 3], even: [2, 4] });\nassert.deepStrictEqual(groupBy([], (x) => x), {});",
        "`??=` creates the array the first time a key is seen. Modern runtimes also ship `Object.groupBy`, "
        "which does the same thing.",
    ),
    JsTask(
        "a JavaScript function `debounce(fn, ms)` that returns a function which delays calling `fn` until "
        "`ms` milliseconds have passed since the last call",
        _d("""
            function debounce(fn, ms) {
              let timer;
              return function (...args) {
                clearTimeout(timer);
                timer = setTimeout(() => fn.apply(this, args), ms);
              };
            }
        """),
        "let calls = [];\nconst d = debounce((x) => calls.push(x), 20);\nd(1); d(2); d(3);\n"
        "setTimeout(() => { assert.deepStrictEqual(calls, [3]); }, 60);",
        "Each call cancels the pending timer and starts a new one, so `fn` runs once, with the latest "
        "arguments, after the calls stop. Using a regular `function` keeps `this` for method use.",
    ),
    JsTask(
        "a JavaScript function `chunk(arr, size)` that splits an array into arrays of length `size` "
        "(the last may be shorter)",
        _d("""
            function chunk(arr, size) {
              if (!Number.isInteger(size) || size <= 0) throw new RangeError('size must be a positive integer');
              const out = [];
              for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
              return out;
            }
        """),
        "assert.deepStrictEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);\n"
        "assert.deepStrictEqual(chunk([], 3), []);\nassert.throws(() => chunk([1], 0), RangeError);",
        "`slice` never reads past the end, so the short last chunk needs no special case. A size of 0 would "
        "loop forever, so it's rejected up front.",
    ),
    JsTask(
        "a JavaScript function `uniqueBy(items, keyFn)` that removes items whose key was already seen, keeping "
        "the first one",
        _d("""
            function uniqueBy(items, keyFn) {
              const seen = new Set();
              return items.filter((item) => {
                const key = keyFn(item);
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
              });
            }
        """),
        "assert.deepStrictEqual(uniqueBy([{id: 1}, {id: 2}, {id: 1, x: 1}], (o) => o.id), [{id: 1}, {id: 2}]);",
        "A `Set` of keys makes each check O(1), and `filter` keeps the original order.",
    ),
    JsTask(
        "an async JavaScript function `fetchWithTimeout(promiseFactory, ms)` that resolves with the promise's "
        "value, or rejects with an Error('timeout') if it takes longer than `ms`",
        _d("""
            async function fetchWithTimeout(promiseFactory, ms) {
              let timer;
              const timeout = new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('timeout')), ms);
              });
              try {
                return await Promise.race([promiseFactory(), timeout]);
              } finally {
                clearTimeout(timer);
              }
            }
        """),
        "(async () => {\n  const slow = () => new Promise((r) => setTimeout(() => r('late'), 50));\n"
        "  const fast = () => Promise.resolve('ok');\n  assert.strictEqual(await fetchWithTimeout(fast, 20), 'ok');\n"
        "  await assert.rejects(fetchWithTimeout(slow, 10), /timeout/);\n})();",
        "`Promise.race` settles with whichever finishes first. The `finally` clears the timer so a fast result "
        "doesn't leave a pending timeout keeping the process alive. With `fetch`, an `AbortController` would "
        "also cancel the request itself.",
    ),
    JsTask(
        "a JavaScript function `capitalizeWords(s)` that capitalizes the first letter of every word",
        _d("""
            function capitalizeWords(s) {
              return s.replace(/\\b\\p{L}/gu, (ch) => ch.toUpperCase());
            }
        """),
        "assert.strictEqual(capitalizeWords('hello big world'), 'Hello Big World');\n"
        "assert.strictEqual(capitalizeWords(''), '');",
        "The regex matches a letter at the start of each word; the `u` flag enables Unicode property escapes "
        "like `\\p{L}` so accented letters count too.",
    ),
]

# --------------------------------------------------------------------------
# verification (each program runs in a separate isolated interpreter)
# --------------------------------------------------------------------------

_RUNNER = r"""
import json, signal, sys, traceback

def _alarm(*_):
    raise TimeoutError("timed out")

signal.signal(signal.SIGALRM, _alarm)
results = []
for prog in json.load(sys.stdin):
    ns = {"__name__": "__task__"}
    out = {"ok": True, "value": None, "error": None}
    signal.setitimer(signal.ITIMER_REAL, prog.get("timeout", 3))
    try:
        exec(prog["code"], ns)
        if prog.get("expr"):
            out["value"] = repr(eval(prog["expr"], ns))
    except BaseException as e:
        out["ok"] = False
        out["error"] = f"{type(e).__name__}: {e}" if str(e) else type(e).__name__
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
    results.append(out)
json.dump(results, sys.stdout)
"""


def run_programs(programs: list[dict]) -> list[dict]:
    """Run ``{"code", "expr"?, "timeout"?}`` programs in one isolated child interpreter (3 s each by default)."""
    if not programs:
        return []
    with tempfile.TemporaryDirectory() as tmp:
        p = subprocess.run(
            [sys.executable, "-I", "-c", _RUNNER],
            input=json.dumps(programs),
            capture_output=True,
            text=True,
            cwd=tmp,
            timeout=30 + sum(p.get("timeout", 3) for p in programs),
        )
    if p.returncode != 0:
        raise RuntimeError(f"code runner failed: {p.stderr[-2000:]}")
    return json.loads(p.stdout)


def _tests(t: PyTask | Extension) -> str:
    return "\n".join(t.tests) + "\n"


@dataclass
class Verified:
    """What actually happened when each part of a task ran."""

    solution_ok: bool
    clumsy_ok: bool
    bug_symptoms: list[str | None]  # None: the bug didn't show (row is dropped)
    tests_catch_bug: list[bool]
    extension_ok: bool


def verify_py_tasks(tasks: list[PyTask]) -> dict[str, Verified]:
    progs: list[dict] = []
    index: list[tuple[str, str, int]] = []

    def add(name: str, part: str, i: int, code: str, expr: str | None = None) -> None:
        index.append((name, part, i))
        progs.append({"code": code, "expr": expr})

    for t in tasks:
        add(t.name, "solution", 0, t.code + "\n" + _tests(t))
        if t.clumsy:
            add(t.name, "clumsy", 0, t.clumsy + "\n" + _tests(t))
        for i, b in enumerate(t.bugs):
            add(t.name, "bug_call", i, b.code, b.call)
            add(t.name, "bug_ref", i, t.code, b.call)
            add(t.name, "bug_tests", i, b.code + "\n" + _tests(t))
        if t.extension:
            add(t.name, "extension", 0, t.extension.code + "\n" + _tests(t.extension))
    results = run_programs(progs)
    by: dict[tuple[str, str, int], dict] = dict(zip(index, results, strict=True))
    out: dict[str, Verified] = {}
    for t in tasks:
        symptoms: list[str | None] = []
        catches: list[bool] = []
        for i, b in enumerate(t.bugs):
            bug, ref = by[(t.name, "bug_call", i)], by[(t.name, "bug_ref", i)]
            if not ref["ok"]:
                symptoms.append(None)
            elif not bug["ok"]:
                symptoms.append(f"`{b.call}` raises `{bug['error']}`")
            elif bug["value"] != ref["value"]:
                symptoms.append(f"`{b.call}` returns `{bug['value']}`, but it should be `{ref['value']}`")
            else:
                symptoms.append(None)
            catches.append(not by[(t.name, "bug_tests", i)]["ok"])
        out[t.name] = Verified(
            solution_ok=by[(t.name, "solution", 0)]["ok"],
            clumsy_ok=bool(t.clumsy) and by[(t.name, "clumsy", 0)]["ok"],
            bug_symptoms=symptoms,
            tests_catch_bug=catches,
            extension_ok=bool(t.extension) and by[(t.name, "extension", 0)]["ok"],
        )
    return out


# --------------------------------------------------------------------------
# mutation bugs: realistic one-token mistakes, kept only when the tests catch them
# --------------------------------------------------------------------------

# (pattern, replacement, what goes wrong). Each is applied at one place in one line; the
# explanation is about that exact line, so it is true of the mutant shown.
_MUTATIONS: list[tuple[str, str, str]] = [
    (r" >= ", " > ", "`>` leaves out a value exactly equal to the boundary; the condition needs `>=`."),
    (r" > ", " >= ", "`>=` also lets in a value exactly equal to the boundary; it has to be strictly `>`."),
    (r" <= ", " < ", "`<` leaves out a value exactly equal to the boundary; the condition needs `<=`."),
    (r" < ", " <= ", "`<=` also lets in a value exactly equal to the boundary; it has to be strictly `<`."),
    (r" \+ 1\b", "", "the `+ 1` is missing, so the value comes out one too small (an off-by-one error)."),
    (r" - 1\b", "", "the `- 1` is missing, so the value comes out one too large (an off-by-one error)."),
    (r"\bmax\(", "min(", "it calls `min` where it needs `max`."),
    (r"\bmin\(", "max(", "it calls `max` where it needs `min`."),
    (r" and ", " or ", "`or` accepts the case when either condition holds, but both have to hold (`and`)."),
    (r" or ", " and ", "`and` requires both conditions, but either one is enough (`or`)."),
    (r"reverse=True", "reverse=False", "the sort runs in ascending order; it needs `reverse=True` for largest first."),
    (r"\.lower\(\)", "", "the `.lower()` call is missing, so upper- and lower-case text are treated as different."),
    (r"\.strip\(\)", "", "the `.strip()` call is missing, so surrounding whitespace is kept."),
    (r" \+= ", " = ", "`=` overwrites the running value on every pass instead of adding to it with `+=`."),
    (r"\[-1\]", "[0]", "`[0]` takes the first element, but this needs the last one, `[-1]`."),
    (r" // ", " / ", "`/` is true division and gives a float; this needs floor division, `//`."),
    (r"\bnot ", "", "the `not` is missing, so the condition is inverted."),
    (r"\.append\((\w+)\)", r".insert(0, \1)", "`insert(0, ...)` puts each item at the front, reversing the order."),
    (
        r", 0\) \+ ",
        ", 1) + ",
        "the default for a missing key is `1` instead of `0`, so every total starts one too high.",
    ),
]


def _code_lines(code: str) -> list[int]:
    """Indexes of lines that hold code (not the def line, a docstring or a comment)."""
    out: list[int] = []
    in_doc = False
    for i, line in enumerate(code.splitlines()):
        s = line.strip()
        quotes = s.count('"""') + s.count("'''")
        if in_doc or quotes:
            if quotes == 1:
                in_doc = not in_doc
            continue
        if not s or s.startswith(("#", "def ", "class ", "@")):
            continue
        out.append(i)
    return out


def _mutants(code: str) -> list[tuple[str, str, str]]:
    """(mutant code, mutated line, why) for every single-place mutation that still parses."""
    import ast
    import re

    lines = code.splitlines()
    out: list[tuple[str, str, str]] = []
    for i in _code_lines(code):
        for pat, rep, why in _MUTATIONS:
            for m in re.finditer(pat, lines[i]):
                new = lines[i][: m.start()] + m.expand(rep) + lines[i][m.end() :]
                mutant = "\n".join(lines[:i] + [new] + lines[i + 1 :]) + "\n"
                try:
                    ast.parse(mutant)
                except SyntaxError:
                    continue
                out.append((mutant, new.strip(), why))
    return out


def _demo_calls(tests: tuple[str, ...]) -> list[str]:
    """The call on the left of ``assert call == expected`` lines: what a user would try."""
    import ast

    calls: list[str] = []
    for line in tests:
        if "\n" in line:
            continue
        try:
            node = ast.parse(line).body[0]
        except SyntaxError:
            continue
        if isinstance(node, ast.Assert) and isinstance(node.test, ast.Compare):
            left = node.test.left
            if isinstance(left, ast.Call) and isinstance(node.test.ops[0], ast.Eq | ast.Is):
                seg = ast.get_source_segment(line, left)
                if seg:
                    calls.append(seg)
    return calls


def mutation_bugs(tasks: list[PyTask], per_task: int = 2) -> dict[str, list[Bug]]:
    """Up to ``per_task`` realistic bugs per task, each a one-token change of the solution that
    the task's own tests catch and that a demo call shows (the row quotes that call's result)."""
    cands: list[tuple[PyTask, str, str, str]] = []
    for t in tasks:
        if t.sig.startswith("class "):
            continue
        for mutant, line, why in _mutants(t.code):
            cands.append((t, mutant, line, why))
    # 1. The tests must catch the mutant (a short limit: a mutant may loop forever).
    first = run_programs([{"code": m + "\n" + _tests(t), "timeout": 0.15} for t, m, _, _ in cands])
    caught = [c for c, r in zip(cands, first, strict=True) if not r["ok"] and "TimeoutError" not in str(r["error"])]
    # 2. A demo call where the mutant's result differs from the solution's.
    progs, where = [], []
    for k, (t, m, _, _) in enumerate(caught):
        for call in _demo_calls(t.tests):
            where.append((k, call))
            progs.append({"code": m, "expr": call, "timeout": 0.15})
            progs.append({"code": t.code, "expr": call, "timeout": 0.15})
    res = run_programs(progs)
    shown: dict[int, str] = {}
    for j, (k, call) in enumerate(where):
        bug, ref = res[2 * j], res[2 * j + 1]
        if k in shown or not ref["ok"] or "TimeoutError" in str(bug["error"]):
            continue
        if not bug["ok"] or bug["value"] != ref["value"]:
            shown[k] = call
    out: dict[str, list[Bug]] = {}
    used_rules: dict[str, set[str]] = {}
    for k, (t, m, line, why) in enumerate(caught):
        if k not in shown or len(out.get(t.name, [])) >= per_task or why in used_rules.get(t.name, set()):
            continue
        used_rules.setdefault(t.name, set()).add(why)
        text = f"The problem is this line:\n\n{_py(line)}\n\n{why[0].upper() + why[1:]}"
        out.setdefault(t.name, []).append(Bug(m, shown[k], text))
    return out


def verify_sql(task: SqlTask) -> bool:
    db = sqlite3.connect(":memory:")
    try:
        db.executescript(SQL_SCHEMA + SQL_DATA)
        rows = db.execute(task.query).fetchall()
    except sqlite3.Error:
        return False
    finally:
        db.close()
    return tuple(tuple(r) for r in rows) == task.expected


def node_available() -> bool:
    return shutil.which("node") is not None


def verify_js(task: JsTask) -> bool:
    if not node_available():
        return False
    src = "const assert = require('node:assert');\n" + task.code + "\n" + task.tests + "\n"
    with tempfile.TemporaryDirectory() as tmp:
        try:
            p = subprocess.run(["node", "-e", src], capture_output=True, text=True, cwd=tmp, timeout=20)
        except subprocess.TimeoutExpired:
            return False
    return p.returncode == 0


# --------------------------------------------------------------------------
# turning tasks into conversations
# --------------------------------------------------------------------------


def _py(code: str) -> str:
    return f"```python\n{code.rstrip()}\n```"


def _what(t: PyTask) -> str:
    return (
        f"a class `{t.sig.split()[-1]}` that {t.desc}"
        if t.sig.startswith("class ")
        else (f"a Python function `{t.sig}` that {t.desc}")
    )


_WRITE_ASKS = [
    "Write {what}.",
    "Can you write {what}?",
    "I need {what}. Please keep it simple and readable.",
    "Implement {what}.",
    "Write {what}. Add a docstring and type hints.",
    "Could you give me {what}? A short explanation of how it works would help too.",
    "{What_cap}, please.",
]

_WRITE_INTROS = ["", "Here's one way to do it:", "Here's an implementation:", "Here you go:", ""]


def _example_lines(t: PyTask) -> str:
    """Up to two simple asserts from the tests, shown as usage examples."""
    simple = [x for x in t.tests if x.startswith("assert ") and "\n" not in x][:2]
    return "\n".join(simple)


def _write_row(t: PyTask, r: random.Random) -> Conversation:
    what = _what(t)
    ask = r.choice(_WRITE_ASKS).format(what=what, What_cap=what[0].upper() + what[1:])
    intro = r.choice(_WRITE_INTROS)
    parts = [intro] if intro else []
    parts.append(_py(t.code))
    parts.append(f"**How it works:** {t.explain}")
    ex = _example_lines(t)
    if ex and r.random() < 0.6:
        parts.append("Quick check:\n\n" + _py(ex))
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": "\n\n".join(parts)}]


_FIX_ASKS = [
    "This is supposed to be {what}, but {symptom}. What's wrong?\n\n{code}",
    "{code}\n\n{symptom_cap}. Can you fix it?",
    "My function has a bug: {symptom}. It should be {what}.\n\n{code}",
    "Why does this fail? {symptom_cap}.\n\n{code}",
]


def _fix_row(t: PyTask, b: Bug, symptom: str, r: random.Random) -> Conversation:
    what = _what(t)
    ask = r.choice(_FIX_ASKS).format(
        what=what, symptom=symptom, symptom_cap=symptom[0].upper() + symptom[1:], code=_py(b.code)
    )
    reply = f"{b.why}\n\nFixed version:\n\n{_py(t.code)}"
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": reply}]


_TEST_ASKS = [
    "Write tests for this function using plain `assert` statements. Cover the edge cases.\n\n{code}",
    "Can you write some assert-based tests for this?\n\n{code}",
    "{code}\n\nGive me a few tests (plain asserts, no framework) that would catch mistakes in this.",
]


def _tests_row(t: PyTask, r: random.Random) -> Conversation:
    ask = r.choice(_TEST_ASKS).format(code=_py(t.code))
    body = "\n".join(t.tests)
    reply = (
        "These tests cover the normal case and the edge cases (empty input, boundaries, error handling where "
        f"the function has it):\n\n{_py(body)}\n\nRun the file after the function definition; any failure "
        "raises an `AssertionError` that points at the line. With pytest, put each group in a `test_...` "
        "function and the same asserts work unchanged."
    )
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": reply}]


_REFACTOR_ASKS = [
    "Can you clean this up? It works, but it's hard to read.\n\n{code}",
    "Refactor this to be more Pythonic without changing what it does.\n\n{code}",
    "{code}\n\nThis is slow and clunky. Can you improve it while keeping the behaviour the same?",
]


def _refactor_row(t: PyTask, r: random.Random) -> Conversation:
    ask = r.choice(_REFACTOR_ASKS).format(code=_py(t.clumsy or ""))
    reply = f"Same behaviour, cleaner code:\n\n{_py(t.code)}\n\n**What changed:** {t.explain}"
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": reply}]


_EXPLAIN_ASKS = [
    "What does this code do?\n\n{code}",
    "Can you explain how this works?\n\n{code}",
    "{code}\n\nExplain this to me step by step.",
]


def _explain_row(t: PyTask, r: random.Random) -> Conversation:
    ask = r.choice(_EXPLAIN_ASKS).format(code=_py(t.code))
    what = _what(t).replace("a Python function", "This is a function").replace("a class", "This is a class")
    reply = f"{what[0].upper() + what[1:]}.\n\n{t.explain}"
    ex = _example_lines(t)
    if ex:
        reply += f"\n\nFor example:\n\n{_py(ex)}"
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": reply}]


def _extend_row(t: PyTask, r: random.Random) -> Conversation:
    e = t.extension
    assert e is not None
    first = _write_row(t, r)
    return first + [
        {"role": "user", "content": e.ask},
        {"role": "assistant", "content": f"{e.note}\n\n{_py(e.code)}"},
    ]


def _sql_row(t: SqlTask, r: random.Random) -> Conversation:
    schema = SQL_SCHEMA.strip()
    ask = r.choice(
        [
            "Given these tables:\n\n```sql\n{s}\n```\n\nWrite a SQL query for the {a}.",
            "```sql\n{s}\n```\n\nI need a query that returns the {a}.",
            "Write SQL to get the {a}. Schema:\n\n```sql\n{s}\n```",
        ]
    ).format(s=schema, a=t.ask)
    reply = f"```sql\n{t.query.rstrip()}\n```\n\n{t.explain}"
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": reply}]


def _js_row(t: JsTask, r: random.Random) -> Conversation:
    ask = r.choice(["Write {a}.", "Can you write {a}?", "I need {a}."]).format(a=t.ask)
    reply = f"```javascript\n{t.code.rstrip()}\n```\n\n{t.explain}"
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": reply}]


# --------------------------------------------------------------------------
# the mix
# --------------------------------------------------------------------------

# Kind -> share of the rows.
KIND_SHARES = {
    "write": 0.3,
    "fix": 0.2,
    "tests": 0.08,
    "refactor": 0.05,
    "explain": 0.07,
    "extend": 0.03,
    "sql": 0.07,
    "javascript": 0.06,
    "languages": 0.14,  # C, C++, Rust, Bash, TypeScript (code_langs.py)
}


@cache
def all_py_tasks() -> tuple[PyTask, ...]:
    """``PY_TASKS`` plus the ``code_bank`` tasks, each with its mutation bugs added (run once)."""
    from neuralgtr.synthetic.code_bank import bank_tasks

    tasks = PY_TASKS + bank_tasks()
    auto = mutation_bugs(tasks)
    return tuple(replace(t, bugs=t.bugs + tuple(auto.get(t.name, ()))) for t in tasks)


@cache
def _checked_tasks() -> tuple[tuple[PyTask, Verified], ...]:
    tasks = all_py_tasks()
    checks = verify_py_tasks(list(tasks))
    return tuple((t, checks[t.name]) for t in tasks)


@cache
def _other_checks() -> tuple[tuple[SqlTask, ...], tuple[JsTask, ...]]:
    return tuple(s for s in SQL_TASKS if verify_sql(s)), tuple(j for j in JS_TASKS if verify_js(j))


def _candidates(r: random.Random) -> dict[str, list[Callable[[random.Random], Conversation]]]:
    """Every verified row maker, by kind (unverifiable parts are left out here)."""
    makers: dict[str, list[Callable[[random.Random], Conversation]]] = {k: [] for k in KIND_SHARES}
    for t, v in _checked_tasks():
        if not v.solution_ok:
            continue
        makers["write"].append(lambda rr, t=t: _write_row(t, rr))
        makers["explain"].append(lambda rr, t=t: _explain_row(t, rr))
        if v.clumsy_ok:
            makers["refactor"].append(lambda rr, t=t: _refactor_row(t, rr))
        for b, symptom in zip(t.bugs, v.bug_symptoms, strict=True):
            if symptom:
                makers["fix"].append(lambda rr, t=t, b=b, s=symptom: _fix_row(t, b, s, rr))
        if t.bugs and all(v.tests_catch_bug):
            makers["tests"].append(lambda rr, t=t: _tests_row(t, rr))
        if v.extension_ok:
            makers["extend"].append(lambda rr, t=t: _extend_row(t, rr))
    sqls, jss = _other_checks()
    for s in sqls:
        makers["sql"].append(lambda rr, s=s: _sql_row(s, rr))
    for j in jss:
        makers["javascript"].append(lambda rr, j=j: _js_row(j, rr))
    from neuralgtr.synthetic import code_langs  # C, C++, Rust, Bash, TypeScript: built and run with the real toolchain

    by_name = {t.name: t for t in code_langs.LANG_TASKS}
    for name, res in code_langs.verify_lang_tasks().items():
        t = by_name[name]
        if not res.ok:
            continue
        makers["languages"].append(lambda rr, t=t: code_langs.write_row(t, rr))
        makers["languages"].append(lambda rr, t=t: code_langs.explain_row(t, rr))
        if res.bug_output:
            makers["languages"].append(lambda rr, t=t, o=res.bug_output: code_langs.fix_row(t, o, rr))
    return makers


# At most this many rows per (task, kind), each worded differently: more copies of the same
# solution teach the template rather than the skill (docs/models/data.md#hygiene-dedup-and-decontamination).
REPEATS_PER_TASK = 3


def code_conversations(n: int, seed: int = 0) -> list[Conversation]:
    """Up to ``n`` coding conversations, every shown program run first; kinds mixed by ``KIND_SHARES``.

    Kinds with no verified rows (e.g. JavaScript without Node) give their share to the others.
    Each (task, kind) appears at most ``REPEATS_PER_TASK`` times, so a small bank returns fewer
    than ``n`` rows; ``code_capacity()`` says how many it can give.
    """
    r = random.Random(seed)
    makers = _candidates(r)
    budget = {(k, i): REPEATS_PER_TASK for k, ms in makers.items() for i in range(len(ms))}
    out: list[Conversation] = []
    seen: set[str] = set()
    while len(out) < n:
        kinds = [k for k in KIND_SHARES if any(budget[(k, i)] for i in range(len(makers[k])))]
        if not kinds:
            break
        kind = r.choices(kinds, [KIND_SHARES[k] for k in kinds])[0]
        i = r.choice([i for i in range(len(makers[kind])) if budget[(kind, i)]])
        conv = None
        for _ in range(8):  # a new wording, if the templates allow one
            cand = makers[kind][i](r)
            if json.dumps(cand) not in seen:
                conv = cand
                break
        budget[(kind, i)] -= 1
        if conv is None:
            continue
        seen.add(json.dumps(conv))
        out.append(conv)
    r.shuffle(out)
    return out


def code_capacity() -> int:
    """The most rows ``code_conversations`` can return with the current bank."""
    makers = _candidates(random.Random(0))
    return REPEATS_PER_TASK * sum(len(ms) for ms in makers.values())


def code_tasks() -> list[dict]:
    """Prompts with their checks, for self-distilled reasoning traces (A4): run the base on
    ``prompt``, append its code to ``tests`` and keep the trace only if that passes."""
    return [{"name": t.name, "prompt": f"Write {_what(t)}.", "tests": _tests(t)} for t in all_py_tasks()]
