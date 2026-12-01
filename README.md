# Ship It

An agent workflow that takes an approved feature spec through testable tickets, implementation, local checks and review, then opens pull requests for human merge.

## Install

From the root of your Git repo, install Ship It and initialize it with the local CLI. You'll need Git and Node.js 22.13+. For a published GitHub copy, replace `OWNER/REPO` below with the owner and repository name from its GitHub URL. If you have a local checkout, use its path (for example `../ship-it`) in place of `github:OWNER/REPO`.

On npm 12 or later, first run `npm config set allow-git=root --location=project`. Commit the resulting project `.npmrc` so `npm ci` can restore direct Git dependencies for teammates and CI. [npm configuration](https://docs.npmjs.com/cli/using-npm/config/#allow-git)

```sh
npm install --save-dev github:OWNER/REPO
npx --no ship-it init
```

For a Yarn Classic workspace, run `yarn add -DW github:OWNER/REPO` at the workspace root, then `yarn ship-it init`. For a sibling checkout, use `yarn add -DW file:../ship-it`.

The default setup copies skills into `.agents/skills/` for Codex. For Claude Code, append `--claude` to the init command. Append any optional skills you want, for example `npx --no ship-it init --claude frontend-design`.

Review the project commands in `.ship-it.json`, then commit that file, the generated skills, `package.json`, and your package manager's lockfile. A GitHub dependency pins the commit in the lockfile. A local path requires the checkout at that same path on each machine. Before running a ticket, sign in to the GitHub CLI and your chosen agent.

### Global install

```sh
npm install --global --allow-git=root github:OWNER/REPO
ship-it init
```

## Workflow

Shape and approve one spec, split it into testable tickets, then run up to three independent tickets. Each ticket follows TDD, runs project checks locally, gets reviewed, and opens a PR. Frontend changes pause for a yes/no UI test decision, defaulting to no after two minutes. High review findings loop back to implementation. Dependent tickets wait for their blockers to merge.

![Ship It workflow](docs/workflow.svg)

Run a ticket with `npx --no ship-it run <ticket>` or a spec with `npx --no ship-it run-spec <spec...> --jobs 3`. Use `npx --no ship-it wait <ticket>` or `npx --no ship-it wait-spec <spec...>` to return the completed `implementation-report.md` to the main agent. Answer a pending decision with `npx --no ship-it decide <ticket> yes|no`. Unanswered decisions are recorded as no after two minutes. For a global install, use `ship-it` directly.
