# Ship It

An agent workflow that takes an approved feature spec through testable tickets, implementation, local checks and review, then opens pull requests for human merge.

## Install

Requires Node.js 22.13+, Git, GitHub CLI, and Codex or Claude Code.

```sh
npm install -g /path/to/ship-it
cd /path/to/project
ship-it init
```

Add optional specialist skills by name, and choose Claude Code with `--claude`.

```sh
ship-it init frontend-design lead-ux-designer software-architect
ship-it init --claude
```

## Workflow

Shape and approve one spec, split it into testable tickets, then run up to three independent tickets. Each ticket follows TDD, runs project checks locally, gets reviewed, and opens a PR. Frontend changes pause for a yes/no UI test decision, defaulting to no after two minutes. High review findings loop back to implementation. Dependent tickets wait for their blockers to merge.

![Ship It workflow](docs/workflow.svg)

Run a ticket with `ship-it run <ticket>` or a spec with `ship-it run-spec <spec...> --jobs 3`. Use `ship-it wait <ticket>` or `ship-it wait-spec <spec...>` to return the completed `implementation-report.md` to the main agent without polling status. Answer a pending decision with `ship-it decide <ticket> yes|no`; unanswered decisions are recorded as no after two minutes.
