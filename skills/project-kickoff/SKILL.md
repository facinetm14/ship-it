---
name: project-kickoff
description: Lay the foundation of a new project — AGENTS.md rules, glossary seed, git — before the first grilling session. Stack-agnostic.
disable-model-invocation: true
---

# Project kickoff

Lay the **foundation**: the rules every later session follows, and nothing else. The domain, the stack and the code come out of the grilling session and the TDD slices that follow it; a kickoff that guesses them builds sediment. Every file you write carries real content, so leave out any folder or file that would sit empty.

## 1. Survey

Read the target directory: `git status`, `git remote -v`, and any `AGENTS.md`, `CONTEXT.md`, `docs/`, `.gitignore`.

Done when you can say, for each of those files, whether it exists and what it already holds. An existing file gets merged into: keep what the owner wrote.

## 2. Ask

One question round, only for what the survey could not answer:

- the project's name and its one-sentence pitch (what it does, for whom);
- the language of `CONTEXT.md` and `docs/` (the domain's language, which may differ from the English of the code and of `AGENTS.md`);
- where the repo lives (GitHub owner/name, or none yet).

Done when all three are known. Everything else — users, rules, stack, surfaces — belongs to the grilling.

## 3. Write

- `AGENTS.md` from [AGENTS.template.md](AGENTS.template.md), verbatim, with one line appended to Documentation: `` `CONTEXT.md` and `docs/` are written in <language>; code, commits and this file are in English. `` The other sections (Repository layout, Commands, Glossary ↔ code names, Environment) are added later, each at the moment its first line of content exists, in that order before Critical Rules.
- `CONTEXT.md`: `# <Name>`, then the pitch as one paragraph. The grilling fills in `## Language` through the `domain-modeling` skill.
- `.gitignore`: `/.env`.
- No git yet: `git init -b main`.
- In a GitHub Codespace whose `GITHUB_TOKEN` cannot reach the repo (`gh repo view <owner>/<name>` fails while `git ls-remote` over SSH succeeds): add `## Environment` with the line `` In this Codespace, the `GITHUB_TOKEN` variable has no access to the repository. Run `gh` commands as `env -u GITHUB_TOKEN gh …`. ``

Done when these files exist, `grep -n '<language>\|<Name>' AGENTS.md CONTEXT.md` is empty, and `git status` shows nothing besides them.

## 4. Publish (with the owner's yes)

Creating the remote repo and the first commit are the owner's call: ask before each. The commit is `chore: kickoff`. Creating the remote: `gh repo create <owner>/<name> --private --source . --push` (with `env -u GITHUB_TOKEN` when step 3 found the Codespace token blind). Without the token, `gh` is often logged into nothing (`env -u GITHUB_TOKEN gh auth status`): the owner then types `! GITHUB_TOKEN= gh auth login` first. Afterwards, point `origin` at the SSH URL (`git remote set-url origin git@github.com:<owner>/<name>.git`): over HTTPS, git pushes with the blind token and gets a 403.

## 5. Hand off

Tell the owner the foundation is laid and that the next step is `/grill-with-docs`; the road after it is the "How to work" section of their new `AGENTS.md`.
