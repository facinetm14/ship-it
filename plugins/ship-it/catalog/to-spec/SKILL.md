---
name: to-spec
description: Turn shaped decisions into an approved, testable feature spec and publish it to the configured tracker.
disable-model-invocation: true
---

Use the decisions already captured by grill-with-docs. Do not restart the interview. Read relevant project context, glossary and ADRs. Resolve repo facts from source.

Write a concise spec with the problem, intended behavior, constraints, out-of-scope work, numbered observable acceptance criteria and verification seams. Include user stories only where they clarify behavior. Link existing mockups or approved prototypes. Identify unresolved assumptions explicitly rather than filling gaps with invented behavior.

During shaping, return the spec and criteria for the single approval requested by grill-with-docs. After approval, publish to the configured tracker and preserve its reference for to-tickets. A standalone request follows the repository's normal publication convention and asks for approval before external publication. If the user asks only for a draft, return it without publishing.
