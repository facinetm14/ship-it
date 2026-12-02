import fs from "node:fs";
import path from "node:path";
import { lock, read, sleep } from "./system.mjs";

const decisionText = (value, source) => {
  if (!value) return "Not requested";
  return source === "timeout"
    ? `**No response within 2 minutes; treated as no.**`
    : `Answered **${value}** by maintainer.`;
};

function render(repo) {
  const runs = path.join(repo.store, "runs");
  const ids = fs.existsSync(runs) ? fs.readdirSync(runs).sort() : [];
  const tickets = ids.flatMap((id) => {
    const file = path.join(repo.store, "runs", id, "state.json");
    if (!fs.existsSync(file)) return [];
    return [{ id, state: read(file) }];
  });
  const sections = tickets.map(({ id, state: s }) => {
    const lines = [
      `## Ticket #${id}${s.title ? ` — ${s.title}` : ""}`,
      "",
      `- **Status:** ${s.stage}${s.error ? ` — ${s.error}` : ""}`,
      `- **Pull request:** ${s.pr || "Not created"}`,
      `- **UI behavior test:** ${decisionText(s.uiDecision, s.uiDecisionSource)}`,
      `- **UI result:** ${
        s.uiDecision === "yes"
          ? s.uiValidation?.map((r) => `${r.status}: ${r.observed}`).join("; ") || "Requested; no result recorded"
          : s.uiDecision === "no"
            ? "Skipped"
            : s.stage === "ui-decision"
              ? `Waiting for yes/no until ${new Date(s.deadline).toISOString()}; timeout is recorded as no.`
              : ["implement", "checks", "validate"].includes(s.stage)
                ? "Pending change detection"
                : "Skipped (no frontend change detected)"
      }`,
    ];
    if (s.optional?.length || s.feedback) {
      lines.push(
        `- **Optional review fixes:** ${decisionText(s.decision, s.suggestionDecisionSource)}`,
      );
      for (const item of s.optional || [])
        lines.push(`  - ${item.severity}: ${item.impact || item.evidence}`);
    }
    if (s.implementation) lines.push("", "### Implementation", "", s.implementation);
    if (s.validation?.length) {
      lines.push("", "### Acceptance evidence", "");
      for (const row of s.validation)
        lines.push(`- ${row.status}: ${row.observed} (${row.command})`);
    }
    return lines.join("\n");
  });
  return [
    "# Implementation report",
    "",
    `Updated: ${new Date().toISOString()}`,
    "",
    "This report is updated by Ship It as tickets progress. Any timeout-based decision is called out explicitly so it can be revisited or turned into a follow-up ticket.",
    "",
    ...(sections.length
      ? sections.flatMap((s, i) => (i ? ["", "---", ""] : []).concat(s))
      : ["No ticket runs yet."]),
    "",
  ].join("\n");
}

export function implementationReport(repo) {
  return path.join(repo.root, ".ship-it", "artifact", "implementation-report.md");
}

export async function writeReport(repo) {
  const reportPath = implementationReport(repo);
  let release;
  while (!(release = await lock(repo.store + "\0implementation-report")))
    await sleep(50);
  try {
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    const tmp = reportPath + ".tmp";
    fs.writeFileSync(tmp, render(repo));
    fs.renameSync(tmp, reportPath);
  } finally {
    release();
  }
  return reportPath;
}
