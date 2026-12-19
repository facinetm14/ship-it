import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { repo as getRepo, run, read, save } from "../plugins/ship-it/lib/system.mjs";
import { validateGraph } from "../plugins/ship-it/lib/github.mjs";
import { install, implementationGuidance } from "../plugins/ship-it/lib/install.mjs";
import { worker, claim, runDir } from "../plugins/ship-it/lib/worker.mjs";
import { ciResult, diffSize } from "../plugins/ship-it/lib/delivery.mjs";
import { validation, acceptance, findings } from "../plugins/ship-it/lib/agents.mjs";

const graph = {
  criteria: ["C1"],
  tickets: [
    {
      key: "a",
      title: "A",
      behavior: "demo",
      criteria: ["returns 1"],
      blocksOn: [],
      covers: ["C1"],
    },
  ],
};
test("ticket validation enforces coverage, blockers and cycles before publication", () => {
  assert.equal(validateGraph(graph).length, 1);
  for (const blocksOn of [["a"], ["unknown"], ["a", "b", "c", "d"]])
    assert.throws(() =>
      validateGraph({ ...graph, tickets: [{ ...graph.tickets[0], blocksOn }] }),
    );
  assert.throws(() => validateGraph({ ...graph, criteria: ["C1", "C2"] }));
});
test("gates reject missing evidence and wait for every named check", () => {
  assert.throws(() => validation("[]", ["x"]));
  assert.throws(() => findings('[{"severity":"high"}]'));
  assert.deepEqual(
    acceptance("## Acceptance criteria\n- [ ] Works\n\n## History\n- old"),
    ["Works"],
  );
  assert.equal(
    ciResult([{ name: "lint", bucket: "pass" }], ["lint", "test"]),
    "pending",
  );
  assert.equal(
    ciResult([{ name: "lint", bucket: "fail" }], ["lint"]),
    "failed",
  );
  assert.deepEqual(diffSize("1\t2\tx\0" + "50\t1\tdist/x\0", ["dist"]), {
    handwritten: 3,
    generated: 51,
    binary: 0,
  });
});
test("three repository slots, one owner per ticket, immediate release", async (t) => {
  const store = fs.mkdtempSync(path.join(os.tmpdir(), "leases-"));
  t.after(() => fs.rmSync(store, { recursive: true, force: true }));
  const leases = [];
  try {
    for (const id of ["1", "2", "3"]) leases.push(await claim({ store }, id));
    assert.deepEqual(
      leases.map((l) => l.slot),
      [0, 1, 2],
    );
    assert.equal(await claim({ store }, "1"), null);
    assert.equal(await claim({ store }, "4"), null);
    leases.shift().release();
    leases.push(await claim({ store }, "4"));
    assert.equal(leases.at(-1).slot, 0);
  } finally {
    leases.forEach((l) => l.release());
  }
});
test("real worktree to PR: repair, independent checkout, interrupted publication, resume", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ship it fixture "));
  t.after(() => fs.rmSync(tmp, { force: true, recursive: true }));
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
  const custom = path.join(root, ".agents", "skills", "code-review");
  fs.mkdirSync(custom, { recursive: true });
  fs.writeFileSync(path.join(custom, "SKILL.md"), "project reviewer");
  install(r);
  assert.deepEqual(fs.readdirSync(custom), ["SKILL.md"]);
  const skill = path.join(root, ".agents", "skills", "tdd", "SKILL.md");
  const relay = fs.readFileSync(skill, "utf8").match(/\[the project skill\]\(([^)]+)\)/)[1];
  const canonical = path.resolve(path.dirname(skill), relay);
  assert.ok(fs.existsSync(path.join(path.dirname(canonical), "references", "choosing-behavior-tests.md")));
  for (const name of ["writing-for-agents", "release-it", "frontend-design", "software-architect", "securize-it"])
    assert.ok(fs.existsSync(path.join(root, ".agents", "skills", name, "SKILL.md")));
  fs.writeFileSync(canonical, "catalog adaptation");
  fs.writeFileSync(skill, "project adaptation");
  install(r);
  assert.equal(await git("check-ignore", ".ship-it/cli.mjs"), ".ship-it/cli.mjs");
  assert.equal(fs.readFileSync(path.join(root, ".gitignore"), "utf8"), "/.ship-it/\n");
  assert.equal(fs.readFileSync(canonical, "utf8"), "catalog adaptation");
  assert.equal(fs.readFileSync(skill, "utf8"), "project adaptation");
  save(r.config, {
    agent: "codex",
    hooks: { setup: [], checks: ["git diff --check"], acceptance: [] },
    generated: [],
    ciChecks: ["test"],
  });
  await git("add", ".");
  await git("commit", "-m", "base");
  await git("remote", "add", "origin", remote);
  await git("push", "origin", "main");
  const stages = [],
    prs = [];
  let crashed = false,
    ready = 0,
    sha;
  const hub = {
    branch: "main",
    list: async () => [],
    issue: async () => ({
      title: "Deliver output",
      body: "## Acceptance criteria\n- Output says ok",
      state: "OPEN",
    }),
    gh: async (...a) => {
      if (a[1] === "list") return JSON.stringify(prs);
      if (a[1] === "create") {
        prs.push({ number: 7, url: "mock/7" });
        return "";
      }
      if (a[1] === "view" && a.includes("--jq")) {
        if (!crashed) {
          crashed = true;
          throw Error("interrupted");
        }
        return "mock/7";
      }
      if (a[1] === "view")
        return JSON.stringify(
          a.includes("statusCheckRollup")
            ? { statusCheckRollup: [{ name: "test", conclusion: "SUCCESS" }] }
            : { headRefOid: sha, isDraft: true },
        );
      if (a[1] === "ready") {
        ready++;
        return "";
      }
      assert.equal(a[1], "edit");
    },
  };
  let work;
  async function invoke({ role, cwd, prompt }) {
    stages.push(role);
    if (role === "implement") {
      work = cwd;
      assert.equal(fs.readFileSync(path.join(cwd, ".ship-it/skills/tdd/SKILL.md"), "utf8"), "catalog adaptation");
      const n = stages.filter((s) => s === "implement").length;
      fs.mkdirSync(path.join(cwd, "apps", "front"), { recursive: true });
      fs.writeFileSync(
        path.join(cwd, "apps", "front", "output"),
        n === 1 ? "wrong" : "ok" + (n > 2 ? "\n" : ""),
      );
      await run(cwd, "git", ["add", "apps/front/output"]);
      await run(cwd, "git", ["commit", "-m", "slice " + n]);
      sha = await run(cwd, "git", ["rev-parse", "HEAD"]);
      return JSON.stringify({
        status: "complete",
        summary: "Green behavior",
        commit: "slice",
      });
    }
    if (role === "secu-check") return JSON.stringify({ checks: ["output writer"], findings: [] });
    if (role === "validate") {
      assert.notEqual(cwd, work);
      const observed = fs
        .readFileSync(path.join(cwd, "apps/front/output"), "utf8")
        .trim();
      return JSON.stringify([
        {
          criterion: 1,
          status: observed === "ok" ? "pass" : "fail",
          observed,
          command: "read output",
        },
      ]);
    }
    assert.match(prompt, /project reviewer/);
    return stages.filter((s) => s === "review").length === 1
      ? '[{"severity":"high","impact":"invalid record","evidence":"missing final newline"}]'
      : "[]";
  }
  let uiPrompted = 0;
  const opts = {
    hub,
    invoke,
    waitDecision: async () => {
      uiPrompted++;
      return "no";
    },
  };
  await assert.rejects(worker(r, "42", opts), /interrupted/);
  const f = path.join(runDir(r, "42"), "state.json");
  assert.equal(read(f).stage, "publish");
  assert.equal(uiPrompted, 1);
  assert.ok(stages.indexOf("review") > stages.indexOf("validate"));
  assert.equal(stages.filter((s) => s === "ui-test").length, 0);
  assert.equal(ready, 0);
  assert.equal(prs.length, 1);
  t.after(() => fs.rmSync(work, { force: true, recursive: true }));
  await worker(r, "42", opts);
  await worker(r, "42", opts);
  assert.equal(read(f).stage, "ready");
  assert.equal(ready, 1);
  assert.equal(prs.length, 1);
  assert.equal(read(f).repairs, 2);
  assert.equal(stages.filter((s) => s === "implement").length, 3);
  assert.equal(
    await run(remote, "git", ["rev-parse", "refs/heads/ship-it/ticket-42"]),
    sha,
  );
});

import { answer, awaitDecision } from "../plugins/ship-it/lib/decision.mjs";
import { publish } from "../plugins/ship-it/lib/github.mjs";
import { schedule } from "../plugins/ship-it/lib/schedule.mjs";
test("optional decision survives restart and expiration is a no", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "decision-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const state = { stage: "decision", deadline: Date.now() + 120000 };
  answer(dir, state, "yes");
  assert.equal(await awaitDecision(dir, state.deadline), "yes");
  assert.throws(() => answer(dir, state, "no"), /EEXIST/);
  assert.equal(await awaitDecision(dir, Date.now() - 1), "no");
  assert.throws(() => answer(dir, { ...state, deadline: 0 }, "yes"), /pending/);
});
test("publish resumes interrupted links without duplicating issues or replacing parent prose", async () => {
  const issues = [],
    children = [],
    edges = [];
  let body = "Approved",
    interrupted = false;
  const g = structuredClone(graph);
  g.tickets.push({ ...g.tickets[0], key: "b", blocksOn: ["a"] });
  const hub = {
    issue: async () => ({ body }),
    list: async (endpoint) =>
      endpoint.startsWith("issues?")
        ? issues
        : endpoint.endsWith("/sub_issues")
          ? children
          : edges,
    api: async (endpoint, ...args) => {
      const arg = args.at(-1);
      if (endpoint === "issues") {
        const id = issues.length + 1,
          i = { id, number: id, body: arg.slice(5) };
        issues.push(i);
        return JSON.stringify(i);
      }
      if (endpoint.endsWith("sub_issues"))
        children.push(issues.find((i) => String(i.id) === arg.split("=")[1]));
      else if (endpoint.endsWith("blocked_by")) {
        if (!interrupted) {
          interrupted = true;
          throw Error("offline");
        }
        edges.push(issues[0]);
      } else body = arg.slice(5);
    },
  };
  await assert.rejects(publish(hub, 100, g), /offline/);
  await publish(hub, 100, g);
  await publish(hub, 100, g);
  assert.equal(issues.length, 2);
  assert.equal(children.length, 2);
  assert.equal(edges.length, 1);
  assert.match(body, /Approved[\s\S]*#1[\s\S]*#2/);
});
test("three specs share slots and a dependent child waits for human merge", async (t) => {
  const store = fs.mkdtempSync(path.join(os.tmpdir(), "scheduler-")),
    r = { store };
  t.after(() => fs.rmSync(store, { recursive: true, force: true }));
  let merged = false,
    active = 0,
    peak = 0;
  const done = [];
  const notices = [];
  const children = { 1: [11, 12], 2: [21], 3: [31] };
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
  const work = async (r, id) => {
    if (id === "12") assert.ok(merged);
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 10));
    save(path.join(runDir(r, id), "state.json"), { stage: "ready" });
    done.push(id);
    active--;
  };
  const delay = async () => {
    if (done.includes("11")) merged = true;
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  await schedule(r, ["1", "2", "3", "4"], undefined, {
    connect: async () => hub,
    work,
    delay,
    onNotice: (message) => notices.push(message),
  });
  assert.equal(peak, 3);
  assert.deepEqual(done.sort(), ["11", "12", "21", "31"]);
  assert.deepEqual(notices, ["The spec limit is 3. Ignored #4."]);
});

import { verifyActions } from "../plugins/ship-it/lib/agents.mjs";
test("a claimed passing scenario requires a matching observed tool call", () => {
  const result = JSON.stringify([{ status: "pass", command: "npm run e2e" }]);
  assert.throws(
    () => verifyActions(result, new Set(["cat test.js"])),
    /matching executed/,
  );
  verifyActions(result, new Set(["/bin/sh -c 'npm run e2e'"]));
});

import { leaves } from "../plugins/ship-it/lib/github.mjs";
test("an oversized child runs through its testable grandchildren", async () => {
  const terminal = { number: 3, state: "open" };
  const list = async (path) => {
    assert.equal(path, "issues/2/sub_issues");
    return [terminal];
  };
  assert.deepEqual(
    await leaves([{ number: 2, sub_issues_summary: { total: 1 } }], list),
    [terminal],
  );
});

test("reinitializing refreshes managed skills and preserves custom edits", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ship-it-skill-refresh-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const r = { root, config: path.join(root, ".ship-it.json") };
  install(r);
  const catalog = path.join(root, ".ship-it", "skills");
  const manifest = path.join(catalog, "managed-skills.json");
  const previous = "previous bundled workflow";
  const shipIt = path.join(catalog, "ship-it", "SKILL.md");
  const custom = path.join(catalog, "implement", "SKILL.md");
  save(manifest, { ...read(manifest), "ship-it": "f137ff9fd3c09484cffdde53d1088ea1234700f302f2a89dfae0333b95b4381d" });
  fs.writeFileSync(shipIt, previous);
  fs.writeFileSync(custom, "project-specific implementer");
  install(r);
  assert.match(fs.readFileSync(shipIt, "utf8"), /orchestrate preflight/);
  assert.equal(fs.readFileSync(custom, "utf8"), "project-specific implementer");
});

test("generated CRLF skill relays inline the catalog instead of the relay", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ship-it-crlf-relay-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const r = { root, config: path.join(root, ".ship-it.json") };
  install(r);
  const relay = path.join(root, ".agents", "skills", "tdd", "SKILL.md");
  fs.writeFileSync(relay, fs.readFileSync(relay, "utf8").replace(/\r?\n/g, "\r\n"));
  assert.match(implementationGuidance(r, "codex"), /Run one cycle/);
});
