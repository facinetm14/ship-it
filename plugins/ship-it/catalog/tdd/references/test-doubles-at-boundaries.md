# Choosing between a real dependency and a test double

First identify what the test must prove. Keep the operation under test and its internal collaborators real. Replace a dependency at the point where it introduces time, nondeterminism, cost, or an external side effect. Reuse the project's existing fixtures and ports.

| What could go wrong? | How to exercise it |
| --- | --- |
| A rule changes at midnight | Pass a fixed instant or controlled clock. Exercise the real date comparison. |
| A provider declines a request | Stub its documented rejection at the adapter boundary. Drive the real use case and observe its outcome. |
| The caller fails to persist a change | Use a stateful fake when persistence semantics are incidental. Exercise a public write followed by a read. |
| A rejected command sends an email anyway | Use a spy on the outbound sender. Assert the absence of that external effect. |
| A query loses an update, violates uniqueness, or serializes a field incorrectly | Run the real adapter against an isolated instance of the technology. A fake only demonstrates its own semantics. |

## Keep the decision real

Suppose eligible orders must show zero delivery cost without requesting a paid carrier quote. The delivery rule is local and deterministic. Inject only the call that obtains a carrier price.

```typescript
// delivery-price.ts
import { qualifiesForFreeDelivery } from "./delivery.ts";

export async function deliveryPrice(
  subtotalCents: number,
  discountCents: number,
  quoteCarrier: () => Promise<number>,
): Promise<number> {
  if (qualifiesForFreeDelivery(subtotalCents, discountCents)) return 0;
  return quoteCarrier();
}
```

```typescript
// delivery-price.test.ts
import { strictEqual } from "node:assert";
import { test } from "node:test";
import { deliveryPrice } from "./delivery-price.ts";

test("free delivery skips the paid carrier quote", async () => {
  let quotesRequested = 0;
  const quoteCarrier = async () => {
    quotesRequested += 1;
    return 450;
  };

  strictEqual(await deliveryPrice(5_001, 1, quoteCarrier), 0);
  strictEqual(quotesRequested, 0);
});
```

The first assertion verifies the customer's price. The second catches an unnecessary billable request even if the price shown is correct. The example uses the real rule from the [delivery regression](choosing-behavior-tests.md).

Keep each double faithful to its actual port: missing-record behavior, copy semantics, documented errors, or state transitions may matter. If reproducing those semantics dominates the test, move to an adapter integration test against a disposable dependency. Keep live customer systems outside the test run.
