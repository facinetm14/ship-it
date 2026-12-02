// Authoritative workflow policy shared by the unattended runner and the
// interactive orchestrator. Keep limits, prompts and decision rules here so a
// skill cannot drift into a second state machine.

export const REPAIR_LIMIT = 3;
export const DECISION_TIMEOUT_MS = 120000;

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
  '{"status":"more"|"complete"|"blocked","summary":"behavior, red/green evidence, or reason blocked","commit":"short commit subject","files":["paths to commit"],"sizeReason":"why an oversized PR cannot be split, if applicable"}';

export function implementationPrompt({
  guidance,
  brief,
  stateFile,
  hasCheckpoint,
  hasFeedback,
}) {
  return (
    guidance +
    "\nImplement ONE independently green slice in this worktree using full-auto TDD. Inspect existing commits and pending edits first. The runner can commit your edits. Return ONLY JSON with double-quoted keys: " +
    implementationSchema +
    ". Use more when another behavior remains, blocked for a material scope change or missing prerequisite. Target 400 handwritten changed lines for the whole PR. Identify a split before expanding scope; explain indivisible overages. Leave publication to the runner.\n" +
    brief +
    "\nPrior green checkpoint: " +
    (hasCheckpoint ? "Read green checkpoints in " + stateFile : "none") +
    "\nRequested repairs: " +
    (hasFeedback ? "Read feedback in " + stateFile : "none")
  );
}

export function validationPrompt({ brief, criteria }) {
  return (
    "Independently exercise each criterion on this checkout. Use the normal browser/API/CLI entry point. Return only a JSON array with double-quoted keys, in order, with criterion (1-based), status (pass/fail/unverified), command (copy the actual executed command or exact MCP tool name) and observed result. A code reading alone is unverified. Leave tracked files intact.\n" +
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
    ' for correctness, regression, repo standards and spec gaps. Cite affected code, reproducible evidence and impact. Return only a JSON array with double-quoted keys of {"severity":"critical"|"high"|"medium"|"low","evidence":"...","impact":"..."}. Empty array if clean.\n' +
    brief
  );
}
