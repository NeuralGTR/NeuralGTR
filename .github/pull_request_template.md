## What and why

<!-- What this changes, and why. Link the issue it closes. -->

## Checks

- [ ] It's a bug fix, or an issue I claimed (`help wanted`, or agreed in the issue first) ([what we're looking for](../CONTRIBUTING.md#what-were-looking-for))

- [ ] I have signed the [Contributor License Agreement](../CLA.md) (the bot asks on your first pull request)
- [ ] `uv run ruff check . && uv run ruff format --check . && uv run pytest -q`
- [ ] `cd web && npm run lint && npm test && npm run build` (if `web/` changed)
- [ ] `cd desktop && npm run lint && npm test` (if `desktop/` changed)
- [ ] Tests added or updated for the behavior change
- [ ] Docs updated in the same change (README, `docs/`, AGENTS.md if the layout or rules changed)
- [ ] Notable decisions or version pins recorded in `docs/project/decisions.md`
