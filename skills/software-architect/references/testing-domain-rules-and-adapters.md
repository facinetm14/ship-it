# Designing for testability

If checking a refund deadline requires SQL, an HTTP server, and a patched clock, trace which dependency each assertion actually needs. Let the use case load the purchase and supply the current instant. The refund rule can then take dates and amounts as values. Test the exact deadline directly. Wire the real clock and repository at startup.

## Match the test to the failure

| Risk | Smallest useful check |
| --- | --- |
| Incorrect business decision | Exercise the rule with concrete inputs and assert the outcome or state transition. |
| Incorrect orchestration | Call the use case through its public entry point. Use an in-memory fake for state or a stub for a specific provider failure. |
| Broken SQL, serialization, or transaction behavior | Exercise the real adapter against a disposable instance of the technology. |
| Incompatible API or event change | Verify the consumer's expectations against the provider's actual contract. |
| Incorrect wiring across the system | Run a critical journey end to end. |
| Unknown legacy behavior | Capture observable behavior before moving the boundary. |

Prefer a fast, deterministic real object when available. Supply time, random values, generated IDs, and configuration explicitly when they influence a decision. For provider calls, define a narrow port in business terms. A spy is useful when the outgoing effect itself is the requirement, such as sending one notification.

Nested mocks, order-dependent tests, or assertions against private methods are reasons to revisit the boundary. Verify an outcome that survives an internal refactor. A fake repository can show that the use case requests a save. Only the database-backed test exercises the production constraint.
