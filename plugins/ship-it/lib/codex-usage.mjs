import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { report } from "./agents.mjs";
import { isEnvelope } from "./envelope.mjs";
import { measuredTokens, usageFor } from "./usage.mjs";
import { transcriptEvents } from "./transcript.mjs";

// Local Codex transcripts are optional. Match the nominated subagent and its
// completed response before attributing its cumulative counters to a stage.
export async function codexUsage(threadId, result, home = process.env.CODEX_HOME || path.join(os.homedir(), ".codex")) {
  const transcript = await readCodexTranscript(threadId, true, home);
  if (!transcript?.completed?.message ||
    measuredTokens(transcript.completed.usage, "codex") === undefined) return;
  try {
    const value = report(transcript.completed.message);
    if (isEnvelope(value) && value.requestId !== result.requestId) return;
    if (isDeepStrictEqual(isEnvelope(value) ? value.payload : value, result.payload))
      return transcript.completed.usage;
  } catch {}
}

export async function codexTelemetry(threadId, { subagent, home }) {
  const transcript = await readCodexTranscript(threadId, subagent, home);
  if (measuredTokens(transcript?.usage, "codex") === undefined) return;
  return {
    ...usageFor(transcript.usage, "codex"),
    source: "codex-transcript",
    peakInput: transcript.peakInput,
    models: transcript.models,
  };
}

async function readCodexTranscript(threadId, subagent, home = process.env.CODEX_HOME || path.join(os.homedir(), ".codex")) {
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(threadId)) return;
  const sessions = path.join(home, "sessions");
  try {
    let verified = false;
    let usage;
    let completed;
    let peakInput;
    const models = new Set();
    for await (const { type, payload } of transcriptEvents(sessions, `*/*/*/rollout-*-${threadId}.jsonl`)) {
      if (!verified) {
        if (type !== "session_meta" || payload.id !== threadId ||
          Boolean(payload.source?.subagent?.thread_spawn) !== subagent) return;
        verified = true;
        continue;
      }
      if (type === "turn_context" && payload.model) models.add(payload.model);
      if (type !== "event_msg") continue;
      if (payload.type === "token_count" && payload.info?.total_token_usage) {
        usage = payload.info.total_token_usage;
        const input = payload.info.last_token_usage?.input_tokens;
        if (Number.isSafeInteger(input) && input >= 0)
          peakInput = Math.max(peakInput ?? 0, input);
      }
      if (payload.type === "task_complete")
        completed = { message: payload.last_agent_message, usage };
    }
    if (verified) return { usage, completed, peakInput, models: [...models].sort() };
  } catch {
    // Missing, inaccessible or changed transcript format falls back to text.
  }
}
