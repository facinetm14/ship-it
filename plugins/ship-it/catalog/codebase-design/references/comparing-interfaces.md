# Compare interfaces at the call site

Design the same operation twice when the first sketch leaves a meaningful choice unresolved. Hold the caller, failure cases, and constraints constant. Vary **who owns a decision**: which input becomes optional, who chooses among valid results, or who coordinates effects. Renaming the same methods gives little information.

## Example: selecting a shipping rate

Suppose checkout and a batch invoicer both promise the cheapest quote arriving by a given day. On a price tie they keep the first quote in carrier order. Days are integers on the same calendar and prices use one currency.

```text
Before: checkout → filter by arrival → choose lowest price → handle no match
        invoicer → filter by arrival → choose lowest price → handle no match

After:  checkout ─┐
                  ├→ chooseShippingRate → selected quote or undefined
        invoicer ─┘
```

**Design A.** Expose an eligibility query. A comparison screen can display every qualifying quote, but checkout and invoicing would still need to agree how to select the cheapest and break ties.

```typescript
type Quote = Readonly<{ carrier: string; arrivalDay: number; priceCents: number }>;

function eligibleRates(quotes: readonly Quote[], latestDay: number): Quote[] {
  return quotes.filter(quote => quote.arrivalDay <= latestDay);
}
```

**Design B.** Expose the selection decision. The caller supplies carrier quotes in their original order and handles an empty result. Eligibility can remain an internal helper.

```typescript
function chooseShippingRate(quotes: readonly Quote[], latestDay: number): Quote | undefined {
  let best: Quote | undefined;
  for (const quote of eligibleRates(quotes, latestDay)) {
    if (!best || quote.priceCents < best.priceCents) best = quote;
  }
  return best;
}
```

For checkout and invoicing, choose B. A change to the tie rule now touches one place. A public test can offer a cheaper late quote and two equally priced on-time quotes, then assert that the first on-time carrier wins. If no quote makes the deadline, the caller receives `undefined`. If customers can choose any eligible carrier, A serves that caller better. Expose both operations only when both needs exist.

```typescript
const quotes = [
  { carrier: "Economy", arrivalDay: 6, priceCents: 300 },
  { carrier: "Parcel", arrivalDay: 5, priceCents: 450 },
  { carrier: "Express", arrivalDay: 4, priceCents: 450 },
];
const checkoutRate = chooseShippingRate(quotes, 5); // Parcel
const overnightRate = chooseShippingRate(quotes, 1); // undefined
```

For the actual proposal, show a call using project types. Explain the hidden work, remaining caller obligations, and the relevant trade-off (e.g. allocation, ordering, retry semantics, migration cost). If the answer turns on an unresolved product decision, ask the specific question that would change the recommendation.
