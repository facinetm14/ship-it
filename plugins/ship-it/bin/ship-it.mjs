#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { read, save, repo, run, ticketId, lock } from "../lib/system.mjs";
import { qaRecipeEnabled } from "../lib/qa-recipe.mjs";
import { browserQaPolicy } from "../lib/browser-qa.mjs";
import { schedule } from "../lib/schedule.mjs";
import { answer } from "../lib/decision.mjs";
import { writeReport } from "../lib/report.mjs";
import { orchestratorMetrics, ticketMetrics } from "../lib/metrics.mjs";
import { install } from "../lib/install.mjs";
import { selectSpecs } from "../lib/policy.mjs";
import { publish, github } from "../lib/github.mjs";
import { worker, claim, runDir } from "../lib/worker.mjs";
import { resolveTicket } from "../lib/ticket-source.mjs";
import {
  orchestrateStart,
  orchestrateNext,
  orchestrateCi,
  orchestrateSubmit,
  orchestrateDecide,
  orchestrateRelease,
  orchestrateRecheck,
  orchestrateStatus,
  orchestratePreflight,
  orchestrateTrack,
  compactAction,
  planSpec,
} from "../lib/orchestrator.mjs";

const [command, ...args] = process.argv.slice(2);
const self = fileURLToPath(import.meta.url);
function specArguments(values) {
  const index = values.indexOf("--jobs");
  if (index < 0) return values;
  // Previously installed skills may still pass the original default.
  if (index !== values.length - 2 || values[index + 1] !== "3")
    throw Error("Spec runs use three fixed ticket slots. Omit --jobs.");
  return values.slice(0, index);
}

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
  browserQaPolicy(c.browserQa);
  qaRecipeEnabled(c.qaRecipe);
  await run(r.root, c.agent, ["--version"]);
  await run(r.root, "gh", ["auth", "status"]);
}
const state = (r, id) => path.join(runDir(r, id), "state.json");
async function execute(r, id, recheck, ticket = {}) {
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
        stage: "secu-check",
        security: null,
        specHash: null,
        repairs: 0,
        addressedSuggestions: [],
        decision: null,
        uiTestRequested: s.uiDecision === "yes",
        uiValidation: null,
        error: null,
      });
    }
    await worker(r, id, { slot: lease.slot, ...ticket });
  } finally {
    lease.release();
  }
}
async function main() {
  if (!command || ["--help", "help", "-h"].includes(command)) {
    console.log(
      "ship-it init [--agent <name>] [skill...] | orchestrate preflight|start|next|ci|status|release|recheck <ticket> [--source remote|local] | orchestrate submit <ticket> <result.json> [--source remote|local] [--codex-thread <id>] | orchestrate decide <ticket> yes|no [--source remote|local] [--timeout] | orchestrate plan-spec <spec...> | run <ticket> [--source remote|local] | resume <ticket> [--recheck] [--source remote|local] | wait <ticket> [--source remote|local] | wait-spec <spec...> | status | decide <ticket> yes|no [--source remote|local] | tickets <parent> <graph.json> | run-spec <spec...>\nRemote tickets are the default. For local tickets, use --source local and a ticket number or .scratch Markdown path. Spec runs accept the first three specs. Add --compact after the ticket arguments to write delegation prompts to disk and print a reference.",
    );
    console.log("Metrics: orchestrate track <ticket> <request-id> codex|claude <agent-id> | orchestrate submit <ticket> <result.json> --agent-thread <agent-id> | metrics ticket <ticket> | metrics begin <label> codex|claude <session-id> | metrics finish|show <label>");
    return;
  }
  const r = await repo();
  if (command === "metrics") {
    const [action, label, engine, threadId] = args;
    if (!["ticket", "begin", "finish", "show"].includes(action)) throw Error("Unknown metrics command");
    const activeSession = engine === "codex" ? process.env.CODEX_THREAD_ID : process.env.CLAUDE_CODE_SESSION_ID;
    const metrics = action === "ticket" ? await ticketMetrics(r, ticketId(label)) :
      await orchestratorMetrics(r, action, label, engine, threadId ?? activeSession);
    console.log(JSON.stringify(metrics, null, 2));
    return;
  }
  if (command === "orchestrate") {
    const [sub, ...rest] = args;
    const json = (value) => process.stdout.write(
      JSON.stringify(rest.includes("--compact") ? compactAction(r, value) : value, null, 2) + "\n",
    );
    if (sub === "plan-spec") {
      return json(await planSpec(r, specArguments(rest)));
    }
    if (
      !["preflight", "start", "next", "ci", "submit", "track", "decide", "status", "release", "recheck"].includes(
        sub,
      )
    )
      throw Error("Unknown orchestrate command " + (sub || ""));
    const sourceIndex = rest.indexOf("--source");
    if (sourceIndex >= 0 && !["remote", "local"].includes(rest[sourceIndex + 1]))
      throw Error("Use --source remote or --source local");
    const target = resolveTicket(r.root, rest[0], sourceIndex >= 0 ? rest[sourceIndex + 1] : undefined);
    const id = target.id;
    const options = {
      waitCi: rest.includes("--wait-ci"),
      source: target.source,
      localPath: target.localPath,
      onProgress: (message) => console.error(message),
    };
    if (sub === "preflight") return json(orchestratePreflight(r, id, options));
    if (sub === "start") return json(await orchestrateStart(r, id, options));
    if (sub === "next") return json(await orchestrateNext(r, id, options));
    if (sub === "ci") return json(await orchestrateCi(r, id, options));
    if (sub === "status") return json(await orchestrateStatus(r, id));
    if (sub === "release") return json(await orchestrateRelease(r, id));
    if (sub === "recheck") return json(await orchestrateRecheck(r, id, options));
    if (sub === "track") return json(await orchestrateTrack(r, id, rest[1], rest[2], rest[3]));
    if (sub === "submit") {
      const threadOption = rest.indexOf("--codex-thread", 2);
      if (!rest[1] || rest[1].startsWith("--"))
        throw Error("Use orchestrate submit <ticket> <result.json> [--codex-thread <id>]");
      if (threadOption >= 0 && (!rest[threadOption + 1] || rest[threadOption + 1].startsWith("--")))
        throw Error("Expected a thread ID after --codex-thread");
      if (threadOption >= 0) options.codexThread = rest[threadOption + 1];
      const agentOption = rest.indexOf("--agent-thread", 2);
      if (agentOption >= 0 && (!rest[agentOption + 1] || rest[agentOption + 1].startsWith("--")))
        throw Error("Expected an agent ID after --agent-thread");
      if (agentOption >= 0) options.agentThread = rest[agentOption + 1];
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
    const sourceIndex = args.indexOf("--source");
    const source = sourceIndex >= 0 ? args[sourceIndex + 1] : undefined;
    if (sourceIndex >= 0) args.splice(sourceIndex, 2);
    if (command === "wait" && args.length !== 1) throw Error("Use wait <ticket> [--source local]");
    const waitTarget = command === "wait" ? resolveTicket(r.root, args[0], source) : null;
    const ids = command === "wait" ? [waitTarget.id] : selectSpecs(args).specs;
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
    const runs = path.join(r.store, "runs");
    const tickets = command === "wait"
      ? ids
      : fs.existsSync(runs) ? fs.readdirSync(runs).filter((id) => /^[1-9]\d*$/.test(id)) : [];
    const reports = (await Promise.all(tickets.map((id) => writeReport(r, id)))).filter(Boolean);
    if (reports.length)
      process.stdout.write(reports.map((file) => fs.readFileSync(file, "utf8")).join("\n"));
    else console.log("Run ended without an implementation report.");
    return;
  }
  if (command === "run-spec" || command === "_schedule") {
    const { specs, notice } = selectSpecs(specArguments(args));
    if (notice) console.error(notice);
    if (command === "_schedule") return schedule(r, specs);
    await prepare(r);
    return background(r, "spec-" + specs.join("-"), ["_schedule", ...specs]);
  }
  if (command === "tickets") {
    const id = ticketId(args[0]);
    const release = await lock(r.store + "\0publish:" + id);
    if (!release) throw Error("Ticket publication already running");
    try {
      await publish(await github(r.root), id, read(args[1]));
    } finally {
      release();
    }
    return;
  }
  const sourceIndex = args.indexOf("--source");
  const source = sourceIndex >= 0 ? args[sourceIndex + 1] : undefined;
  if (sourceIndex >= 0 && !["remote", "local"].includes(source))
    throw Error("Use --source remote or --source local");
  const target = resolveTicket(r.root, args[0], source);
  const id = target.id;
  if (command === "decide") {
    const s = read(state(r, id));
    answer(runDir(r, id), s, args[1]);
    return;
  }
  if (command === "_worker") return execute(r, id, args.includes("--recheck"), target);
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
