import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { run } from "./system.mjs";
import { claudeMessageMetrics, collectClaudeMessage } from "./transcript.mjs";
import { measuredTokens } from "./usage.mjs";
export async function agent({ engine, cwd, dir, role, prompt, env, onUsage }) {
  const filename = path.join(dir, role + "-" + randomUUID());
  const log = filename + ".log";
  const actions = new Set(),
    pending = new Map();
  const claudeMessages = new Map();
  let result, usage;
  function onLine(line) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (engine === "claude") collectClaudeMessage(claudeMessages, event);
    if (event.type === "turn.completed" || (event.type === "turn.failed" && event.usage)) {
      usage = event.usage;
      onUsage?.(usage);
    }
    if (event.type === "item.completed") {
      const item = event.item;
      if (
        item?.type === "command_execution" &&
        typeof item.exit_code === "number"
      )
        actions.add(item.command);
      if (
        item?.type === "mcp_tool_call" &&
        item.status === "completed" &&
        !item.result?.isError
      )
        actions.add(item.tool);
    }
    for (const entry of Array.isArray(event.message?.content)
      ? event.message.content
      : []) {
      if (
        entry.type === "tool_use" &&
        (entry.name === "Bash" || entry.name.startsWith("mcp__"))
      )
        pending.set(entry.id, entry.input?.command || entry.name);
      if (
        entry.type === "tool_result" &&
        pending.has(entry.tool_use_id) &&
        !entry.is_error
      )
        actions.add(pending.get(entry.tool_use_id));
    }
    if (event.type === "result") {
      if (!event.is_error) result = event.result;
      if (event.usage) usage = event.usage;
    }
  }
  if (engine === "codex") {
    await run(
      cwd,
      "codex",
      [
        "exec",
        "--ephemeral",
        "--json",
        "-s",
        ["review", "secu-check", "qa-plan"].includes(role) ? "read-only" : "workspace-write",
        "-o",
        filename,
        "-",
      ],
      { input: prompt, env, log, onLine },
    );
    result = fs.readFileSync(filename, "utf8").trim();
  } else if (engine === "claude") {
    try {
      await run(
        cwd,
        "claude",
        [
          "-p",
          "--no-session-persistence",
          ...(role === "secu-check" ? ["--tools", "Read,Grep,Glob,Bash", "--allowedTools", "Read", "Grep", "Glob", "Bash(git diff *)", "Bash(git show *)"] : []),
          "--permission-mode",
          "dontAsk",
          "--verbose",
          "--output-format",
          "stream-json",
        ],
        { input: prompt, env, log, onLine },
      );
    } finally {
      const details = claudeMessageMetrics(claudeMessages);
      if (measuredTokens(usage, engine) !== undefined)
        onUsage?.(usage, details && { peakInput: details.peakInput, models: details.models });
      else if (details) onUsage?.(undefined, { ...details, source: "claude-stream" });
    }
  } else throw Error("Unsupported agent " + engine);
  if (!result) throw Error("Missing agent result. See " + log);
  if (usage) fs.writeFileSync(filename + ".usage.json", JSON.stringify(usage));
  if (["validate", "qa-run"].includes(role)) verifyActions(result, actions);
  return result;
}
export function verifyActions(raw, actions) {
  const rows = report(raw);
  if (!Array.isArray(rows)) throw Error("Missing acceptance report");
  for (const row of rows) {
    if (
      row.status === "pass" &&
      !(
        typeof row.command === "string" &&
        row.command.trim() &&
        [...actions].some(
          (action) =>
            typeof action === "string" &&
            (action === row.command || action.includes(row.command)),
        )
      )
    )
      throw Error(
        "Acceptance result lacks a matching executed command or MCP tool: " +
          row.command,
      );
  }
}
export function report(raw) {
  if (typeof raw !== "string") return raw;
  return JSON.parse(
    raw
      .trim()
      .replace(/^\x60\x60\x60(?:json)?\s*/, "")
      .replace(/\s*\x60\x60\x60$/, ""),
  );
}
export function acceptance(body) {
  const section = body.match(
    /^##+\s+Acceptance criteria\s*\r?\n([\s\S]*?)(?=^##+\s|(?![\s\S]))/im,
  );
  const items = section?.[1]
    .split(/\r?\n/)
    .filter((s) => /^\s*[-*]\s+/.test(s))
    .map((s) => s.replace(/^\s*[-*]\s+(?:\[[ xX]\]\s*)?/, "").trim());
  if (!items?.length || items.some((s) => !s))
    throw Error(
      "Ticket needs a Markdown Acceptance criteria heading and bullet list",
    );
  return items;
}
export function validation(raw, criteria) {
  const rows = report(raw);
  if (
    !Array.isArray(rows) ||
    rows.length !== criteria.length ||
    rows.some(
      (r, i) =>
        r.criterion !== i + 1 ||
        !["pass", "fail", "unverified"].includes(r.status) ||
        !r.observed?.trim() ||
        !r.command?.trim(),
    )
  )
    throw Error("Invalid validation evidence");
  return rows;
}
export function findings(raw) {
  const rows = report(raw);
  if (
    !Array.isArray(rows) ||
    rows.some(
      (r) =>
        !["critical", "high", "medium", "low"].includes(r.severity) ||
        !r.evidence?.trim() ||
        !r.impact?.trim(),
    )
  )
    throw Error("Invalid review evidence");
  return rows;
}
