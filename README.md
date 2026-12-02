# Ship It

Install Ship It once for your agent, then run **`/ship-it init`** in Claude Code or OpenCode with the shortcut below, or **`ship-it init`** in Codex from the root of each Git project. Git and Node.js 22.13+ are required. The plugin includes its helper.

## Codex

```sh
codex plugin marketplace add https://github.com/facinetm14/ship-it.git
codex plugin add ship-it@facinetm14
```

Open Codex in the target project. To select the installed entry explicitly, use `$ship-it:ship-it init`.

## Claude Code

```sh
claude plugin marketplace add https://github.com/facinetm14/ship-it.git
claude plugin install ship-it@facinetm14
```

Register the short command once in your personal Claude Code configuration. It forwards arguments to the installed plugin, including in a fresh project:

```sh
commands="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/commands"
mkdir -p "$commands"
(set -C; printf '%s\n' 'Invoke the ship-it:ship-it skill with these arguments: $ARGUMENTS' > "$commands/ship-it.md")
```

Open Claude Code and run `/ship-it init`. The plugin's qualified command is `/ship-it:ship-it init`.

## OpenCode and other skill-based agents

Clone the distribution to a persistent location. For OpenCode, register the shared entry in its global skills directory. The following commands target a POSIX shell:

```sh
git clone https://github.com/facinetm14/ship-it.git "$HOME/.local/share/ship-it"
mkdir -p "${XDG_CONFIG_HOME:-$HOME/.config}/opencode/skills"
ln -s "$HOME/.local/share/ship-it/plugins/ship-it/skills/ship-it" "${XDG_CONFIG_HOME:-$HOME/.config}/opencode/skills/ship-it"
```

For the short command, register this OpenCode prompt once:

```sh
commands="${XDG_CONFIG_HOME:-$HOME/.config}/opencode/commands"
mkdir -p "$commands"
(set -C; printf '%s\n' 'Load the ship-it skill and follow it with these arguments: $ARGUMENTS' > "$commands/ship-it.md")
```

Open OpenCode in the target project and type `/ship-it init`. For another agent, register the same skill directory in its discovery path. Interactive delivery requires a host that can delegate tasks and return their results. [OpenCode skill discovery](https://opencode.ai/docs/skills/)

## Project setup

Review the hooks in `.ship-it.json`. Commit that file, the agent skill entries and the new `.gitignore` rule. Each checkout initializes its own ignored `.ship-it/` directory, which holds the helper launcher, the skill catalog and generated reports. Keep shared overrides in `.agents/skills/<name>/` (Claude uses `.claude/skills/`). Reinitialization preserves existing skills and hook settings. For setup from a shell use `node /path/to/plugins/ship-it/bin/ship-it.mjs init --agent opencode`.

## Delivery

Sign in to GitHub CLI, configure the project checks, then ask your agent to `Ship ticket 42` or `Ship spec 12 and 13 with --jobs 3`. The current session dispatches independent agents for implementation, validation and review. Ship It tracks worktrees, checkpoints, human decisions, PRs and CI. The implementation report is written to `.ship-it/artifact/implementation-report.md`.

![Ship It workflow](docs/workflow.svg)

For diagnostics and scripts, run `node .ship-it/cli.mjs orchestrate status 42` or `node .ship-it/cli.mjs --help` from the primary checkout. The unattended `run` and `run-spec` commands launch the configured Codex or Claude CLI. Other hosts drive the interactive `orchestrate` commands.

Run the repository tests with `node --test test/*.test.mjs`.
