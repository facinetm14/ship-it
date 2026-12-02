---
name: ship-it
description: Run ship-it init, deliver an approved ticket or spec, or resume a Ship It run in the current agent.
argument-hint: "init | <ticket or spec>"
---

Use the real path of this SKILL.md (resolve symlinks). The plugin root is two directories above its containing directory. Keep the target Git project as your working directory.

For the `init` subcommand (including the legacy `--init` spelling) or first-time setup, run `node "<plugin-root>/bin/ship-it.mjs" init --agent <host>`, substituting the current agent CLI name, such as codex, claude or opencode. Report the detected hooks in .ship-it.json and finish.

For ticket, spec and status requests, use the same bundled helper with the requested arguments. Follow the project ship-it workflow in .claude/skills for Claude or .agents/skills for other hosts when present. Its bundled default is catalog/ship-it/SKILL.md under the plugin root.
