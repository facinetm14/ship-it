# Audit a codebase for module design opportunities

## Trace evidence before ranking

Start in the requested area. Read the local glossary and relevant ADRs if present. Trace a representative operation through a caller, the implementation, and its tests. Compare another caller or a recent change when available. Look for repeated policy, undocumented call order, or tests that reconstruct private wiring to verify one business result. File count alone is weak evidence.

For each credible candidate, record:

- The actual files and symbols, a concrete change or failure that reveals the cost, and which callers are affected.
- What the proposed module would take responsibility for, what stays with the caller, and what a future change would touch.
- Which test would demonstrate the improvement, migration cost, and any ADR the proposal would reopen. State the reason to revisit a recorded decision.
- Recommendation strength. **Strong** means observed friction and a feasible correction. **Worth exploring** means there is evidence but a consequential constraint still needs checking. **Speculative** means a specific hypothesis and a way to verify it. Omit conjecture that cannot be checked.

Rank by the cost to callers, frequency or consequence of change, and effort to migrate safely. A small review can legitimately find no worthwhile candidates. State the scope inspected and the limits of the evidence.

## Deliver the visual review

For an explicit audit, write one standalone HTML report in the OS temporary directory using a unique filename such as `architecture-review-<timestamp>.html`. Share its absolute path and open a preview when available. Use inline CSS and HTML or SVG diagrams so the report works offline. Escape project-derived text when inserting it into markup. Honor a requested chat-only, Markdown, or other format.

Lead with the strongest recommendation and why it merits attention. Give each candidate its file evidence, strength, trade-off, and a labeled before/after diagram tracing the **same caller and operation**. Show where the decision lives on each side. Report proposals as proposals. If nothing warrants a change, explain why and omit the diagrams.

After an exploratory audit, invite the user to select a candidate. If they already named one or requested the best option be developed, continue directly. For the chosen candidate, settle constraints and failure behavior, compare interfaces if that would change the decision, and identify the first verifiable migration step. When maintaining project records is in scope, use the established glossary or ADR workflow for durable terminology or a consequential decision.
