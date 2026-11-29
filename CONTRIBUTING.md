# Contributing to NeuralGTR

Thanks for your interest. NeuralGTR is licensed under the **GNU AGPL v3.0** (`AGPL-3.0-only`,
see [LICENSE](LICENSE)). Please open an issue before starting larger work, so we can agree on it first.

## Contributor License Agreement

Before your first pull request can be merged, you sign the [Contributor License Agreement](CLA.md) once, by
replying to the bot on the pull request. You keep the copyright in your work; you give the project's owner a
license to it that includes releasing it under other licenses later (open source or commercial), so the project
can change or add licenses without asking every contributor again. Everyone else keeps getting the code under the
AGPL. If you contribute for an employer, make sure it agrees first.

The full rules for this repository (layout, conventions, the model principles, platform terms,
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
- **The model principles hold.** No refusal training, output filters or restrictive prompts,
  no injected opinions, and the one hard block (sexual content involving minors) is never weakened
  ([model spec](docs/models/model-spec.md)).
- **Commit messages describe the change and nothing else.** No tool or AI attribution lines.

## Reporting problems

Bugs and ideas: open an issue. Security problems: please don't open a public issue. Follow
[SECURITY.md](SECURITY.md) instead.
