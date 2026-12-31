# Contributing to NeuralGTR

Thanks for your interest. NeuralGTR is licensed under the **GNU AGPL v3.0** (`AGPL-3.0-only`,
see [LICENSE](LICENSE)). Please open an issue before starting larger work, so we can agree on it first.

## What we're looking for

NeuralGTR is maintained by a small team, and every pull request takes time to review and then to keep working.
So we prefer, in this order:

1. **Fixes for bugs, security problems, crashes and data loss**, and anything else that breaks the app for
   people today.
2. **Issues labelled [`help wanted`](https://github.com/NeuralGTR/NeuralGTR/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22).**
   Comment on the issue to claim it before you start, so two people don't build the same thing. New here? Start
   with [`good first issue`](https://github.com/NeuralGTR/NeuralGTR/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22).
3. **Small improvements** that clearly fit [the direction](docs/product/direction.md): docs, tests, speed,
   accessibility, platform gaps.

New features that aren't in an issue yet are welcome as **ideas in Discussions** before any code. We may close
issues and decline pull requests, even good ones, when they don't fit the direction, would be costly to keep
working, or touch something we've decided against (for example new work on our archived models). It isn't
personal, and we'll say why. You're always free to keep such changes in your own fork, under its own name
([trademark policy](TRADEMARKS.md)).

## Finding something to work on

Every open item of the [roadmap](docs/project/roadmap.md) has an issue, and the roadmap links to it. The roadmap
says where the project is going; the issues are the work. Their labels tell you how to take one:

| Label | What it means |
| --- | --- |
| `good first issue` | Small and well described: a good first pull request |
| `help wanted` | Open for contributions: comment to claim it, then open a pull request that closes it |
| `needs design` | A big feature: agree on a short design in the issue first (what it does, how it fits the code that's there, privacy and security, how it's tested); it's then split into smaller issues |
| `needs testing` | No code needed: try something on a real machine (Windows, Linux, a particular terminal) and report what happened |
| `security review` | Touches a security boundary (sign-in, keys, the sandbox, the SSRF guard): expect a careful review |
| `owner only` | Needs the maintainer's accounts, signing keys or a decision; listed so you can see where it stands |
| `area: …` | Which part of the project: web, desktop, Code, extension, local models, providers, accounts, docs |

If you claimed an issue and can't go on, say so in the issue so someone else can take it. A claim with no activity
for two weeks is open again.

## Contributor License Agreement

Before your first pull request can be merged, you sign the [Contributor License Agreement](CLA.md) once, by
replying to the bot on the pull request. You keep the copyright in your work; you give the project's owner a
license to it that includes releasing it under other licenses later (open source or commercial), so the project
can change or add licenses without asking every contributor again. Everyone else keeps getting the code under the
AGPL. If you contribute for an employer, make sure it agrees first.

The full rules for this repository (layout, conventions, platform terms,
security and CI) are in [AGENTS.md](AGENTS.md). They apply to people and to AI coding agents alike.
This page is the short version.

## Set up

You need [uv](https://docs.astral.sh/uv/) (it installs Python 3.15 for you) and Node.js.

```bash
uv sync
cd web && npm install
```

[README.md](README.md#quickstart) shows how to train a small model and run the app.

## Where things go

| Path | What lives there |
| --- | --- |
| `neuralgtr/` | The Python package: `modeling/`, `training/`, `synthetic/`, `evals/`, `serving/`, plus `config.py` and `cli.py` |
| `tests/` | pytest suite, one folder per Python subpackage |
| `web/` | The Next.js app: routes in `src/app/`, UI in `src/components/<feature>/`, logic in `src/hooks/` and `src/lib/` |
| `app/` | NeuralGTR Desktop: its window and the installed program, in Rust |
| `desktop/` | What runs behind that window, in TypeScript, and `ngtr` |
| `configs/` | One YAML per model size; all hyperparameters live in config |
| `scripts/`, `deploy/` | Training, serving and hosting scripts |
| `docs/` | Documentation by topic; start at [docs/README.md](docs/README.md) |

## Before you open a pull request

Run every check CI runs:

```bash
uv run ruff check . && uv run ruff format --check . && uv run pytest -q
```

```bash
cd web && npm run lint && npm test && npm run build
```

```bash
cd desktop && npm run lint && npm test
```

```bash
cd app && cargo fmt --check && cargo clippy --all-targets --locked -- -D warnings && cargo test --locked
```

And make sure that:

- **It is verified, not assumed.** You ran it (the test, the endpoint, the page), and the pull
  request says what you checked and what you didn't ([working on a change](AGENTS.md#working-on-a-change)).
- **Tests cover the change.** Every behavior change adds or updates a test, and tests stay fast.
- **Docs match the code.** If you add or change a feature, flag, command or endpoint, update
  the doc that describes it in the same pull request ([how docs are written](AGENTS.md#how-docs-are-written-and-kept-tidy)).
- **Decisions are recorded.** Notable choices and version pins go in
  [docs/project/decisions.md](docs/project/decisions.md), with the reason.
- **Our own models are archived.** The GTR code in `neuralgtr/` is kept as a record: keep its tests passing,
  but don't add model work ([decision](docs/project/decisions.md#2026-11-30-the-gtr-models-are-archived)).
- **Commit messages describe the change and nothing else.** No tool or AI attribution lines.

## Reporting problems

- **Bugs:** open an issue with the bug report form.
- **Questions:** ask in [Q&A](https://github.com/NeuralGTR/NeuralGTR/discussions/categories/q-a) in Discussions.
- **Ideas:** start in [Ideas](https://github.com/NeuralGTR/NeuralGTR/discussions/categories/ideas) in Discussions; an agreed idea becomes a feature request issue.
- **Security problems:** please don't post them in public. Follow [SECURITY.md](SECURITY.md) instead.
