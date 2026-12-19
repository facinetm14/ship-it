# Ship It

Ship It takes approved remote tickets and specs through implementation, independent validation, review, and CI. Remote tickets are the default; local Markdown tickets can be selected explicitly. It runs up to three independent tickets in isolated Git worktrees.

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
2. **Configure project checks.** Review the hooks in `.ship-it.json`. Rerun init after updating Ship It. At the start of a new project, invoke `project-kickoff` to scaffold its foundation; install its skill with `$ship-it init project-kickoff` if needed. After the last implementation slice, Ship It delegates an independent code review to `secu-check`. Critical and high findings send the ticket back for repair.

   For a separate authorized pentest, invoke `$securize-it` in Codex or `/securize-it` in Claude Code and name the application and scope.
3. **Shape the work and write acceptance criteria.** For a feature, use `grill-with-docs` (also referred to as `grill-me-with-docs`) to clarify the problem and decisions, then `to-spec` to write an approved spec with numbered, observable, testable acceptance criteria. Use `to-tickets` to split an approved spec into independently deliverable tickets and map every spec criterion to a ticket. At project kickoff, if those skills are not available, use `to-tickets` directly to make the initial ticket and its criteria. For a small, already-understood change, write the criteria directly on the ticket: describe what a user or system can observe, include important failure cases, and make each bullet independently verifiable.
4. **Choose the ticket source when launching.** Remote is the default: `Ship ticket #42` reads issue 42 from the target repository's remote issue tracker. For a local Markdown ticket, say `Ship local ticket .scratch/my-feature/issues/21-add-search.md` or `Ship local ticket #21` when that number is unique under `.scratch/`. The CLI form is `node .ship-it/cli.mjs orchestrate start 21 --source local`; keep the same `--source local` and ticket path/number for follow-up commands.
5. **Launch from the agent in that repo.**

   - **Remote ticket** — Add an `## Acceptance criteria` heading and bullet list to the approved issue, then ask `Ship ticket #42`.
   - **Local ticket** — Keep its `## Acceptance criteria` heading and bullet list in the Markdown file, then ask `Ship local ticket <path>`. Ship It runs the same implementation and review pipeline, then opens a PR against the target remote repository with a link to the local ticket.
   - **Spec** — Link the implementation tickets as GitHub sub-issues, then ask `Ship spec #12` or `Ship spec #12 and #13`. Ship It runs the first three specs and tells you which additional specs it ignored.

## Workflow

![Ship It workflow](docs/workflow.svg)

Ship It marks the PR ready after CI passes. A human merges it. Ticket reports are saved in `.ship-it/artifact/`.

## Required browser QA

To make a successful Playwright CI job mandatory before Ship It marks a PR ready, see the [browser QA setup and rollout plan](docs/browser-qa-plan.md).
