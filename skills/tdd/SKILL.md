---
name: tdd
description: Drive implementation through red-green-refactor when test-first development is requested, or when a concrete regression or business rule should be demonstrated before changing code. Skip test-only coverage additions, routine edits, and general test reviews unless explicitly invoked.
---

# Test-driven development

Work one observable behavior at a time. Use the repository's runner, nearby tests, and agreed public interface. Consult the relevant `CONTEXT.md` or ADR when the contract depends on domain language or a prior decision. Run the nearest existing check before changing behavior when feasible and record existing failures.

**Agree on the contract.** Identify the caller, an example input or event, and the outcome it should observe. Confirm scope and interface with the user if they have not already been agreed or delegated. For a bug, turn the reported failure into a regression test. For a behavior-preserving refactor, establish passing characterization coverage and keep it green as the code moves.

## Run one cycle

1. **Red.** Add one test that exercises the real entry point. Derive the expected outcome from the contract and run the targeted test before implementing the change. Check that the runner collected it and that the failure demonstrates the missing behavior. If the API is new, a minimal signature or inert stub can make the assertion executable.
2. **Checkpoint.** In supervised mode (default), show the test or its path, the command, and the observed failure. Wait for approval before implementing green. To select autonomous TDD for the current task, the user can say `full-auto` (e.g. `$tdd full-auto Fix the delivery discount regression`) or request it in plain language. In that mode, keep the same red and green evidence and proceed through the agreed slices without pausing after each red.
3. **Green.** Make the smallest coherent change that satisfies the example and existing contracts. Rerun the targeted check and neighboring tests. If the expectation itself was wrong, correct it from the contract and establish a fresh red.
4. **Refactor on green.** Simplify duplication or naming when it helps, then rerun the affected checks. Choose the next example that distinguishes a new rule, boundary, or failure mode.

## When the evidence is unclear

| Observation | Action |
| --- | --- |
| The new test already passes | Check the fixture, assertion, and executed path. If the behavior exists, keep useful coverage and investigate what distinguishes the reported case. |
| The runner finds no tests, fails during setup, or flakes | Fix discovery or isolate the unstable dependency. Rerun until the failure demonstrates the behavior. |
| Implementation came first | Isolate your own change and run the regression against the prior behavior if safe. Disclose the sequence. If isolation risks user work, stop and report the missing red. |
| A meaningful red cannot be executed | Report the command and blocker. Obtain explicit agreement before proceeding with the unverified slice. |

After the last slice, let the Ship It runner execute configured full checks. In standalone sessions, run the project's full test command and required checks. If impractical, run the broadest feasible checks and state the gap. Report observed red and green results, remaining failures, and checks left unrun.

- [Choosing behavior tests](references/choosing-behavior-tests.md) when selecting the public interface, a boundary value, or an assertion that can catch the defect.
- [Test doubles at boundaries](references/test-doubles-at-boundaries.md) when introducing or changing a fake, stub, or spy, or deciding whether a real integration is needed.
