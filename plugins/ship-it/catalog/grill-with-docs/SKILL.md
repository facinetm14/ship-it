---
name: grill-with-docs
description: Shape a feature, capture domain decisions and hand one approved spec to delivery.
disable-model-invocation: true
---

Use `grilling` and `domain-modeling`. Resolve questions from the codebase first. Record glossary terms and consequential decisions in the project's existing context and ADRs.

For a delivery request, draft the spec using `to-spec`. For UI work link existing mockups, or use `lead-ux-designer` when a new one is needed. Include mockups and glossary changes in the review. Ask once whether the spec and its observable criteria authorize ticket publication and delivery. Record the approved version, publish it on the configured tracker, then follow to-tickets and `implement-spec`. If the user asked only to explore a design, finish with the decisions.

If implementation uncovers a material change to the approved behavior, checkpoint the ticket and return that specific decision to the spec owner.
