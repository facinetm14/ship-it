---
name: codebase-design
description: Design or simplify a module interface when callers repeat decisions, must coordinate several steps, or struggle to test behavior through the public contract. Also use for a requested codebase audit of these problems. Skip routine edits and system-level decisions about domain ownership or deployment.
---

# Codebase design

A **deep module** hides decisions that its callers would otherwise make themselves. Its interface includes everything a caller must know: inputs, outcomes, failures, sequencing, and relevant costs. Depth can come from one well-chosen function. Method count and implementation size tell you little on their own.

## Start from a caller

Trace a real use case from a caller through the implementation and its tests. For a new interface, work from a concrete intended caller. Use the project's domain terms and consult relevant ADRs where available. Identify one fact the caller has to know today, where else that knowledge appears, and what breaks if the facts diverge.

Apply the **deletion test**. Imagine inlining the module. If every caller would inherit a tricky decision, the module earns its place. If a wrapper disappears and the caller stays just as simple, consider removing it. First check whether it owns a contract such as authorization, transaction scope, compatibility, or error translation.

## Choose the scope

- **One module or known problem.** Show how a representative caller would use the interface before and after. State which decisions move inside, which choices still belong to the caller, and which observable test would survive the change. Consult [comparing interfaces](references/comparing-interfaces.md) when two designs allocate responsibility differently.
- **Explicit request to audit a repository or subsystem.** Follow the [codebase review](references/codebase-review.md) to trace multiple callers, rank supported candidates, and deliver a visual HTML report by default. Respect a requested output format. Once a candidate is selected, continue with focused design.
- **Requested implementation.** Identify affected callers and compatibility constraints. Migrate one working path, verify it, then migrate remaining callers as scope allows. Use [dependencies and tests](references/dependencies-and-tests.md) when the operation crosses I/O or existing tests depend on internal steps.

Recommend a design by showing what a future change would touch and what failure the proposed tests would catch. Keep the existing interface when the alternatives make the caller's job harder. If the decision changes which domain owns data, a transaction, or an independently deployed service, frame that system-level question separately for use `software-architect` skill.
