---
name: review
description: Review a candidate commit against its issue, repository standards, and likely regressions.
disable-model-invocation: true
---

Resolve the base, candidate, spec and applicable project instructions. Read the merge-base diff and affected callers. Check correctness, failure handling and compatibility. Check each promised behavior and flag scope changes. Cite the file and relevant evidence for each finding. A tool-enforced style rule belongs in the project checks.

In a standalone review, run independent standards and spec reviewers with fresh contexts. Give them references to the same pinned revision. Combine duplicate findings and retain which requirement or standard was affected.

In the ticket runner you are already the fresh technical reviewer. Return the requested findings format. Critical means a demonstrated risk of severe system failure or data loss. High means a material incorrect behavior, regression, or unmet acceptance criterion. Medium and Low cover improvements whose deferral leaves the approved behavior intact. Explain impact and the shortest way to confirm the issue.
