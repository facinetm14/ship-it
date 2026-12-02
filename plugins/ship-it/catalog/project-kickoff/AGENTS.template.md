# AGENTS.md

This file provides guidance to coding agents when working with code in this repository.

## Critical Rules

- **Every issue is implemented on its own branch, from `main`.**
- **Never merge to `main`, never tag, never deploy without the owner's explicit permission.** The owner verifies and validates, then says so. A PR is a proposal, not a merge; the release tag is the owner's.
- **Tags never skip a number.** Each part goes from 0 to 9, then the next part increments: `v0.3.9` → `v0.4.0` … `v0.9.9` → `v1.0.0`. Before tagging, read the last tag (`git tag --sort=-v:refname | head`) and take the next one. Deployables released on separate cadences each get their own tag prefix (`v*`, `mobile-v*`…), never mixed.
- **Commit messages follow the Angular convention:** `type(scope): subject` (`feat`, `fix`, `docs`, `refactor`, `test`, `build`, `ci`, `chore`…), with `Refs #n` or `Closes #n` in the body.
- **Glossary terms come from `CONTEXT.md`,** in its language; avoid the ones it lists under `_Avoid_`. Code names them in English, with the same mapping across every layer (backend, contract, clients), recorded in the Glossary ↔ code names table.
- **TDD, in small steps.** Build only what the current test requires: no boilerplate, folders or empty files for a future slice.
- **Self-explanatory code** rather than narrative comments.
- **Contract first.** When parts of the system talk through an API, its contract is written first and grows endpoint by endpoint with the tests; server and client code are generated from it, generated files are never edited by hand, and CI fails when they drift.
- **Secrets stay out of git.** `.env.example` is committed with fake values and a comment per variable; `.env` never is. Configuration enters through environment variables, read once at the composition root.
- **Data is never destroyed.** Never remove data volumes. No real data on a server without automated backups and a restore that has been tested.
- **Every screen follows `docs/DESIGN-SYSTEM.md`:** its tokens (colours light and dark, typography, spacing, radii, elevations) and rules, never ad-hoc values. **Reproduce the mockup when one exists** in `docs/ui/<surface>/` (one PNG per screen, named after the screen); without one, build only from the design system's components and the patterns of existing mockups.

## How to work

- **The road:** `/grill-with-docs` (glossary and ADRs) → the stack ADR → `/to-prd` (the PRD is issue #1) → `/to-issues` (vertical slices) → `/implement`, one issue at a time, with `/tdd`.
- **When a domain term or rule becomes clearer,** record it in `CONTEXT.md` right away (`domain-modeling` skill). A choice that is hard to reverse, surprising, and the result of a real trade-off gets an ADR in `docs/adr/`.
- **The stack is an ADR,** chosen from the PRD's constraints rather than habit, with the options set aside and why.
- **Architecture:** Clean + Screaming, organised by bounded context (`$software-architect` for boundary decisions). The domain imports no library; one use case per file, named by its business verb; tests sit at the use-case seam with fakes (clock, in-memory repositories).
- **Issues** are vertical slices that cut across every application, with their dependencies under "Blocked by", grouped into milestones. Each carries exactly one domain label (a glossary sub-domain) plus `ready-for-agent` once triaged; no per-application labels.
- **One command entry point** (a Makefile or its equivalent) with a `help` target; `check` runs exactly what the CI runs.
- **Verify at the real surfaces.** Once the app runs, `.agents/skills/verify/SKILL.md` says how to start it in isolation and drive it (API calls, screens in a browser); update it whenever a run teaches something.
- **Releases and security:** the `release-it` skill for mobile releases, the `securize-it` skill for pentests, with their reports in `docs/security/`.

## Documentation

- Never invent business rules: look for the answer in `CONTEXT.md` and `docs/` before asking.
- `docs/adr/` (hard-to-reverse decisions), `docs/prd/` (the PRDs), `docs/DESIGN-SYSTEM.md`, `docs/ui/` (mockups and logo), `docs/security/` (scopes and reports), each created with its first file.
