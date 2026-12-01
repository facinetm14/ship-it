# Choosing a test that exposes the defect

Pick the narrowest public operation where a caller can observe the failure. A pure rule can be tested directly. A lost write needs a read through the public API or an adapter test against real storage. A CLI contract may include an exit code, output, and a filesystem change. With agent instructions, exercise the consuming agent on a realistic task and inspect the result.

## Worked regression: free delivery after a discount

Suppose the published rule grants free delivery on a subtotal of at least 5,000 cents **after discounts**. An order reduced from 5,000 to 4,999 still gets free delivery. The existing implementation compares the pre-discount subtotal. A full-price example would pass on both versions.

Add this regression to the test suite and run it against the existing implementation. The snippet uses Node's test runner. Keep the project's runner and import conventions in production work.

```typescript
// delivery.test.ts
import { strictEqual } from "node:assert";
import { test } from "node:test";
import { qualifiesForFreeDelivery } from "./delivery.ts";

test("a discount that drops the subtotal below 5,000 cents removes free delivery", () => {
  strictEqual(qualifiesForFreeDelivery(5_000, 1), false);
});
```

**Red.** The assertion receives `true` where the contract requires `false`. A module resolution error would only tell you the test could not execute.

**Green.** Use the discounted subtotal for the eligibility decision.

```typescript
// delivery.ts
export function qualifiesForFreeDelivery(subtotalCents: number, discountCents: number): boolean {
  return subtotalCents - discountCents >= 5_000;
}
```

Keep the inclusive boundary covered too. An order reduced from 5,001 to exactly 5,000 qualifies. That example catches a future change from `>=` to `>`. If it already passes, record it as passing boundary coverage. This small implementation needs no further extraction.

## Check the assertion

- Derive expected values from the business example, a fixture, or an independently checked property. Repeating the production formula in the assertion can reproduce the same defect twice.
- Keep the rule, its condition, and its observable outcome together. Multiple assertions can describe one behavior, such as a rejected command and an unchanged balance.
- Ask which test would fail for a plausible wrong branch, omitted write, or extra outgoing effect. If the answer depends on a private method name or call order, move the assertion to the caller's outcome.
