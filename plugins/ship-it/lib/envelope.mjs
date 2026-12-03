import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { read } from "./system.mjs";

export const REQUEST_VERSION = 1;
export const RESULT_VERSION = 1;

const stable = (value) => JSON.stringify(value);

export function createRequest({
  runId,
  ticket,
  stage,
  candidateSha,
  attempt,
  action,
  role,
  skill,
  cwd,
  prompt,
  resultSchema,
}) {
  return {
    version: REQUEST_VERSION,
    requestId: runId + ":" + stage + ":" + attempt,
    runId,
    ticket: String(ticket),
    stage,
    candidateSha: candidateSha ?? null,
    attempt,
    action,
    role,
    skill,
    cwd,
    prompt,
    resultSchema,
    createdAt: new Date().toISOString(),
  };
}

export function createResult(request, payload, { actions, completedAt, usage } = {}) {
  return {
    version: RESULT_VERSION,
    requestId: request.requestId,
    runId: request.runId,
    ticket: request.ticket,
    stage: request.stage,
    candidateSha: request.candidateSha ?? null,
    attempt: request.attempt,
    payload,
    ...(actions ? { actions } : {}),
    ...(usage ? { usage } : {}),
    completedAt: completedAt || new Date().toISOString(),
  };
}

export function isEnvelope(value) {
  return Boolean(
    value &&
      typeof value === "object" &&
      value.version === RESULT_VERSION &&
      typeof value.requestId === "string",
  );
}

export function staleReason(state, request, result) {
  if (!result || typeof result !== "object") return "result is not an object";
  if (result.version !== RESULT_VERSION)
    return "unsupported result version " + result.version;
  if (!state.runId || result.runId !== state.runId)
    return "result belongs to another run";
  if (String(result.ticket) !== String(state.id))
    return "result belongs to another ticket";
  if (result.stage !== state.stage)
    return (
      "result stage " +
      result.stage +
      " does not match current stage " +
      state.stage
    );
  if (!request) return "no request is pending";
  if ((state.sha ?? null) !== (request.candidateSha ?? null))
    return "candidate changed since the request was issued";
  if (result.requestId !== request.requestId)
    return "result belongs to another request";
  if (result.attempt !== request.attempt)
    return "result attempt " + result.attempt + " is not current";
  if ((result.candidateSha ?? null) !== (request.candidateSha ?? null))
    return "candidate changed since the request was issued";
  return null;
}

export function requestStaleReason(state, request) {
  if (!request) return "no request is pending";
  if (request.version !== REQUEST_VERSION)
    return "unsupported request version " + request.version;
  if (request.runId !== state.runId) return "request belongs to another run";
  if (String(request.ticket) !== String(state.id))
    return "request belongs to another ticket";
  if (request.stage !== state.stage)
    return "request belongs to another stage";
  if (request.attempt !== state.attempt)
    return "request attempt is not current";
  if ((request.candidateSha ?? null) !== (state.sha ?? null))
    return "candidate changed since the request was issued";
  return null;
}

export function resultFile(dir, requestId) {
  const name = createHash("sha256").update(requestId).digest("hex");
  return path.join(dir, "results", name + ".json");
}

export function writeResultOnce(dir, result) {
  if (!result?.requestId) throw Error("Result needs a requestId");
  const file = resultFile(dir, result.requestId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) {
    const prior = read(file);
    if (stable(prior) === stable(result))
      return { file, duplicate: true };
    throw Error("Conflicting result already exists for " + result.requestId);
  }
  const temp = path.join(dir, "results", randomUUID() + ".tmp");
  fs.writeFileSync(temp, JSON.stringify(result, null, 2) + "\n");
  try {
    fs.linkSync(temp, file);
  } catch (e) {
    if (e.code === "EEXIST") {
      const prior = read(file);
      if (stable(prior) === stable(result))
        return { file, duplicate: true };
      throw Error("Conflicting result already exists for " + result.requestId);
    }
    throw e;
  } finally {
    fs.unlinkSync(temp);
  }
  return { file, duplicate: false };
}

export function readResult(dir, requestId) {
  const file = resultFile(dir, requestId);
  return fs.existsSync(file) ? read(file) : null;
}
