---
name: to-tickets
description: Decompose a spec or oversized ticket into testable child issues with explicit prerequisites.
disable-model-invocation: true
---

Read the parent, acceptance criteria, glossary and linked decisions. Split by independently demonstrable behavior. Aim for 400 handwritten additions plus deletions including tests per PR. Use expand–migrate–contract for broad changes. Give each child zero to three genuine prerequisites. Split further if a child needs a fourth. Include failure cases and map every parent criterion to a child.

For the Ship It GitHub runner, write a graph JSON file with this shape. Use stable keys so retries find the same children.

```json
{"criteria":["C1"],"tickets":[{"key":"create-draft","title":"Save a draft","behavior":"A signed-in author can save an unfinished post.","criteria":["Reopening the saved draft restores its text."],"covers":["C1"],"blocksOn":[]}]}
```

Use the parent criterion numbers for covers. After spec approval, run `npx --no ship-it tickets <parent-number> <graph.json>` for a project-local install or `ship-it tickets <parent-number> <graph.json>` for a global install. It validates coverage and the dependency graph, publishes native links and updates the parent's child checklist. For a manually configured local tracker, write one Markdown file per child and link both directions. Reuse approval of the spec when decomposition preserves its behavior. Return material scope changes to shaping.
