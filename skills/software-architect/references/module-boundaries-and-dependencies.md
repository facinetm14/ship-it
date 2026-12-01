# Module boundaries and dependency direction

Group code that changes for the same business reason. A bounded context owns a model and the rules that give its terms meaning. Ordering can own the cancellation decision while billing owns the resulting credit. Other modules use a public operation or consume a published event. They cannot safely enforce ordering's invariants by writing its tables, even in a shared database.

## An ordering module with web and worker entry points

```text
src/
├── main.ts                                # composition root
├── ordering/
│   ├── index.ts                           # supported operations for other modules
│   ├── domain/
│   │   └── cancellation.ts                # state and cancellation rule
│   ├── application/
│   │   ├── cancel-order.ts                # inbound port and use case
│   │   └── ports/
│   │       └── orders.ts                  # outbound persistence contract
│   └── infrastructure/
│       ├── http/cancel-order-handler.ts    # driving adapter
│       ├── messaging/cancel-order-worker.ts
│       └── persistence/sqlite-orders.ts    # driven adapter
└── billing/
    └── index.ts
```

Both entry points call the same use case. A worker may retry a storage failure while HTTP returns a temporary error. Neither makes the cancellation decision. A module with only an HTTP entry point needs no worker directory.

### Runtime call path

```text
HTTP handler or worker → cancelOrder → domain cancellation decision
                             │
                             └─ via Orders port → SQLite adapter → database
```

### Source dependencies

```text
infrastructure/http ──────→ application/cancel-order ──→ domain/cancellation
                                       │
                                       ↓
infrastructure/persistence ──→ application/ports/orders ──→ domain/cancellation
```

The SQLite adapter imports the contract the use case owns. The composition root knows both implementations and binds them together. The public facade exposes only what other modules may call. Internal ports, SQL queries, and ORM models remain private.

## Find the transaction owner

Ask what must still be true if two commands race or a process stops halfway. For cancellation, the order version read for the decision must match at write time. Enforce that in the storage adapter with one conditional update and let the use case report a conflict. If another module must react to a committed cancellation, agree whether the caller needs an immediate result or durable eventual delivery. A shared transaction, a direct call, and an outbox provide different guarantees.

## Review one invariant across entry points

Start with a business verb. Can someone looking for “cancel an order” find the operation, its rule, and its failure outcomes using that vocabulary? Follow each caller to the write. Check which code enforces the invariant at creation and on later transitions, and inspect the actual port signatures for leaked HTTP, SDK, or ORM types.

For example, the HTTP handler may reject expired orders while a queue consumer writes directly to the repository. Replaying a message could then cancel an expired order even if every import points inward. Capture the HTTP deadline behavior, route both callers through the same use case, and test the exact deadline through each entry point. Verify that the order stays open in both cases.
