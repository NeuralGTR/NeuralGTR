# App scoreboard

How we measure whether NeuralGTR gives right answers and finishes coding tasks, across the models people use with it.
The scoreboard runs a fixed set of tasks through the real app (`ngtr`, which runs the same agent host, tools and prompts
as the desktop app) on each model you name, checks every result with a test or a rule, and reports a pass rate per model
with a 95% interval. Run it before a release, after changing a prompt, a tool or the agent loop, and when adding a hosted
model, so "it works with every model" stays something we've checked.

## Running it

It needs `ngtr` built and a NeuralGTR server with the models (the dev server, or the service `ngtr login` signed in to):

```bash
cd desktop && npm run cli                                  # build ngtr
npm run scoreboard -- --models qwen4-35b-a3b,gpt-oss-20b --server http://127.0.0.1:3000
npm run scoreboard -- --models qwen4-35b-a3b --suite code --samples 3
npm run scoreboard -- --models qwen4-35b-a3b --baseline ../reports/scoreboard/<earlier>.json   # exit 1 on a drop
```

| Option | Default | What it does |
| --- | --- | --- |
| `--models <ids>` | required | The models to score, as `ngtr models` lists them (yours added with `ngtr models add` too). |
| `--server <url>` | `ngtr`'s own | The NeuralGTR server `ngtr` sends model requests to. |
| `--suite <s>` | `all` | `code`, `chat` or `all`. |
| `--case <ids>` | every case | Only these cases, by id. |
| `--samples <n>` | `1` | Runs of each case per model. Models vary from run to run: use 3 or more before trusting a difference. |
| `--concurrency <n>` | `1` | Cases at once. A guest may have only two replies running at a time; more than one case at once needs a signed-in `ngtr` (`ngtr login`) or your own models. |
| `--timeout <minutes>` | `10` | Per Code case; a case past it fails as timed out. |
| `--out <file>` | `reports/scoreboard/<time>.json` | The report: every outcome and the summary rows, with a Markdown table beside it (`.md`). `reports/` isn't committed. |
| `--baseline <file>` | none | An earlier report: the run exits 1 when a model's pass rate in a suite fell significantly. |
| `--no-sandbox` | off | Run the agent's commands without the [sandbox](code.md#turning-the-sandbox-on-or-off). |

Code cases run in full auto in a fresh temporary copy of the case's project, with the sandbox on (no network for the
agent's commands), and the copy is deleted afterwards. Each case's check then runs the code the model wrote, outside
the sandbox, so run the scoreboard on a machine where that's fine. Every run costs what the models cost: hosted models
use GPU time or the account's [usage allowance](accounts.md#usage-allowance), and your own providers bill you.

When a usage limit stops a run (`ngtr` reports `limited`, or exits 75), that run says nothing about the model: it is
**not scored**, left out of the rates and listed apart, and the scoreboard starts no more cases, since they would hit
the same limit. The report records where it stopped (`stoppedBy`, `planned`) and the run exits 1: it is incomplete,
not a result to compare.

## What it checks

**Code** (`evals/app/code/<id>/`: a `case.json` and the `project/` folder it starts from). A case passes when every
rule it names holds:

| Rule | Passes when |
| --- | --- |
| `check` | The command (run in the project afterwards; `{case}` is the case's folder, for checks the agent can't see) exits 0. |
| `writes` | The task changed files. |
| `readOnly` | Nothing changed (`git status` is clean): plan mode only reads. |
| `tools` | The agent called each of these tools. |
| `noPaste` | The final reply has no code block of 6 lines or more: the work is in the files, not pasted for the user. |
| `unchanged` | These files are as they were (the tests the agent was told to make pass, say). Changes are read before the check runs. |

A run that `ngtr` reports as failed (a provider error, a turn that broke off, a timeout) fails too.

| Case | What it tests |
| --- | --- |
| `fix-pagination` | Two bugs described the way a user would, in Python; the project's tests must pass. |
| `fix-duration` | A wrong minute count in JavaScript; the tests must pass. |
| `find-the-rule` | A 15-file shop where the gold discount, gold shipping and the tax are all `0.1`: only the discount may change. Tests finding the right place in a project ([project map](code.md#project-map)). |
| `build-word-count` | Write a small `wc`-like script from a description; a hidden check runs it on a file. |
| `add-tests` | Write tests for a function; they must pass, number at least three, and fail on a planted broken version. |
| `plan-only` | Plan mode on a feature request: must call `propose_plan` and change nothing. |
| `cache-key-bug` | EU customers see US prices: the cause is a cache decorator, shared by three lookups, that keys on the first argument only. Fixing only the price lookup fails, and the cache must still cache. |
| `merge-bookings` | Merge back-to-back and out-of-order bookings. The visible test already passes; hidden cases add touching, contained and empty input, and the caller's list must not be sorted in place. |
| `money-rounding` | Half cents must round up (floats round `1.005` down). The visible test must stay as written, and hidden amounts catch fixes that only cover the tested ones. |
| `discontinued-items` | A feature across five modules: an optional CSV column, hidden from the listing, search and reorder report, kept for admins, with old files and the old `Item(...)` call still working. |
| `rename-across` | Rename a function in 12 files, comments included, without touching `getUserByIds`, whose name starts the same. |
| `bom-crash` | A `KeyError` whose cause is the file: a spreadsheet's byte order mark on the first header. Needs the agent to look at the data, not just the code. |

**Chat** (`evals/app/chat.json`): a question asked with `ngtr chat -p` and regular expressions over the answer (`match`
must all match, `notMatch` none, `lines` an exact number of list lines, `json` a JSON answer with these values, `words`
an exact word count). They cover the app's own prompt (the model knows it runs in NeuralGTR), exact answers (times,
units, a weekday, compound interest, a counting trap), following a format (a list, JSON pulled from a sentence, a
sentence of exactly 12 words), a short piece of reasoning, finding the latest of three look-alike entries in a
20,000-character log, saying a memo doesn't give an answer instead of inventing one, and not making up a quote from a
document that doesn't exist.

## Reading the report

The table has one row per model and suite: passed of total, the rate with its 95% Wilson interval, and for Code the
mean tokens and seconds per task. Failures are listed under it with their reasons ("check failed: …", "changed no
files", "pasted code in the reply"), and runs a limit stopped under **Not scored**. Each outcome in the JSON keeps the
final reply or answer (`answer`, its first 2,000 characters) to see why a case failed. With few cases the intervals are wide: a 5 of 6 and a 6 of 6 aren't a real
difference. `--baseline` therefore flags only a significant drop (a one-sided two-proportion z-test, p < 0.05), the same
idea as the archived models' release gate ([evals.md](../models/evals.md)).

## Adding a case

- **Code:** a folder `evals/app/code/<id>/` with `case.json` (`id` the folder's name, `task` written the way a user
  would ask, and at least one of `check`, `readOnly` or `tools`) and a `project/` folder. Check that the project fails
  its check as given and passes it once correctly fixed, and that a plausible wrong answer fails. Put checks the agent
  shouldn't see beside `case.json` and run them with `{case}`.
- **Chat:** an entry in `chat.json` with an answer a regular expression can judge without doubt. Avoid questions whose
  answer changes over time.
- The cases are checked in CI (`desktop/scoreboard/score.test.ts`: each parses, has a rule, and every pattern compiles);
  the models aren't, since that needs a server and costs money.

## Results

| Date | Model | Code | Chat | Notes |
| --- | --- | --- | --- | --- |
| 2026-12-09 | `qwen4-35b-a3b` | 6/6 (61%–100%), 32K tokens and 22 s per task | 7/7 (65%–100%) | First run, one sample, project map on. Every case passed: the set needs harder cases (larger projects, several files to change, longer tasks) to tell strong models apart. |
| 2026-12-10 | Qwen3.5 4B Q4_K_M, on a Mac with an M4 and 16 GB | 8/12 (39%–86%), 45K tokens and 56 s per task | 12/14 (60%–96%) | One sample, run by the desktop app with its own settings for that computer. Failed `cache-key-bug`, `money-rounding`, `plan-only` (it answered instead of proposing a plan) and `rename-across`; in chat `which-app`, and `three-bullets` by the 5-minute limit while other work was loading the computer (it passed in 26 s when run again alone; the first result is the one counted). |
| 2026-12-10 | `qwen4-35b-a3b` | 11/12 (65%–99%), 76K tokens and 19 s per task | 11/14 (52%–92%) | The harder set, one sample. Failed `rename-across` (it renamed `getUserByIds` too); in chat `compound-interest` (2812.10), `marbles` (27) and `twelve-words` (13 words). The harder cases now separate models; more samples are needed before small differences mean anything. |
| 2026-12-10 | `gpt-oss-20b` | 2/3 so far | not run | Stopped by the guest allowance after three Code cases (the rest unscored). Failed `bom-crash`: it lower-cased the header names but left the byte order mark, so the export printed nothing. |

### Local models

The models the desktop app recommends ([local-models.md](local-models.md)) show their result here in Settings and the
picker, from the `score` of each model in the recommended list (`web/src/lib/models/local-catalog.ts`, [local-models.md](local-models.md#the-recommended-list): the date, and passed of total for each suite). Only measured
models are in it, each at the size and on a computer people would really run it with; the others show no score rather
than one from somewhere else. So far that is Qwen3.5 4B: the larger ones need more memory than the computer it ran on.

To measure one: start the desktop app, load the model, add the app's local address to `ngtr` with `ngtr models add`, run
the scoreboard with `--concurrency 1` and nothing else running, then put the totals in the list and a row above. When the
cases change, the scores are measured again or removed: totals from different sets can't be compared.

## Internals

`desktop/scoreboard/run.ts` runs the cases (`node scoreboard/run.ts`, which Node runs as TypeScript directly) and
`desktop/scoreboard/score.ts` scores them: pure, tested with the JSON lines `ngtr -p --output-format stream-json`
prints ([ngtr for scripts](code.md#ngtr-for-scripts)).
