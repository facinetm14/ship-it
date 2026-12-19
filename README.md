# Ship It

Turn approved tickets into pull requests with coding agents, review, and CI.

## Workflow

![Approved ticket → Plan QA (optional) → Implement → Verify (code review, optional QA and Playwright if required) → PR ready. Failed checks loop back to implementation.](docs/workflow.svg)

1. **Implement:** Write a failing test for the expected behavior, make it pass, then refactor with tests green.
2. **Verify:** Run the configured checks and review the diff independently. If QA is enabled, a separate agent replays the same recipe. If browser QA is required, Playwright must pass in CI on the exact PR commit.
3. **Fix and repeat:** Send failures back to the implementer and rerun verification. Missing required evidence keeps the PR in draft. You decide whether to merge.

## Install

Requires Git, Node.js 22.13+, and GitHub CLI (`gh auth login`).

**Codex**
```sh
codex plugin marketplace add https://github.com/facinetm14/ship-it.git
codex plugin add ship-it@facinetm14
```

**Claude Code**
```sh
claude plugin marketplace add https://github.com/facinetm14/ship-it.git
claude plugin install ship-it@facinetm14
```

**OpenCode**
```sh
git clone https://github.com/facinetm14/ship-it.git "$HOME/ship-it"
# Run from your project directory
node "$HOME/ship-it/plugins/ship-it/bin/ship-it.mjs" init --agent opencode
```

## Run

1. In your project, run `$ship-it init` (Codex) or `/ship-it:ship-it init` (Claude Code). Review the checks in `.ship-it.json`.
2. Add testable bullets under `## Acceptance criteria` on your approved ticket.
3. Ask the agent to `Ship ticket #42`. For Markdown, use `Ship local ticket <path>`. For a spec with linked GitHub sub-issues, use `Ship spec #12`.

## Optional QA

- `qaRecipe`: write a recipe before coding and verify it independently after implementation.
- `browserQa`: require Playwright to pass in GitHub Actions on the exact PR commit. Install your project's Playwright suite first.

[QA setup and configuration](docs/browser-qa-plan.md)
