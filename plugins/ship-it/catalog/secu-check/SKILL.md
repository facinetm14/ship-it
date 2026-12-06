---
name: secu-check
description: Review project code, dependencies and deployment configuration for security weaknesses and verify defensive fixes.
---

Review the complete ticket diff after the final implementation slice in a fresh read-only review of the candidate commit.

Trace sensitive data and privileged operations from entry point to storage or external service. Check:

- Authentication, authorization and tenant boundaries, including object-level access, role changes and indirect references.
- Input validation, output encoding, injection, unsafe deserialization, file/path handling, SSRF and redirect handling where relevant to changed code.
- Secrets, tokens, personal data, logs, error messages, caches and cryptographic use.
- Dependency changes, build scripts, CI permissions, deployment defaults and newly exposed endpoints.
- Business logic and state transitions: replay, race conditions, idempotency, limits, mass assignment and invalid workflow sequences.

Follow trust boundaries across callers and callees; do not stop at the changed line when the exploit depends on surrounding behavior. Separate confirmed vulnerabilities from plausible risks. For each finding include severity, affected file and line, preconditions, a concise safe reproduction, impact, and a specific fix. Do not access real user data, use secrets, attack live services, or run destructive or high-volume tests as part of this code review.

Return findings to the orchestrator. It routes critical and high findings to implementation and requests another review of the repaired candidate. Report medium and low findings without expanding the ticket automatically. If no findings exist, state the inspected surfaces and checks performed. Verify fixes with focused local regression tests or existing static checks. Write any requested security report under `.ship-it/artifact/`.
