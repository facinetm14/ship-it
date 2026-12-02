# Place the seam and preserve behavior

A **seam** is a place where behavior can vary without editing the code that uses it. An **adapter** supplies a concrete implementation there. Distinguish the public operation that callers need from a private injection point that lets the module reach storage, a clock, or a provider. Keep wiring details out of the public operation unless the caller genuinely chooses them.

| Dependency | What to keep together | How to verify the risk |
| --- | --- | --- |
| In-process computation | Move shared decisions behind the operation. Keep pure helpers private where useful. | Drive the public operation with ordinary values, including the case on which callers previously disagreed. |
| Local database or filesystem | Keep serialization, queries, and transaction handling with their adapter. | Use a disposable real dependency for locking, constraints, or file semantics. A lightweight stand-in is useful for behavior it faithfully reproduces. |
| Owned remote service | Keep the consumer's decision local and put transport details behind an adapter. | Drive local outcomes with a fake. Check the actual client and provider contract for serialization, errors, or compatibility. |
| External provider | Isolate the vendor call where its failures and side effects enter the operation. | Stub a documented rejection or timeout and exercise the real decision. Use an adapter integration check for provider-specific behavior. |

A concrete source of variation justifies a seam: a clock controlled in tests, two real backends, or a volatile provider contract. A second adapter is evidence, not a quota. Follow the existing codebase's injection conventions.

## Migrate tests alongside callers

1. Capture a behavior through the current public entry point. Include the failure or edge case that motivates the change.
2. Route one caller through the proposed operation. Assert its result and any externally meaningful effect. Keep the existing public contract for callers outside the migration.
3. Move remaining callers that share the decision. If an old helper test and a new public test overlap, identify which plausible defect each catches. Retire a redundant test only when its behavior is covered and its old contract has no remaining consumers. Preserve adapter tests for guarantees the public fake cannot exercise.

For a review, describe these steps and the evidence needed. Modify the implementation when that work is requested.
