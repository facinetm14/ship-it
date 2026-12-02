#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { read, save, repo, run, ticketId, lock } from "../lib/system.mjs";
import { schedule } from "../lib/schedule.mjs";
import { answer } from "../lib/decision.mjs";
import { implementationReport, writeReport } from "../lib/report.mjs";
import { install } from "../lib/install.mjs";
import { publish, github } from "../lib/github.mjs";
import { worker, claim, runDir } from "../lib/worker.mjs";
import {
  orchestrateStart,
  orchestrateNext,
  orchestrateCi,
  orchestrateSubmit,
  orchestrateDecide,
  orchestrateRelease,
  orchestrateRecheck,
  orchestrateStatus,
  planSpec,
} from "../lib/orchestrator.mjs";

const [command, ...args] = process.argv.slice(2);
const self = fileURLToPath(import.meta.url);
function background(r, label, params) {
  const logs = path.join(r.store, "logs");
  fs.mkdirSync(logs, { recursive: true });
  const file = path.join(logs, label + ".log"),
    fd = fs.openSync(file, "a");
  const child = spawn(process.execPath, [self, ...params], {
    cwd: r.root,
    detached: true,
    stdio: ["ignore", fd, fd],
    windowsHide: true,
  });
  fs.closeSync(fd);
  child.unref();
  const markerDir = path.join(r.store, "background");
  fs.mkdirSync(markerDir, { recursive: true });
  save(path.join(markerDir, label + ".json"), { pid: child.pid, started: Date.now() });
  console.log("Started " + label + " (pid " + child.pid + "). Log " + file);
}
async function prepare(r) {
  const c = read(r.config);
  if (
    !["claude", "codex"].includes(c.agent) ||
    !["checks", "setup", "acceptance"].every(
      (k) =>
        Array.isArray(c.hooks?.[k]) &&
        c.hooks[k].every((s) => typeof s === "string" && s.trim()),
    ) ||
    !c.hooks.checks.length
  )
    throw Error(
      "Set agent and project commands in .ship-it.json before running",
    );
  if (
    !Array.isArray(c.ciChecks) ||
    c.ciChecks.some((n) => typeof n !== "string" || !n.trim())
  )
    throw Error("Configure ciChecks with the required check names");
  if (
    !Array.isArray(c.generated) ||
    c.generated.some((p) => typeof p !== "string" || !p.trim())
  )
    throw Error("Set generated to an array of repo-relative paths");
  await run(r.root, c.agent, ["--version"]);
  await run(r.root, "gh", ["auth", "status"]);
}
const state = (r, id) => path.join(runDir(r, id), "state.json");
async function execute(r, id, recheck) {
  const lease = await claim(r, id);
  if (!lease)
    throw Error(
      "Ticket already running or all three worker slots are occupied",
    );
  try {
    if (recheck) {
      const f = state(r, id),
        s = read(f);
      if (!s.base || !s.work || s.stage === "ready")
        throw Error("No editable checkpoint");
      const sha = await run(s.work, "git", ["rev-parse", "HEAD"]);
      if (
        sha === s.base ||
        (await run(s.work, "git", ["status", "--porcelain"]))
      )
        throw Error("Commit the repaired behavior before rechecking");
      save(f, {
        ...s,
        sha,
        stage: "checks",
        specHash: null,
        repairs: 0,
        addressedSuggestions: [],
        decision: null,
        uiTestRequested: s.uiDecision === "yes",
        uiValidation: null,
        error: null,
      });
    }
    await worker(r, id, { slot: lease.slot });
  } finally {
    lease.release();
  }
}
async function main() {
  if (!command || ["--help", "help", "-h"].includes(command)) {
    console.log(
      "ship-it --init [--agent <name>] [skill...] | orchestrate start|next|ci|status|release|recheck <ticket> | orchestrate submit <ticket> <result.json> | orchestrate decide <ticket> yes|no [--timeout] | orchestrate plan-spec <spec...> [--jobs 1..3] | run <ticket> | resume <ticket> [--recheck] | wait <ticket> | wait-spec <spec...> | status | decide <ticket> yes|no | tickets <parent> <graph.json> | run-spec <spec...> [--jobs 1..3]",
    );
    return;
  }
  const r = await repo();
  if (command === "orchestrate") {
    const [sub, ...rest] = args;
    const json = (value) =>
      process.stdout.write(JSON.stringify(value, null, 2) + "\n");
    if (sub === "plan-spec") {
      const at = rest.indexOf("--jobs"),
        jobs = at < 0 ? 3 : Number(rest[at + 1]);
      const ids = (at < 0 ? rest : rest.slice(0, at)).map(ticketId);
      if (!ids.length || ids.length > 3 || (at >= 0 && rest.length !== at + 2))
        throw Error("Use orchestrate plan-spec <1–3 spec numbers> [--jobs 1..3]");
      return json(await planSpec(r, ids, jobs));
    }
    if (
      !["start", "next", "ci", "submit", "decide", "status", "release", "recheck"].includes(
        sub,
      )
    )
      throw Error("Unknown orchestrate command " + (sub || ""));
    const id = ticketId(rest[0]);
    const options = { waitCi: rest.includes("--wait-ci") };
    if (sub === "start") return json(await orchestrateStart(r, id, options));
    if (sub === "next") return json(await orchestrateNext(r, id, options));
    if (sub === "ci") return json(await orchestrateCi(r, id, options));
    if (sub === "status") return json(await orchestrateStatus(r, id));
    if (sub === "release") return json(await orchestrateRelease(r, id));
    if (sub === "recheck") return json(await orchestrateRecheck(r, id, options));
    if (sub === "submit") {
      if (!rest[1])
        throw Error("Use orchestrate submit <ticket> <result.json>");
      const raw =
        rest[1] === "-"
          ? fs.readFileSync(0, "utf8")
          : fs.readFileSync(rest[1], "utf8");
      return json(await orchestrateSubmit(r, id, raw, options));
    }
    if (sub === "decide") {
      const source = rest.includes("--timeout") ? "timeout" : "user";
      return json(
        await orchestrateDecide(
          r,
          id,
          { value: source === "timeout" ? "no" : rest[1], source },
          options,
        ),
      );
    }
  }
  if (command === "--init" || command === "init") {
    const options = [...args];
    const at = options.indexOf("--agent");
    let engine = "codex";
    if (at >= 0) {
      engine = options[at + 1];
      if (!engine || engine.startsWith("-")) throw Error("Expected --agent <name>");
      options.splice(at, 2);
    } else if (options.includes("--claude")) {
      options.splice(options.indexOf("--claude"), 1);
      engine = "claude";
    }
    install(r, options, engine);
    console.log(
      "Review and commit .ship-it.json and the project skills before starting a ticket.",
    );
    return;
  }
  if (command === "status") {
    const dir = path.join(r.store, "runs");
    for (const id of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      const f = state(r, id);
      if (!fs.existsSync(f)) continue;
      const s = read(f);
      console.log("#" + id, s.stage, s.error || s.pr || s.sha || "", f);
      if (["decision", "ui-decision"].includes(s.stage))
        console.log(
          JSON.stringify({
            optional: s.optional,
            uiDecision: s.uiDecision,
            uiTestRequested: s.uiTestRequested,
          }),
          new Date(s.deadline).toISOString(),
        );
    }
    return;
  }
  if (["wait", "wait-spec"].includes(command)) {
    const ids = args.map(ticketId);
    if (!ids.length || (command === "wait" && ids.length !== 1) || ids.length > 3)
      throw Error(command === "wait" ? "Use wait <ticket>" : "Use wait-spec <1–3 spec numbers>");
    const label = command === "wait" ? "ticket-" + ids[0] : "spec-" + ids.join("-");
    const marker = path.join(r.store, "background", label + ".json");
    if (!fs.existsSync(marker)) throw Error("No background run found for " + label);
    const { pid } = read(marker);
    while (true) {
      try {
        process.kill(pid, 0);
      } catch {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    fs.rmSync(marker, { force: true });
    const report = implementationReport(r);
    if (!fs.existsSync(report) && fs.existsSync(path.join(r.store, "runs")))
      await writeReport(r);
    if (fs.existsSync(report)) process.stdout.write(fs.readFileSync(report, "utf8"));
    else console.log("Run ended without an implementation report.");
    return;
  }
  if (command === "run-spec" || command === "_schedule") {
    const at = args.indexOf("--jobs"),
      jobs = at < 0 ? 3 : Number(args[at + 1]);
    const ids = (at < 0 ? args : args.slice(0, at)).map(ticketId);
    if (
      !ids.length ||
      ids.length > 3 ||
      !Number.isInteger(jobs) ||
      jobs < 1 ||
      jobs > 3 ||
      (at >= 0 && args.length !== at + 2)
    )
      throw Error("Use 1–3 spec numbers and --jobs 1..3");
    if (command === "_schedule") return schedule(r, ids, jobs);
    await prepare(r);
    return background(r, "spec-" + ids.join("-"), ["_schedule", ...args]);
  }
  const id = ticketId(args[0]);
  if (command === "tickets") {
    const release = await lock(r.store + "\0publish:" + id);
    if (!release) throw Error("Ticket publication already running");
    try {
      await publish(await github(r.root), id, read(args[1]));
    } finally {
      release();
    }
    return;
  }
  if (command === "decide") {
    const s = read(state(r, id));
    answer(runDir(r, id), s, args[1]);
    return;
  }
  if (command === "_worker") return execute(r, id, args.includes("--recheck"));
  if (["run", "resume"].includes(command)) {
    await prepare(r);
    return background(r, "ticket-" + id, ["_worker", ...args]);
  }
  throw Error("Unknown command " + command);
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
