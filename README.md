# Ship It

Ship It takes approved GitHub tickets and specs through implementation, independent validation, review, and CI. It runs up to three independent tickets in isolated Git worktrees.

## Install

Requires Git, Node.js 22.13+, and an authenticated GitHub CLI (`gh auth login`).

### Codex

```sh
codex plugin marketplace add https://github.com/facinetm14/ship-it.git
codex plugin add ship-it@facinetm14
```

Update with `codex plugin marketplace upgrade facinetm14`.

### Claude Code

```sh
claude plugin marketplace add https://github.com/facinetm14/ship-it.git
claude plugin install ship-it@facinetm14
```

### OpenCode

Clone the Ship It repository. [Repository](https://github.com/facinetm14/ship-it.git)

## Usage

1. **Initialize the target repo.**

   - Codex — `$ship-it init`
   - Claude Code — `/ship-it:ship-it init`
   - OpenCode — run `node /path/to/ship-it/plugins/ship-it/bin/ship-it.mjs init --agent opencode` from the target repo.
2. **Configure project checks.** Review the hooks in `.ship-it.json`. Rerun init after updating Ship It.
3. **Launch from the agent in that repo.**

   - **Ticket** — Add an `Acceptance criteria` heading and bullet list to the approved GitHub issue, then ask `Ship ticket #42`.
   - **Spec** — Link the implementation tickets as GitHub sub-issues, then ask `Ship spec #12` or `Ship spec #12 and #13`. Ship It runs the first three specs and tells you which additional specs it ignored.

## Workflow

![Ship It workflow](docs/workflow.svg)

Ship It marks the PR ready after CI passes. A human merges it. Ticket reports are saved in `.ship-it/artifact/`.
