# Required browser QA: first slice

1. **Frame the proof before implementation.** Choose one critical browser flow and
   approve its Playwright assertions and fixtures on the base branch. Configure
   the dedicated GitHub Actions workflow and exact browser job in Ship It. Pin
   the workflow and the files that define how the test is run; an implementation
   ticket cannot change them to pass the gate.
2. **Use CI evidence, not an agent verdict.** Both entry points publish a draft
   and check the same workflow and exact job on the pushed candidate commit.
   Only completed success counts. Failure returns to bounded repair; missing,
   skipped, timed-out or unavailable evidence blocks promotion. Keep the existing
   interactive browser check for projects that have not opted in.
3. **Record and test the transition.** Keep the candidate SHA, outcome and CI link
   in the run report. Test the real state machines with GitHub doubles: fail then
   pass, missing result, wrong SHA, skipped test and unchanged legacy behavior.
4. **Next slice, not included here:** let a separate QA agent propose scenarios
   before implementation, approve/version them independently, and attach
   Playwright traces from CI. Measure unassisted accepted PRs before scaling.

Choose synthetic fixtures and no production credentials. Review GitHub branch
rules separately: Ship It gates its own readiness transition, not merges
performed manually outside Ship It.

## Enable it in one project

Merge the browser workflow, approved test spec, fixtures, Playwright config and
the scripts/configuration they rely on via a separate reviewed PR. Then add to
the project's trusted `.ship-it.json`:

```json
{
  "browserQa": {
    "workflow": "browser-qa.yml",
    "job": "Playwright QA",
    "step": "Run Playwright",
    "protectedPaths": ["qa", "playwright.config.ts", "package.json", "package-lock.json"],
    "timeoutSeconds": 600
  }
}
```

- This is project-wide for new Ship It runs. Omit the field for legacy behavior.
  The configuration is captured per run, so removing it mid-run cannot bypass
  the gate. Use the actual tracked paths for your project.
- Use an Actions **push** trigger on `ship-it/ticket-*` so the result belongs to
  the immutable branch commit, not a synthetic merge commit. The workflow and
  named browser job **and step** must finish with success on the latest attempt.
  An example follows; adapt dependency setup and the actual scenario path.
- With a fixture-only service use `permissions: contents: read`, no production
  secrets, and short-lived traces on failure. Lock test dependencies and protect
  referenced fixtures, scripts, reusable workflows and configuration. Guard
  against zero executed tests if your suite uses exclusions or dynamic skips.
  Checking the protected paths is defense in depth, not a sandbox against
  hostile code. Branch rules and isolation are still required.
- A failure of the Playwright step in a failed job enters the existing repair loop.
  Setup failure, skipped jobs/steps, missing evidence and timeouts do not consume
  repair attempts. After a successful rerun on the same commit, use
  `orchestrate next` or `resume`; do not mark the PR ready by hand.
- `gh` must be authorized for Actions read access. Ship It reports the exact
  candidate, outcome and GitHub Actions page, where reviewers can retrieve the
  configured trace artifact.

```yaml
name: Browser QA
on:
  push:
    branches: ['ship-it/ticket-*']
permissions:
  contents: read
jobs:
  browser:
    name: Playwright QA
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
      - run: npm ci
      - run: npx --no-install playwright install --with-deps chromium
      - name: Run Playwright
        run: npx --no-install playwright test qa/browser.spec.ts --trace retain-on-failure --forbid-only
      - uses: actions/upload-artifact@v4
        if: failure()
        with:
          name: playwright-trace
          path: test-results/
          retention-days: 7
```

## Ticket-level recipe before implementation

Set `"qaRecipe": true` in the trusted project configuration to enable both
`qa-plan` and `qa-run` for newly started tickets, without adding a CLI flag.
Still configure `browserQa` separately for any ticket that needs a browser
scenario. The existing default is unchanged for projects not opting in.

- **Frame:** the installed QA skill uses the questioning part of
  `grill-with-docs` against the approved spec and base checkout, before the
  implementer starts. A material unknown blocks the stage with a question. Resolve
  it in the approved ticket/spec before resuming; Ship It does not publish or
  approve new product rules.
- **Write:** Ship It validates coverage of every approved criterion and renders
  `recette-qa.md` in the ticket run directory, outside the candidate worktree.
  Criteria and scenarios get separate IDs, such as C1 and S1. It is intentionally
  visible to the implementer for TDD, pinned to the approved scope and reused
  for repair. The runner rejects drift in the artifact before proceeding.
- **Replay:** after implementation and validation, a distinct QA role in a clean
  candidate worktree replays the recipe, using Playwright for browser scenarios.
  A functional failure goes to bounded repair; unverified means blocked. The
  report records verdicts for the candidate SHA and links trusted CI evidence
  when available. The recipe is not a program: it does not automatically create
  trusted Playwright tests or guarantee that the configured CI suite covers every
  generated scenario. Configure and maintain the approved CI suite separately.

Keep business rules and representative examples visible. If independent
held-out variants are valuable, add them via a separately maintained CI suite
without changing the approved rules. Risk-specific project policies and stronger
runner isolation are future work, not automatic behavior of this feature.
