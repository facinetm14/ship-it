import { approvedRecipe, assertQaReplay, assertRecipe, qaPlanSchema, qaPlanningPrompt, qaRecipeEnabled, qaReplayPrompt, qaReplayResult, qaRunSchema, recipePath, writeRecipe } from "./qa-recipe.mjs";
import { assertProtectedQa, browserQaPolicy, browserQaResult, qaPollDelay } from "./browser-qa.mjs";
import { securityPrompt, securityResult, securitySchema } from "./security.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { read, save, run, sleep, lock } from "./system.mjs";
import { github, hasChildren, prerequisites, leaves } from "./github.mjs";
import {
  acceptance,
  validation,
  findings,
  verifyActions,
} from "./agents.mjs";
import { bucket, ciResult, diffSize, publishCandidate } from "./delivery.mjs";
import { measuredTokens, recordUsage, usageFor } from "./usage.mjs";
import { codexUsage } from "./codex-usage.mjs";
import { threadMetrics, validAgent } from "./metrics.mjs";
import { writeReport } from "./report.mjs";
import { guidance as skillGuidance, provisionWorktree, implementationGuidance, reviewGuidance } from "./install.mjs";
import {
  implementationContext,
  implementationPrompt,
  sliceCheckpoint,
  implementationSchema,
  decisionDeadline,
  repairExhausted,
  reviewPolicy,
  reviewPrompt,
  selectSpecs,
  uiTestPrompt,
  validationPrompt,
  repairFeedback,
  repairEvidenceReference,
} from "./policy.mjs";
import {
  createRequest,
  createResult,
  isEnvelope,
  readResult,
  requestStaleReason,
  staleReason,
  writeResultOnce,
} from "./envelope.mjs";
import {
  acquireSlot,
  occupiedSlots,
  releaseSlot,
  slotForTicket,
} from "./slots.mjs";
import { runDir } from "./worker.mjs";
import { readLocalTicket } from "./ticket-source.mjs";

const ACTION_VERSION = 1;

class RepairRequired extends Error {}

const statePath = (repo, id) =>
  path.join(runDir(repo, id), "state.json");

const base = (ctx) => ({
  version: ACTION_VERSION,
  ticket: ctx.id,
  source: ctx.s.source || "remote",
  ticketLabel: ctx.s.ticketLabel || ("#" + ctx.id),
  runId: ctx.s.runId,
  stage: ctx.s.stage,
  candidateSha: ctx.s.sha ?? null,
  attempt: ctx.s.attempt || 0,
  repairs: ctx.s.repairs || 0,
  lastSlice: ctx.s.lastSlice,
  lastDecision: ctx.s.lastDecision,
  ...(ctx.s.stage === "repair" ? { feedback: ctx.s.feedback } : {}),
});

const delegate = (ctx) => ({
  ...base(ctx),
  type: "delegate",
  request: ctx.s.pendingRequest,
});

export function compactAction(repo, action) {
  if (action.type !== "delegate") return action;
  const { prompt, resultSchema, ...request } = action.request;
  const requestFile = path.join(runDir(repo, action.ticket), "requests", request.attempt + ".json");
  save(requestFile, { ...request, prompt, resultSchema });
  return {
    ...action,
    request: { ...request, requestFile },
    feedback: action.feedback?.length > 320 ? action.feedback.slice(0, 317) + "..." : action.feedback,
  };
}

const decisionAction = (ctx) => ({
  ...base(ctx),
  type: "decision",
  kind: ctx.s.stage === "ui-decision" ? "ui" : "optional",
  deadline: ctx.s.deadline,
  timeoutMs: Math.max(0, ctx.s.deadline - Date.now()),
  default: "no",
  question: ctx.s.stage === "ui-decision"
    ? "Run browser validation for the frontend changes?"
    : "Fix the optional review findings before opening or updating the pull request?",
  items: ctx.s.stage === "decision" ? ctx.s.optional : undefined,
  validation: ctx.s.stage === "ui-decision" ? ctx.s.validation : undefined,
});

const blocked = (ctx, reason, hint) => ({
  ...base(ctx),
  type: "blocked",
  reason,
  ...(hint ? { hint } : {}),
});

function config(repo) {
  const cfg = read(repo.config);
  if (
    !cfg ||
    !["checks", "setup", "acceptance"].every(
      (k) =>
        Array.isArray(cfg.hooks?.[k]) &&
        cfg.hooks[k].every((s) => typeof s === "string" && s.trim()),
    ) ||
    !cfg.hooks.checks.length
  )
    throw Error(
      "Set project commands in .ship-it.json before running a ticket",
    );
  if (
    !Array.isArray(cfg.ciChecks) ||
    cfg.ciChecks.some((n) => typeof n !== "string" || !n.trim())
  )
    throw Error("Configure ciChecks with the required check names");
  if (
    !Array.isArray(cfg.generated) ||
    cfg.generated.some((p) => typeof p !== "string" || !p.trim())
  )
    throw Error("Set generated to an array of repo-relative paths");
  browserQaPolicy(cfg.browserQa);
  qaRecipeEnabled(cfg.qaRecipe);
  return cfg;
}

async function withTicketLock(repo, id, fn) {
  let release;
  while (!(release = await lock(repo.store + "\0ticket:" + id)))
    await sleep(50);
  try {
    return await fn();
  } finally {
    release();
  }
}

async function open(repo, id, { hub, jobs = 3, onProgress } = {}) {
  id = String(id);
  const dir = runDir(repo, id),
    file = statePath(repo, id);
  if (!fs.existsSync(file))
    throw Error("No interactive run for #" + id + ". Run orchestrate start.");
  const s = read(file);
  s.id = id;
  s.runId ||= id + "-" + randomUUID();
  const source = s.source || "remote";
  const cfg = config(repo);
  if (s.browserQaPolicy === undefined) {
    s.browserQaPolicy = browserQaPolicy(cfg.browserQa);
    save(file, s);
  }
  if (s.qaRecipeEnabled === undefined) {
    s.qaRecipeEnabled = s.stage === "start" && qaRecipeEnabled(cfg.qaRecipe);
    save(file, s);
  }
  hub ??= await github(repo.root);
  const issue = source === "local"
    ? readLocalTicket(repo.root, s.localPath)
    : await hub.issue(id);
  const criteria = acceptance(issue.body);
  const work =
    s.work || path.join(fs.realpathSync(os.tmpdir()), "ship-it-" + randomUUID());
  const env = {
    SHIP_IT_TICKET: id,
    SHIP_IT_PORT: String(46000 + (s.slot ?? 0)),
    SHIP_IT_DATA: path.join(dir, "data"),
  };
  const git = (...args) => run(work, "git", args);
  const head = () => git("rev-parse", "HEAD");
  const log = path.join(dir, "checks.log");
  const clean = async () => !(await git("status", "--porcelain"));
  const frontendChanged = async () => {
    const files = (await git("diff", "--name-only", s.base + "..." + s.sha))
      .split("\n")
      .filter(Boolean);
    return files.some(
      (f) =>
        f.startsWith("apps/front/") ||
        f.startsWith("frontend/") ||
        f.startsWith("web/") ||
        /\.(vue|tsx|jsx|html|css|scss|sass)$/.test(f),
    );
  };
  return {
    repo,
    id,
    dir,
    file,
    s,
    source,
    cfg,
    hub,
    issue,
    criteria,
    work,
    env,
    git,
    head,
    log,
    clean,
    frontendChanged,
    jobs,
    onProgress,
  };
}

async function mark(ctx, stage, extra = {}) {
  const previousStage = ctx.s.stage;
  Object.assign(ctx.s, { stage, error: null, pendingRequest: null }, extra);
  if (stage === "ready") ctx.s.finishedAt ??= new Date().toISOString();
  save(ctx.file, ctx.s);
  if (stage !== previousStage) ctx.onProgress?.(`#${ctx.id} ${previousStage} → ${stage}`);
  await writeReport(ctx.repo, ctx.id);
}

async function runHooks(ctx, name, cwd = ctx.work) {
  const key =
    name +
    ":" +
    (ctx.s.sha || ctx.s.base || "init") +
    ":" +
    (cwd === ctx.work ? "work" : cwd);
  const done = ctx.s.hookProgress?.[key] || 0;
  const commands = ctx.cfg.hooks[name];
  for (let i = done; i < commands.length; i++) {
    const cmd = commands[i];
    ctx.onProgress?.(`#${ctx.id} ${name} ${i + 1}/${commands.length} · ${cmd}`);
    fs.appendFileSync(
      ctx.log,
      "\n" + (ctx.s.sha || ctx.s.base) + " " + name + " $ " + cmd + "\n",
    );
    try {
      await run(cwd, cmd, [], { shell: true, env: ctx.env, log: ctx.log });
      fs.appendFileSync(ctx.log, "\nexit 0\n");
    } catch (e) {
      fs.appendFileSync(ctx.log, "\n" + e.message + "\n");
      throw e;
    }
    ctx.s.hookProgress = { ...(ctx.s.hookProgress || {}), [key]: i + 1 };
    save(ctx.file, ctx.s);
  }
}

async function invalidate(ctx) {
  if (
    ctx.s.sha &&
    ((await ctx.head()) !== ctx.s.sha || !(await ctx.clean()))
  )
    throw Error(
      "Candidate changed since verification. Restore the checkpoint or run orchestrate recheck.",
    );
}

async function issueRequest(ctx, fields) {
  const attempt = (ctx.s.attempt || 0) + 1;
  const request = createRequest({
    runId: ctx.s.runId,
    ticket: ctx.id,
    stage: ctx.s.stage,
    candidateSha: ctx.s.sha ?? null,
    attempt,
    ...fields,
  });
  ctx.s.attempt = attempt;
  ctx.s.pendingRequest = request;
  save(ctx.file, ctx.s);
  return delegate(ctx);
}

async function ensureSlot(ctx) {
  const current = slotForTicket(ctx.repo, ctx.id, ctx.jobs);
  if (current !== null) {
    ctx.env.SHIP_IT_PORT = String(46000 + current);
    if (ctx.s.slot !== current) {
      ctx.s.slot = current;
      save(ctx.file, ctx.s);
    }
    return current;
  }
  const slot = acquireSlot(ctx.repo, ctx.id, ctx.jobs);
  if (slot === null) return null;
  ctx.s.slot = slot;
  ctx.env.SHIP_IT_PORT = String(46000 + slot);
  save(ctx.file, ctx.s);
  return slot;
}

async function preflight(ctx) {
  if (ctx.source === "remote" && hasChildren(ctx.issue))
    throw Error("Run the child tickets with ship-it run-spec " + ctx.id);
  const deps = ctx.source === "remote"
    ? await prerequisites(ctx.hub, ctx.id, ctx.issue)
    : [];
  const unmerged = [];
  for (const dep of deps)
    if (!(await ctx.hub.merged(dep))) unmerged.push(String(dep));
  if (unmerged.length) {
    releaseSlot(ctx.repo, ctx.id);
    ctx.s.slot = null;
    save(ctx.file, ctx.s);
    return {
      ...base(ctx),
      type: "wait-prerequisite",
      dependencies: unmerged,
    };
  }
  return null;
}

async function initialize(ctx) {
  const { s, id, issue, criteria, hub, git, work, env, cfg, dir } = ctx;
  const context = JSON.stringify({
    title: issue.title,
    body: issue.body,
    comments: issue.comments,
  });
  const specRef = s.source === "local" ? null : issue.body.match(/^Parent #(\d+)$/m);
  const parent = specRef ? await hub.issue(specRef[1]) : null;
  const briefFile = path.join(dir, "ticket-context.md");
  fs.writeFileSync(
    briefFile,
    context + (parent ? "\nApproved spec: " + parent.body : ""),
  );
  const brief = "Read the ticket and approved spec at " + briefFile;
  ctx.brief = brief;
  const specHash = createHash("sha256")
    .update(
      issue.body +
        "\n" +
        (parent?.body || "").replace(
          /<!-- ship-it:children -->[\s\S]*?<!-- \/ship-it:children -->/,
          "",
        ),
    )
    .digest("hex");
  if (s.stage === "qa-plan" && s.specHash && s.specHash !== specHash)
    await mark(ctx, "qa-plan", { specHash, title: issue.title });
  if (s.specHash && s.specHash !== specHash)
    throw Error(
      "Ticket or approved spec changed. Confirm the new scope and run orchestrate recheck.",
    );
  if (!s.specHash) await mark(ctx, s.stage, { specHash, title: issue.title });
  const branch = "ship-it/ticket-" + id;
  if (!s.base) {
    if (issue.state !== "OPEN") throw Error("Ticket is closed");
    await run(ctx.repo.root, "git", ["fetch", "origin", hub.branch]);
    await mark(ctx, "start", {
      base: await run(ctx.repo.root, "git", ["rev-parse", "FETCH_HEAD"]),
      work,
      branch,
    });
  }
  if (!fs.existsSync(path.join(work, ".git"))) {
    await run(ctx.repo.root, "git", [
      "worktree",
      "add",
      "-b",
      branch,
      work,
      s.base,
    ]);
  }
  if ((await git("branch", "--show-current")) !== branch)
    throw Error("Worktree branch changed");
  await provisionWorktree(ctx.repo, work);
  fs.mkdirSync(env.SHIP_IT_DATA, { recursive: true });
  if (s.stage === "start") {
    if (s.qaRecipeEnabled && !s.qaRecipe) ctx.onProgress?.(`#${id} No QA recipe yet. Ship It will prepare one before coding.`);
    await runHooks(ctx, "setup", work);
    await mark(ctx, s.qaRecipeEnabled ? "qa-plan" : "implement");
  }
  return null;
}

async function cleanupSandbox(ctx) {
  if (!ctx.s.sandbox) return;
  try {
    await ctx.git("worktree", "remove", "--force", ctx.s.sandbox);
  } catch {
    // The sandbox may already be gone after an interrupted run.
  }
  ctx.s.sandbox = null;
  save(ctx.file, ctx.s);
}

async function createSandbox(ctx, prefix, sha = ctx.s.sha) {
  if (!ctx.s.sandbox || !fs.existsSync(ctx.s.sandbox)) {
    const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    await ctx.git("worktree", "add", "--detach", sandbox, sha);
    ctx.s.sandbox = sandbox;
    save(ctx.file, ctx.s);
  }
  await provisionWorktree(ctx.repo, ctx.s.sandbox);
  return ctx.s.sandbox;
}

async function markRepair(ctx, feedback) {
  const evidence = repairEvidenceReference(
    ctx.dir,
    ctx.s.stage,
    ctx.s.sha,
    path.join(ctx.dir, "checks.log"),
  );
  await mark(ctx, "repair", {
    feedback: repairFeedback(feedback, evidence),
    repairs: (ctx.s.repairs || 0) + 1,
  });
}

async function applyImplementation(ctx, result) {
  const slice = result.payload;
  if (
    !slice ||
    !["more", "complete", "blocked"].includes(slice.status) ||
    !slice.summary?.trim()
  )
    throw Error("Invalid implementation checkpoint");
  if (slice.status === "blocked") {
    ctx.s.error = "Implementation blocked: " + slice.summary;
    save(ctx.file, ctx.s);
    await writeReport(ctx.repo, ctx.id);
    releaseSlot(ctx.repo, ctx.id);
    ctx.s.slot = null;
    save(ctx.file, ctx.s);
    return { blocked: true };
  }
  if (!(await ctx.clean())) {
    if (!slice.commit?.trim())
      throw Error("Missing green slice commit subject");
    if (
      !Array.isArray(slice.files) ||
      !slice.files.length ||
      slice.files.some(
        (f) =>
          typeof f !== "string" ||
          !f ||
          path.isAbsolute(f) ||
          f.split(/[\\/]/).includes(".."),
      )
    )
      throw Error("List the green slice files to commit");
    await ctx.git("--literal-pathspecs", "add", "--", ...slice.files);
    await ctx.git("commit", "-m", slice.commit);
    if (!(await ctx.clean()))
      throw Error("Unclaimed files remain in the ticket worktree");
  }
  const sha = await ctx.head();
  if (sha !== ctx.s.requestHead) {
    ctx.s.lastSlice = sliceCheckpoint(slice, sha, await ctx.git("log", "-1", "--format=%s", sha));
    ctx.onProgress?.(`#${ctx.id} committed ${sha.slice(0, 7)} · ${ctx.s.lastSlice.subject}`);
  }
  const combined = [ctx.s.implementation, slice.summary]
    .filter(Boolean)
    .join("\n");
  if (slice.status === "more") {
    if (sha === ctx.s.requestHead)
      throw Error("Implementer reported more work without a green commit");
    await mark(ctx, "implement", { implementation: combined });
    return;
  }
  if (
    sha === ctx.s.base ||
    !(await ctx.git("diff", "--name-only", ctx.s.base + "...HEAD"))
  )
    throw Error("Ticket produced no changes");
  const size = diffSize(
    await ctx.git(
      "diff",
      "--numstat",
      "-z",
      "--no-renames",
      ctx.s.base + "...HEAD",
    ),
    ctx.cfg.generated || [],
  );
  if (size.handwritten > 400 && !slice.sizeReason?.trim())
    throw Error(
      "PR exceeds 400 handwritten lines. Split the ticket or explain the indivisible change.",
    );
  await mark(ctx, "secu-check", {
    sha,
    sizeReason: slice.sizeReason || "",
    implementation: combined,
    security: null,
    review: null,
    validation: null,
    uiDecision: ctx.s.uiDecision || null,
    uiDecisionSource: ctx.s.uiDecisionSource || null,
    uiTestRequested: ctx.s.uiDecision === "yes",
    uiValidation: null,
    decision: null,
    suggestionDecisionSource: null,
    sandbox: null,
  });
}

async function applyValidation(ctx, result) {
  const rows = validation(result.payload, ctx.criteria);
  if (Array.isArray(result.actions))
    verifyActions(JSON.stringify(rows), new Set(result.actions));
  if (!ctx.s.sandbox) throw Error("Missing validation sandbox");
  try {
    if (
      (await run(ctx.s.sandbox, "git", [
        "status",
        "--porcelain",
        "--untracked-files=no",
      ])) ||
      (await run(ctx.s.sandbox, "git", ["rev-parse", "HEAD"])) !== ctx.s.sha
    )
      throw Error("Validator changed candidate");
  } finally {
    await cleanupSandbox(ctx);
  }
  save(path.join(ctx.dir, "validation-" + ctx.s.sha + ".json"), rows);
  const failures = rows.filter((r) => r.status === "fail");
  if (failures.length) {
    await markRepair(ctx, JSON.stringify(failures));
    return;
  }
  if (ctx.s.qaRecipeEnabled) {
    await mark(ctx, "qa-run", { validation: rows });
    return;
  }
  const uiChanged = !ctx.s.browserQaPolicy && await ctx.frontendChanged();
  if (uiChanged && !ctx.s.uiDecision) {
    await mark(ctx, "ui-decision", {
      validation: rows,
      uiDecision: null,
      deadline: decisionDeadline(),
    });
  } else if (uiChanged && ctx.s.uiDecision === "yes" && !ctx.s.uiValidation) {
    await mark(ctx, "ui-test", { validation: rows });
  } else {
    await mark(ctx, "review", { validation: rows });
  }
}

async function checkQaSandbox(ctx, sha) {
  if (!ctx.s.sandbox) throw Error("Missing QA sandbox");
  try {
    if ((await run(ctx.s.sandbox, "git", ["rev-parse", "HEAD"])) !== sha ||
        (await run(ctx.s.sandbox, "git", ["status", "--porcelain", "--untracked-files=no"])))
      throw Error("QA agent changed the isolated checkout");
  } finally {
    await cleanupSandbox(ctx);
  }
}

async function stopQa(ctx, reason) {
  releaseSlot(ctx.repo, ctx.id);
  ctx.s.slot = null;
  await mark(ctx, ctx.s.stage, { error: reason });
  return { blocked: true };
}

async function applyQaPlan(ctx, result) {
  const recipe = approvedRecipe(result.payload, ctx.criteria, ctx.s);
  await checkQaSandbox(ctx, ctx.s.base);
  if (recipe.question) return stopQa(ctx, recipe.question);
  writeRecipe(ctx.dir, recipe);
  await mark(ctx, "implement", { qaRecipe: recipe });
}

async function applyQaRun(ctx, result) {
  assertRecipe(ctx.dir, ctx.s);
  const rows = qaReplayResult(result.payload, ctx.s);
  if (Array.isArray(result.actions))
    verifyActions(JSON.stringify(rows), new Set(result.actions));
  await checkQaSandbox(ctx, ctx.s.sha);
  ctx.s.qaResults = { sha: ctx.s.sha, rows };
  if (rows.some((r) => r.status === "fail"))
    return markRepair(ctx, "QA recipe failed: " + JSON.stringify(rows));
  if (rows.some((r) => r.status === "unverified"))
    return stopQa(ctx, "QA recipe unverified: " + rows.filter((r) => r.status === "unverified")
      .map((r) => "S" + r.criterion + ": " + r.observed).join("; "));
  await mark(ctx, "review");
}

async function applyUiTest(ctx, result) {
  const rows = validation(result.payload, ctx.criteria);
  if (Array.isArray(result.actions))
    verifyActions(JSON.stringify(rows), new Set(result.actions));
  await cleanupSandbox(ctx);
  save(path.join(ctx.dir, "ui-validation-" + ctx.s.sha + ".json"), rows);
  if (rows.some((r) => r.status !== "pass")) {
    await markRepair(
      ctx,
      "Requested UI test did not pass: " + JSON.stringify(rows),
    );
    return;
  }
  await mark(ctx, "review", { uiValidation: rows });
}

async function applyReview(ctx, result) {
  const rows = findings(result.payload);
  await invalidate(ctx);
  save(path.join(ctx.dir, "review-" + ctx.s.sha + ".json"), rows);
  const policy = reviewPolicy(rows, ctx.s.addressedSuggestions);
  if (policy.repair) {
    await markRepair(ctx, JSON.stringify(rows));
    return;
  }
  if (policy.optional.length) {
    await mark(ctx, "decision", {
      optional: policy.optional,
      review: rows,
      deadline: decisionDeadline(),
    });
    return;
  }
  await mark(ctx, "publish", { review: rows });
}

async function applyResult(ctx, result, { agentThread, codexThread } = {}) {
  const tracked = (ctx.s.agentAttempts || []).filter((entry) => entry.requestId === result.requestId);
  const agentId = agentThread ?? codexThread;
  const attempt = agentId ? tracked.find((entry) => entry.threadId === agentId) :
    tracked.length === 1 ? tracked[0] : undefined;
  if (!attempt && codexThread && measuredTokens(result.usage, "codex") === undefined) {
    const usage = await codexUsage(codexThread, result);
    if (usage) {
      result.usage = usage;
      result.usageProvider = "codex";
    }
  }
  await Promise.all(tracked.map(async (entry) => {
    entry.telemetry = await threadMetrics(entry.engine, entry.threadId, true) ?? entry.telemetry;
  }));
  let telemetry = attempt?.telemetry;
  const engine = attempt?.engine ?? result.usageProvider ?? ctx.cfg.agent;
  const usage = usageFor(result.usage, engine, ctx.s.pendingRequest.prompt, result.payload);
  if (telemetry?.tokens !== undefined) usage.estimate = undefined;
  if (usage.tokens !== undefined && telemetry) {
    const { peakInput, models, modelCalls } = telemetry;
    if (usage.output === telemetry.output && usage.tokens === telemetry.tokens)
      usage.reasoning ??= telemetry.reasoning;
    telemetry = { peakInput, models, modelCalls };
  }
  const completedAt = new Date().toISOString();
  const startedAt = attempt?.startedAt ?? ctx.s.pendingRequest.createdAt;
  recordUsage(ctx.s, result.stage, {
    ...usage,
    ...telemetry,
    source: telemetry?.source ?? (usage.tokens !== undefined ? "host-result" : undefined),
    engine,
    threadId: attempt?.threadId,
    startedAt,
    completedAt,
    durationMs: Math.max(0, Date.parse(completedAt) - Date.parse(startedAt)),
    outcome: result.payload?.status === "blocked" ? "blocked" : "submitted",
  }, result.requestId);
  if (ctx.s.stage === "implement" || ctx.s.stage === "repair")
    return applyImplementation(ctx, result);
  if (ctx.s.stage === "secu-check") {
    await invalidate(ctx);
    const security = securityResult(result.payload, ctx.s.sha);
    ctx.s.security = security;
    save(path.join(ctx.dir, "security-" + ctx.s.sha + ".json"), security);
    const { blocking } = reviewPolicy(security.findings);
    if (blocking.length) return markRepair(ctx, JSON.stringify(blocking));
    return mark(ctx, "checks");
  }
  if (ctx.s.stage === "qa-plan") return applyQaPlan(ctx, result);
  if (ctx.s.stage === "qa-run") return applyQaRun(ctx, result);
  if (ctx.s.stage === "validate") return applyValidation(ctx, result);
  if (ctx.s.stage === "ui-test") return applyUiTest(ctx, result);
  if (ctx.s.stage === "review") return applyReview(ctx, result);
  throw Error("Unexpected agent result for stage " + ctx.s.stage);
}

async function applyDecision(ctx, value, source) {
  const yes = value === "yes";
  const kind = ctx.s.stage === "ui-decision" ? "ui" : "optional";
  const lastDecision = { kind, value, source };
  ctx.onProgress?.(`#${ctx.id} ${kind} decision · ${value} (${source})`);
  if (kind === "ui") {
    await mark(ctx, yes ? "ui-test" : "review", {
      lastDecision,
      uiDecision: value,
      uiDecisionSource: source,
      uiTestRequested: yes,
      deadline: null,
    });
    return;
  }
  await mark(ctx, yes ? "repair" : "publish", {
    lastDecision,
    addressedSuggestions: [
      ...(ctx.s.addressedSuggestions || []),
      ...ctx.s.optional.map((r) => JSON.stringify(r)),
    ],
    decision: value,
    suggestionDecisionSource: source,
    feedback: JSON.stringify(ctx.s.optional),
    deadline: null,
  });
}

async function issueImplementation(ctx) {
  if (ctx.s.stage === "repair" && repairExhausted(ctx.s))
    return blocked(
      ctx,
      "Repair limit reached. Resolve in the worktree and resume --recheck.",
      "ship-it orchestrate recheck " + ctx.id,
    );
  assertRecipe(ctx.dir, ctx.s);
  const guidance = implementationGuidance(ctx.repo, ctx.cfg.agent);
  ctx.s.requestHead = await ctx.head();
  save(ctx.file, ctx.s);
  return issueRequest(ctx, {
    action: "implement",
    role: "implement",
    skill: "implement",
    cwd: ctx.work,
    prompt: implementationPrompt({
      guidance,
      brief: ctx.brief + (ctx.s.qaRecipeEnabled
        ? "\nRead the fixed QA recipe at " + recipePath(ctx.dir) + " for TDD examples; never adjust its acceptance assertions."
        : ""),
      contextFile: implementationContext(ctx.dir, ctx.s),
    }),
    resultSchema: implementationSchema,
  });
}

async function issueValidation(ctx) {
  const sandbox = await createSandbox(ctx, "ship-it-validation-");
  return issueRequest(ctx, {
    action: "validate",
    role: "validate",
    skill: "implement",
    cwd: sandbox,
    prompt: validationPrompt({ brief: ctx.brief, criteria: ctx.criteria }),
    resultSchema:
      '[{"criterion":1,"status":"pass"|"fail"|"unverified","command":"actual command or MCP tool","observed":"result"}]',
  });
}

async function issueQaPlan(ctx) {
  const sandbox = await createSandbox(ctx, "ship-it-qa-plan-", ctx.s.base);
  return issueRequest(ctx, {
    action: "qa-plan", role: "qa-plan", skill: "qa", cwd: sandbox,
    prompt: qaPlanningPrompt({
      brief: ctx.brief,
      criteria: ctx.criteria,
      guidance: skillGuidance(ctx.repo, ctx.cfg.agent, "qa"),
      grill: skillGuidance(ctx.repo, ctx.cfg.agent, "grill-with-docs"),
      browserAvailable: Boolean(ctx.s.browserQaPolicy),
    }),
    resultSchema: qaPlanSchema,
  });
}

async function issueQaRun(ctx) {
  const prompt = qaReplayPrompt(ctx.dir, ctx.s, skillGuidance(ctx.repo, ctx.cfg.agent, "qa"));
  const sandbox = await createSandbox(ctx, "ship-it-qa-run-");
  await runHooks(ctx, "setup", sandbox);
  return issueRequest(ctx, {
    action: "qa-run", role: "qa-run", skill: "qa", cwd: sandbox,
    prompt, resultSchema: qaRunSchema,
  });
}

async function issueUiTest(ctx) {
  const sandbox = await createSandbox(ctx, "ship-it-ui-");
  return issueRequest(ctx, {
    action: "ui-test",
    role: "ui-test",
    skill: "frontend-design",
    cwd: sandbox,
    prompt: skillGuidance(ctx.repo, ctx.cfg.agent, "frontend-design") + "\n" + uiTestPrompt({ brief: ctx.brief, criteria: ctx.criteria }),
    resultSchema:
      '[{"criterion":1,"status":"pass"|"fail"|"unverified","command":"actual browser command or MCP tool","observed":"result"}]',
  });
}

async function issueReview(ctx) {
  const guidance = reviewGuidance(ctx.repo, ctx.cfg.agent);
  return issueRequest(ctx, {
    action: "review",
    role: "review",
    skill: "code-review",
    cwd: ctx.work,
    prompt: reviewPrompt({
      guidance,
      brief: ctx.brief,
      base: ctx.s.base,
      sha: ctx.s.sha,
    }),
    resultSchema:
      '[{"severity":"critical"|"high"|"medium"|"low","evidence":"...","impact":"..."}]',
  });
}

async function pollCi(ctx, { wait = false } = {}) {
  for (;;) {
    const detail = JSON.parse(
      await ctx.hub.gh("pr", "view", ctx.s.pr, "--json", "headRefOid,isDraft"),
    );
    if (detail.headRefOid !== ctx.s.sha) throw Error("Remote PR head changed");
    await assertProtectedQa(ctx.git, ctx.s);
    const qa = await browserQaResult(ctx.hub, ctx.s);
    if (qa) {
      await mark(ctx, "ci", { browserQaEvidence: qa });
      if (qa.status === "pending") {
        if (!wait) return { status: "pending", checks: [qa], qa };
        await sleep(qaPollDelay(ctx.s));
        continue;
      }
      if (qa.status !== "passed") return { status: qa.status, checks: [qa], qa };
    }
    const names = ctx.cfg.ciChecks;
    if (names.length) {
      const rollup = JSON.parse(
        await ctx.hub.gh(
          "pr",
          "view",
          ctx.s.pr,
          "--json",
          "statusCheckRollup",
        ),
      ).statusCheckRollup;
      const checks = rollup.map((c) => ({
        name: c.name || c.context,
        bucket: bucket(c.conclusion || c.state || c.status),
      }));
      const status = ciResult(checks, names);
      if (status === "pending") {
        if (!wait) return { status, checks };
        await sleep(15000);
        continue;
      }
      if (status === "failed") return { status, checks, detail };
    }
    await invalidate(ctx);
    assertQaReplay(ctx.dir, ctx.s);
    const current = qa
      ? JSON.parse(await ctx.hub.gh("pr", "view", ctx.s.pr, "--json", "headRefOid,isDraft"))
      : detail;
    if (current.headRefOid !== ctx.s.sha) throw Error("Remote PR head changed");
    if (current.isDraft) await ctx.hub.gh("pr", "ready", ctx.s.pr);
    await mark(ctx, "ready");
    releaseSlot(ctx.repo, ctx.id);
    ctx.s.slot = null;
    save(ctx.file, ctx.s);
    await writeReport(ctx.repo, ctx.id);
    return { status: "passed", detail };
  }
}

async function complete(ctx) {
  releaseSlot(ctx.repo, ctx.id);
  if (ctx.s.slot !== null) {
    ctx.s.slot = null;
    save(ctx.file, ctx.s);
  }
  const report = await writeReport(ctx.repo, ctx.id);
  return {
    ...base(ctx),
    type: "complete",
    pr: ctx.s.pr,
    report,
    ...(ctx.s.qaRecipe ? { qaRecipe: recipePath(ctx.dir) } : {}),
  };
}

async function drive(ctx, { waitCi = false } = {}) {
  if (ctx.s.stage === "ready") return complete(ctx);
  const wait = await preflight(ctx);
  if (wait) return wait;
  const slot = await ensureSlot(ctx);
  if (slot === null)
    return blocked(
      ctx,
      "All three interactive slots are occupied",
      "Wait for another ticket to finish or release a slot.",
    );
  const initialized = await initialize(ctx);
  if (initialized) return initialized;
  if (ctx.s.error) {
    ctx.s.error = null;
    save(ctx.file, ctx.s);
  }

  for (let guard = 0; guard < 500; guard++) {
    if (ctx.s.stage === "ready") return complete(ctx);
    if (ctx.s.pendingRequest) {
      const reason = requestStaleReason(ctx.s, ctx.s.pendingRequest);
      if (reason) {
        ctx.s.pendingRequest = null;
        save(ctx.file, ctx.s);
      } else {
        const result = readResult(ctx.dir, ctx.s.pendingRequest.requestId);
        if (!result) return delegate(ctx);
        const stale = staleReason(ctx.s, ctx.s.pendingRequest, result);
        if (stale) throw Error("Stale agent result: " + stale);
        const applied = await applyResult(ctx, result);
        ctx.s.pendingRequest = null;
        ctx.s.lastResultId = result.requestId;
        save(ctx.file, ctx.s);
        if (applied?.blocked) return blocked(ctx, ctx.s.error);
        continue;
      }
    }
    if (ctx.s.stage === "ui-decision" || ctx.s.stage === "decision") {
      if (Date.now() >= ctx.s.deadline) {
        await applyDecision(ctx, "no", "timeout");
        continue;
      }
      return decisionAction(ctx);
    }
    if (ctx.s.stage === "implement" || ctx.s.stage === "repair") {
      if (ctx.s.stage === "repair" && repairExhausted(ctx.s)) {
        releaseSlot(ctx.repo, ctx.id);
        ctx.s.slot = null;
        save(ctx.file, ctx.s);
        return blocked(
          ctx,
          "Repair limit reached. Resolve in the worktree and resume --recheck.",
          "ship-it orchestrate recheck " + ctx.id,
        );
      }
      return issueImplementation(ctx);
    }
    if (ctx.s.stage === "secu-check") {
      await invalidate(ctx);
      return issueRequest(ctx, {
        action: "secu-check", role: "secu-check", skill: "secu-check", cwd: ctx.work,
        prompt: securityPrompt(ctx.repo, ctx.cfg.agent, ctx.s.base, ctx.s.sha),
        resultSchema: securitySchema,
      });
    }
    if (ctx.s.stage === "checks") {
      try {
        await runHooks(ctx, "checks", ctx.work);
      } catch (e) {
        await markRepair(ctx, e.message);
        continue;
      }
      await invalidate(ctx);
      await mark(ctx, "validate");
      continue;
    }
    if (ctx.s.stage === "validate") {
      const sandbox = await createSandbox(ctx, "ship-it-validation-");
      try {
        await runHooks(ctx, "setup", sandbox);
        try {
          await runHooks(ctx, "acceptance", sandbox);
        } catch (e) {
          throw new RepairRequired(e.message);
        }
      } catch (e) {
        if (e instanceof RepairRequired) {
          await cleanupSandbox(ctx);
          await markRepair(ctx, e.message);
          continue;
        }
        throw e;
      }
      return issueValidation(ctx);
    }
    if (ctx.s.stage === "qa-plan") return issueQaPlan(ctx);
    if (ctx.s.stage === "qa-run") return issueQaRun(ctx);
    if (ctx.s.stage === "ui-test") return issueUiTest(ctx);
    if (ctx.s.stage === "review") return issueReview(ctx);
    if (ctx.s.stage === "publish") {
      await invalidate(ctx);
      const published = await publishCandidate({
        s: ctx.s,
        git: ctx.git,
        hub: ctx.hub,
        branch: ctx.s.branch || "ship-it/ticket-" + ctx.id,
        criteria: ctx.criteria,
        cfg: ctx.cfg,
        dir: ctx.dir,
        id: ctx.id,
        source: ctx.source,
        localPath: ctx.s.localPath,
        issue: ctx.issue,
      });
      await mark(ctx, "ci", published);
      continue;
    }
    if (ctx.s.stage === "ci") {
      const result = await pollCi(ctx, { wait: waitCi });
      if (result.status === "passed") return complete(ctx);
      if (result.status === "blocked") {
        releaseSlot(ctx.repo, ctx.id);
        ctx.s.slot = null;
        save(ctx.file, ctx.s);
        return blocked(ctx, result.qa.reason, "PR stays draft. Fix or rerun browser QA, then use orchestrate next.");
      }
      if (result.status === "failed") {
        await markRepair(
          ctx,
          "CI failure at " + ctx.s.pr + " " + JSON.stringify(result.checks),
        );
        continue;
      }
      return {
        ...base(ctx),
        type: "ci",
        status: "pending",
        pr: ctx.s.pr,
        checks: result.checks,
        retryAfterMs: 15000,
      };
    }
    throw Error("Unexpected checkpoint " + ctx.s.stage);
  }
  throw Error("Interactive orchestration made no progress");
}

async function runLocked(repo, id, fn) {
  id = String(id);
  return withTicketLock(repo, id, async () => {
    try {
      return await fn();
    } catch (e) {
      const file = statePath(repo, id);
      if (fs.existsSync(file)) {
        const s = read(file);
        save(file, { ...s, error: e.message });
        await writeReport(repo, id);
      }
      throw e;
    }
  });
}

export async function orchestrateStart(repo, id, options = {}) {
  id = String(id);
  const file = statePath(repo, id);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(runDir(repo, id), { recursive: true });
    save(file, {
      id,
      runId: id + "-" + randomUUID(),
      startedAt: new Date().toISOString(),
      stage: "start",
      source: options.source || "remote",
      localPath: options.localPath,
      ticketLabel: options.localPath || ("#" + id),
      repairs: 0,
      attempt: 0,
      hookProgress: {},
    });
  }
  return runLocked(repo, id, async () => {
    const ctx = await open(repo, id, options);
    return drive(ctx, options);
  });
}

export async function orchestrateNext(repo, id, options = {}) {
  return runLocked(repo, id, async () => {
    const ctx = await open(repo, id, options);
    return drive(ctx, options);
  });
}

export async function orchestrateTrack(repo, id, requestId, engine, threadId) {
  if (!validAgent(engine, threadId)) throw Error("Expected a Codex or Claude agent ID");
  return withTicketLock(repo, id, () => {
    const file = statePath(repo, id);
    const state = read(file);
    const request = state.pendingRequest;
    if (request?.requestId !== requestId) throw Error("No matching pending stage request");
    state.agentAttempts ??= [];
    const prior = state.agentAttempts.find((entry) => entry.engine === engine && entry.threadId === threadId);
    if (prior && prior.requestId !== requestId) throw Error("Agent already belongs to another request");
    if (!prior) {
      state.agentAttempts.push({ requestId, stage: request.stage, engine, threadId, startedAt: new Date().toISOString() });
      save(file, state);
    }
    return { type: "tracked", ticket: id, requestId, threadId };
  });
}

export async function orchestrateCi(repo, id, options = {}) {
  return runLocked(repo, id, async () => {
    const ctx = await open(repo, id, options);
    return drive(ctx, { ...options, waitCi: true });
  });
}

function parseSubmission(raw) {
  const text = raw
    .trim()
    .replace(/^\x60\x60\x60(?:json)?\s*/, "")
    .replace(/\s*\x60\x60\x60$/, "");
  return JSON.parse(text);
}

export async function orchestrateSubmit(repo, id, raw, options = {}) {
  return runLocked(repo, id, async () => {
    const ctx = await open(repo, id, options);
    const value = parseSubmission(raw);
    const result = isEnvelope(value)
      ? value
      : ctx.s.pendingRequest
        ? createResult(ctx.s.pendingRequest, value, {
            actions: value?.actions,
          })
        : null;
    if (!result) throw Error("No pending agent request for #" + ctx.id);
    if (!ctx.s.pendingRequest) {
      if (ctx.s.lastResultId === result.requestId)
        return { ...(await drive(ctx, options)), duplicate: true };
      throw Error("No pending agent result expected for #" + ctx.id);
    }
    const reason = staleReason(ctx.s, ctx.s.pendingRequest, result);
    if (reason) {
      if (ctx.s.lastResultId === result.requestId)
        return { ...(await drive(ctx, options)), duplicate: true };
      throw Error("Stale agent result: " + reason);
    }
    const applied = await applyResult(ctx, result, options);
    ctx.s.pendingRequest = null;
    ctx.s.lastResultId = result.requestId;
    save(ctx.file, ctx.s);
    writeResultOnce(ctx.dir, result);
    if (applied?.blocked) return blocked(ctx, ctx.s.error);
    return drive(ctx, options);
  });
}

export async function orchestrateDecide(repo, id, input, options = {}) {
  const receivedAt = Date.now();
  return runLocked(repo, id, async () => {
    const ctx = await open(repo, id, options);
    if (!["decision", "ui-decision"].includes(ctx.s.stage))
      throw Error("No pending decision for #" + ctx.id);
    const late = receivedAt >= ctx.s.deadline;
    if (input.source === "timeout" && !late)
      throw Error("The decision window is still open until " + new Date(ctx.s.deadline).toISOString());
    if (!late && !["yes", "no"].includes(input.value))
      throw Error("Expected yes or no for a pending decision");
    const value = late ? "no" : input.value;
    const source = late ? "timeout" : input.source || "user";
    await applyDecision(ctx, value, source);
    return drive(ctx, options);
  });
}

export async function orchestrateRelease(repo, id) {
  id = String(id);
  return runLocked(repo, id, async () => {
    const file = statePath(repo, id);
    if (!fs.existsSync(file)) throw Error("No interactive run for #" + id);
    const s = read(file);
    releaseSlot(repo, id);
    s.slot = null;
    save(file, s);
    return { ...base({ id, s }), type: "released" };
  });
}

export async function orchestrateRecheck(repo, id, options = {}) {
  return runLocked(repo, id, async () => {
    const ctx = await open(repo, id, options);
    if (!ctx.s.base || !ctx.s.work || ctx.s.stage === "ready")
      throw Error("No editable checkpoint");
    const sha = await ctx.head();
    if (sha === ctx.s.base || !(await ctx.clean()))
      throw Error("Commit the repaired behavior before rechecking");
    Object.assign(ctx.s, {
      sha,
      stage: "secu-check",
      security: null,
      specHash: null,
      repairs: 0,
      addressedSuggestions: [],
      decision: null,
      suggestionDecisionSource: null,
      uiTestRequested: ctx.s.uiDecision === "yes",
      uiValidation: null,
      error: null,
      pendingRequest: null,
      lastResultId: null,
      sandbox: null,
      hookProgress: {},
    });
    save(ctx.file, ctx.s);
    return drive(ctx, options);
  });
}

export function orchestratePreflight(repo, id, { source = "remote", localPath } = {}) {
  const cfg = config(repo);
  const file = statePath(repo, id);
  const state = fs.existsSync(file) ? read(file) : {};
  return {
    version: ACTION_VERSION,
    type: "preflight",
    ticket: String(id),
    source: state.source || source,
    ticketLabel: state.ticketLabel || localPath || ("#" + id),
    worktree: state.work || fs.realpathSync(os.tmpdir()),
    gitMetadata: path.dirname(repo.store),
    hooks: cfg.hooks,
    remoteRepository: ["Read the ticket from its selected source", "Push the ticket branch", "Create or update its pull request"],
    optional: (state.browserQaPolicy === undefined ? browserQaPolicy(cfg.browserQa) : state.browserQaPolicy)
      ? []
      : ["Start project services and run browser validation if requested"],
    qaRecipe: state.qaRecipeEnabled ?? qaRecipeEnabled(cfg.qaRecipe),
    requiredBrowserQa: state.browserQaPolicy === undefined
      ? browserQaPolicy(cfg.browserQa)
      : state.browserQaPolicy,
  };
}

export async function orchestrateStatus(repo, id) {
  id = String(id);
  const file = statePath(repo, id);
  if (!fs.existsSync(file)) throw Error("No interactive run for #" + id);
  const s = read(file);
  return {
    ...base({ id, s }),
    type: "status",
    slot: slotForTicket(repo, id),
    deadline: s.deadline || null,
    browserQa: s.browserQaEvidence || null,
    qaRecipe: s.qaRecipe ? recipePath(path.dirname(file)) : null,
    error: s.error || null,
  };
}

export async function planSpec(repo, ids, jobs = 3, { hub } = {}) {
  const selection = selectSpecs(ids);
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > 3)
    throw Error("Expected one to three ticket slots");
  hub ??= await github(repo.root);
  const groups = [];
  for (const parent of selection.specs) {
    const children = await hub.list("issues/" + parent + "/sub_issues");
    if (!children.length) throw Error("No child tickets on spec #" + parent);
    groups.push(
      (await leaves(children, hub.list))
        .filter((t) => t.state === "open")
        .map((t) => String(t.number)),
    );
  }
  const seen = new Set(),
    tickets = [];
  const length = Math.max(0, ...groups.map((g) => g.length));
  for (let i = 0; i < length; i++)
    for (const group of groups) {
      const id = group[i];
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const file = statePath(repo, id);
      const state = fs.existsSync(file) ? read(file) : {};
      const deps = await prerequisites(hub, id);
      const blockers = [];
      for (const dep of deps)
        blockers.push({
          ticket: String(dep),
          merged: await hub.merged(dep),
        });
      const slot = slotForTicket(repo, id, jobs);
      let status = "runnable";
      if (state.stage === "ready") status = "ready";
      else if (state.error) status = "blocked";
      else if (slot !== null) status = "running";
      else if (blockers.some((p) => !p.merged)) status = "waiting-merge";
      tickets.push({
        ticket: id,
        stage: state.stage || null,
        status,
        slot,
        prerequisites: blockers,
        error: state.error || null,
      });
    }
  const occupied = occupiedSlots(repo, jobs);
  return {
    version: ACTION_VERSION,
    ...selection,
    jobs,
    occupied,
    available: Math.max(0, jobs - occupied),
    complete: tickets.every((t) => t.status === "ready"),
    runnable: tickets
      .filter((t) => t.status === "runnable")
      .map((t) => t.ticket),
    tickets,
  };
}

export { parseSubmission };
