import { awaitDecisionDetailed } from "./decision.mjs";
import { ciResult, bucket, publishCandidate, diffSize } from "./delivery.mjs";
import fs from "node:fs";
import os from "node:os";
import { randomUUID, createHash } from "node:crypto";
import path from "node:path";
import { run, read, save, sleep, lock } from "./system.mjs";
import { github, hasChildren, prerequisites } from "./github.mjs";
import { agent, acceptance, validation, findings, report } from "./agents.mjs";
import { skills } from "./install.mjs";
import { writeReport } from "./report.mjs";

class RepairRequired extends Error {}

export const runDir = (repo, id) => path.join(repo.store, "runs", id);
export async function worker(
  repo,
  id,
  { hub, invoke = agent, slot = 0, waitDecision = awaitDecisionDetailed } = {},
) {
  const dir = runDir(repo, id),
    file = path.join(dir, "state.json");
  fs.mkdirSync(dir, { recursive: true });
  const prior = fs.existsSync(file) ? read(file) : {};
  const s = { id, stage: "start", repairs: 0, ...prior };
  const mark = async (stage, extra = {}) => {
    Object.assign(s, { stage, error: null }, extra);
    save(file, s);
    await writeReport(repo);
  };
  if (s.stage === "ready") return;
  const cfg = read(repo.config);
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
  const call = (role, prompt, cwd = work) =>
    invoke({ engine: cfg.agent, cwd, dir, env, role, prompt });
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
    const issue = await hub.issue(id);
    if (hasChildren(issue))
      throw Error("Run the child tickets with ship-it run-spec " + id);
    const criteria = acceptance(issue.body);
    for (const dep of await prerequisites(hub, id, issue)) {
      if (!(await hub.merged(dep))) throw Error("Waiting for merge of #" + dep);
    }
    const context = JSON.stringify({
      title: issue.title,
      body: issue.body,
      comments: issue.comments,
    });
    const specRef = issue.body.match(/^Parent #(\d+)$/m);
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
    fs.mkdirSync(env.SHIP_IT_DATA, { recursive: true });
    if (s.stage === "start") {
      await hooks("setup");
      await mark("implement");
    }
    const invalidate = async () => {
      if (s.sha && ((await head()) !== s.sha || !(await clean())))
        throw Error(
          "Candidate changed since verification. Restore the checkpoint or run resume --recheck.",
        );
    };
    for (;;) {
      if (s.stage === "implement" || s.stage === "repair") {
        if (s.stage === "repair" && s.repairs > 3)
          throw Error(
            "Repair limit reached. Resolve in the worktree and resume --recheck.",
          );
        const guidance = fs.readFileSync(
          path.join(skills, "implement/SKILL.md"),
          "utf8",
        );
        const previousHead = await head();
        const raw = await call(
          "implement",
          guidance +
            '\nImplement ONE independently green slice in this worktree using full-auto TDD. Inspect existing commits and pending edits first. The runner can commit your edits. Return ONLY JSON: {status:"more"|"complete"|"blocked",summary:"behavior, red/green evidence, or reason blocked",commit:"short commit subject",files:["paths to commit"],sizeReason:"why an oversized PR cannot be split, if applicable"}. Use more when another behavior remains, blocked for a material scope change or missing prerequisite. Target 400 handwritten changed lines for the whole PR. Identify a split before expanding scope; explain indivisible overages. Leave publication to the runner.\n' +
            brief +
            "\nPrior green checkpoint: " +
            (s.implementation ? "Read green checkpoints in " + file : "none") +
            "\nRequested repairs: " +
            (s.feedback ? "Read feedback in " + file : "none"),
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
        const result = [s.implementation, slice.summary]
          .filter(Boolean)
          .join("\n");
        if (slice.status === "more") {
          if ((await head()) === previousHead)
            throw Error(
              "Implementer reported more work without a green commit",
            );
          await mark(s.stage, { implementation: result });
          continue;
        }
        const sha = await head();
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
        await mark("checks", {
          sha,
          sizeReason: slice.sizeReason || "",
          implementation: result,
          review: null,
          validation: null,
          uiDecision: null,
          uiDecisionSource: null,
          uiTestRequested: false,
          uiValidation: null,
          decision: null,
          suggestionDecisionSource: null,
        });
      }
      await invalidate();
      if (
        s.stage === "checks" ||
        s.stage === "validate" ||
        s.stage === "review"
      ) {
        try {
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
              await hooks("setup", sandbox);
              try {
                await hooks("acceptance", sandbox);
              } catch (e) {
                throw new RepairRequired(e.message);
              }
              const rows = validation(
                await call(
                  "validate",
                  "Independently exercise each criterion on this checkout. Use the normal browser/API/CLI entry point. Return only a JSON array in order with criterion (1-based), status (pass/fail/unverified), command (copy the actual executed command or exact MCP tool name) and observed result. A code reading alone is unverified. Leave tracked files intact.\n" +
                    brief +
                    "\nCriteria: " +
                    JSON.stringify(criteria),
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
              const uiChanged = await frontendChanged();
              const needsUiDecision = uiChanged && !s.uiDecision;
              if (needsUiDecision) {
                await mark("ui-decision", {
                  validation: rows,
                  uiDecision: null,
                  deadline: Date.now() + 120000,
                });
              } else {
                await mark("review", { validation: rows });
              }
            } finally {
              await git("worktree", "remove", "--force", sandbox);
            }
          }
          if (s.stage === "ui-decision") {
            const answer = await waitDecision(dir, s.deadline);
            const decision =
              typeof answer === "string"
                ? { value: answer, source: "user" }
                : answer;
            await mark(decision.value === "yes" ? "ui-test" : "review", {
              uiDecision: decision.value,
              uiDecisionSource: decision.source,
              uiTestRequested: decision.value === "yes",
            });
            if (decision.value === "yes") continue;
          }
          const rows = findings(
            await call(
              "review",
              fs.readFileSync(path.join(skills, "review/SKILL.md"), "utf8") +
                "\nIndependently review git diff " +
                s.base +
                "..." +
                s.sha +
                " for correctness, regression, repo standards and spec gaps. Cite affected code, reproducible evidence and impact. Return only JSON array of {severity:critical/high/medium/low,evidence,impact}. Empty array if clean.\n" +
                brief,
            ),
          );
          await invalidate();
          save(path.join(dir, "review-" + s.sha + ".json"), rows);
          if (rows.some((r) => ["critical", "high"].includes(r.severity)))
            throw new RepairRequired(JSON.stringify(rows));
          const optional = rows.filter(
            (r) => !s.addressedSuggestions?.includes(JSON.stringify(r)),
          );
          await mark(optional.length ? "decision" : "publish", {
            optional,
            review: rows,
            deadline: Date.now() + 120000,
          });
        } catch (e) {
          if (!(e instanceof RepairRequired)) throw e;
          await mark("repair", { feedback: e.message, repairs: s.repairs + 1 });
          continue;
        }
      }
      if (s.stage === "ui-test") {
        const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "ship-it-ui-"));
        await git("worktree", "add", "--detach", sandbox, s.sha);
        try {
          const result = validation(
            await call(
              "ui-test",
              "The maintainer requested UI behavior testing. Exercise the visible UI in a real browser. Verify the changed user flow, rendered output, keyboard interaction when relevant, and whether a network request happens. Return the acceptance JSON shape with the actual browser commands and observed results.\n" +
                brief +
                "\nCriteria: " +
                JSON.stringify(criteria),
              sandbox,
            ),
            criteria,
          );
          save(path.join(dir, "ui-validation-" + s.sha + ".json"), result);
          if (result.some((r) => r.status !== "pass"))
            throw new RepairRequired(
              "Requested UI test did not pass: " + JSON.stringify(result),
            );
          await mark("review", { uiValidation: result });
        } finally {
          await git("worktree", "remove", "--force", sandbox);
        }
      }
      if (s.stage === "decision") {
        const answer = await waitDecision(dir, s.deadline);
        const decision =
          typeof answer === "string"
            ? { value: answer, source: "user" }
            : answer;
        const yes = decision.value === "yes";
        await mark(yes ? "repair" : "publish", {
          addressedSuggestions: [
            ...(s.addressedSuggestions || []),
            ...s.optional.map((r) => JSON.stringify(r)),
          ],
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
            issue,
          }),
        );
      }
      if (s.stage === "ci") {
        const detail = JSON.parse(
          await hub.gh("pr", "view", s.pr, "--json", "headRefOid,isDraft"),
        );
        if (detail.headRefOid !== s.sha) throw Error("Remote PR head changed");
        const names = [];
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
              feedback: "CI failure at " + s.pr + " " + JSON.stringify(checks),
            });
            continue;
          }
        }
        await invalidate();
        if (detail.isDraft) await hub.gh("pr", "ready", s.pr);
        await mark("ready");
        return;
      }
      if (!["ci", "publish"].includes(s.stage))
        throw Error("Unexpected checkpoint " + s.stage);
    }
  } catch (e) {
    save(file, { ...s, error: e.message });
    await writeReport(repo);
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
