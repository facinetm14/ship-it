# Interactive orchestrator plan

## Goal

Keep the existing Ship It ticket workflow and make the current agent CLI session its decision-making orchestrator. Ticket agents should run autonomously within their assigned stage. The primary session arbitrates only at the workflow's existing decision points and when agent results conflict or violate the workflow contract. Project checks continue to run through `.ship-it.json` hooks.

## Current workflow contract

The implementation must preserve these behaviors from `lib/worker.mjs` and `lib/schedule.mjs`:

1. Validate configuration, GitHub authentication, ticket criteria, parent spec, and merged prerequisites.
2. Allocate an isolated ticket worktree and a concurrency slot, up to three tickets per spec run.
3. Run setup hooks, then ask the implementer for green TDD slices. Commit each reported slice and continue until the ticket is complete.
4. Run configured checks hooks. On failure, return the captured failure to implementation for repair.
5. Validate every acceptance criterion in a clean detached worktree. Run setup and acceptance hooks there. Require evidence for each pass and reject candidate mutation.
6. For frontend changes, request the existing yes/no UI test decision. Keep the two-minute timeout behavior and record whether the answer came from a person or timeout.
7. Run independent review. Critical and high findings trigger repair and re-review. Keep the current repair limit of three repair attempts across the workflow, including CI failures.
8. Present optional lower-severity suggestions for the existing yes/no decision. A yes requests repair. A no proceeds to publication. Preserve the two-minute timeout and its recorded no decision.
9. Prepare the PR, verify its head, wait for configured CI checks, return CI failures to repair, and mark the ticket ready. Preserve dependency release after human merge and the implementation report.

The primary session must apply these decisions. An implementer or reviewer cannot approve its own work, change the ticket criteria, waive a hook, or unilaterally decide whether an optional suggestion is addressed.

## Proposed architecture

### Invocation and ownership

- Keep `ship-it run` and `ship-it run-spec` as the existing unattended CLI entry points for compatibility.
- Add a model-invoked `ship-it` orchestration skill for the installed agent CLI. The user invokes the skill in the primary interactive session with a ticket or spec number.
- The skill makes the primary session the sole workflow orchestrator. It delegates stage work to implementer, validator, UI validator, and reviewer subagents. It does not start a nested top-level Codex session.
- Keep deterministic operations in the Ship It package: state transitions, worktree setup, hooks, GitHub operations, concurrency, reports, and limits. The primary session decides transitions that currently use `waitDecision` and resolves malformed or conflicting agent outputs.

### Durable file handoff

Use the existing per-repository store under the Git common directory. Each ticket keeps `state.json`, worktree, check log, validation evidence, and review evidence. Add a versioned request/result envelope for delegated work containing `runId`, `ticket`, `stage`, `candidateSha`, `attempt`, `instructions`, and result payload. Write results atomically. Treat a result as stale if its run, stage, attempt, or candidate SHA no longer matches state.

The primary session reads completed results and is the only writer of workflow transitions. Hooks and CLI helpers may write their own logs and evidence files, but may not advance ticket stages. This makes interruption recovery inspectable and prevents concurrent agents from racing the state machine.

### Agent autonomy and bounded review

- The implementer autonomously performs TDD and returns one green slice at a time, including tests, commit intent, and evidence. The orchestrator commits only listed files, as today.
- Hooks run automatically at the same boundaries as today. Hook failures become repair instructions with captured output.
- The validator independently checks all acceptance criteria and records the actual command or tool used.
- The reviewer independently assesses the candidate and returns severity, evidence, and impact.
- The primary session applies the existing severity policy. Critical/high findings and failed checks return to repair. Optional findings use the existing yes/no decision. Repair attempts remain capped at three. The reviewer cannot create an unbounded loop by repeatedly restating already rejected or resolved findings. Each review is tied to a candidate SHA, so a new review is required only after the candidate changes.

### Communication transport

Start with files because the package is installed locally, the workflow already persists per-ticket files, and restart/recovery matters. Keep the envelope independent of the transport so an A2A adapter can be added if agents later run outside the primary CLI process. Do not introduce an A2A server or service dependency for the first implementation.

## Implementation sequence

1. Extract and characterize the current worker transition policy, including timeouts, three repair attempts, slice commits, and dependency scheduling.
2. Define versioned agent request/result envelopes and atomic state transition helpers. Add stale-result and duplicate-result handling.
3. Add a model-invoked orchestrator skill that runs inside the existing primary CLI session. Its instructions must invoke the same Ship It helpers and preserve the sequence above.
4. Route one ticket through the primary session using the current CLI's supported subagent mechanism. Keep the existing unattended runner unchanged during this stage.
5. Add spec scheduling through the primary orchestrator, preserving the three-slot limit and prerequisite merge checks.
6. Add resume and report reconciliation for interrupted interactive runs. Ensure the main session can recover the next pending action from durable state without repeating completed hooks or accepting stale evidence.
7. After parity is demonstrated, optionally make interactive mode the documented default while retaining explicit unattended CLI mode.

## Verification gates

- Existing worker and schedule behavior remains covered and passes unchanged.
- Interactive and unattended paths produce equivalent state transitions and reports for the same mocked ticket outcomes.
- Hook commands run exactly at the existing stages and their captured output reaches the repair agent.
- Three independent tickets can run concurrently, while dependent tickets wait for merge.
- Repair stops after the existing limit, including repeated high findings and CI failures.
- UI and optional-review decisions retain the exact two-minute timeout and source recording.
- Restart tests cover a pending agent result, a stale candidate SHA, a completed hook, a pending decision, and a released dependency.
- No interactive path launches `codex exec` or another top-level agent CLI process.

## Boundary and risk

The core technical dependency is the primary agent CLI's supported subagent invocation and result-return mechanism. Ship It should depend on the skill/runtime contract, not hard-code a second agent CLI invocation. If that CLI cannot call subagents from an installed skill, interactive orchestration cannot be implemented as a package-only shell command. In that case the skill remains the entry point, with Ship It providing durable state and hook/GitHub helpers.

The migration risk is duplicating workflow policy between JavaScript and skill instructions. Keep gates, limits, and transitions in Ship It helpers as the authoritative contract. The skill should describe how the primary session delegates and asks for decisions, not restate a competing state machine.
