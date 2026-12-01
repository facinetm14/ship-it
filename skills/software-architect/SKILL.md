---
name: software-architect
description: Design or review significant architectural decisions about business boundaries, dependency direction, data ownership, or deployment. Use for system design and cross-boundary refactors, including Clean or Hexagonal Architecture. Skip routine changes within an established design unless explicitly invoked.
---

# Pragmatic Software Architect

Trace one representative business operation through the affected code or proposed design. Identify its invariant, who owns its data, and which callers depend on the contract. Look for evidence that a boundary matters, such as a rule duplicated across entry points, a transaction that spans modules, or a release that requires two teams to coordinate.

## Design the boundary

Start a new system with business capabilities in one deployable unless a deployment constraint calls for separation. Within an existing system, preserve conventions that already protect the boundary. Apply Clean Architecture inside a capability when business rules need to evolve or run independently of delivery and storage.

| Where | What belongs there |
| --- | --- |
| `domain/` | Entities, value objects, or pure functions enforce invariants at creation and on transitions. Use the vocabulary of the people who own the rule. |
| `application/` | A business verb names each use case. Its callable signature is the **inbound port**. Accept plain inputs, coordinate the rule and effects, and return a business outcome. |
| `application/ports/` | The use case owns the **outbound ports** it consumes, such as an order repository or payment gateway. Place a contract in the domain only when a domain policy itself requires it. |
| `infrastructure/` | Driving adapters (HTTP, CLI, queue consumers) translate requests and outcomes. Driven adapters (SQL, external APIs, message publishers) implement outbound ports. Confine framework, ORM, and vendor types here. |
| Composition root | At startup, construct concrete adapters and inject them into use cases. Publish the module's supported operations through its facade. |

A port describes an interaction. A single function can express it. Introduce a separate interface when it makes a real boundary explicit. Keep straightforward CRUD flat and add mappings where transport, domain, or storage representations need to evolve independently.

## Apply it to the request

- **Design.** Show the affected module tree and trace one operation across it. Identify the transaction boundary, a plausible failure, and what the caller observes. Explain which constraint would justify a more complex design.
- **Review.** Trace actual imports and behavior. For each consequential leak, identify the file, the business consequence, the smallest correction, and how to verify it.
- **Implementation or migration.** Preserve the public contract. Change one complete path, characterize existing behavior where needed, and verify the domain decision separately from the real adapter.

Use the reference that answers the current question.

- [Module boundaries and dependency diagrams](references/module-boundaries-and-dependencies.md) for file placement, port ownership, and reviewing an invariant across entry points.
- [TypeScript ports, adapters, and wiring](references/ports-and-adapter-wiring.md) for a complete cancellation path.
- [Pattern trade-offs](references/architecture-pattern-trade-offs.md) when considering a service, broker, separate read model, or new store.
- [Testability](references/testing-domain-rules-and-adapters.md) when testing a rule requires infrastructure.
- [Domain errors](references/mapping-domain-errors-to-transports.md) when a business failure crosses a transport boundary.
