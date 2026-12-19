---
name: qa
description: Frame and replay ticket-level acceptance scenarios against an approved spec.
disable-model-invocation: true
---

## Before implementation

Use the approved ticket, parent spec, glossary, ADRs and linked mockups. Apply the
questioning part of `grill-with-docs`: look for an existing answer before asking.
If a missing business decision changes what counts as success, return one precise
blocking question. Do not invent a rule, republish a spec, or write a patch.

Map each acceptance criterion to an observable scenario with synthetic setup,
action and expected result. Include the most relevant negative and boundary cases
when the approved behavior supports them, without claiming exhaustive coverage.
Use Playwright for browser interactions, a targeted command for backend behavior.
Keep the recipe visible to the implementer for TDD. Ship It, not the agent, saves it.

## After implementation

Replay the fixed recipe on the exact candidate. Run the existing project test
entry points; use Playwright for browser scenarios and verify a meaningful
observable effect, not merely a screenshot. Report each scenario in order with the
executed command and observation. Do not modify the product, its tests, or the
recipe. If a browser/service/fixture is unavailable, report unverified rather
than guessing. Never call production or include real personal data.

Treat the report as guidance for review and repair. It cannot replace the
independently configured release/CI checks or override a failing verifier.
