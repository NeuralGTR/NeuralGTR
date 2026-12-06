# Contributing to NeuralGTR

Thanks for your interest. NeuralGTR is licensed under the **GNU AGPL v3.0** (`AGPL-3.0-only`,
see [LICENSE](LICENSE)). Please open an issue before starting larger work, so we can agree on it first.

## What we're looking for

NeuralGTR is maintained by a small team, and every pull request takes time to review and then to keep working.
So we prefer, in this order:

1. **Fixes for bugs, security problems, crashes and data loss**, and anything else that breaks the app for
   people today.
2. **Work on what's still open in the [roadmap](docs/project/roadmap.md).** Comment on or open an issue for the
   item first, so two people don't build the same thing.
3. **Small improvements** that clearly fit [the direction](docs/product/direction.md): docs, tests, speed,
   accessibility, platform gaps.

New features that aren't on the roadmap are welcome as **ideas in an issue** before any code. We may close
issues and decline pull requests, even good ones, when they don't fit the direction, would be costly to keep
working, or touch something we've decided against (for example new work on our archived models). It isn't
personal, and we'll say why. You're always free to keep such changes in your own fork, under its own name
([trademark policy](TRADEMARKS.md)).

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
| `desktop/` | NeuralGTR Desktop (Electron) |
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
