# TypeScript example: cancelling an order

An order can be cancelled before its deadline. The cancellation instant is the server time sampled when the command begins. Repeating a successful command returns success. If the order changes between the decision and the write, the caller gets a conflict and can retry against the new state.

## Domain: state and decision

```typescript
// ordering/domain/cancellation.ts
export interface OrderCancellationState {
  deadline: Date;
  cancelled: boolean;
}

export function decideCancellation(order: OrderCancellationState, now: Date) {
  if (order.cancelled) return "already_cancelled";
  if (now >= order.deadline) return "window_closed";
  return "eligible";
}
```

## Application: outbound port and inbound operation

The outbound contract describes the facts and atomic write the use case requires. The version is concurrency metadata. The domain rule only receives the state it needs.

```typescript
// ordering/application/ports/orders.ts
import type { OrderCancellationState } from "../../domain/cancellation.js";

export interface Orders {
  findForCancellation(id: string): Promise<{
    state: OrderCancellationState;
    version: number;
  } | undefined>;
  cancelIfVersion(id: string, version: number): Promise<boolean>;
}
```

The inbound port is the callable handed to the HTTP handler, worker, or another module. Callers do not supply the repository or choose the clock.

```typescript
// ordering/application/cancel-order.ts
import { decideCancellation } from "../domain/cancellation.js";
import type { Orders } from "./ports/orders.js";

type Outcome = "cancelled" | "not_found" | "window_closed" | "order_changed";
export type CancelOrder = (id: string) => Promise<Outcome>;

export function createCancelOrder(orders: Orders, clock: () => Date): CancelOrder {
  return async (id) => {
    const now = clock();
    const order = await orders.findForCancellation(id);
    if (!order) return "not_found";

    const decision = decideCancellation(order.state, now);
    if (decision === "already_cancelled") return "cancelled";
    if (decision === "window_closed") return decision;

    const written = await orders.cancelIfVersion(id, order.version);
    return written ? "cancelled" : "order_changed";
  };
}
```

## Infrastructure: driven and driving adapters

This SQLite adapter maps a row into application data. It assumes a unique order ID, an epoch-millisecond deadline, and a version incremented on every change relevant to cancellation. Checking and incrementing the version in one statement closes the race between reading and writing.

```typescript
// ordering/infrastructure/persistence/sqlite-orders.ts
import type { Orders } from "../../application/ports/orders.js";

// The subset of the SQLite driver used here stays local to infrastructure.
export interface SqliteConnection {
  prepare(sql: string): {
    get(id: string): Record<string, unknown> | undefined;
    run(id: string, version: number): { changes: number | bigint };
  };
}

export function sqliteOrders(db: SqliteConnection): Orders {
  const load = db.prepare("SELECT deadline_ms, cancelled, version FROM orders WHERE id = ?");
  const cancel = db.prepare(
    "UPDATE orders SET cancelled = 1, version = version + 1 WHERE id = ? AND version = ?",
  );
  return {
    async findForCancellation(id) {
      const row = load.get(id);
      if (!row) return undefined;
      const { deadline_ms, cancelled, version } = row;
      if (typeof deadline_ms !== "number" || typeof version !== "number" ||
          (cancelled !== 0 && cancelled !== 1)) {
        throw new Error("Invalid stored cancellation state");
      }
      return { state: { deadline: new Date(deadline_ms), cancelled: cancelled === 1 }, version };
    },
    async cancelIfVersion(id, version) {
      return Number(cancel.run(id, version).changes) === 1;
    },
  };
}
```

The HTTP adapter receives the validated order ID from the route. It translates application outcomes into the API contract. Unexpected infrastructure exceptions propagate to the server's error handler.

```typescript
// ordering/infrastructure/http/cancel-order-handler.ts
import type { CancelOrder } from "../../application/cancel-order.js";

export function cancellationHandler(cancelOrder: CancelOrder) {
  return async (orderId: string): Promise<Response> => {
    const outcome = await cancelOrder(orderId);
    if (outcome === "cancelled") return new Response(null, { status: 204 });
    const status = outcome === "not_found" ? 404 : 409;
    return Response.json({ code: outcome }, { status });
  };
}
```

## Composition root

At startup, supply the production database and clock once. Register the resulting handler on the HTTP route. Inject the same bound operation into the worker and into callers that depend on the module's public contract.

```typescript
// main.ts
import { createCancelOrder } from "./ordering/application/cancel-order.js";
import { cancellationHandler } from "./ordering/infrastructure/http/cancel-order-handler.js";
import { sqliteOrders, type SqliteConnection } from "./ordering/infrastructure/persistence/sqlite-orders.js";

export function wireOrdering(db: SqliteConnection, clock = () => new Date()) {
  const cancelOrder = createCancelOrder(sqliteOrders(db), clock);
  return { cancelOrder, handleCancellation: cancellationHandler(cancelOrder) };
}
```

**Verify the boundary.** Test the deadline and repeated cancellation with a fixed clock and an in-memory port. Exercise the conditional write using real SQLite: read a version, change the order, then attempt cancellation with the stale version. Check both the reported conflict and the stored state. A fake alone cannot establish that the database enforces the condition.
