import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { usageReport } from "./usage.mjs";
import { stageMetrics } from "./metrics.mjs";
import { lock, read, sleep } from "./system.mjs";

const decisionText = (value, source) => {
  if (!value) return "Not requested";
  return source === "timeout"
    ? `**No response within 2 minutes; treated as no.**`
    : `Answered **${value}** by maintainer.`;
};

function render(s, usage) {
  const id = s.id;
  const lines = [
    `## Ticket ${s.ticketLabel || "#" + id}${s.title ? ` — ${s.title}` : ""}`,
    "",
    `- **Status:** ${s.stage}${s.error ? ` — ${s.error}` : ""}`,
    `- **Pull request:** ${s.pr || "Not created"}`,
    `- **UI behavior test:** ${s.browserQaPolicy ? "Required in GitHub Actions" : decisionText(s.uiDecision, s.uiDecisionSource)}`,
    `- **UI result:** ${
      s.browserQaPolicy
        ? (s.browserQaEvidence?.sha === s.sha && s.browserQaEvidence
          ? [
              s.browserQaEvidence.status + ": " + s.browserQaEvidence.reason,
              "commit `" + s.browserQaEvidence.sha + "`",
              s.browserQaEvidence.url ? "[GitHub Actions evidence](" + s.browserQaEvidence.url + ")" : "",
            ].filter(Boolean).join(" · ")
          : "Waiting for candidate evidence")
        : s.uiDecision === "yes"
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
  if (s.qaRecipeEnabled) {
    lines.push("- **QA recipe:** " + (s.qaRecipe ? "`recette-qa.md` in the ticket run directory" : "Not framed yet"));
    if (s.qaResults && s.qaResults.sha === s.sha)
      for (const row of s.qaResults.rows)
        lines.push(`  - S${row.criterion}: ${row.status} — ${row.observed} (${row.command})`);
  }
  if (s.optional?.length || s.feedback) {
    lines.push(
      `- **Optional review fixes:** ${
        s.stage === "decision"
          ? `Waiting for yes/no until ${new Date(s.deadline).toISOString()}.`
          : decisionText(
              s.lastDecision?.kind === "optional" ? s.lastDecision.value : s.decision,
              s.lastDecision?.kind === "optional" ? s.lastDecision.source : s.suggestionDecisionSource,
            )
      }`,
    );
    for (const item of s.optional || [])
      lines.push(`  - ${item.severity}: ${item.impact || item.evidence}`);
  }
  if (s.lastSlice) {
    const { sha, subject, tdd } = s.lastSlice;
    lines.push(`- **Latest slice:** \`${sha}\` ${subject}`);
    if (tdd) lines.push(
      `  - **Full-auto TDD command:** \`${tdd.command}\``,
      `  - **Red:** ${tdd.red}`,
      `  - **Green:** ${tdd.green}`,
    );
  }
  if (s.implementation) lines.push("", "### Implementation", "", s.implementation);
  if (s.validation?.length) {
    lines.push("", "### Acceptance evidence", "");
    for (const row of s.validation)
      lines.push(`- ${row.status}: ${row.observed} (${row.command})`);
  }
  if (s.security) {
    lines.push("", "### Security review", "");
    if (!s.security.findings?.length) lines.push("No critical, high, medium or low findings reported.");
    for (const finding of s.security.findings || [])
      lines.push(`- **${finding.severity}:** ${finding.evidence} — ${finding.impact}`);
    if (s.security.checks?.length) lines.push("", "Reviewed: " + s.security.checks.join(", "));
  }
  lines.push("", ...usageReport(usage), "");
  return lines.join("\n");
}

export function implementationReport(repo, id, branch = "ship-it/ticket-" + id) {
  const filename = id + "-" + branch.replace(/[^a-zA-Z0-9._-]/g, "-") + ".md";
  return path.join(repo.root, ".ship-it", "artifact", filename);
}

export async function writeReport(repo, id) {
  const stateFile = path.join(repo.store, "runs", String(id), "state.json");
  if (!fs.existsSync(stateFile)) return null;
  let release;
  while (!(release = await lock(repo.store + "\0implementation-report:" + id)))
    await sleep(50);
  try {
    const state = read(stateFile);
    const reportPath = implementationReport(repo, id, state.branch);
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    const tmp = reportPath + "." + randomUUID() + ".tmp";
    fs.writeFileSync(tmp, render(state, await stageMetrics(state)));
    fs.renameSync(tmp, reportPath);
    return reportPath;
  } finally {
    release();
  }
}
