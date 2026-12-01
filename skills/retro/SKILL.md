---
name: retro
description: Review a completed agent session and propose the smallest high-value improvements to the engineering environment.
disable-model-invocation: true
---

Use after a coding session or when the user asks for an agent-workflow retrospective. Inspect the session evidence and relevant project instructions, checks and CI. Report concrete improvements in severity order. Prefer deterministic checks for mechanically testable mistakes, then concise review guidance for judgment calls. Identify when a proposed guardrail already exists but was not run or is misconfigured. Include the evidence, proposed change and expected benefit. Do not change files or external systems unless the user asks for implementation.
