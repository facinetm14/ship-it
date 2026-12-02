# Agent handoff

## Objective

Implement the interactive orchestrator described in [plan.md](plan.md). The primary agent CLI session must orchestrate autonomous ticket subagents and make the workflow decisions. Preserve the existing unattended CLI workflow while adding and verifying interactive mode.

## Before changing code

1. Read [plan.md](plan.md) and the following files relative to `plugins/ship-it/`: `lib/worker.mjs`, `lib/schedule.mjs`, `lib/agents.mjs`, `lib/decision.mjs`, `lib/report.mjs`, `bin/ship-it.mjs`, `lib/system.mjs`, and `catalog/implement-spec/SKILL.md`.
2. Inspect the active CLI's supported skill and subagent invocation contract. Do not assume a skill can spawn agents or receive their results unless the runtime actually supports it.
3. Check `git status` before editing. `README.md` is already modified in this checkout. Preserve that change and do not revert or fold it into the implementation without an explicit request.
4. The design plan also exists at `docs/interactive-orchestrator-plan.md`. `plan.md` at the repository root is the handoff source of truth.

## Workflow invariants

- Keep `ship-it run` and `ship-it run-spec` behavior available for unattended runs.
- Preserve ticket validation, prerequisite merges, worktree isolation, three concurrent slots, TDD slices, listed-file commits, configured hooks, acceptance evidence, independent review, PR/CI handling, reports, and resume behavior.
- Keep the primary session as the only authority that advances interactive workflow state and resolves workflow decisions.
- Keep implementer, validator, and reviewer work autonomous within their assigned stage. Do not make the primary session manually perform every hook or implementation action.
- Checks and acceptance commands come from `.ship-it.json` hooks. Preserve captured output as evidence and pass failures to the implementer for repair.
- Preserve current decisions and limits: UI and optional-review decisions time out after two minutes with `no`; critical/high review findings and failed checks trigger repair; repairs are limited to three attempts; preserve decision source in reports.
- Persist requests, results, and transitions atomically. Reject duplicate or stale agent results by run, stage, attempt, and candidate SHA.
- Do not add a separate A2A service for the first implementation. Use the file handoff described in the plan unless runtime evidence shows it cannot support the primary session.
- Keep workflow rules authoritative in Ship It helpers where possible. Avoid a second divergent state machine in skill prose.

## Execution

Implement in small vertical steps following the sequence in `plan.md`. First verify the primary CLI subagent contract, then characterize the existing workflow decisions and limits before changing the runner. Keep interactive and unattended paths independently usable until parity is demonstrated.

Run the relevant existing test suite and add focused tests for state transitions, stale/duplicate messages, hook execution, decision timeouts, repair limits, restart recovery, and parity. Report commands and results. Do not claim interactive subagent support until it has been exercised through the actual supported CLI entry point.
