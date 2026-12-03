---
name: implement
description: Implement a ticket using autonomous TDD and commit independently green behaviors.
disable-model-invocation: true
---

Read the ticket, approved acceptance criteria, project instructions, and relevant glossary or ADR. For each observable behavior, **strictly apply the skill "tdd" in full-auto mode**. Record the focused command, red failure and green result. Return the green slice with its tests and recorded red and green evidence. The runner commits the slice and owns full checks, independent verification, review and publication.

Use **frontend-design** for new UI and **software-architect** skill for consequential ownership or boundary decisions. Read each specialist only when applicable. When the ticket cannot fit the review budget, identify a smaller independent slice before coding. Explain indivisible churn in the summary. Report an unresolved requirement with the evidence needed to decide it. Never silently redefine an acceptance criterion.
