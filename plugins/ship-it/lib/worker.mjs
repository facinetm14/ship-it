import { approvedRecipe, assertQaReplay, assertRecipe, qaPlanningPrompt, qaRecipeEnabled, qaReplayPrompt, qaReplayResult, recipePath, writeRecipe } from "./qa-recipe.mjs";
import { assertProtectedQa, browserQaPolicy, browserQaResult, qaPollDelay } from "./browser-qa.mjs";
import { securityPrompt, securityResult } from "./security.mjs";
import { awaitDecisionDetailed } from "./decision.mjs";
import { ciResult, bucket, publishCandidate, diffSize } from "./delivery.mjs";
import fs from "node:fs";
import os from "node:os";
import { randomUUID, createHash } from "node:crypto";
import path from "node:path";
import { run, read, save, sleep, lock } from "./system.mjs";
import { github, hasChildren, prerequisites } from "./github.mjs";
import { agent, acceptance, validation, findings, report } from "./agents.mjs";
import { guidance as skillGuidance, provisionWorktree, implementationGuidance, reviewGuidance } from "./install.mjs";
import { recordUsage, usageFor } from "./usage.mjs";
import { writeReport } from "./report.mjs";
import { readLocalTicket } from "./ticket-source.mjs";
import {
  REPAIR_LIMIT,
  decisionDeadline,
  implementationContext,
  implementationPrompt,
  sliceCheckpoint,
  normalizeDecision,
  repairExhausted,
  reviewPolicy,
  reviewPrompt,
  uiTestPrompt,
  validationPrompt,
  repairFeedback,
  repairEvidenceReference,
} from "./policy.mjs";

class RepairRequired extends Error {}

export const runDir = (repo, id) => path.join(repo.store, "runs", id);
export async function worker(
  repo,
  id,
  { hub, invoke = agent, slot = 0, waitDecision = awaitDecisionDetailed, source = "remote", localPath, ticketLabel } = {},
) {
  const dir = runDir(repo, id),
    file = path.join(dir, "state.json");
  fs.mkdirSync(dir, { recursive: true });
  const prior = fs.existsSync(file) ? read(file) : {};
  const s = { id, stage: "start", repairs: 0, source, localPath, ticketLabel, runId: id + "-" + randomUUID(), startedAt: new Date().toISOString(), ...prior };
  const mark = async (stage, extra = {}) => {
    if (stage !== s.stage) console.error(`#${id} ${s.stage} → ${stage}`);
    Object.assign(s, { stage, error: null }, extra);
    if (stage === "ready") s.finishedAt ??= new Date().toISOString();
    save(file, s);
    await writeReport(repo, id);
  };
  if (s.stage === "ready") {
    await writeReport(repo, id);
    return;
  }
  const cfg = read(repo.config);
  if (s.browserQaPolicy === undefined) await mark(s.stage, { browserQaPolicy: browserQaPolicy(cfg.browserQa) });
  if (s.qaRecipeEnabled === undefined)
    await mark(s.stage, { qaRecipeEnabled: s.stage === "start" && qaRecipeEnabled(cfg.qaRecipe) });
  const work =
    s.work ||
    path.join(fs.realpathSync(os.tmpdir()), "ship-it-" + randomUUID());
  const env = {
    SHIP_IT_TICKET: id,
    SHIP_IT_PORT: String(46000 + slot),
    SHIP_IT_DATA: path.join(dir, "data"),
  };
  const git = (...args) => run(work, "git", args);
  const head = () => git("rev-parse", "HEAD");
  const log = path.join(dir, "checks.log");
  const call = async (role, prompt, cwd = work) => {
    const startedAt = new Date().toISOString();
    const entry = recordUsage(s, s.stage, { engine: cfg.agent, startedAt, outcome: "unsubmitted" }, randomUUID());
    save(file, s);
    let usage, telemetry, result;
    let outcome = "failed";
    try {
      result = await invoke({
        engine: cfg.agent, cwd, dir, env, role, prompt,
        onUsage: (value, details) => { usage = value; telemetry = details; },
      });
      outcome = "submitted";
      return result;
    } finally {
      const observed = usageFor(usage, cfg.agent, prompt, result);
      if (telemetry?.tokens !== undefined) observed.estimate = undefined;
      const completedAt = new Date().toISOString();
      Object.assign(entry, observed, telemetry, {
        outcome, completedAt,
        durationMs: Date.parse(completedAt) - Date.parse(startedAt),
        source: telemetry?.source ?? (observed.tokens !== undefined ? "host-result" : undefined),
      });
      save(file, s);
    }
  };
  const hooks = async (name, cwd = work) => {
    for (const cmd of cfg.hooks[name]) {
      fs.appendFileSync(
        log,
        "\n" + (s.sha || s.base) + " " + name + " $ " + cmd + "\n",
      );
      try {
        await run(cwd, cmd, [], { shell: true, env, log });
        fs.appendFileSync(log, "\nexit 0\n");
      } catch (e) {
        fs.appendFileSync(log, "\n" + e.message + "\n");
        throw e;
      }
    }
  };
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
  try {
    hub ??= await github(repo.root);
    if (!Array.isArray(cfg.hooks?.checks) || !cfg.hooks.checks.length)
      throw Error("Configure project checks in .ship-it.json");
    const branch = "ship-it/ticket-" + id;
    const issue = s.source === "local"
      ? readLocalTicket(repo.root, s.localPath)
      : await hub.issue(id);
    if (s.source === "remote" && hasChildren(issue))
      throw Error("Run the child tickets with ship-it run-spec " + id);
    const criteria = acceptance(issue.body);
    const deps = s.source === "remote" ? await prerequisites(hub, id, issue) : [];
    for (const dep of deps) {
      if (!(await hub.merged(dep))) throw Error("Waiting for merge of #" + dep);
    }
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
      await mark("qa-plan", { specHash, title: issue.title });
    if (s.specHash && s.specHash !== specHash)
      throw Error(
        "Ticket or approved spec changed. Confirm the new scope and resume --recheck.",
      );
    if (!s.specHash) await mark(s.stage, { specHash, title: issue.title });
    if (!s.base) {
      if (issue.state !== "OPEN") throw Error("Ticket is closed");
      await run(repo.root, "git", ["fetch", "origin", hub.branch]);
      await mark("start", {
        base: await run(repo.root, "git", ["rev-parse", "FETCH_HEAD"]),
        work,
        branch,
      });
    }
    if (!fs.existsSync(path.join(work, ".git"))) {
      await run(repo.root, "git", [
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
    await provisionWorktree(repo, work);
    fs.mkdirSync(env.SHIP_IT_DATA, { recursive: true });
    if (s.stage === "start") {
      if (s.qaRecipeEnabled && !s.qaRecipe) console.error(`#${id} No QA recipe yet. Ship It will prepare one before coding.`);
      await hooks("setup");
      await mark(s.qaRecipeEnabled ? "qa-plan" : "implement");
    }
    const qaSandbox = async (sha, callback) => {
      const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "ship-it-qa-"));
      await git("worktree", "add", "--detach", sandbox, sha);
      try {
        await provisionWorktree(repo, sandbox);
        const result = await callback(sandbox);
        if ((await run(sandbox, "git", ["rev-parse", "HEAD"])) !== sha ||
            (await run(sandbox, "git", ["status", "--porcelain", "--untracked-files=no"])))
          throw Error("QA agent changed the isolated checkout");
        return result;
      } finally {
        await git("worktree", "remove", "--force", sandbox);
      }
    };
    const invalidate = async () => {
      if (s.sha && ((await head()) !== s.sha || !(await clean())))
        throw Error(
          "Candidate changed since verification. Restore the checkpoint or run resume --recheck.",
        );
    };
    for (;;) {
      if (s.stage === "qa-plan") {
        const raw = await qaSandbox(s.base, (sandbox) =>
          call("qa-plan", qaPlanningPrompt({
            brief, criteria,
            guidance: skillGuidance(repo, cfg.agent, "qa"),
            grill: skillGuidance(repo, cfg.agent, "grill-with-docs"),
            browserAvailable: Boolean(s.browserQaPolicy),
          }), sandbox));
        const recipe = approvedRecipe(raw, criteria, s);
        if (recipe.question) throw Error("QA plan blocked: " + recipe.question);
        writeRecipe(dir, recipe);
        await mark("implement", { qaRecipe: recipe });
      }
      if (s.stage === "implement" || s.stage === "repair") {
        assertRecipe(dir, s);
        if (s.stage === "repair" && repairExhausted(s))
          throw Error(
            "Repair limit reached. Resolve in the worktree and resume --recheck.",
          );
        const guidance = implementationGuidance(repo, cfg.agent);
        const previousHead = await head();
        const raw = await call(
          "implement",
          implementationPrompt({
            guidance,
            brief: brief + (s.qaRecipeEnabled
              ? "\nRead the fixed QA recipe at " + recipePath(dir) + " for TDD examples; never adjust its acceptance assertions."
              : ""),
            contextFile: implementationContext(dir, s),
          }),
        );
        const slice = report(raw);
        if (
          !["more", "complete", "blocked"].includes(slice.status) ||
          !slice.summary?.trim()
        )
          throw Error("Invalid implementation checkpoint");
        if (slice.status === "blocked")
          throw Error("Implementation blocked: " + slice.summary);
        if (!(await clean())) {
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
          await git("--literal-pathspecs", "add", "--", ...slice.files);
          await git("commit", "-m", slice.commit);
          if (!(await clean()))
            throw Error("Unclaimed files remain in the ticket worktree");
        }
        const sha = await head();
        if (sha !== previousHead) {
          s.lastSlice = sliceCheckpoint(slice, sha, await git("log", "-1", "--format=%s", sha));
          console.error(`#${id} committed ${sha.slice(0, 7)} · ${s.lastSlice.subject}`);
        }
        const result = [s.implementation, slice.summary]
          .filter(Boolean)
          .join("\n");
        if (slice.status === "more") {
          if (sha === previousHead)
            throw Error(
              "Implementer reported more work without a green commit",
            );
          await mark(s.stage, { implementation: result });
          continue;
        }
        if (
          sha === s.base ||
          !(await git("diff", "--name-only", s.base + "...HEAD"))
        )
          throw Error("Ticket produced no changes");
        const size = diffSize(
          await git(
            "diff",
            "--numstat",
            "-z",
            "--no-renames",
            s.base + "...HEAD",
          ),
          cfg.generated || [],
        );
        if (size.handwritten > 400 && !slice.sizeReason?.trim())
          throw Error(
            "PR exceeds 400 handwritten lines. Split the ticket or explain the indivisible change.",
          );
        await mark("secu-check", {
          security: null,
          sha,
          sizeReason: slice.sizeReason || "",
          implementation: result,
          review: null,
          validation: null,
          uiDecision: s.uiDecision || null,
          uiDecisionSource: s.uiDecisionSource || null,
          uiTestRequested: s.uiDecision === "yes",
          uiValidation: null,
          decision: null,
          suggestionDecisionSource: null,
        });
      }
      await invalidate();
      if (
        s.stage === "secu-check" ||
        s.stage === "checks" ||
        s.stage === "validate" ||
        s.stage === "review"
      ) {
        try {
          if (s.stage === "secu-check") {
            const raw = await call("secu-check", securityPrompt(repo, cfg.agent, s.base, s.sha));
            await invalidate();
            s.security = securityResult(raw, s.sha);
            save(path.join(dir, "security-" + s.sha + ".json"), s.security);
            const { blocking } = reviewPolicy(s.security.findings);
            if (blocking.length) throw new RepairRequired(JSON.stringify(blocking));
            await mark("checks");
          }
          if (s.stage === "checks") {
            try {
              await hooks("checks");
            } catch (e) {
              throw new RepairRequired(e.message);
            }
            await invalidate();
            await mark("validate");
          }
          if (s.stage === "validate") {
            const sandbox = fs.mkdtempSync(
              path.join(os.tmpdir(), "ship-it-validation-"),
            );
            await git("worktree", "add", "--detach", sandbox, s.sha);
            try {
              await provisionWorktree(repo, sandbox);
              await hooks("setup", sandbox);
              try {
                await hooks("acceptance", sandbox);
              } catch (e) {
                throw new RepairRequired(e.message);
              }
              const rows = validation(
                await call(
                  "validate",
                  validationPrompt({ brief, criteria }),
                  sandbox,
                ),
                criteria,
              );
              save(path.join(dir, "validation-" + s.sha + ".json"), rows);
              if (
                (await run(sandbox, "git", [
                  "status",
                  "--porcelain",
                  "--untracked-files=no",
                ])) ||
                (await run(sandbox, "git", ["rev-parse", "HEAD"])) !== s.sha
              )
                throw Error("Validator changed candidate");
              const failures = rows.filter((r) => r.status === "fail");
              if (failures.length)
                throw new RepairRequired(JSON.stringify(failures));
              if (s.qaRecipeEnabled) {
                await mark("qa-run", { validation: rows });
                continue;
              }
              const uiChanged = !s.browserQaPolicy && await frontendChanged();
              const needsUiDecision = uiChanged && !s.uiDecision;
              if (needsUiDecision) {
                await mark("ui-decision", {
                  validation: rows,
                  uiDecision: null,
                  deadline: decisionDeadline(),
                });
              } else if (uiChanged && s.uiDecision === "yes" && !s.uiValidation) {
                await mark("ui-test", { validation: rows });
              } else {
                await mark("review", { validation: rows });
              }
            } finally {
              await git("worktree", "remove", "--force", sandbox);
            }
          }
          if (s.stage === "ui-decision") {
            const decision = normalizeDecision(
              await waitDecision(dir, s.deadline),
            );
            await mark(decision.value === "yes" ? "ui-test" : "review", {
              lastDecision: { kind: "ui", ...decision },
              uiDecision: decision.value,
              uiDecisionSource: decision.source,
              uiTestRequested: decision.value === "yes",
            });
            if (decision.value === "yes") continue;
          }
          const rows = findings(
            await call(
              "review",
              reviewPrompt({
                guidance: reviewGuidance(repo, cfg.agent),
                brief,
                base: s.base,
                sha: s.sha,
              }),
            ),
          );
          await invalidate();
          save(path.join(dir, "review-" + s.sha + ".json"), rows);
          const policy = reviewPolicy(rows, s.addressedSuggestions);
          if (policy.repair) throw new RepairRequired(JSON.stringify(rows));
          await mark(policy.optional.length ? "decision" : "publish", {
            optional: policy.optional,
            review: rows,
            deadline: decisionDeadline(),
          });
        } catch (e) {
          if (!(e instanceof RepairRequired)) throw e;
          const evidence = repairEvidenceReference(dir, s.stage, s.sha, log);
          await mark("repair", { feedback: repairFeedback(e.message, evidence), repairs: s.repairs + 1 });
          continue;
        }
      }
      if (s.stage === "qa-run") {
        const prompt = qaReplayPrompt(dir, s, skillGuidance(repo, cfg.agent, "qa"));
        const raw = await qaSandbox(s.sha, async (sandbox) => {
          await hooks("setup", sandbox);
          return call("qa-run", prompt, sandbox);
        });
        assertRecipe(dir, s);
        const rows = qaReplayResult(raw, s);
        const qaResults = { sha: s.sha, rows };
        if (rows.some((r) => r.status === "fail")) {
          await mark("repair", {
            qaResults, repairs: s.repairs + 1,
            feedback: repairFeedback("QA recipe failed: " + JSON.stringify(rows), log),
          });
          continue;
        }
        await mark("qa-run", { qaResults });
        if (rows.some((r) => r.status === "unverified"))
          throw Error("QA recipe unverified: " + rows.filter((r) => r.status === "unverified")
            .map((r) => "S" + r.criterion + ": " + r.observed).join("; "));
        await mark("review");
        continue;
      }
      if (s.stage === "ui-test") {
        const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "ship-it-ui-"));
        await git("worktree", "add", "--detach", sandbox, s.sha);
        try {
          await provisionWorktree(repo, sandbox);
          const result = validation(
            await call(
              "ui-test",
              skillGuidance(repo, cfg.agent, "frontend-design") + "\n" + uiTestPrompt({ brief, criteria }),
              sandbox,
            ),
            criteria,
          );
          save(path.join(dir, "ui-validation-" + s.sha + ".json"), result);
          if (result.some((r) => r.status !== "pass"))
            throw new RepairRequired(
              repairFeedback("Requested UI test did not pass: " + JSON.stringify(result),
                repairEvidenceReference(dir, "ui-test", s.sha, log)),
            );
          await mark("review", { uiValidation: result });
        } finally {
          await git("worktree", "remove", "--force", sandbox);
        }
      }
      if (s.stage === "decision") {
        const decision = normalizeDecision(
          await waitDecision(dir, s.deadline),
        );
        const yes = decision.value === "yes";
        await mark(yes ? "repair" : "publish", {
          addressedSuggestions: [
            ...(s.addressedSuggestions || []),
            ...s.optional.map((r) => JSON.stringify(r)),
          ],
          lastDecision: { kind: "optional", ...decision },
          decision: yes ? "yes" : "no",
          suggestionDecisionSource: decision.source,
          feedback: JSON.stringify(s.optional),
        });
        if (yes) continue;
      }
      if (s.stage === "publish") {
        await invalidate();
        await mark(
          "ci",
          await publishCandidate({
            s,
            git,
            hub,
            branch,
            criteria,
            cfg,
            dir,
            id,
            source: s.source,
            localPath: s.localPath,
            issue,
          }),
        );
      }
      if (s.stage === "ci") {
        const detail = JSON.parse(
          await hub.gh("pr", "view", s.pr, "--json", "headRefOid,isDraft"),
        );
        if (detail.headRefOid !== s.sha) throw Error("Remote PR head changed");
        await assertProtectedQa(git, s);
        const qa = await browserQaResult(hub, s);
        if (qa) {
          await mark("ci", { browserQaEvidence: qa });
          if (qa.status === "pending") {
            await sleep(qaPollDelay(s));
            continue;
          }
          if (qa.status === "blocked") throw Error("Browser QA blocked: " + qa.reason);
          if (qa.status === "failed") {
            await mark("repair", {
              repairs: s.repairs + 1,
              feedback: repairFeedback(qa.reason + " at " + (qa.url || s.pr), log),
            });
            continue;
          }
        }
        const names = cfg.ciChecks;
        if (names.length) {
          const rollup = JSON.parse(
            await hub.gh("pr", "view", s.pr, "--json", "statusCheckRollup"),
          ).statusCheckRollup;
          const checks = rollup.map((c) => ({
            name: c.name || c.context,
            bucket: bucket(c.conclusion || c.state || c.status),
          }));
          const status = ciResult(checks, names);
          if (status === "pending") {
            await sleep(15000);
            continue;
          }
          if (status === "failed") {
            await mark("repair", {
              repairs: s.repairs + 1,
              feedback: repairFeedback("CI failure at " + s.pr + " " + JSON.stringify(checks), log),
            });
            continue;
          }
        }
        await invalidate();
        assertQaReplay(dir, s);
        const current = qa
          ? JSON.parse(await hub.gh("pr", "view", s.pr, "--json", "headRefOid,isDraft"))
          : detail;
        if (current.headRefOid !== s.sha) throw Error("Remote PR head changed");
        if (current.isDraft) await hub.gh("pr", "ready", s.pr);
        await mark("ready");
        return;
      }
      if (!["ci", "publish"].includes(s.stage))
        throw Error("Unexpected checkpoint " + s.stage);
    }
  } catch (e) {
    save(file, { ...s, error: e.message });
    await writeReport(repo, id);
    throw e;
  }
}
export async function claim(repo, id, jobs = 3) {
  const ticket = await lock(repo.store + "\0ticket:" + id);
  if (!ticket) return null;
  for (let slot = 0; slot < jobs; slot++) {
    const release = await lock(repo.store + "\0slot:" + slot);
    if (release)
      return {
        slot,
        release() {
          release();
          ticket();
        },
      };
  }
  ticket();
  return null;
}
