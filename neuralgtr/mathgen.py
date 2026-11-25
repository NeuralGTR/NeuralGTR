"""Synthetic math and reasoning conversations for SFT, every answer checked (v8 plan A3).

Each family draws fresh numbers, writes a worked solution step by step, and ends with a
final ``Answer:`` line (the format the ``math`` eval reads). The answer is computed once in
the worked solution and again by an independent check (brute-force enumeration, substitution
back into the equation, exact fractions), and a problem whose two results disagree is
dropped, so no wrong answer reaches the training data.

Families: percentages, discounts and tax, percent change, speed/distance/time, clock time,
work rates, ratios, averages, linear equations, two-variable systems, quadratics with integer
roots, simple and compound interest, unit conversions, areas and perimeters, dice and coin
probability (by enumeration), drawing without replacement, counting (permutations and
combinations), arithmetic series, mixtures, ages, unit prices, LCM schedules, weekday
arithmetic and number sequences.

Wording and numbers are kept apart from the ``math`` eval (``skill_evals.py``); the export's
overlap check (``decontam.py``) drops anything that still comes close. ``math_problems``
exposes question + answer pairs for the self-distilled reasoning traces (A4).
"""

from __future__ import annotations

import itertools
import math
import random
from collections.abc import Callable
from dataclasses import dataclass
from fractions import Fraction

Conversation = list[dict[str, str]]

NAMES = ["Amara", "Jonas", "Priya", "Mateo", "Yuki", "Sofia", "Kwame", "Lena", "Omar", "Ingrid", "Ravi", "Chloe",
         "Tomás", "Aisha", "Felix", "Mei", "Diego", "Hana", "Nikolai", "Zara"]  # fmt: skip


@dataclass(frozen=True)
class Problem:
    question: str
    steps: list[str]
    answer: Fraction | int | float | str  # what the solution states
    check: Fraction | int | float | str  # computed independently
    unit: str = ""  # shown after the number in the final line, e.g. "km"


def fmt(x: Fraction | int | float | str) -> str:
    """A number as a person would write it: integers plain, else up to 4 decimals, no trailing zeros."""
    if isinstance(x, str):
        return x
    if isinstance(x, Fraction) and x.denominator == 1:
        x = int(x)
    if isinstance(x, int):
        return f"{x:,}" if abs(x) >= 10_000 else str(x)
    v = float(x)
    if v.is_integer():
        return fmt(int(v))
    s = f"{v:,.4f}" if abs(v) >= 10_000 else f"{v:.4f}"
    return s.rstrip("0").rstrip(".")


def money(x: Fraction | float) -> str:
    return f"${float(x):,.2f}"


def _agree(a, b) -> bool:
    if isinstance(a, str) or isinstance(b, str):
        return str(a) == str(b)
    return math.isclose(float(a), float(b), rel_tol=1e-9, abs_tol=1e-9)


# --------------------------------------------------------------------------
# families: each returns a Problem; `check` is computed a second, independent way
# --------------------------------------------------------------------------


def _discount(r: random.Random) -> Problem:
    item = r.choice(["jacket", "lamp", "pair of boots", "backpack", "blender", "desk chair", "tennis racket"])
    price = r.choice([24, 36, 48, 60, 75, 80, 90, 120, 150, 180, 240])
    off = r.choice([10, 15, 20, 25, 30, 40])
    tax = r.choice([5, 6, 8, 12, 20])
    after = Fraction(price) * (100 - off) / 100
    final = after * (100 + tax) / 100
    q = (
        f"A {item} costs ${price}. It's on sale for {off}% off, and {tax}% tax is charged on the sale price. "
        "How much do you pay?"
    )
    steps = [
        f"Discount: {off}% of ${price} = {money(Fraction(price) * off / 100)}, so the sale price is {money(after)}.",
        f"Tax: {tax}% of {money(after)} = {money(after * tax / 100)}.",
        f"Total: {money(after)} + {money(after * tax / 100)} = {money(final)}.",
    ]
    check = price * (1 - off / 100) * (1 + tax / 100)
    return Problem(q, steps, round(float(final), 2), round(check, 2), "dollars")


def _percent_change(r: random.Random) -> Problem:
    thing = r.choice(["a club's membership count", "a town's population", "the number of website visitors per day",
                      "the number of books a library lent out", "a bakery's weekly orders"])  # fmt: skip
    old = r.choice([200, 250, 400, 500, 800, 1200, 1500, 2000, 2500])
    pct = r.choice([-30, -25, -20, -12, -10, -5, 4, 8, 15, 20, 35, 50])
    new = Fraction(old) * (100 + pct) / 100
    q = f"Last year {thing} was {old}. This year it is {fmt(new)}. What is the percentage change?"
    diff = new - old
    steps = [
        f"Change: {fmt(new)} - {old} = {fmt(diff)}.",
        f"Relative to the old value: {fmt(diff)} / {old} = {fmt(diff / old)}.",
        f"As a percentage: {fmt(diff / old)} x 100 = {fmt(diff / old * 100)}%"
        + (" (a decrease)." if diff < 0 else " (an increase)."),
    ]
    check = (float(new) / old - 1) * 100
    return Problem(q, steps, diff / old * 100, check, "%")


def _speed(r: random.Random) -> Problem:
    who = r.choice(NAMES)
    mode = r.choice(["cycles", "drives", "runs", "rows"])
    speed = {"cycles": r.choice([12, 15, 18, 20, 24]), "drives": r.choice([45, 50, 60, 72, 80, 90]),
             "runs": r.choice([8, 9, 10, 12]), "rows": r.choice([4, 5, 6])}[mode]  # fmt: skip
    minutes = r.choice([20, 30, 40, 45, 50, 75, 90, 100, 135])
    dist = Fraction(speed) * minutes / 60
    q = f"{who} {mode} at a steady {speed} km/h for {minutes} minutes. How far does {who} go, in km?"
    steps = [
        f"{minutes} minutes = {minutes}/60 = {fmt(Fraction(minutes, 60))} hours.",
        f"Distance = speed x time = {speed} x {fmt(Fraction(minutes, 60))} = {fmt(dist)} km.",
    ]
    check = sum(speed / 60 for _ in range(minutes))  # one minute at a time
    return Problem(q, steps, dist, check, "km")


def _avg_speed(r: random.Random) -> Problem:
    a, b = r.sample([30, 40, 45, 60, 72, 80, 90, 120], 2)
    d = r.choice([60, 90, 120, 180, 240, 360])
    q = (
        f"A delivery van goes {d} km from the depot to a client at {a} km/h and comes back the same way at "
        f"{b} km/h. What is its average speed for the round trip, in km/h?"
    )
    t1, t2 = Fraction(d, a), Fraction(d, b)
    avg = Fraction(2 * d) / (t1 + t2)
    steps = [
        f"Out: {d} / {a} = {fmt(t1)} h. Back: {d} / {b} = {fmt(t2)} h.",
        f"Total distance {2 * d} km over {fmt(t1 + t2)} h.",
        f"Average speed = {2 * d} / {fmt(t1 + t2)} = {fmt(avg)} km/h. (Not the plain average of {a} and {b}, "
        "because more time is spent at the slower speed.)",
    ]
    check = 2 * a * b / (a + b)  # harmonic mean
    return Problem(q, steps, avg, check, "km/h")


def _clock(r: random.Random) -> Problem:
    h1, m1 = r.randint(5, 13), r.choice([0, 5, 10, 15, 20, 25, 35, 45, 50, 55])
    dur = r.randint(35, 400)
    total = h1 * 60 + m1 + dur
    h2, m2 = divmod(total, 60)
    q = (
        f"A ferry crossing starts at {h1:02d}:{m1:02d} and arrives at {h2 % 24:02d}:{m2:02d} the same day. "
        "How long is the crossing, in minutes?"
    )
    steps = [
        f"From {h1:02d}:{m1:02d} to {h2:02d}:00 is {(h2 - h1) * 60 - m1} minutes.",
        f"Then {m2} more minutes to {h2:02d}:{m2:02d}: {(h2 - h1) * 60 - m1} + {m2} = {dur} minutes"
        f" ({dur // 60} h {dur % 60} min).",
    ]
    check = (h2 * 60 + m2) - (h1 * 60 + m1)
    return Problem(q, steps, dur, check, "minutes")


def _work(r: random.Random) -> Problem:
    a, b = r.sample([2, 3, 4, 5, 6, 8, 10, 12], 2)
    task = r.choice(["fill a tank", "paint a fence", "sort the mail", "clear a field"])
    q = f"One machine can {task} in {a} hours and another in {b} hours. Working together, how many hours do they take?"
    rate = Fraction(1, a) + Fraction(1, b)
    steps = [
        f"Rates: 1/{a} and 1/{b} of the job per hour.",
        f"Together: 1/{a} + 1/{b} = {rate.numerator}/{rate.denominator} of the job per hour.",
        f"Time = 1 / ({rate.numerator}/{rate.denominator}) = {rate.denominator}/{rate.numerator} "
        f"= {fmt(1 / rate)} hours.",
    ]
    check = a * b / (a + b)
    return Problem(q, steps, 1 / rate, check, "hours")


def _ratio(r: random.Random) -> Problem:
    x, y = r.sample(NAMES, 2)
    a, b = r.choice([(2, 3), (3, 5), (1, 4), (4, 5), (5, 7), (3, 7), (2, 9)])
    total = (a + b) * r.choice([12, 15, 20, 25, 40, 60, 100])
    q = f"{x} and {y} share ${total} in the ratio {a}:{b}. How much does {y} get?"
    part = Fraction(total, a + b)
    steps = [
        f"The ratio has {a} + {b} = {a + b} parts.",
        f"One part is ${total} / {a + b} = ${fmt(part)}.",
        f"{y} gets {b} parts: {b} x ${fmt(part)} = ${fmt(part * b)}.",
    ]
    check = next(y_ for y_ in range(total + 1) if (total - y_) * b == y_ * a)  # brute force y's share
    return Problem(q, steps, part * b, check, "dollars")


def _missing_score(r: random.Random) -> Problem:
    who = r.choice(NAMES)
    n = r.randint(3, 6)
    scores = [r.randint(60, 95) for _ in range(n)]
    target = r.randint(max(scores) - 10, max(scores) + 3)
    need = target * (n + 1) - sum(scores)
    if not 0 <= need <= 100:
        return _missing_score(r)
    q = (
        f"{who}'s test scores so far are {', '.join(map(str, scores))}. What score does {who} need on the next "
        f"test to average exactly {target}?"
    )
    steps = [
        f"For an average of {target} over {n + 1} tests the total must be {target} x {n + 1} = {target * (n + 1)}.",
        f"The current total is {' + '.join(map(str, scores))} = {sum(scores)}.",
        f"Needed: {target * (n + 1)} - {sum(scores)} = {need}.",
    ]
    check = next(s for s in range(101) if Fraction(sum(scores) + s, n + 1) == target)
    return Problem(q, steps, need, check)


def _linear(r: random.Random) -> Problem:
    x = r.randint(-9, 15)
    a, c = r.choice([2, 3, 4, 5, 6, 7]), r.choice([1, 2, 3])
    b = r.randint(-20, 20)
    while a == c:
        c = r.choice([1, 2, 3])
    e = a * x + b - c * x  # a*x + b = c*x + e

    def side(k: int, m: int) -> str:
        sign = "+" if m >= 0 else "-"
        kx_ = "x" if k == 1 else f"{k}x"
        return f"{kx_} {sign} {abs(m)}" if m else kx_

    q = f"Solve for x: {side(a, b)} = {side(c, e)}."
    k = a - c
    kx = "x" if k == 1 else f"{k}x"
    steps = [
        f"Subtract {'x' if c == 1 else f'{c}x'} from both sides: {kx} {'+' if b >= 0 else '-'} {abs(b)} = {e}.",
        f"Move the constant: {kx} = {e} {'-' if b >= 0 else '+'} {abs(b)} = {e - b}.",
    ]
    if k != 1:
        steps.append(f"Divide by {k}: x = {e - b} / {k} = {fmt(Fraction(e - b, k))}.")
    steps.append(f"Check: the left side is {a * x + b} and the right side is {c * x + e}.")
    check = next(v for v in range(-50, 51) if a * v + b == c * v + e)
    return Problem(q, steps, Fraction(e - b, a - c), check)


def _system(r: random.Random) -> Problem:
    x, y = r.randint(1, 30), r.randint(1, 30)
    p1, p2 = r.choice([(2, 3), (3, 5), (4, 7), (5, 9), (6, 11)])
    item1, item2 = r.choice([("adult tickets", "child tickets"), ("notebooks", "pens"), ("apples", "pears"),
                             ("small boxes", "large boxes")])  # fmt: skip
    n, total = x + y, p1 * x + p2 * y
    q = (
        f"A shop sold {n} items in total, {item1} at ${p1} each and {item2} at ${p2} each, for ${total}. "
        f"How many {item2} were sold?"
    )
    steps = [
        f"Let a = {item1}, b = {item2}. Then a + b = {n} and {p1}a + {p2}b = {total}.",
        f"From the first, a = {n} - b. Substitute: {p1}({n} - b) + {p2}b = {total}, "
        f"so {p1 * n} + {p2 - p1}b = {total}.",
        f"{p2 - p1}b = {total - p1 * n}, so b = {fmt(Fraction(total - p1 * n, p2 - p1))}.",
        f"Check: a = {x}, and {p1} x {x} + {p2} x {y} = {total}.",
    ]
    check = next(b for b in range(n + 1) if p1 * (n - b) + p2 * b == total)
    return Problem(q, steps, Fraction(total - p1 * n, p2 - p1), check, item2)


def _quadratic(r: random.Random) -> Problem:
    r1, r2 = r.sample(range(-9, 10), 2)
    b, c = -(r1 + r2), r1 * r2

    def term(k: int, s: str) -> str:
        if k == 0:
            return ""
        return f" {'+' if k > 0 else '-'} {abs(k) if abs(k) != 1 or not s else ''}{s}"

    q = f"Find the larger solution of x^2{term(b, 'x')}{term(c, '')} = 0."
    big, small = max(r1, r2), min(r1, r2)
    steps = [
        f"Look for two numbers that multiply to {c} and add to {b}: {-r1} and {-r2}.",
        f"So (x {'-' if r1 >= 0 else '+'} {abs(r1)})(x {'-' if r2 >= 0 else '+'} {abs(r2)}) = 0, "
        f"giving x = {r1} or x = {r2}.",
        f"The larger solution is {big}.",
    ]
    disc = b * b - 4 * c
    check = (-b + math.isqrt(disc)) // 2
    if small == big:
        return _quadratic(r)
    return Problem(q, steps, big, check)


def _interest(r: random.Random) -> Problem:
    p = r.choice([500, 1000, 1500, 2500, 4000, 5000, 8000])
    rate = r.choice([2, 3, 4, 6, 7, 8])
    years = r.choice([2, 3, 4, 5])
    if r.random() < 0.5:
        amount = Fraction(p) * Fraction(100 + rate, 100) ** years
        q = (
            f"You deposit ${p:,} at {rate}% a year, compounded annually, and add nothing more. "
            f"What is the balance after {years} years?"
        )
        steps = [
            f"Each year multiplies the balance by 1.{rate:02d}.",
            f"After {years} years: {p:,} x 1.{rate:02d}^{years} = {money(amount)}.",
        ]
        bal = float(p)
        for _ in range(years):
            bal += bal * rate / 100
        return Problem(q, steps, round(float(amount), 2), round(bal, 2), "dollars")
    interest = Fraction(p * rate * years, 100)
    q = f"How much simple interest does ${p:,} earn at {rate}% a year over {years} years?"
    steps = [f"Simple interest = principal x rate x years = {p:,} x {rate}/100 x {years} = {money(interest)}."]
    return Problem(q, steps, interest, sum(p * rate / 100 for _ in range(years)), "dollars")


CONVERSIONS = [
    ("miles", "kilometres", Fraction(1609344, 1000000)),
    ("pounds", "kilograms", Fraction(45359237, 100000000)),
    ("inches", "centimetres", Fraction(254, 100)),
    ("US gallons", "litres", Fraction(3785411784, 1000000000)),
    ("feet", "metres", Fraction(3048, 10000)),
]


def _convert(r: random.Random) -> Problem:
    if r.random() < 0.3:
        c = r.choice([-40, -10, 0, 15, 20, 25, 30, 37, 100])
        f = Fraction(c) * 9 / 5 + 32
        q = f"What is {c} °C in degrees Fahrenheit?"
        steps = [f"F = C x 9/5 + 32 = {c} x 1.8 + 32 = {fmt(f)}."]
        return Problem(q, steps, f, c * 1.8 + 32, "°F")
    a, b, k = r.choice(CONVERSIONS)
    v = r.choice([3, 5, 12, 26.2, 40, 65, 150])
    out = Fraction(v).limit_denominator(10) * k
    q = f"Convert {fmt(v)} {a} to {b}. Round to two decimal places."
    steps = [
        f"1 {a[:-1] if a.endswith('s') else a} = {fmt(k)} {b}.",
        f"{fmt(v)} x {fmt(k)} = {fmt(out)} ≈ {float(out):.2f} {b}.",
    ]
    return Problem(q, steps, round(float(out), 2), round(v * float(k), 2), b)


def _area(r: random.Random) -> Problem:
    shape = r.choice(["room", "triangle", "circle"])
    if shape == "room":
        w, l_ = r.randint(3, 9), r.randint(4, 12)
        tile = r.choice([Fraction(1, 4), Fraction(1, 2)])
        q = (
            f"A room is {w} m by {l_} m. Square floor tiles are {fmt(tile)} m on a side. How many tiles cover the "
            "floor exactly?"
        )
        n = (w / tile) * (l_ / tile)
        steps = [
            f"Tiles along the width: {w} / {fmt(tile)} = {fmt(w / tile)}.",
            f"Along the length: {l_} / {fmt(tile)} = {fmt(l_ / tile)}.",
            f"Total: {fmt(w / tile)} x {fmt(l_ / tile)} = {fmt(n)} tiles.",
        ]
        return Problem(q, steps, n, (w * l_) / (tile * tile), "tiles")
    if shape == "triangle":
        a, b = r.choice([(3, 4), (5, 12), (8, 15), (6, 8), (7, 24), (9, 12)])
        c = math.isqrt(a * a + b * b)
        q = f"A right triangle has legs of {a} cm and {b} cm. What is its perimeter?"
        steps = [
            f"Hypotenuse: sqrt({a}^2 + {b}^2) = sqrt({a * a + b * b}) = {c} cm.",
            f"Perimeter: {a} + {b} + {c} = {a + b + c} cm.",
        ]
        return Problem(q, steps, a + b + c, a + b + math.hypot(a, b), "cm")
    rad = r.choice([2, 3, 5, 7, 10])
    q = f"What is the area of a circle with radius {rad} m? Round to two decimal places."
    area = math.pi * rad * rad
    steps = [f"Area = pi x r^2 = pi x {rad}^2 = {rad * rad}pi ≈ {area:.2f} m^2."]
    return Problem(q, steps, round(area, 2), round(math.pi * rad**2, 2), "m^2")


def _dice(r: random.Random) -> Problem:
    sides = r.choice([6, 6, 8])
    kind = r.choice(["at least", "exactly", "less than"])
    target = r.randint(4, 2 * sides - 2)
    outcomes = list(itertools.product(range(1, sides + 1), repeat=2))
    test = {"at least": lambda s: s >= target, "exactly": lambda s: s == target, "less than": lambda s: s < target}[
        kind
    ]
    good = [o for o in outcomes if test(sum(o))]
    p = Fraction(len(good), len(outcomes))
    q = (
        f"Two fair {sides}-sided dice are rolled. What is the probability that the total is {kind} {target}? "
        "Give it as a fraction."
    )
    steps = [
        f"There are {sides} x {sides} = {len(outcomes)} equally likely outcomes.",
        f"Outcomes with a total {kind} {target}: {len(good)}.",
        f"Probability = {len(good)}/{len(outcomes)} = {p.numerator}/{p.denominator}"
        + (f" ≈ {float(p):.4f}." if p.denominator != 1 else "."),
    ]
    # Independent check: count by the first die.
    count = sum(1 for d1 in range(1, sides + 1) for d2 in range(1, sides + 1) if test(d1 + d2))
    ans = f"{p.numerator}/{p.denominator}"
    chk = Fraction(count, sides * sides)
    return Problem(q, steps, ans, f"{chk.numerator}/{chk.denominator}")


def _coins(r: random.Random) -> Problem:
    n = r.randint(3, 6)
    k = r.randint(1, n - 1)
    q = f"A fair coin is tossed {n} times. What is the probability of getting exactly {k} heads? Give it as a fraction."
    ways = math.comb(n, k)
    p = Fraction(ways, 2**n)
    steps = [
        f"Each sequence of {n} tosses has probability 1/2^{n} = 1/{2**n}.",
        f"Sequences with exactly {k} heads: C({n}, {k}) = {ways}.",
        f"Probability = {ways}/{2**n} = {p.numerator}/{p.denominator}.",
    ]
    brute = Fraction(sum(1 for s in itertools.product("HT", repeat=n) if s.count("H") == k), 2**n)
    return Problem(q, steps, f"{p.numerator}/{p.denominator}", f"{brute.numerator}/{brute.denominator}")


def _draw(r: random.Random) -> Problem:
    red, blue = r.randint(2, 7), r.randint(2, 7)
    q = (
        f"A bag holds {red} red and {blue} blue marbles. Two are drawn without putting the first back. "
        "What is the probability that both are red? Give it as a fraction."
    )
    tot = red + blue
    p = Fraction(red, tot) * Fraction(red - 1, tot - 1)
    steps = [
        f"First red: {red}/{tot}. Then {red - 1} red remain out of {tot - 1}: {red - 1}/{tot - 1}.",
        f"Both: {red}/{tot} x {red - 1}/{tot - 1} = {p.numerator}/{p.denominator}.",
    ]
    bag = ["r"] * red + ["b"] * blue
    pairs = list(itertools.permutations(range(tot), 2))
    brute = Fraction(sum(1 for i, j in pairs if bag[i] == bag[j] == "r"), len(pairs))
    return Problem(q, steps, f"{p.numerator}/{p.denominator}", f"{brute.numerator}/{brute.denominator}")


def _counting(r: random.Random) -> Problem:
    if r.random() < 0.5:
        n, k = r.randint(6, 12), r.randint(2, 4)
        q = f"A club has {n} members. In how many ways can it choose a committee of {k} (order doesn't matter)?"
        ans = math.comb(n, k)
        steps = [
            f"This is a combination: C({n}, {k}) = {n}! / ({k}! x {n - k}!).",
            f"= {' x '.join(str(n - i) for i in range(k))} / {math.factorial(k)} = {ans}.",
        ]
        return Problem(q, steps, ans, sum(1 for _ in itertools.combinations(range(n), k)))
    n, k = r.randint(5, 10), r.randint(2, 3)
    q = (
        f"{n} runners finish a race. How many different ways can the gold, silver and bronze medals be awarded?"
        if k == 3
        else (
            f"From {n} candidates, a president and a vice-president are chosen. "
            "How many different pairs of office holders are possible?"
        )
    )
    ans = math.perm(n, k)
    steps = [f"Order matters, so this is a permutation: {' x '.join(str(n - i) for i in range(k))} = {ans}."]
    return Problem(q, steps, ans, sum(1 for _ in itertools.permutations(range(n), k)))


def _series(r: random.Random) -> Problem:
    first, diff, n = r.randint(1, 20), r.randint(2, 9), r.randint(8, 40)
    last = first + (n - 1) * diff
    q = (
        f"Seats in a theatre are arranged so the first row has {first} seats and each row has {diff} more than "
        f"the row in front. With {n} rows, how many seats are there?"
    )
    total = n * (first + last) // 2
    steps = [
        f"Row {n} has {first} + ({n} - 1) x {diff} = {last} seats.",
        f"Sum of an arithmetic series: n x (first + last) / 2 = {n} x ({first} + {last}) / 2 = {total}.",
    ]
    return Problem(q, steps, total, sum(first + i * diff for i in range(n)), "seats")


def _mixture(r: random.Random) -> Problem:
    v1, c1 = r.choice([2, 3, 4, 5]), r.choice([10, 20, 30, 40])
    v2, c2 = r.choice([1, 2, 3, 6]), r.choice([50, 60, 70, 80])
    q = (
        f"{v1} litres of a {c1}% salt solution are mixed with {v2} litres of a {c2}% salt solution. "
        "What is the salt concentration of the mixture, in percent?"
    )
    salt = Fraction(v1 * c1 + v2 * c2, 100)
    conc = salt / (v1 + v2) * 100
    steps = [
        f"Salt: {v1} x {c1}% = {fmt(Fraction(v1 * c1, 100))} L and {v2} x {c2}% = {fmt(Fraction(v2 * c2, 100))} L, "
        f"{fmt(salt)} L in all.",
        f"Total volume: {v1 + v2} L.",
        f"Concentration: {fmt(salt)} / {v1 + v2} = {fmt(conc / 100)} = {fmt(conc)}%.",
    ]
    return Problem(q, steps, conc, (v1 * c1 + v2 * c2) / (v1 + v2), "%")


def _ages(r: random.Random) -> Problem:
    parent, child = r.sample(NAMES, 2)
    c_age = r.randint(4, 15)
    k = r.choice([3, 4, 5])
    p_age = k * c_age
    years = r.randint(3, 12)
    q = (
        f"{parent} is {k} times as old as {child}. In {years} years, the sum of their ages will be "
        f"{p_age + c_age + 2 * years}. How old is {child} now?"
    )
    s = p_age + c_age + 2 * years
    steps = [
        f"Let {child}'s age be c, so {parent} is {k}c.",
        f"In {years} years: (c + {years}) + ({k}c + {years}) = {s}, so {k + 1}c + {2 * years} = {s}.",
        f"{k + 1}c = {s - 2 * years}, c = {fmt(Fraction(s - 2 * years, k + 1))}.",
    ]
    check = next(c for c in range(100) if (c + years) + (k * c + years) == s)
    return Problem(q, steps, Fraction(s - 2 * years, k + 1), check, "years")


def _unit_price(r: random.Random) -> Problem:
    item = r.choice(["olive oil", "rice", "laundry detergent", "coffee"])
    unit = "ml" if item in ("olive oil", "laundry detergent") else "g"
    s1, s2 = r.choice([(500, 750), (250, 1000), (400, 1200), (750, 2000)])
    pr1 = Fraction(r.randint(150, 600), 100)
    pr2 = pr1 * Fraction(s2, s1) * Fraction(r.choice([80, 85, 90, 95, 105, 110]), 100)
    pr2 = Fraction(round(pr2 * 100), 100)
    q = (
        f"A {s1} {unit} pack of {item} costs {money(pr1)} and a {s2} {unit} pack costs {money(pr2)}. "
        f"Which is cheaper per {unit}: the small or the large pack?"
    )
    u1, u2 = pr1 / s1, pr2 / s2
    if u1 == u2:
        return _unit_price(r)
    best = "small" if u1 < u2 else "large"
    steps = [
        f"Small: {money(pr1)} / {s1} = ${float(u1) * 100:.3f} per 100 {unit}.",
        f"Large: {money(pr2)} / {s2} = ${float(u2) * 100:.3f} per 100 {unit}.",
        f"The {best} pack is cheaper per {unit}.",
    ]
    check = "small" if float(pr1) / s1 < float(pr2) / s2 else "large"
    return Problem(q, steps, best, check)


def _lcm(r: random.Random) -> Problem:
    a, b = r.sample([6, 8, 9, 10, 12, 15, 18, 20, 25, 30], 2)
    q = (
        f"Two buses leave the station together at 07:00. One returns to the station every {a} minutes, the other "
        f"every {b} minutes. After how many minutes are they next at the station together?"
    )
    g = math.gcd(a, b)
    lcm = a * b // g
    steps = [
        f"They meet again after the least common multiple of {a} and {b}.",
        f"gcd({a}, {b}) = {g}, so lcm = {a} x {b} / {g} = {lcm} minutes.",
    ]
    check = next(t for t in range(1, a * b + 1) if t % a == 0 and t % b == 0)
    return Problem(q, steps, lcm, check, "minutes")


DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def _weekday(r: random.Random) -> Problem:
    start = r.randrange(7)
    n = r.randint(10, 400)
    q = f"Today is {DAYS[start]}. What day of the week will it be in {n} days?"
    rem = n % 7
    steps = [
        f"Weeks repeat every 7 days: {n} = 7 x {n // 7} + {rem}.",
        f"So it's the same as {rem} day{'s' if rem != 1 else ''} after {DAYS[start]}: {DAYS[(start + rem) % 7]}.",
    ]
    d = start
    for _ in range(n):
        d = (d + 1) % 7
    return Problem(q, steps, DAYS[(start + rem) % 7], DAYS[d])


def _sequence(r: random.Random) -> Problem:
    kind = r.choice(["arith", "geom", "squares", "fib"])
    if kind == "arith":
        a, d = r.randint(-10, 20), r.choice([-7, -4, 3, 5, 6, 9, 11])
        seq = [a + i * d for i in range(6)]
        rule, nxt = f"each term adds {d}", a + 6 * d
    elif kind == "geom":
        a, k = r.randint(1, 5), r.choice([2, 3, -2])
        seq = [a * k**i for i in range(6)]
        rule, nxt = f"each term is multiplied by {k}", a * k**6
    elif kind == "squares":
        s = r.randint(1, 6)
        seq = [(s + i) ** 2 for i in range(6)]
        rule, nxt = f"these are the squares of {s}, {s + 1}, {s + 2}, ...", (s + 6) ** 2
    else:
        a, b = r.randint(1, 4), r.randint(2, 6)
        seq = [a, b]
        while len(seq) < 6:
            seq.append(seq[-1] + seq[-2])
        rule, nxt = "each term is the sum of the two before it", seq[-1] + seq[-2]
    q = f"What number comes next: {', '.join(map(str, seq))}, ...?"
    diffs = [y - x for x, y in zip(seq, seq[1:], strict=False)]
    steps = [f"Differences: {', '.join(map(str, diffs))}.", f"The pattern: {rule}.", f"Next: {nxt}."]
    # check: the rule reproduces every shown term, then extends it.
    if kind == "arith":
        check = seq[-1] + diffs[0]
    elif kind == "geom":
        check = seq[-1] * (seq[1] // seq[0])
    elif kind == "squares":
        check = (math.isqrt(seq[-1]) + 1) ** 2
    else:
        check = seq[-1] + seq[-2]
    return Problem(q, steps, nxt, check)


FAMILIES: dict[str, Callable[[random.Random], Problem]] = {
    "discount": _discount,
    "percent_change": _percent_change,
    "speed": _speed,
    "avg_speed": _avg_speed,
    "clock": _clock,
    "work": _work,
    "ratio": _ratio,
    "average": _missing_score,
    "linear": _linear,
    "system": _system,
    "quadratic": _quadratic,
    "interest": _interest,
    "convert": _convert,
    "area": _area,
    "dice": _dice,
    "coins": _coins,
    "draw": _draw,
    "counting": _counting,
    "series": _series,
    "mixture": _mixture,
    "ages": _ages,
    "unit_price": _unit_price,
    "lcm": _lcm,
    "weekday": _weekday,
    "sequence": _sequence,
}

# --------------------------------------------------------------------------
# conversations
# --------------------------------------------------------------------------

_SUFFIXES = [
    "",
    "",
    " Show your working.",
    " Explain the steps.",
    " Work it out step by step, then end with a final line of the form `Answer: <answer>`.",
]


def _final(p: Problem) -> str:
    a = p.answer if isinstance(p.answer, str) else fmt(p.answer)
    if p.unit in ("dollars",) and not isinstance(p.answer, str):
        return f"Answer: {money(p.answer)}"
    unit = f" {p.unit}" if p.unit and p.unit not in ("%",) else p.unit
    return f"Answer: {a}{unit}"


def problem_conversation(p: Problem, r: random.Random) -> Conversation:
    ask = p.question + r.choice(_SUFFIXES)
    lines = [s for s in p.steps]
    body = "\n".join(f"{i}. {s}" for i, s in enumerate(lines, 1)) if len(lines) > 1 else lines[0]
    reply = f"{body}\n\n**{_final(p)}**"
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": reply}]


def math_problems(n: int, seed: int = 0) -> list[Problem]:
    """``n`` checked problems, families in turn; any whose two computations disagree is dropped."""
    r = random.Random(seed)
    names = list(FAMILIES)
    out: list[Problem] = []
    seen: set[str] = set()
    attempts = 0
    while len(out) < n and attempts < n * 20:
        fam = names[attempts % len(names)]
        attempts += 1
        p = FAMILIES[fam](r)
        if p.question in seen or not _agree(p.answer, p.check):
            continue
        seen.add(p.question)
        out.append(p)
    return out


def math_conversations(n: int, seed: int = 0) -> list[Conversation]:
    """``n`` worked-solution conversations, each answer checked a second way."""
    r = random.Random(seed + 1)
    convs = [problem_conversation(p, r) for p in math_problems(n, seed)]
    r.shuffle(convs)
    return convs
