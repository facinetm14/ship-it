import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { run, read, save } from "../plugins/ship-it/lib/system.mjs";
import { install } from "../plugins/ship-it/lib/install.mjs";
import { worker } from "../plugins/ship-it/lib/worker.mjs";
import { codexUsage } from "../plugins/ship-it/lib/codex-usage.mjs";
import { orchestratorMetrics, ticketMetrics } from "../plugins/ship-it/lib/metrics.mjs";
import { acquireSlot, releaseSlot } from "../plugins/ship-it/lib/slots.mjs";
import {
  createRequest,
  createResult,
  staleReason,
  writeResultOnce,
} from "../plugins/ship-it/lib/envelope.mjs";
import {
  implementationPrompt,
  implementationSchema,
  reviewPrompt,
  repairFeedback,
  repairEvidenceReference,
  validationPrompt,
} from "../plugins/ship-it/lib/policy.mjs";
import {
  orchestrateStart,
  orchestrateTrack,
  compactAction,
  orchestrateNext,
  orchestratePreflight,
  orchestrateSubmit,
  orchestrateDecide,
  orchestrateRecheck,
  planSpec,
} from "../plugins/ship-it/lib/orchestrator.mjs";

const cleanSecurity = { checks: ["Inspected the output writer and its caller"], findings: [] };

// Existing lifecycle scenarios use a clean security review unless they exercise the gate itself.
async function submitAndReview(r, id, raw, options) {
  const action = await orchestrateSubmit(r, id, raw, options);
  return action.stage === "secu-check"
    ? orchestrateSubmit(r, id, JSON.stringify(cleanSecurity), options)
    : action;
}

const ticketBody = "## Acceptance criteria\n- Output says ok";

async function fixture({ checks = ["git diff --check"], files = {} } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ship-it-interactive-"));
  const root = path.join(tmp, "project"),
    remote = path.join(tmp, "remote");
  await run(tmp, "git", ["init", "--bare", remote]);
  await run(tmp, "git", ["init", "-b", "main", root]);
  const git = (...args) => run(root, "git", args);
  await git("config", "user.name", "Fixture");
  await git("config", "user.email", "fixture@example.test");
  const r = {
    root,
    store: path.join(root, ".git", "ship-it"),
    config: path.join(root, ".ship-it.json"),
  };
  install(r);
  save(r.config, {
    agent: "codex",
    hooks: { setup: [], checks, acceptance: [] },
    generated: [],
    ciChecks: ["test"],
  });
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  await git("add", ".");
  await git("commit", "-m", "base");
  await git("remote", "add", "origin", remote);
  await git("push", "origin", "main");
  return { tmp, root, remote, git, r };
}

function hubFor(
  r,
  { number = 42, title = "Deliver output", body = ticketBody, ciResults = ["SUCCESS"] } = {},
) {
  const prs = [];
  const titles = [];
  let ready = 0,
    ci = 0;
  const stateFile = path.join(r.store, "runs", String(number), "state.json");
  const currentSha = () =>
    fs.existsSync(stateFile) ? read(stateFile).sha : undefined;
  const hub = {
    branch: "main",
    list: async () => [],
    issue: async () => ({
      title,
      body,
      state: "OPEN",
    }),
    merged: async () => true,
    gh: async (...a) => {
      if (a[0] !== "pr") throw Error("Unexpected gh " + a.join(" "));
      if (["create", "edit"].includes(a[1])) titles.push(a[a.indexOf("--title") + 1]);
      if (a[1] === "list") return JSON.stringify(prs);
      if (a[1] === "create") {
        prs.push({ number: 7, url: "mock/7", isDraft: true });
        return "";
      }
      if (a[1] === "view" && a.includes("--jq")) return "mock/7";
      if (a[1] === "view") {
        if (!a.includes("statusCheckRollup"))
          return JSON.stringify({ headRefOid: currentSha(), isDraft: true });
        const conclusion =
          ciResults[Math.min(ci++, ciResults.length - 1)];
        return JSON.stringify({
          statusCheckRollup: [{ name: "test", conclusion }],
        });
      }
      if (a[1] === "ready") {
        ready++;
        return "";
      }
      if (a[1] === "edit") return "";
      throw Error("Unexpected gh " + a.join(" "));
    },
  };
  return {
    hub,
    prs,
    titles,
    ready: () => ready,
  };
}

const stateFile = (r, id = 42) =>
  path.join(r.store, "runs", String(id), "state.json");
const state = (r, id = 42) => read(stateFile(r, id));
const swap = (r, id, value) => save(stateFile(r, id), value);

function write(cwd, file, content) {
  const target = path.join(cwd, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

function cleanup(t, r, id = 42) {
  t.after(() => {
    try {
      const s = state(r, id);
      if (s.work) fs.rmSync(s.work, { recursive: true, force: true });
    } catch {}
    fs.rmSync(r.root.slice(0, r.root.lastIndexOf(path.sep)), {
      recursive: true,
      force: true,
    });
  });
}

test("interactive orchestration never launches a top-level agent process", () => {
  const source = fs.readFileSync(
    new URL("../plugins/ship-it/lib/orchestrator.mjs", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /child_process|spawn\(|codex exec|claude -p/);
});

test("agent prompts ask for JSON with double-quoted keys", () => {
  assert.match(implementationSchema, /^\{"status":/);
  assert.match(
    implementationPrompt({
      guidance: "",
      brief: "",
    }),
    /double-quoted keys/,
  );
  assert.match(
    validationPrompt({ brief: "", criteria: [] }),
    /double-quoted keys/,
  );
  assert.match(validationPrompt({ brief: "", criteria: [] }), /no narrative/);
  assert.match(
    reviewPrompt({ guidance: "", brief: "", base: "a", sha: "b" }),
    /\{"severity":"critical"/,
  );
  assert.match(
    reviewPrompt({ guidance: "", brief: "", base: "a", sha: "b" }),
    /no introduction, summary, or narrative outside the JSON/,
  );
});

test("repair feedback stays bounded and points to complete logs", () => {
  const short = "hook failed";
  assert.equal(repairFeedback(short, "checks.log"), short);
  const bounded = repairFeedback("START" + "x".repeat(20_000) + "END", "checks.log");
  assert.ok(bounded.length <= 6_000);
  assert.ok(bounded.startsWith("START"));
  assert.ok(bounded.endsWith("END"));
  assert.match(bounded, /middle omitted/);
  assert.match(bounded, /checks\.log/);
  assert.match(bounded, /complete evidence/);
});

test("repair feedback references the saved evidence for its stage", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repair-evidence-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "review-deadbeef.json"), "[]");
  assert.equal(
    repairEvidenceReference(dir, "review", "deadbeef", "checks.log"),
    path.join(dir, "review-deadbeef.json"),
  );
  assert.equal(
    repairEvidenceReference(dir, "validate", "missing", "checks.log"),
    "checks.log",
  );
});

test("request and result envelopes reject stale work and conflicting duplicates", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const request = createRequest({
    runId: "run-1",
    ticket: "42",
    stage: "implement",
    candidateSha: null,
    attempt: 1,
    action: "implement",
    role: "implement",
    skill: "implement",
    cwd: dir,
    prompt: "do it",
    resultSchema: "{}",
  });
  const payload = { status: "complete", summary: "green" };
  const result = createResult(request, payload);
  const current = {
    id: "42",
    runId: "run-1",
    stage: "implement",
    sha: null,
    attempt: 1,
  };
  assert.equal(staleReason(current, request, result), null);
  assert.match(
    staleReason(current, request, { ...result, attempt: 9 }),
    /attempt/,
  );
  assert.match(
    staleReason({ ...current, stage: "review" }, request, result),
    /stage/,
  );
  assert.match(
    staleReason({ ...current, sha: "abc" }, request, result),
    /candidate changed/,
  );
  assert.equal(writeResultOnce(dir, result).duplicate, false);
  assert.equal(writeResultOnce(dir, result).duplicate, true);
  assert.throws(
    () =>
      writeResultOnce(dir, {
        ...result,
        payload: { status: "blocked" },
      }),
    /Conflicting result/,
  );
});

test("interactive ticket reaches the same repaired, reviewed PR as the unattended runner", async (t) => {
  const { r, remote } = await fixture({
    files: { ".agents/skills/code-review/SKILL.md": "Project-specific review guidance" },
  });
  const mock = hubFor(r, { title: "feat(scoring): #42 présélectionner les offres" });
  cleanup(t, r);
  const submit = (payload) =>
    submitAndReview(r, "42", JSON.stringify(payload), { hub: mock.hub });

  let action = await orchestrateStart(r, "42", { hub: mock.hub });
  assert.equal(action.type, "delegate");
  assert.equal(action.request.action, "implement");
  write(action.request.cwd, "apps/front/step1", "one");
  action = await submit({
    status: "more",
    summary: "first green slice",
    commit: "slice one",
    files: ["apps/front/step1"],
  });
  assert.equal(action.type, "delegate");
  assert.equal(action.request.action, "implement");
  assert.equal(action.stage, "implement");

  write(action.request.cwd, "apps/front/output", "wrong");
  action = await submit({
    status: "complete",
    summary: "green behavior",
    commit: "slice two",
    files: ["apps/front/output"],
  });
  assert.equal(action.request.action, "validate");
  assert.equal(action.stage, "validate");

  action = await submit([
    { criterion: 1, status: "fail", command: "read output", observed: "wrong" },
  ]);
  assert.equal(action.stage, "repair");
  assert.equal(action.repairs, 1);
  assert.match(state(r).feedback, /wrong/);
  const checkpoint = read(path.join(path.dirname(stateFile(r)), "implementation-context.json"));
  assert.equal(checkpoint.lastSlice.subject, "slice two");
  assert.match(checkpoint.feedback, /wrong/);
  assert.match(action.request.prompt, /implementation-context\.json/);

  write(action.request.cwd, "apps/front/output", "ok");
  action = await submit({
    status: "complete",
    summary: "repaired behavior",
    commit: "slice three",
    files: ["apps/front/output"],
  });
  assert.equal(action.request.action, "validate");
  action = await submit([
    { criterion: 1, status: "pass", command: "read output", observed: "ok" },
  ]);
  assert.equal(action.type, "decision");
  assert.equal(action.kind, "ui");
  assert.ok(action.timeoutMs > 0 && action.timeoutMs <= 120000);

  action = await orchestrateDecide(
    r,
    "42",
    { value: "no", source: "user" },
    { hub: mock.hub },
  );
  assert.equal(action.request.action, "review");
  assert.equal(action.request.skill, "code-review");
  assert.match(action.request.prompt, /Project-specific review guidance/);
  assert.ok(action.request.prompt.includes(state(r).base + "..." + state(r).sha));
  assert.equal(state(r).uiDecisionSource, "user");

  action = await submit([
    {
      severity: "high",
      evidence: "missing newline",
      impact: "invalid record",
    },
  ]);
  assert.equal(action.stage, "repair");
  assert.equal(action.repairs, 2);

  write(action.request.cwd, "apps/front/output", "ok\n");
  action = await submit({
    status: "complete",
    summary: "final behavior",
    commit: "slice four",
    files: ["apps/front/output"],
  });
  assert.equal(action.request.action, "validate");
  action = await submit([
    { criterion: 1, status: "pass", command: "read output", observed: "ok" },
  ]);
  assert.equal(action.request.action, "review");
  assert.equal(action.stage, "review");

  action = await submit([
    { severity: "medium", evidence: "nits", impact: "style only" },
  ]);
  assert.equal(action.type, "decision");
  assert.equal(action.kind, "optional");
  action = await orchestrateDecide(
    r,
    "42",
    { value: "no", source: "user" },
    { hub: mock.hub },
  );
  assert.equal(action.type, "complete");
  const final = state(r);
  assert.equal(final.stage, "ready");
  assert.equal(final.repairs, 2);
  assert.equal(final.uiDecision, "no");
  assert.equal(final.uiDecisionSource, "user");
  assert.equal(final.uiTestRequested, false);
  assert.equal(final.decision, "no");
  assert.equal(final.suggestionDecisionSource, "user");
  assert.equal(final.addressedSuggestions.length, 1);
  assert.equal(mock.prs.length, 1);
  assert.deepEqual(mock.titles, ["feat(scoring): #42 présélectionner les offres"]);
  assert.equal(mock.ready(), 1);
  assert.equal(
    await run(remote, "git", ["rev-parse", "refs/heads/ship-it/ticket-42"]),
    final.sha,
  );
  const log = await run(final.work, "git", [
    "log",
    "--format=%s",
    final.base + "..HEAD",
  ]);
  assert.deepEqual(log.split("\n").sort(), [
    "slice four",
    "slice one",
    "slice three",
    "slice two",
  ]);
  const report = fs.readFileSync(
    path.join(r.root, ".ship-it", "artifact", "42-ship-it-ticket-42.md"),
    "utf8",
  );
  assert.match(report, /Answered \*\*no\*\* by maintainer/);
});

test("captured hook failures reach repair and stop at the repair limit", async (t) => {
  const { r } = await fixture({
    checks: ["node scripts/fail.mjs"],
    files: {
      "scripts/fail.mjs": 'import { writeSync } from "node:fs"; writeSync(2, "boom\\n"); process.exitCode = 1;\n',
    },
  });
  const mock = hubFor(r);
  cleanup(t, r);
  const submit = (payload) =>
    submitAndReview(r, "42", JSON.stringify(payload), { hub: mock.hub });

  let action = await orchestrateStart(r, "42", { hub: mock.hub });
  write(action.request.cwd, "lib/output", "ok");
  action = await submit({
    status: "complete",
    summary: "green behavior",
    commit: "slice",
    files: ["lib/output"],
  });
  assert.equal(action.type, "delegate");
  assert.equal(action.stage, "repair");
  assert.equal(action.repairs, 1);
  assert.match(state(r).feedback, /boom/);
  assert.match(
    fs.readFileSync(path.join(r.store, "runs", "42", "checks.log"), "utf8"),
    /boom/,
  );

  for (let repairs = 1; repairs <= 3; repairs++) {
    action = await submit({
      status: "complete",
      summary: "retry repair",
    });
    if (repairs < 3) {
      assert.equal(action.stage, "repair");
      assert.equal(action.repairs, repairs + 1);
    }
  }
  assert.equal(action.type, "blocked");
  assert.match(action.reason, /Repair limit reached/);
  assert.equal(state(r).repairs, 4);
});

test("three interactive slots are shared and released immediately", (t) => {
  const store = fs.mkdtempSync(path.join(os.tmpdir(), "interactive-slots-"));
  t.after(() => fs.rmSync(store, { recursive: true, force: true }));
  const r = { store };
  const slots = ["1", "2", "3"].map((id) => acquireSlot(r, id));
  assert.deepEqual(slots, [0, 1, 2]);
  assert.equal(acquireSlot(r, "4"), null);
  releaseSlot(r, "1");
  assert.equal(acquireSlot(r, "4"), 0);
  releaseSlot(r, "1");
  releaseSlot(r, "2");
  releaseSlot(r, "3");
  releaseSlot(r, "4");
});

test("configured hooks run once at each workflow boundary", async (t) => {
  const { r } = await fixture({
    checks: ["node scripts/hook.mjs checks"],
    files: {
      "scripts/hook.mjs":
        'import fs from "node:fs";\nfs.appendFileSync(process.env.SHIP_IT_DATA + "/hook-log", process.argv[2] + "\\n");\n',
    },
  });
  save(r.config, {
    ...read(r.config),
    hooks: {
      setup: ["node scripts/hook.mjs setup"],
      checks: ["node scripts/hook.mjs checks"],
      acceptance: ["node scripts/hook.mjs acceptance"],
    },
  });
  const mock = hubFor(r);
  cleanup(t, r);
  let action = await orchestrateStart(r, "42", { hub: mock.hub });
  write(action.request.cwd, "lib/output", "ok");
  action = await submitAndReview(
    r,
    "42",
    JSON.stringify({
      status: "complete",
      summary: "green behavior",
      commit: "slice",
      files: ["lib/output"],
    }),
    { hub: mock.hub },
  );
  assert.equal(action.request.action, "validate");
  assert.deepEqual(
    fs
      .readFileSync(
        path.join(r.store, "runs", "42", "data", "hook-log"),
        "utf8",
      )
      .trim()
      .split("\n"),
    ["setup", "checks", "setup", "acceptance"],
  );
});

test("CI failure returns to repair before the PR becomes ready", async (t) => {
  const { r } = await fixture();
  const mock = hubFor(r, { ciResults: ["FAILURE", "SUCCESS"] });
  cleanup(t, r);
  const submit = (payload) =>
    submitAndReview(r, "42", JSON.stringify(payload), { hub: mock.hub });

  let action = await orchestrateStart(r, "42", { hub: mock.hub });
  write(action.request.cwd, "lib/output", "ok");
  action = await submit({
    status: "complete",
    summary: "green behavior",
    commit: "fix(output): preserve valid output",
    files: ["lib/output"],
  });
  action = await submit([
    { criterion: 1, status: "pass", command: "read output", observed: "ok" },
  ]);
  action = await submit([]);
  assert.equal(action.type, "delegate");
  assert.equal(action.stage, "repair");
  assert.equal(action.repairs, 1);
  assert.match(state(r).feedback, /CI failure/);

  action = await submit({
    status: "complete",
    summary: "repaired after CI",
  });
  action = await submit([
    { criterion: 1, status: "pass", command: "read output", observed: "ok" },
  ]);
  action = await submit([]);
  assert.equal(action.type, "complete");
  assert.equal(state(r).repairs, 1);
  assert.equal(mock.ready(), 1);
  assert.deepEqual(mock.titles, ["fix(output): #42 Deliver output", "fix(output): #42 Deliver output"]);
  assert.equal(state(r).usage.length, 8);
});

test("restart reissues a pending request, applies a written result, and records timeout", async (t) => {
  const { r } = await fixture();
  const mock = hubFor(r);
  cleanup(t, r);
  const dir = path.join(r.store, "runs", "42");

  let action = await orchestrateStart(r, "42", { hub: mock.hub });
  const implementRequest = action.request;
  const again = await orchestrateNext(r, "42", { hub: mock.hub });
  assert.equal(again.request.requestId, implementRequest.requestId);
  assert.equal(again.request.attempt, implementRequest.attempt);

  write(implementRequest.cwd, "apps/front/output", "ok");
  const implementResult = createResult(implementRequest, {
    status: "complete",
    summary: "green behavior",
    commit: "slice",
    files: ["apps/front/output"],
  });
  writeResultOnce(dir, implementResult);
  action = await orchestrateNext(r, "42", { hub: mock.hub });
  assert.equal(action.request.skill, "secu-check");
  action = await submitAndReview(r, "42", JSON.stringify(cleanSecurity), { hub: mock.hub });
  assert.equal(action.request.action, "validate");

  const validateRequest = action.request;
  writeResultOnce(
    dir,
    createResult(validateRequest, [
      { criterion: 1, status: "pass", command: "read output", observed: "ok" },
    ]),
  );
  action = await orchestrateNext(r, "42", { hub: mock.hub });
  assert.equal(action.type, "decision");
  assert.equal(action.kind, "ui");

  const pending = state(r);
  save(stateFile(r, 42), { ...pending, deadline: Date.now() - 1 });
  action = await orchestrateNext(r, "42", { hub: mock.hub });
  assert.equal(action.request.action, "review");
  assert.equal(state(r).uiDecision, "no");
  assert.equal(state(r).uiDecisionSource, "timeout");

  const reviewRequest = action.request;
  swap(r, 42, { ...state(r), sha: "0".repeat(40) });
  await assert.rejects(
    submitAndReview(
      r,
      "42",
      JSON.stringify(createResult(reviewRequest, [])),
      { hub: mock.hub },
    ),
    /Stale agent result: candidate changed/,
  );
  swap(r, 42, { ...state(r), sha: reviewRequest.candidateSha, error: null });
  writeResultOnce(dir, createResult(reviewRequest, []));
  action = await orchestrateNext(r, "42", { hub: mock.hub });
  assert.equal(action.type, "complete");
  const report = fs.readFileSync(
    path.join(r.root, ".ship-it", "artifact", "42-ship-it-ticket-42.md"),
    "utf8",
  );
  assert.match(report, /No response within 2 minutes; treated as no/);
});

test("restart does not repeat a completed hook", async (t) => {
  const { r } = await fixture({
    checks: ["node scripts/count.mjs"],
    files: {
      "scripts/count.mjs":
        'import fs from "node:fs";\nfs.appendFileSync(process.env.SHIP_IT_DATA + "/hook-count", "x");\n',
    },
  });
  const mock = hubFor(r);
  cleanup(t, r);
  let action = await orchestrateStart(r, "42", { hub: mock.hub });
  write(action.request.cwd, "lib/output", "ok");
  action = await submitAndReview(
    r,
    "42",
    JSON.stringify({
      status: "complete",
      summary: "green behavior",
      commit: "slice",
      files: ["lib/output"],
    }),
    { hub: mock.hub },
  );
  assert.equal(action.request.action, "validate");
  const count = path.join(r.store, "runs", "42", "data", "hook-count");
  assert.equal(fs.readFileSync(count, "utf8"), "x");

  swap(r, 42, {
    ...state(r),
    stage: "checks",
    pendingRequest: null,
  });
  action = await orchestrateNext(r, "42", { hub: mock.hub });
  assert.equal(action.request.action, "validate");
  assert.equal(fs.readFileSync(count, "utf8"), "x");
});

test("interactive and unattended runs produce equivalent ticket state", async (t) => {
  const interactive = await fixture();
  const unattended = await fixture();
  cleanup(t, interactive.r);
  cleanup(t, unattended.r);
  const interactiveHub = hubFor(interactive.r);
  const unattendedHub = hubFor(unattended.r);

  let action = await orchestrateStart(interactive.r, "42", {
    hub: interactiveHub.hub,
  });
  write(action.request.cwd, "lib/output", "ok");
  await submitAndReview(
    interactive.r,
    "42",
    JSON.stringify({
      status: "complete",
      summary: "Green behavior",
      commit: "slice",
      files: ["lib/output"],
    }),
    { hub: interactiveHub.hub },
  );
  await submitAndReview(
    interactive.r,
    "42",
    JSON.stringify([
      { criterion: 1, status: "pass", command: "read output", observed: "ok" },
    ]),
    { hub: interactiveHub.hub },
  );
  action = await submitAndReview(interactive.r, "42", "[]", {
    hub: interactiveHub.hub,
  });
  assert.equal(action.type, "complete");

  let sha;
  await worker(unattended.r, "42", {
    hub: unattendedHub.hub,
    waitDecision: async () => "no",
    invoke: async ({ role, cwd }) => {
      if (role === "implement") {
        write(cwd, "lib/output", "ok");
        sha = cwd;
        return JSON.stringify({
          status: "complete",
          summary: "Green behavior",
          commit: "slice",
          files: ["lib/output"],
        });
      }
      if (role === "secu-check") return JSON.stringify(cleanSecurity);
      if (role === "validate")
        return JSON.stringify([
          {
            criterion: 1,
            status: "pass",
            command: "read output",
            observed: "ok",
          },
        ]);
      return "[]";
    },
  });
  assert.ok(sha);

  const pick = (s) => ({
    stage: s.stage,
    repairs: s.repairs,
    uiDecision: s.uiDecision ?? null,
    uiDecisionSource: s.uiDecisionSource ?? null,
    uiTestRequested: s.uiTestRequested ?? false,
    validation: s.validation,
    review: s.review,
    decision: s.decision ?? null,
    implementation: s.implementation,
  });
  const interactiveState = state(interactive.r);
  const unattendedState = state(unattended.r);
  assert.deepEqual(pick(interactiveState), pick(unattendedState));
  assert.equal(interactiveHub.ready(), 1);
  assert.equal(unattendedHub.ready(), 1);
  const report = (r, s) =>
    fs
      .readFileSync(path.join(r.root, ".ship-it", "artifact", "42-ship-it-ticket-42.md"), "utf8")
      .replace(/^Updated: .*$/m, "Updated: SAME")
      .replaceAll(s.sha, "SHA")
      .replaceAll(s.base, "BASE");
  assert.equal(
    report(interactive.r, interactiveState),
    report(unattended.r, unattendedState),
  );
});

test("recheck resumes a resolved repair-limit run from the committed candidate", async (t) => {
  const { r } = await fixture({
    checks: ["node scripts/check.mjs"],
    files: {
      "scripts/check.mjs":
        'import fs from "node:fs";\nif (fs.readFileSync("lib/output", "utf8").trim() !== "good") {\n  console.error("bad output");\n  process.exit(1);\n}\n',
    },
  });
  const mock = hubFor(r);
  cleanup(t, r);
  const submit = (payload) =>
    submitAndReview(r, "42", JSON.stringify(payload), { hub: mock.hub });

  let action = await orchestrateStart(r, "42", { hub: mock.hub });
  write(action.request.cwd, "lib/output", "bad");
  action = await submit({
    status: "complete",
    summary: "green behavior",
    commit: "slice",
    files: ["lib/output"],
  });
  for (let repairs = 1; repairs <= 3; repairs++) {
    assert.equal(action.stage, "repair");
    action = await submit({
      status: "complete",
      summary: "retry repair",
    });
  }
  assert.equal(action.type, "blocked");
  assert.match(action.reason, /Repair limit reached/);

  const work = state(r).work;
  fs.writeFileSync(path.join(work, "lib/output"), "good\n");
  await run(work, "git", ["add", "lib/output"]);
  await run(work, "git", ["commit", "-m", "human repair"]);

  action = await orchestrateRecheck(r, "42", { hub: mock.hub });
  assert.equal(action.request.skill, "secu-check");
  action = await submit(cleanSecurity);
  assert.equal(action.request.action, "validate");
  assert.equal(state(r).stage, "validate");
  assert.equal(state(r).repairs, 0);

  action = await submit([
    { criterion: 1, status: "pass", command: "read output", observed: "good" },
  ]);
  assert.equal(action.request.action, "review");
  action = await submit([]);
  assert.equal(action.type, "complete");
  assert.equal(state(r).stage, "ready");
  assert.equal(mock.ready(), 1);
});

test("a prior yes re-runs UI testing for the repaired candidate without re-prompting", async (t) => {
  const { r } = await fixture();
  const mock = hubFor(r);
  cleanup(t, r);
  const submit = (payload) =>
    submitAndReview(r, "42", JSON.stringify(payload), { hub: mock.hub });

  let action = await orchestrateStart(r, "42", { hub: mock.hub });
  write(action.request.cwd, "apps/front/output", "v1");
  action = await submit({
    status: "complete",
    summary: "green behavior",
    commit: "slice one",
    files: ["apps/front/output"],
  });
  assert.equal(action.request.action, "validate");
  action = await submit([
    { criterion: 1, status: "pass", command: "read output", observed: "v1" },
  ]);
  assert.equal(action.type, "decision");
  assert.equal(action.kind, "ui");

  action = await orchestrateDecide(
    r,
    "42",
    { value: "yes", source: "user" },
    { hub: mock.hub },
  );
  assert.equal(action.request.action, "ui-test");
  action = await submit([
    { criterion: 1, status: "fail", command: "browser", observed: "v1" },
  ]);
  assert.equal(action.stage, "repair");
  assert.equal(action.repairs, 1);

  write(action.request.cwd, "apps/front/output", "v2");
  action = await submit({
    status: "complete",
    summary: "repaired behavior",
    commit: "slice two",
    files: ["apps/front/output"],
  });
  action = await submit([
    { criterion: 1, status: "pass", command: "read output", observed: "v2" },
  ]);
  assert.equal(action.request.action, "ui-test");
  assert.equal(action.stage, "ui-test");

  action = await submit([
    { criterion: 1, status: "pass", command: "browser", observed: "v2" },
  ]);
  assert.equal(action.request.action, "review");
  action = await submit([]);
  assert.equal(action.type, "complete");
  const final = state(r);
  assert.equal(final.uiDecision, "yes");
  assert.equal(final.uiDecisionSource, "user");
  assert.equal(final.uiTestRequested, true);
  assert.equal(final.uiValidation[0].status, "pass");
  assert.match(
    fs.readFileSync(path.join(r.root, ".ship-it", "artifact", "42-ship-it-ticket-42.md"), "utf8"),
    /Answered \*\*yes\*\* by maintainer/,
  );
});

test("plan-spec lists runnable children and ignores specs beyond the hard limit", async (t) => {
  const store = fs.mkdtempSync(path.join(os.tmpdir(), "plan-spec-"));
  t.after(() => fs.rmSync(store, { recursive: true, force: true }));
  const children = { 1: [11, 12], 2: [21], 3: [31] };
  let merged = false;
  const hub = {
    list: async (p) => {
      const [, id, kind] = p.split("/");
      return kind === "sub_issues"
        ? children[id].map((number) => ({ number, state: "open" }))
        : id === "12"
          ? [{ number: 11 }]
          : [];
    },
    merged: async () => merged,
    issue: async () => ({ body: "" }),
  };
  const r = { store };
  let result = await planSpec(r, ["1", "2"], undefined, { hub });
  assert.deepEqual(result.runnable.sort(), ["11", "21"]);
  assert.equal(result.tickets.find((x) => x.ticket === "12").status, "waiting-merge");
  merged = true;
  result = await planSpec(r, ["2", "1", "3", "4", "5"], undefined, { hub });
  assert.deepEqual(result.specs, ["2", "1", "3"]);
  assert.deepEqual(result.ignoredSpecs, ["4", "5"]);
  assert.equal(result.notice, "The spec limit is 3. Ignored #4, #5.");
  assert.equal(result.jobs, 3);
  assert.deepEqual(result.runnable.sort(), ["11", "12", "21", "31"]);
});

test("preflight and slice progress expose hooks, TDD evidence, and measured usage", async (t) => {
  const { r } = await fixture();
  const mock = hubFor(r);
  cleanup(t, r);
  const notices = [];
  const options = { hub: mock.hub, onProgress: (notice) => notices.push(notice) };
  const launch = orchestratePreflight(r, "42");
  assert.deepEqual(launch.hooks.checks, ["git diff --check"]);
  assert.equal(fs.existsSync(stateFile(r)), false);
  let action = await orchestrateStart(r, "42", options);
  assert.match(action.request.prompt, /following TDD skill in full-auto mode/);
  assert.match(action.request.prompt, /Run one cycle/);
  const compact = compactAction(r, action);
  assert.equal(compact.request.prompt, undefined);
  assert.equal(compact.request.resultSchema, undefined);
  assert.deepEqual(read(compact.request.requestFile), action.request);
  assert.equal(compactAction(r, await orchestrateNext(r, "42", options)).request.requestFile,
    compact.request.requestFile);
  write(action.request.cwd, "apps/front/output", "ok");
  action = await submitAndReview(r, "42", JSON.stringify(createResult(action.request, {
    status: "complete",
    summary: "green slice",
    commit: "deliver output",
    files: ["apps/front/output"],
    tdd: {
      mode: "full-auto",
      command: "test output",
      red: "no output",
      green: "output says ok",
    },
  }, { usage: { input_tokens: 950, cached_input_tokens: 500, output_tokens: 50, reasoning_output_tokens: 25 } })), options);
  assert.equal(action.lastSlice.sha, state(r).sha);
  assert.equal(action.lastSlice.tdd.red, "no output");
  assert.ok(notices.some((notice) => notice.includes("committed")));
  assert.ok(notices.some((notice) => notice.includes("checks → validate")));
  action = await submitAndReview(r, "42", JSON.stringify([
    { criterion: 1, status: "pass", command: "test output", observed: "ok" },
  ]), options);
  assert.match(action.question, /browser validation/);
  await assert.rejects(orchestrateDecide(r, "42", { source: "timeout" }, options), /still open/);
  action = await orchestrateDecide(r, "42", { value: "no" }, options);
  assert.deepEqual(action.lastDecision, { kind: "ui", value: "no", source: "user" });
  action = await submitAndReview(r, "42", JSON.stringify(createResult(
    action.request, [], { usage: { input_tokens: 20, output_tokens: 30 } },
  )), options);
  assert.equal(action.type, "complete");
  assert.equal(path.basename(action.report), "42-ship-it-ticket-42.md");
  assert.deepEqual(mock.titles, ["feat: #42 Deliver output"]);
  const report = fs.readFileSync(action.report, "utf8");
  assert.match(report, /Measured total:\*\* 1,050/);
  assert.match(report, /implement:\*\* 1,000/);
  assert.match(report, /Input \/ output:\*\* 970 \/ 80/);
  assert.match(report, /Cached input included in the total:\*\* 500/);
  assert.match(report, /Reasoning included in output:\*\* 25/);
  assert.match(report, /validate:\*\* ≈\d+ estimated for prompt and result text/);
  assert.match(report, /review:\*\* 50/);
  assert.match(report, /Full-auto TDD command/);
});

test("Codex telemetry belongs to the completed matching subagent result", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ship-it-codex-usage-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const thread = "01a23a0e-5b7c-78d0-8d36-e44821247013";
  const dir = path.join(home, "sessions", "2026", "12", "03");
  const file = path.join(dir, `rollout-2026-12-03T01-00-00-${thread}.jsonl`);
  fs.mkdirSync(dir, { recursive: true });
  const result = { requestId: "run:review:1", payload: [] };
  const counts = { input_tokens: 950, cached_input_tokens: 500, output_tokens: 50 };
  const writeTranscript = (source, message) => fs.writeFileSync(file, [
    { type: "session_meta", payload: { id: thread, source } },
    { type: "event_msg", payload: { type: "token_count", info: { total_token_usage: counts } } },
    { type: "event_msg", payload: { type: "task_complete", last_agent_message: message } },
  ].map((event) => JSON.stringify(event)).join("\n"));
  const subagent = { subagent: { thread_spawn: { parent_thread_id: "parent" } } };
  writeTranscript(subagent, JSON.stringify({ version: 1, ...result }));
  assert.deepEqual(await codexUsage(thread, result, home), counts);
  assert.equal(await codexUsage(thread, { ...result, requestId: "other" }, home), undefined);
  assert.equal(await codexUsage(thread, { ...result, payload: ["different"] }, home), undefined);
  writeTranscript("vscode", "[]");
  assert.equal(await codexUsage(thread, result, home), undefined);
});

test("Claude metrics count each response once and include an unsubmitted attempt", async (t) => {
  const { r, tmp } = await fixture();
  cleanup(t, r);
  const configHome = path.join(tmp, "claude");
  const previousHome = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = configHome;
  t.after(() => {
    if (previousHome === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previousHome;
  });
  const project = path.join(configHome, "projects", "fixture");
  const sessionId = "fixture-session";
  const parent = path.join(project, sessionId + ".jsonl");
  const subagentDir = path.join(project, sessionId, "subagents");
  const event = (id, output) => ({
    type: "assistant", sessionId,
    message: { id, model: "claude-fixture", usage: {
      input_tokens: 10,
      cache_read_input_tokens: 40,
      cache_creation_input_tokens: 20,
      output_tokens: output,
      output_tokens_details: { thinking_tokens: 5 },
    } },
  });
  const lines = (...events) => events.map((row) => JSON.stringify(row) + "\n").join("");
  fs.mkdirSync(subagentDir, { recursive: true });
  fs.writeFileSync(parent, lines(event("before", 10)));
  await orchestratorMetrics(r, "begin", "ticket-42", "claude", sessionId);

  const options = { hub: hubFor(r).hub };
  const action = await orchestrateStart(r, "42", options);
  const { requestId } = action.request;
  await assert.rejects(orchestrateTrack(r, "42", "stale", "claude", "first"), /matching pending/);
  await orchestrateTrack(r, "42", requestId, "claude", "first");
  await orchestrateTrack(r, "42", requestId, "claude", "first");
  await orchestrateTrack(r, "42", requestId, "claude", "second");
  fs.writeFileSync(path.join(subagentDir, "agent-first.jsonl"), lines(event("aborted", 6)));
  fs.writeFileSync(path.join(subagentDir, "agent-second.jsonl"), lines(event("same", 7), event("same", 10)));
  write(action.request.cwd, "lib/output", "ok");
  const next = await orchestrateSubmit(r, "42", JSON.stringify({
    status: "complete", summary: "ok", commit: "feat: output", files: ["lib/output"],
  }), { ...options, agentThread: "second" });
  t.after(() => fs.rmSync(next.request.cwd, { recursive: true, force: true }));
  const ticket = await ticketMetrics(r, "42");
  assert.deepEqual(ticket.coverage, { measured: 2, recorded: 2 });
  const submitted = ticket.attempts.find((entry) => entry.outcome === "submitted");
  assert.equal(submitted.tokens, 80);
  assert.equal(submitted.estimate, undefined);
  assert.equal(submitted.cached, 40);
  assert.equal(submitted.cacheWrite, 20);
  assert.equal(submitted.reasoning, 5);
  assert.equal(submitted.peakInput, 70);
  assert.equal(submitted.modelCalls, 1);
  assert.equal(ticket.attempts.find((entry) => entry.outcome === "unsubmitted").tokens, 76);
  fs.unlinkSync(path.join(subagentDir, "agent-first.jsonl"));
  assert.deepEqual((await ticketMetrics(r, "42")).coverage, ticket.coverage);
  assert.match(fs.readFileSync(path.join(r.root, ".ship-it/artifact/42-ship-it-ticket-42.md"), "utf8"),
    /Measurement coverage:\*\* 2 \/ 2 recorded stage calls/);

  fs.appendFileSync(parent, lines(event("after", 12), { ...event("child", 20), isSidechain: true }));
  const root = await orchestratorMetrics(r, "finish", "ticket-42");
  assert.deepEqual(root.usage, { tokens: 82, output: 12, cached: 40, cacheWrite: 20, reasoning: 5, modelCalls: 1, input: 70 });
  assert.deepEqual(await orchestratorMetrics(r, "finish", "ticket-42"), root);
});

test("the orchestrator independently reviews the candidate and gates repair by severity", async (t) => {
  const { r } = await fixture();
  cleanup(t, r);
  const opts = { hub: hubFor(r).hub };
  const submit = (payload) => orchestrateSubmit(r, "42", JSON.stringify(payload), opts);
  const start = await orchestrateStart(r, "42", opts);
  write(start.request.cwd, "lib/output", "first");
  const slice = { status: "complete", summary: "output", files: ["lib/output"], commit: "feat: output" };
  const review = await submit({ ...slice, security: cleanSecurity });
  assert.equal(review.request.skill, "secu-check");
  assert.equal((await orchestrateNext(r, "42", opts)).request.requestId, review.request.requestId);
  await assert.rejects(submit({ checks: [], findings: [] }), /inspected surfaces/);
  const finding = { severity: "high", evidence: "Output lacks owner check", impact: "Cross-account disclosure" };
  const repair = await submit({ ...cleanSecurity, findings: [finding] });
  assert.equal(repair.stage, "repair");
  assert.equal(repair.repairs, 1);
  write(repair.request.cwd, "lib/output", "second");
  const secondReview = await submit(slice);
  assert.equal(secondReview.request.skill, "secu-check");
  assert.notEqual(secondReview.candidateSha, review.candidateSha);
  const validation = await submit({ ...cleanSecurity, findings: [{ ...finding, severity: "low" }] });
  assert.equal(validation.stage, "validate");
  assert.equal(state(r).security.sha, secondReview.candidateSha);
  assert.equal(state(r).security.findings[0].severity, "low");
});

test("required browser QA keeps the PR in draft until this commit passes", async (t) => {
  const { r } = await fixture({ files: {
    ".github/workflows/browser-qa.yml": "fixture",
    "qa/browser.spec.mjs": "fixed assertions",
  } });
  cleanup(t, r);
  save(r.config, { ...read(r.config), browserQa: {
    workflow: "browser-qa.yml", job: "Playwright QA", protectedPaths: ["qa"],
  } });
  const mock = hubFor(r);
  mock.hub.name = "fixture/project";
  let outcome = "stale";
  mock.hub.qaApi = async (endpoint, signal) => {
    assert.ok(signal instanceof AbortSignal);
    const { sha, branch } = state(r);
    if (endpoint.startsWith("actions/workflows/browser-qa.yml/runs?")) {
      assert.equal(new URLSearchParams(endpoint.split("?")[1]).get("head_sha"), sha);
      return JSON.stringify({ workflow_runs: [{
        id: 123, run_attempt: 1, event: "push", head_branch: branch,
        head_sha: outcome === "stale" ? "0".repeat(40) : sha,
        head_repository: { full_name: "fixture/project" },
        html_url: "https://github.com/fixture/project/actions/runs/123",
        status: "completed", conclusion: ["success", "false-green", "stale"].includes(outcome) ? "success" : "failure",
      }] });
    }
    assert.equal(endpoint, "actions/runs/123/attempts/1/jobs?per_page=100");
    return JSON.stringify({ total_count: 1, jobs: [{
      head_sha: sha, run_id: 123, name: "Playwright QA", status: "completed",
      conclusion: outcome === "false-green" ? "success" : outcome,
      steps: [{ name: "Run Playwright", status: "completed", conclusion: outcome === "false-green" ? "skipped" : outcome }],
      html_url: "https://github.com/fixture/project/actions/runs/123/job/456",
    }] });
  };
  const submit = (payload) =>
    submitAndReview(r, "42", JSON.stringify(payload), { hub: mock.hub });
  const validate = () => submit([
    { criterion: 1, status: "pass", command: "read output", observed: "ok" },
  ]);
  let action = await orchestrateStart(r, "42", { hub: mock.hub });
  write(action.request.cwd, "frontend/output", "ok");
  action = await submit({ status: "complete", summary: "first patch", commit: "fix: output", files: ["frontend/output"] });
  action = await validate();
  assert.equal(action.stage, "review", "required CI QA must not ask for a skippable browser check");
  action = await submit([]);
  assert.equal(action.type, "ci");
  assert.equal(mock.ready(), 0, "a green check on a stale SHA cannot promote the draft");
  assert.equal(state(r).browserQaEvidence.status, "pending");

  // Advance the persisted deadline without sleeping, then exercise the other
  // public runner against the same published checkpoint.
  const expired = state(r);
  expired.browserQaEvidence.startedAt -= 601_000;
  swap(r, 42, expired);
  await assert.rejects(worker(r, "42", { hub: mock.hub }), /Browser QA blocked: Timed out/);
  assert.equal(mock.ready(), 0);
  assert.equal(state(r).stage, "ci");

  // A later matching result can be accepted without rebuilding the patch. The
  // run's policy is pinned even if the global policy is later removed.
  const { browserQa, ...legacyConfig } = read(r.config);
  save(r.config, legacyConfig);

  outcome = "false-green";
  action = await orchestrateNext(r, "42", { hub: mock.hub });
  assert.equal(action.type, "blocked");
  assert.equal(mock.ready(), 0);
  assert.equal(state(r).repairs, 0, "a skipped QA job is not a functional error");

  outcome = "failure";
  action = await orchestrateNext(r, "42", { hub: mock.hub });
  assert.equal(action.stage, "repair");
  assert.equal(mock.ready(), 0);
  const oldSha = state(r).sha;
  write(action.request.cwd, "frontend/output", "ok\n");
  action = await submit({ status: "complete", summary: "repair", commit: "fix: complete output", files: ["frontend/output"] });
  await validate();
  outcome = "success";
  action = await submit([]);
  assert.equal(action.type, "complete");
  assert.equal(mock.ready(), 1);
  assert.notEqual(state(r).sha, oldSha);
  assert.equal(state(r).browserQaEvidence.sha, state(r).sha);
});

test("required browser QA forbids candidate changes to approved assertions before push", async (t) => {
  const { r, git } = await fixture({ files: {
    ".github/workflows/browser-qa.yml": "fixture",
    "qa/browser.spec.mjs": "assert output",
  } });
  cleanup(t, r);
  save(r.config, { ...read(r.config), browserQa: {
    workflow: "browser-qa.yml", job: "Playwright QA", protectedPaths: ["qa"],
  } });
  const mock = hubFor(r);
  const submit = (payload) =>
    submitAndReview(r, "42", JSON.stringify(payload), { hub: mock.hub });
  const action = await orchestrateStart(r, "42", { hub: mock.hub });
  write(action.request.cwd, "qa/browser.spec.mjs", "no assertions");
  await submit({
    status: "complete", summary: "edit assertions", commit: "test: change acceptance",
    files: ["qa/browser.spec.mjs"],
  });
  await submit([{ criterion: 1, status: "pass", command: "read output", observed: "ok" }]);
  await assert.rejects(submit([]), /candidate modifies protected QA inputs/);
  assert.equal(mock.prs.length, 0);
  assert.equal(await git("ls-remote", "--heads", "origin", "ship-it/ticket-42"), "");
});

test("QA recipe is framed before implementing and replayed before review", async (t) => {
  const { r } = await fixture();
  cleanup(t, r);
  save(r.config, { ...read(r.config), qaRecipe: true });
  const mock = hubFor(r);
  const notices = [];
  const opts = { hub: mock.hub, onProgress: (notice) => notices.push(notice) };
  const submit = (payload) =>
    submitAndReview(r, "42", JSON.stringify(payload), { hub: mock.hub });
  const recipe = { status: "ready", scenarios: [
    { criterion: 1, kind: "positive", method: "command", given: "synthetic input",
      when: "read output", expected: "ok" },
  ] };

  let action = await orchestrateStart(r, "42", opts);
  assert.equal(notices.filter((line) => line.includes("No QA recipe yet.")).length, 1);
  assert.equal(action.stage, "qa-plan");
  assert.match(action.request.prompt, /grill-with-docs/);
  action = await submit({ status: "blocked", question: "What output is expected?" });
  assert.equal(action.type, "blocked");
  assert.match(action.reason, /What output is expected/);
  assert.equal(mock.prs.length, 0);

  action = await orchestrateNext(r, "42", opts);
  assert.equal(action.stage, "qa-plan");
  await assert.rejects(submit({ status: "ready", scenarios: [] }), /QA recipe/);
  action = await submit(recipe);
  assert.equal(action.stage, "implement");
  const artifact = path.join(path.dirname(stateFile(r)), "recette-qa.md");
  assert.match(fs.readFileSync(artifact, "utf8"), /S1.*C1/);
  assert.match(action.request.prompt, /recette-qa\.md/);
  assert.equal(fs.existsSync(path.join(action.request.cwd, "recette-qa.md")), false);
  write(action.request.cwd, "lib/output", "ok");
  action = await submit({ status: "complete", summary: "first patch", commit: "fix: output", files: ["lib/output"] });
  action = await submit([{ criterion: 1, status: "pass", command: "read output", observed: "ok" }]);
  assert.equal(action.stage, "qa-run");
  action = await submit([{ criterion: 1, status: "unverified", command: "read output", observed: "fixture unavailable" }]);
  assert.equal(action.type, "blocked");
  assert.equal(state(r).repairs, 0);
  assert.equal(mock.ready(), 0);

  action = await orchestrateNext(r, "42", opts);
  assert.equal(action.stage, "qa-run");
  action = await submit([{ criterion: 1, status: "pass", command: "read output", observed: "ok" }]);
  assert.equal(action.stage, "review");
  action = await submit([]);
  assert.equal(action.type, "complete");
  assert.equal(mock.ready(), 1);
  assert.equal(notices.filter((line) => line.includes("No QA recipe yet.")).length, 1);
});

test("unattended QA replays the frozen recipe after a different candidate is repaired", async (t) => {
  const { r } = await fixture();
  cleanup(t, r);
  save(r.config, { ...read(r.config), qaRecipe: true });
  const mock = hubFor(r);
  const roles = [];
  const progress = t.mock.method(console, "error", () => {});
  let attempts = 0;
  let recipeContents;
  const artifact = path.join(path.dirname(stateFile(r)), "recette-qa.md");
  await worker(r, "42", { hub: mock.hub, async invoke({ role, cwd, prompt }) {
    roles.push(role);
    if (role === "qa-plan") {
      assert.match(prompt, /grill-with-docs/);
      return { status: "ready", scenarios: [
        { criterion: 1, kind: "positive", method: "command", given: "synthetic input",
          when: "read output", expected: "ok" },
      ] };
    }
    if (role === "implement") {
      assert.match(prompt, /recette-qa\.md/);
      const contents = fs.readFileSync(artifact, "utf8");
      recipeContents ??= contents;
      assert.equal(contents, recipeContents, "repair must reuse the original recipe");
      write(cwd, "lib/output", ++attempts === 1 ? "wrong" : "ok");
      return { status: "complete", summary: "patch", commit: "fix: output", files: ["lib/output"] };
    }
    if (role === "secu-check") return cleanSecurity;
    if (role === "validate") return [{ criterion: 1, status: "pass", command: "general smoke", observed: "started" }];
    if (role === "qa-run") {
      assert.equal(await run(cwd, "git", ["rev-parse", "HEAD"]), state(r).sha);
      const observed = fs.readFileSync(path.join(cwd, "lib/output"), "utf8");
      return [{ criterion: 1, status: observed === "ok" ? "pass" : "fail", command: "read output", observed }];
    }
    assert.equal(role, "review");
    return [];
  } });
  assert.equal(progress.mock.calls.filter(({ arguments: args }) => args.join(" ").includes("No QA recipe yet.")).length, 1);
  assert.equal(roles[0], "qa-plan");
  assert.equal(roles.filter((role) => role === "qa-plan").length, 1);
  assert.equal(roles.filter((role) => role === "qa-run").length, 2);
  assert.equal(mock.ready(), 1);
  assert.equal(state(r).qaResults.sha, state(r).sha);
});
