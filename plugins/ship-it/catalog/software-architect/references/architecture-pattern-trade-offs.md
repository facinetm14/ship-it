# Architectural patterns and their costs

Start from the constraint that the current design fails to meet. Compare the simplest viable option with the proposed pattern and name the evidence that would change the choice.

## Modules, deployment, and domain models

- **Modular monolith.** A single deployment keeps local transactions, debugging, and refactoring inexpensive. Organize by capability as changes begin to span technical folders. Verify a repeatedly breached module boundary with an import check.
- **Microservices.** Consider extracting one module when independent releases, scaling, availability, or security isolation have concrete value and a team can operate it. Give it ownership of its data. Account for network failures, contract evolution, tracing, and cross-service consistency. Shared writes or coordinated releases undermine independence. In legacy systems, characterize behavior and redirect one operation at a time behind the existing contract.
- **Ports and adapters.** Isolate rich rules from volatile integrations. Every port and mapping adds maintenance. In CRUD, keep validation at the boundary and add a domain model when rules emerge.
- **Domain-driven design.** Agree on business vocabulary and map relationships between contexts when teams use different models. Use a value object where it enforces a rule, such as currency-safe addition. Size an aggregate around what must stay consistent in one transaction.

## Reads, writes, and history

- **CQRS.** If reports need a different shape from commands, try a dedicated query or view in the same database. Separate read storage when measured load or latency warrants projection maintenance. Define acceptable lag and how to rebuild a projection.
- **Event sourcing.** An audit table often answers who changed what. Store events as the source of truth when reconstructing state from history is a business requirement worth the cost of replay, schema evolution, and snapshots.
- **Storage.** Start with relational constraints and transactions where they fit. Adopt a specialized store for a demonstrated access pattern. Choose stable identifiers before exposing them. Roll out schema changes by adding the new representation, migrating consumers and data, then retiring the old one. Check queries and indexes before caching, and define invalidation and acceptable staleness.

## Communication and background work

- **Contracts.** Keep public representations independent of persistence. Use the consumers' access patterns to choose REST, RPC, or GraphQL. Bound pagination, use stable error codes, protect retryable writes with idempotency, and plan deprecation for breaking changes.
- **Async work.** Stay synchronous when the caller needs the result within its latency budget. An in-process task fits work that can be lost on restart. A job table and worker can provide durable retries alongside the originating transaction. A broker earns its operational cost when buffering peaks or serving independent consumers requires it.
- **Reliable events.** When a committed write must lead to publication, record an outbox entry in the same transaction and relay it afterward. Expect redelivery. Make consumers idempotent, define ordering where it matters, and version payloads. Bound retries with backoff, retain failed messages for recovery, and monitor lag with correlation IDs for tracing.
