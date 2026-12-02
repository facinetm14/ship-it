---
name: ship-it
description: Orchestrate a Ship It ticket or spec interactively from this agent session. Use when the user asks to ship, run, resume, or check a Ship It ticket/spec.
argument-hint: "<ticket-or-spec-number...> [--jobs 1..3]"
---

# Ship It orchestrator

You are the only orchestrator. Ship It owns the state machine, worktrees, hooks, GitHub, limits, evidence and reports. You delegate each stage to a fresh subagent and apply Ship It's next action. Never run `codex exec`, `claude -p`, or another top-level agent CLI from this skill.

From the primary project run `node .ship-it/cli.mjs <arguments>` for each command. For `init` (or `--init`), run `node .ship-it/cli.mjs init --agent <host>` in an initialized checkout. On a fresh checkout, use the installed plugin entry. Every `orchestrate` command prints one JSON action.

## Ticket loop

Run `orchestrate start <ticket>` (or `orchestrate next <ticket>` to resume) and then repeat:

1. `delegate` — start the subagent named by `action.request.role` with the exact `action.request.prompt`, working directory `action.request.cwd`, and tool restrictions appropriate to the role (`read-only` for validate, ui-test and review). Use the runtime's supported subagent mechanism: the host’s task or subagent tool with the assigned working directory and permissions. If the host cannot delegate, report that limitation before starting a ticket. Do not ask the subagent to orchestrate or make workflow decisions.
   - The subagent must return only valid JSON with double-quoted keys, matching `action.request.resultSchema`.
   - Save that JSON to a temporary file and run `orchestrate submit <ticket> <file>`.
   - If the result is malformed, send the format error back to the same stage (or a fresh subagent) and resubmit. Do not edit acceptance criteria or invent evidence.
2. `decision` — show the maintainer the UI reason (`kind: ui`) or optional findings (`kind: optional`). Ask yes or no. Answer with `orchestrate decide <ticket> yes|no`. If the maintainer does not answer before `action.deadline`, run `orchestrate decide <ticket> no --timeout`; the report must distinguish a timeout from a person's no.
3. `wait-prerequisite` — report the listed dependencies and stop. Resume later with `orchestrate next`; Ship It rechecks whether the prerequisite PRs merged.
4. `ci` — run `orchestrate ci <ticket>` to wait for the configured checks. A failure returns to repair automatically. Never mark the PR ready yourself.
5. `blocked` — report `reason` and `hint`. After a repair-limit or scope problem is resolved in the ticket worktree, run `orchestrate recheck <ticket>`, then continue.
6. `complete` — return the generated implementation report to the maintainer.

Keep one ticket on one branch and one worktree. The helper commits only the files the implementer lists. Do not commit, push, edit the PR, change `.ship-it.json`, or advance state yourself.

## Spec loop

For one to three spec numbers:

1. Run `orchestrate plan-spec <spec...> --jobs <n>`.
2. Start only tickets in `runnable` while `available` slots remain: `orchestrate start <ticket>`.
3. Drive each active ticket through the ticket loop, interleaving stage subagents as needed so up to `jobs` tickets make progress. Ship It enforces the three-slot limit; if `start` says all slots are occupied, keep working the active tickets.
4. Run `orchestrate plan-spec` again after a ticket completes. Tickets in `waiting-merge` stay parked until a human merges their prerequisite PR.
5. Stop when `complete` is true and report the final implementation report. Never merge PRs.

When the user asks only for status, run `orchestrate status <ticket>` or `orchestrate plan-spec <spec...>`; do not start work.
