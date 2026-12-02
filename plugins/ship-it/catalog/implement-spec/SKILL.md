---
name: implement-spec
description: Run approved ticket graphs concurrently in isolated worktrees.
disable-model-invocation: true
---

For every `ship-it` command below use `node .ship-it/cli.mjs` from the initialized project. The unattended adapter supports Codex and Claude.

Use this unattended runner when the maintainer wants Ship It to start a separate agent. For orchestration inside the current agent session, use the `ship-it` skill instead.

For each approved GitHub spec, publish its child graph using to-tickets. Start delivery with `ship-it run-spec <spec-number...> --jobs 3`, then wait once with `ship-it wait-spec <spec-number...>`. For one ticket, use `ship-it run <number>` then `ship-it wait <number>`. The wait returns the generated `.ship-it/artifact/implementation-report.md` to the main agent; do not poll `ship-it status` during a run. UI and optional-review decisions block for up to two minutes. If unanswered, Ship It records the decision as **no due to timeout** in the report. Surface that distinction and any follow-up opportunities to the maintainer; do not create follow-up tickets without their decision. Resolve material scope changes with the spec owner. Use `ship-it resume` after correcting a blocked run. Human merge of a prerequisite releases dependent tickets.
