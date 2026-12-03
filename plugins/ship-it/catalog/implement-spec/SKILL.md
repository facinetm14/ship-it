---
name: implement-spec
description: Run approved ticket graphs concurrently in isolated worktrees.
disable-model-invocation: true
---

For every `ship-it` command below use `node .ship-it/cli.mjs` from the initialized project. The unattended adapter supports Codex and Claude.

Use this unattended runner when the maintainer wants Ship It to start a separate agent. For orchestration inside the current agent session, use the `ship-it` skill instead.

For the first three requested specs, publish any missing child graph using to-tickets. Pass the original spec numbers in order to `ship-it run-spec <spec-number...>` and relay its notice about ignored specs. Then wait once with `ship-it wait-spec <spec-number...>`. For one ticket, use `ship-it run <number>` then `ship-it wait <number>`. The wait returns the generated `.ship-it/artifact/<ticket>-<branch-with-dashes>.md` to the main agent; do not poll `ship-it status` during a run. UI and optional-review decisions block for up to two minutes. If unanswered, Ship It records the decision as **no due to timeout** in the report. Surface that distinction and any follow-up opportunities to the maintainer; do not create follow-up tickets without their decision. Resolve material scope changes with the spec owner. Use `ship-it resume` after correcting a blocked run. Human merge of a prerequisite releases dependent tickets.
