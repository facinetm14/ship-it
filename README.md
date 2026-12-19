# Ship It

Ship It takes approved tickets and specs through implementation, independent validation, review, and CI. Projects can opt into a per-ticket QA recipe and require Playwright evidence from GitHub Actions. Remote tickets are the default; local Markdown tickets can be selected explicitly. It runs up to three independent tickets in isolated Git worktrees.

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
2. **Configure project checks.** Review the hooks in `.ship-it.json`. See [QA setup](#qa-setup) to opt in. Rerun init after updating Ship It. At the start of a new project, invoke `project-kickoff` to scaffold its foundation; install its skill with `$ship-it init project-kickoff` if needed. After the last implementation slice, Ship It delegates an independent code review to `secu-check`. Critical and high findings send the ticket back for repair.

   For a separate authorized pentest, invoke `$securize-it` in Codex or `/securize-it` in Claude Code and name the application and scope.
3. **Shape the work and write acceptance criteria.** For a feature, use `grill-with-docs` (also referred to as `grill-me-with-docs`) to clarify the problem and decisions, then `to-spec` to write an approved spec with numbered, observable, testable acceptance criteria. Use `to-tickets` to split an approved spec into independently deliverable tickets and map every spec criterion to a ticket. At project kickoff, if those skills are not available, use `to-tickets` directly to make the initial ticket and its criteria. For a small, already-understood change, write the criteria directly on the ticket: describe what a user or system can observe, include important failure cases, and make each bullet independently verifiable.
4. **Choose the ticket source when launching.** Remote is the default: `Ship ticket #42` reads issue 42 from the target repository's remote issue tracker. For a local Markdown ticket, say `Ship local ticket .scratch/my-feature/issues/21-add-search.md` or `Ship local ticket #21` when that number is unique under `.scratch/`. The CLI form is `node .ship-it/cli.mjs orchestrate start 21 --source local`; keep the same `--source local` and ticket path/number for follow-up commands.
5. **Launch from the agent in that repo.**

   - **Remote ticket** — Add an `## Acceptance criteria` heading and bullet list to the approved issue, then ask `Ship ticket #42`.
   - **Local ticket** — Keep its `## Acceptance criteria` heading and bullet list in the Markdown file, then ask `Ship local ticket <path>`. Ship It runs the same implementation and review pipeline, then opens a PR against the target remote repository with a link to the local ticket.
   - **Spec** — Link the implementation tickets as GitHub sub-issues, then ask `Ship spec #12` or `Ship spec #12 and #13`. Ship It runs the first three specs and tells you which additional specs it ignored.

## Workflow

![Ship It workflow: approved scope, optional QA recipe, implementation and validation, review, draft PR and configured CI; proof on the exact commit permits readiness](docs/workflow.svg)

**With `qaRecipe: true`, in either run mode:**

1. **Before implementation, `qa-plan`.** The QA skill uses the questioning part of `grill-with-docs` against the approved spec and base checkout. Ship It saves `recette-qa.md` outside the candidate worktree, linking scenarios to acceptance criteria and recording observable expected results. A material ambiguity blocks the stage with a question. The implementer sees the fixed recipe for TDD.
2. **After independent validation, `qa-run`.** A separate QA role replays the same recipe on the exact candidate before review, including Playwright where applicable. A functional failure goes to bounded repair; an unverified result blocks the ticket. Repairs use the same recipe.

**After review**, Ship It opens or updates the draft PR and waits for configured CI. If `browserQa` is enabled, the configured workflow, job and Playwright step must succeed on the exact PR head commit. A failed Playwright step goes to bounded repair; missing, skipped or timed-out evidence does not make the PR ready. A human still decides whether to merge. Ticket reports are saved in `.ship-it/artifact/`.

If neither option is enabled, the existing workflow is unchanged. For detected UI changes, the legacy browser check is optional; no answer within two minutes is recorded as no.

## QA setup

Both settings are opt-in in the target project's `.ship-it.json`. Enable `qaRecipe` for pre-implementation framing and post-implementation QA. Enable `browserQa` for a commit-bound CI gate. A recipe with browser scenarios requires `browserQa`: first approve and install the project's Playwright suite and dedicated workflow. Ship It does not generate trusted CI tests from the recipe.

See the [QA setup, example workflow, and rollout plan](docs/browser-qa-plan.md) and the [QA skill](plugins/ship-it/catalog/qa/SKILL.md).
