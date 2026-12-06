// Authoritative workflow policy shared by the unattended runner and the
// interactive orchestrator. Keep limits, prompts and decision rules here so a
// skill cannot drift into a second state machine.

import fs from "node:fs";
import path from "node:path";
import { save, ticketId } from "./system.mjs";

export const REPAIR_LIMIT = 3;
export const DECISION_TIMEOUT_MS = 120000;
export const SPEC_LIMIT = 3;
export const MAX_REPAIR_FEEDBACK_CHARS = 6000;

// Keep repair prompts bounded while leaving the original hook output in the
// run's checks.log and structured evidence files on disk.
export function repairFeedback(value, reference = "the Ship It run logs") {
  const text = String(value ?? "");
  if (text.length <= MAX_REPAIR_FEEDBACK_CHARS) return text;
  const marker = `\n… middle omitted; see ${reference} for the complete evidence.\n`;
  const excerptLength = MAX_REPAIR_FEEDBACK_CHARS - marker.length;
  const headLength = Math.ceil(excerptLength / 2);
  const tailLength = Math.floor(excerptLength / 2);
  return text.slice(0, headLength) + marker + text.slice(-tailLength);
}

export function repairEvidenceReference(dir, stage, sha, fallback) {
  const name = {
    "secu-check": "security",
    validate: "validation",
    "ui-test": "ui-validation",
    review: "review",
  }[stage];
  if (!name || !sha) return fallback;
  const file = path.join(dir, `${name}-${sha}.json`);
  return fs.existsSync(file) ? file : fallback;
}

export function selectSpecs(values) {
  if (!values.length) throw Error("Provide at least one spec number");
  const specs = values.slice(0, SPEC_LIMIT).map(ticketId);
  const ignoredSpecs = values.slice(SPEC_LIMIT).map(String);
  const notice = ignoredSpecs.length
    ? `The spec limit is ${SPEC_LIMIT}. Ignored ${ignoredSpecs.map((id) => "#" + id).join(", ")}.`
    : undefined;
  return { specs, ignoredSpecs, notice };
}

export function repairExhausted(state) {
  return state.repairs > REPAIR_LIMIT;
}

export function decisionDeadline(now = Date.now()) {
  return now + DECISION_TIMEOUT_MS;
}

export function normalizeDecision(answer) {
  return typeof answer === "string"
    ? { value: answer, source: "user" }
    : answer;
}

export function reviewPolicy(rows, addressedSuggestions = []) {
  const blocking = rows.filter((r) =>
    ["critical", "high"].includes(r.severity),
  );
  const optional = rows.filter(
    (r) => !addressedSuggestions.includes(JSON.stringify(r)),
  );
  return { repair: blocking.length > 0, blocking, optional };
}

export const implementationSchema =
  '{"status":"more"|"complete"|"blocked","summary":"behavior, red/green evidence, or reason blocked","commit":"short commit subject","files":["paths to commit"],"sizeReason":"why an oversized PR cannot be split, if applicable","tdd":{"mode":"full-auto","command":"focused test command","red":"test and observed failure or stated reason red was inapplicable","green":"observed passing result"}}';

export function sliceCheckpoint(slice, sha, subject) {
  const tdd = slice.tdd;
  const hasEvidence = tdd?.mode === "full-auto" &&
    [tdd.command, tdd.red, tdd.green].every((part) => typeof part === "string" && part.trim());
  return { sha, subject, summary: slice.summary, tdd: hasEvidence ? tdd : null };
}

export function implementationContext(dir, state) {
  if (!state.implementation && !state.feedback) return;
  const file = path.join(dir, "implementation-context.json");
  const slice = state.lastSlice;
  save(file, {
    base: state.base,
    lastSlice: slice && { sha: slice.sha, subject: slice.subject },
    feedback: state.feedback || undefined,
  });
  return file;
}

export function implementationPrompt({
  guidance,
  brief,
  contextFile,
}) {
  return (
    guidance +
    "\nImplement ONE independently green slice in this worktree using full-auto TDD. Inspect existing commits and pending edits first. Leave your changes for the runner to commit. Record the observed TDD evidence in the tdd object for each green slice. Return ONLY JSON with double-quoted keys: " +
    implementationSchema +
    ". Use more when another behavior remains, blocked for a material scope change or missing prerequisite. Target 400 handwritten changed lines for the whole PR. Identify a split before expanding scope; explain indivisible overages. Leave publication to the runner.\n" +
    brief +
    (contextFile ? "\nRead the latest checkpoint and any repair feedback at " + contextFile +
      ". Use git log from its base through HEAD to recover earlier slices." : "")
  );
}

export function validationPrompt({ brief, criteria }) {
  return (
    "Independently exercise each criterion on this checkout. Use the normal browser/API/CLI entry point. Return only a JSON array with double-quoted keys, in order, with criterion (1-based), status (pass/fail/unverified), command (copy the actual executed command or exact MCP tool name) and observed result. Keep each observed result to the outcome and essential evidence; no narrative or repeated context. A code reading alone is unverified. Leave tracked files intact.\n" +
    brief +
    "\nCriteria: " +
    JSON.stringify(criteria)
  );
}

export function uiTestPrompt({ brief, criteria }) {
  return (
    "The maintainer requested UI behavior testing. Exercise the visible UI in a real browser. Verify the changed user flow, rendered output, keyboard interaction when relevant, and whether a network request happens. Return the acceptance JSON shape with double-quoted keys, the actual browser commands and observed results.\n" +
    brief +
    "\nCriteria: " +
    JSON.stringify(criteria)
  );
}

export function reviewPrompt({ guidance, brief, base, sha }) {
  return (
    guidance +
    "\nIn this pipeline you are the independent reviewer. Apply both standards and spec axes yourself, using the supplied ticket and revisions. Use the runner JSON format below for the combined findings. Independently review git diff " +
    base +
    "..." +
    sha +
    ' for correctness, regression, repo standards and spec gaps. Report only actionable findings. Keep evidence and impact concise and specific: identify affected code, reproducible evidence, and consequence. Return only a JSON array with double-quoted keys of {"severity":"critical"|"high"|"medium"|"low","evidence":"...","impact":"..."}; no introduction, summary, or narrative outside the JSON. Return [] if clean.\n' +
    brief
  );
}
