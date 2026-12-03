import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { usageFor } from "./usage.mjs";

export const transcriptId = (id) => typeof id === "string" && /^[\da-z-]{1,100}$/i.test(id);

export async function* transcriptEvents(root, pattern) {
  const files = fs.globSync(pattern, { cwd: root });
  if (files.length !== 1) return;
  const input = fs.createReadStream(path.join(root, files[0]));
  try {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      if (line.trim()) yield JSON.parse(line);
    }
  } finally {
    input.destroy();
  }
}

export const claudeHome = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");

// Claude can log several content blocks from the same API response.
// The last observed record for a message ID carries its latest counters.
export function collectClaudeMessage(messages, event) {
  const message = event.type === "assistant" ? event.message : undefined;
  if (message?.id && message.usage && message.model !== "<synthetic>")
    messages.set(message.id, message);
}

export function claudeMessageMetrics(messages) {
  const metrics = [...messages.values()].map(({ usage }) => usageFor(usage, "claude"));
  const observed = metrics.filter((entry) => entry.tokens !== undefined);
  if (!observed.length) return;
  const sum = (field) => observed.every((entry) => entry[field] !== undefined)
    ? observed.reduce((total, entry) => total + entry[field], 0) : undefined;
  const output = sum("output");
  return {
    tokens: sum("tokens"),
    output,
    cached: sum("cached"),
    cacheWrite: sum("cacheWrite"),
    reasoning: sum("reasoning"),
    modelCalls: observed.length,
    missingModelCalls: metrics.length - observed.length,
    peakInput: observed.reduce((peak, entry) => Math.max(peak, entry.tokens - entry.output), 0),
    models: [...new Set([...messages.values()].map(({ model }) => model).filter(Boolean))].sort(),
  };
}

export async function claudeTelemetry(id, { subagent, home = claudeHome() }) {
  if (!transcriptId(id)) return;
  const messages = new Map();
  const pattern = subagent ? `*/*/subagents/agent-${id}.jsonl` : `*/${id}.jsonl`;
  try {
    for await (const event of transcriptEvents(path.join(home, "projects"), pattern)) {
      if (!subagent && event.type === "assistant" &&
        (event.isSidechain || (event.sessionId && event.sessionId !== id))) continue;
      collectClaudeMessage(messages, event);
    }
  } catch {
    return;
  }
  const metrics = claudeMessageMetrics(messages);
  if (metrics) return { ...metrics, source: "claude-transcript" };
}
