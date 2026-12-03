import fs from "node:fs";
import path from "node:path";
import { codexTelemetry } from "./codex-usage.mjs";
import { claudeTelemetry, transcriptId } from "./transcript.mjs";
import { read, save, lock, sleep } from "./system.mjs";

const adapters = { codex: codexTelemetry, claude: claudeTelemetry };

export function validAgent(engine, threadId) {
  return Object.hasOwn(adapters, engine) && transcriptId(threadId);
}

export async function threadMetrics(engine, threadId, subagent) {
  if (validAgent(engine, threadId)) return adapters[engine](threadId, { subagent });
}

export async function stageMetrics(state) {
  const recorded = state.usage || [];
  const pending = (state.agentAttempts || []).filter(
    (attempt) => !recorded.some((entry) => entry.engine === attempt.engine && entry.threadId === attempt.threadId),
  );
  const unsubmitted = await Promise.all(pending.map(async (attempt) => ({
    requestId: attempt.requestId,
    stage: attempt.stage,
    engine: attempt.engine,
    threadId: attempt.threadId,
    startedAt: attempt.startedAt,
    outcome: "unsubmitted",
    ...(attempt.telemetry ?? await threadMetrics(attempt.engine, attempt.threadId, true)),
  })));
  return [...recorded, ...unsubmitted];
}

export async function ticketMetrics(repo, id) {
  const state = read(path.join(repo.store, "runs", id, "state.json"));
  const attempts = await stageMetrics(state);
  return {
    version: 1,
    ticket: id,
    runId: state.runId,
    baseSha: state.base,
    candidateSha: state.sha,
    status: state.error ? "blocked" : state.stage,
    stage: state.stage,
    repairs: state.repairs,
    startedAt: state.startedAt,
    finishedAt: state.finishedAt,
    durationMs: state.finishedAt && state.startedAt
      ? Date.parse(state.finishedAt) - Date.parse(state.startedAt) : undefined,
    coverage: { measured: attempts.filter((entry) => entry.tokens !== undefined).length, recorded: attempts.length },
    attempts,
  };
}

const subtractCounters = (start, end) => {
  if (!start || !end || end.tokens < start.tokens || end.output < start.output) return;
  const usage = {};
  for (const field of ["tokens", "output", "cached", "cacheWrite", "reasoning", "modelCalls"]) {
    if (Number.isSafeInteger(start[field]) && Number.isSafeInteger(end[field]) && end[field] >= start[field])
      usage[field] = end[field] - start[field];
  }
  return { ...usage, input: usage.tokens - usage.output };
};

export async function orchestratorMetrics(repo, action, label, engine, threadId) {
  if (!/^[\da-z][\da-z_-]{0,99}$/i.test(label ?? "")) throw Error("Expected a metrics label");
  const file = path.join(repo.store, "metrics", label + ".json");
  if (action === "show") return read(file);
  let release;
  while (!(release = await lock(repo.store + "\0metrics:" + label))) await sleep(50);
  try {
    if (action === "begin") {
      if (!validAgent(engine, threadId)) throw Error("Expected a Codex or Claude session ID");
      if (fs.existsSync(file)) throw Error("Metrics label already in use: " + label);
      const measurement = {
        version: 1, label, engine, threadId,
        startedAt: new Date().toISOString(),
        baseline: await threadMetrics(engine, threadId, false),
      };
      save(file, measurement);
      return measurement;
    }
    const measurement = read(file);
    if (measurement.finishedAt) return measurement;
    measurement.finishedAt = new Date().toISOString();
    measurement.durationMs = Date.parse(measurement.finishedAt) - Date.parse(measurement.startedAt);
    const final = await threadMetrics(measurement.engine, measurement.threadId, false);
    measurement.usage = subtractCounters(measurement.baseline, final);
    measurement.coverage = measurement.usage ? "measured" : "unavailable";
    save(file, measurement);
    return measurement;
  } finally {
    release();
  }
}
