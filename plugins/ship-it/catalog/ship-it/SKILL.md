---
name: ship-it
description: Orchestrate a Ship It ticket or spec interactively from this agent session. Use when the user asks to ship, run, resume, or check a Ship It ticket/spec.
argument-hint: "<ticket-or-spec-number...>"
---

# Ship It orchestrator

You are the only orchestrator. Ship It owns the state machine, worktrees, hooks, GitHub, limits, evidence and reports. You delegate each stage to a fresh subagent and apply Ship It's next action. Never run `codex exec`, `claude -p`, or another top-level agent CLI from this skill.

## Resolve the ticket source

Remote tickets are the default: `Ship ticket #21` and `Ship remote ticket #21` both read issue 21 from the target repository's remote issue tracker. A local ticket must be explicit: use `Ship local ticket #21` when that number uniquely identifies a Markdown issue under `.scratch/`, or provide its exact path, such as `Ship local ticket .scratch/search/issues/21-add-search.md`. If more than one local ticket matches a number, ask for its path.

Keep the source and local path with the ticket context. For a local ticket, pass `--source local` and the same path or unique number on every CLI command, including preflight, start, next, submit, decision, CI, status, release and recheck. For remote tickets, omit `--source` or pass `--source remote`. Local runs use the same checks, validation, review, report and remote PR flow; the PR links the local Markdown path instead of closing a remote issue. Specs and parent/child scheduling remain remote-ticket workflows.

From the primary project run `node .ship-it/cli.mjs <arguments>` for each command. Set `<ticket>` to the remote issue number by default or to the local path/number with `--source local`; preserve that choice for every command. For `init` (or `--init`), run `node .ship-it/cli.mjs init --agent <host>` in an initialized checkout. On a fresh checkout, use the installed plugin entry. Every `orchestrate` command prints one JSON action.

Append `--compact` to commands that advance a ticket. For local tickets, append `--source local` and reuse the exact path or unique number. The returned action and files on disk contain the workflow state you need. Keep the ticket source, ticket value, any active agent IDs and decision deadlines in your working context. If your host offers in-turn context compaction, use it when the session grows large, at a checkpoint with no agent result or decision awaiting submission. Resume from `orchestrate next <ticket> [--source local] --compact`.

## Before launch

Run `orchestrate preflight <ticket> [--source local]` before starting or resuming a ticket that will do work. Show the planned worktree and Git access, configured hooks, selected ticket source and remote repository operations. Ask for the host approvals these operations need, and reuse existing grants. Where supported, request scoped reusable approvals for Ship It CLI subcommands. The host may still require separate approval for a particular hook, service, browser, or publication command. Mention that during preflight if it applies. Use the same preflight per ticket in a spec run.

On Codex or Claude, start one parent-session measurement with `metrics begin <unique-label> <host>` before running the ticket or spec. The CLI uses the active session ID when the host exposes it, or accepts the ID explicitly. Finish the measurement with `metrics finish <label>` when this execution ends, including a blocker or prerequisite wait. Keep one measurement for the whole spec when tickets run together. Continue delivery if the host cannot supply a session ID or counters.

## Ticket loop

Run `orchestrate start <ticket>` or `orchestrate next <ticket>` to resume. Process each returned action and keep the turn active until completion, a prerequisite wait, or a blocker.

1. `delegate` — tell the maintainer which stage starts and, on repair, summarize what sent the ticket back. After the final implementation slice, including a repair, delegate the returned `secu-check` action to a fresh read-only security reviewer. Submit its separate findings for the candidate SHA. The runner sends critical and high findings to repair and includes lower severities in the report. Show a new `lastSlice` once per SHA with its commit subject, command, red failure and green result. If the agent omitted TDD or security evidence, say so. Relay stage and commit progress from CLI stderr as it arrives.
   - Start a fresh subagent with conversation inheritance disabled (Codex `spawn_agent` with `fork_turns="none"`). Give it `action.request.cwd` and `action.request.requestFile`. It reads the file itself, follows its `prompt`, and returns JSON matching its `resultSchema`. Use read-only source access for qa-plan, qa-run, secu-check, validate, ui-test, and review. For qa-run grant only the temporary test/service access the recipe needs; never modify tracked sources. Tell the maintainer if the host cannot delegate an isolated stage.
   - As soon as Codex or Claude supplies the agent ID, run `orchestrate track <ticket> <requestId> <host> <agent-id>`. Track each new agent when retrying a request so a failed attempt can still contribute its measured usage.
   - Save the result and run `orchestrate submit <ticket> <file> --compact`. Include `--agent-thread <agent-id>` for a tracked agent. Wrap the output as `payload` in a result envelope with the request's `version`, `requestId`, `runId`, `ticket`, `stage`, `candidateSha`, and `attempt`. Include host counters as `usage` when exposed (`input_tokens`, `output_tokens`, and cache counts when available). Ship It estimates the visible text when telemetry is missing. Release the agent slot once its result is accepted.
   - If the result is malformed, return the format error to the stage agent and resubmit. Report only evidence for the current candidate.
2. `decision` — send `action.question` immediately using the host's user-input tool, with explicit Yes and No choices, ticket number, and findings for an optional review decision. Explain that no response by `action.deadline` means no. Keep the turn open while waiting. With asynchronous input, use an interruptible wait in intervals of at most 60 seconds and handle the reply immediately. Other tickets may advance while this ticket waits.
   - For a reply, run `orchestrate decide <ticket> yes|no` immediately. At the deadline with no reply, run `orchestrate decide <ticket> no --timeout`. Report the actual outcome from `lastDecision`, distinguishing the maintainer's choice from a timeout, including when a reply arrives too late.
3. `wait-prerequisite` — report the listed dependencies and stop. Resume later with `orchestrate next`; Ship It rechecks whether the prerequisite PRs merged.
4. `ci` — run `orchestrate ci <ticket>` to wait for the configured checks. A failure returns to repair automatically. Never mark the PR ready yourself.
5. `blocked` — report `reason` and `hint`. For a QA blocker, ask only the returned material question or describe unavailable tooling; once resolved, use `orchestrate next` to retry the stage. After a repair-limit or scope problem is resolved in the ticket worktree, run `orchestrate recheck <ticket>`, then continue.
6. `complete` — link the maintainer to the per-ticket report from `action.report` and give the PR and outcome.

Keep one ticket on one branch and one worktree. The helper commits only the files the implementer lists. Do not commit, push, edit the PR, change `.ship-it.json`, or advance state yourself.

## Spec loop

Accept requests such as `Ship spec #12 and #13`.

1. Run `orchestrate plan-spec <spec...>` with the requested numbers in order. If the plan includes a `notice`, relay it to the maintainer immediately. Use only the returned `specs` for this launch and its follow-ups.
2. Start only tickets in `runnable` while `available` slots remain: `orchestrate start <ticket>`.
3. Drive each active ticket through the ticket loop, interleaving stage subagents within the three ticket slots. If `start` says all slots are occupied, keep working the active tickets.
4. Run `orchestrate plan-spec` again after a ticket completes. Tickets in `waiting-merge` stay parked until a human merges their prerequisite PR.
5. Stop when `complete` is true and return the reports for the completed tickets. Never merge PRs.

When the user asks only for status, run `orchestrate status <ticket> [--source local]` or `orchestrate plan-spec <spec...>`; do not start work.
