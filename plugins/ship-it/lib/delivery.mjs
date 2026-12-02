import fs from "node:fs";
import path from "node:path";

export function diffSize(numstat, generated) {
  let handwritten = 0,
    derived = 0,
    binary = 0;
  for (const entry of numstat.split("\0").filter(Boolean)) {
    const [a, d, ...rest] = entry.split("\t");
    if (a === "-") {
      binary++;
      continue;
    }
    const name = rest.join("\t"),
      lines = Number(a) + Number(d);
    if (generated.some((p) => name === p || name.startsWith(p + "/")))
      derived += lines;
    else handwritten += lines;
  }
  return { handwritten, generated: derived, binary };
}
export function ciResult(checks, names) {
  const relevant = checks.filter((c) => names.includes(c.name));
  if (relevant.some((c) => ["fail", "cancel", "skipping"].includes(c.bucket)))
    return "failed";
  if (
    names.every((n) => relevant.some((c) => c.name === n)) &&
    relevant.every((c) => c.bucket === "pass")
  )
    return "passed";
  return "pending";
}
export async function publishCandidate({
  s,
  git,
  hub,
  branch,
  criteria,
  cfg,
  dir,
  id,
  issue,
}) {
  const size = diffSize(
    await git("diff", "--numstat", "-z", "--no-renames", s.base + "...HEAD"),
    cfg.generated || [],
  );
  await git("push", "origin", "HEAD:refs/heads/" + branch);
  const prs = JSON.parse(
    await hub.gh(
      "pr",
      "list",
      "--state",
      "open",
      "--head",
      branch,
      "--base",
      hub.branch,
      "--json",
      "number,url",
    ),
  );
  const body = [
    "Closes #" + id,
    "UI behavior test: " +
      (s.uiDecision || "skipped, no frontend changes detected"),
    ...(s.uiValidation || []).map(
      (r) => "- " + r.observed + " (" + r.command + ")",
    ),
    "## Review size",
    JSON.stringify(size),
    s.sizeReason || "",
    "## Implementation",
    s.implementation,
    "## Acceptance evidence",
    ...s.validation.map(
      (r, i) =>
        "- " + criteria[i] + " — " + r.observed + " (" + r.command + ")",
    ),
    "## Checks",
    ...cfg.hooks.checks.map((c) => "- Passed: " + c),
    "## Review",
    JSON.stringify(s.review),
    "Optional fixes: " + (s.decision || "none"),
    "Verified commit " + s.sha,
  ].join("\n\n");
  const bodyFile = path.join(dir, "pr.md");
  fs.writeFileSync(bodyFile, body);
  if (prs.length)
    await hub.gh("pr", "edit", String(prs[0].number), "--body-file", bodyFile);
  else
    await hub.gh(
      "pr",
      "create",
      "--draft",
      "--base",
      hub.branch,
      "--head",
      branch,
      "--title",
      issue.title,
      "--body-file",
      bodyFile,
    );
  return {
    size,
    pr: (
      await hub.gh("pr", "view", branch, "--json", "url", "--jq", ".url")
    ).trim(),
  };
}
export function bucket(status) {
  if (status === "SUCCESS") return "pass";
  if (
    [
      "FAILURE",
      "CANCELLED",
      "TIMED_OUT",
      "ACTION_REQUIRED",
      "SKIPPED",
      "STALE",
      "ERROR",
      "NEUTRAL",
      "STARTUP_FAILURE",
    ].includes(status)
  )
    return "fail";
  return "pending";
}
