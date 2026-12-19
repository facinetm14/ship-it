import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { read, run, save } from "./system.mjs";
export const skills = fileURLToPath(new URL("../catalog/", import.meta.url));
const core =
  "grill-with-docs grilling domain-modeling to-spec secu-check retro to-tickets implement-spec ship-it implement qa tdd review triage".split(
    " ",
  );
const dependencies = {
  implement: ["tdd", "frontend-design", "software-architect"],
  "grill-with-docs": ["lead-ux-designer"],
  triage: ["setup-matt-pocock-skills"],
  "setup-matt-pocock-skills": ["diagnosing-bugs", "codebase-design"],
  "diagnosing-bugs": ["codebase-design"],
  "codebase-design": ["software-architect"],
  retro: ["writing-for-agents"],
  "code-review": ["setup-matt-pocock-skills"],
  "workers-best-practices": ["wrangler", "durable-objects"],
  "durable-objects": ["wrangler"],
  "sandbox-sdk": ["wrangler"],
  "turnstile-spin": ["wrangler"],
};

function agentSkills(root, agent) {
  return path.join(root, agent === "claude" ? ".claude" : ".agents", "skills");
}

function relayBody(entry, source) {
  const relative = path.relative(entry, source).split(path.sep).join("/");
  return "\nRead and follow [the project skill](" + relative + "). Resolve its resources relative to that file.\n";
}

export function guidance(repo, agent, name) {
  const entries = agentSkills(repo.root, agent);
  const local = path.join(repo.root, ".ship-it", "skills", name, "SKILL.md");
  const entry = path.join(entries, name, "SKILL.md");
  for (const file of [entry, local, path.join(skills, name, "SKILL.md")]) {
    if (!fs.existsSync(file)) continue;
    const content = fs.readFileSync(file, "utf8");
    // Inline generated relays for isolated agents, while honoring custom entries verbatim.
    const relay = content.replace(/\r\n/g, "\n").match(/^---\n[\s\S]*?\n---\n/);
    if (file === entry && relay &&
        content.replace(/\r\n/g, "\n").slice(relay[0].length) === relayBody(path.dirname(entry), local))
      continue;
    return `Skill source: ${file}. Resolve relative references from its directory. Look up dependent skills under ${entries}.\n` + content;
  }
  throw Error("Missing skill " + name);
}

export function implementationGuidance(repo, agent) {
  return [
    guidance(repo, agent, "implement"),
    "Apply the following TDD skill in full-auto mode.",
    guidance(repo, agent, "tdd"),
  ].join("\n");
}

export function reviewGuidance(repo, agent) {
  return [guidance(repo, agent, "review"), guidance(repo, agent, "code-review")].join("\n");
}

// Tracked agent entries point into the ignored catalog. Give each isolated
// checkout its own copy so its edits cannot change another ticket's skills.
export async function provisionWorktree(repo, work) {
  const local = path.join(repo.root, ".ship-it");
  const target = path.join(work, ".ship-it");
  if (!fs.existsSync(path.join(local, "skills")) || fs.existsSync(path.join(target, "skills"))) return;
  try {
    await run(work, "git", ["check-ignore", "-q", ".ship-it/skills"]);
  } catch (error) {
    if (error.code === 1) return; // A base from before project initialization.
    throw error;
  }
  fs.mkdirSync(target, { recursive: true });
  const staging = fs.mkdtempSync(path.join(target, "setup-"));
  try {
    fs.cpSync(path.join(local, "skills"), staging, { recursive: true });
    fs.renameSync(staging, path.join(target, "skills"));
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

// Allow init to refresh these previously shipped, unmodified skill copies.
const previousBundledSkills = {
  "ship-it": "527798328bacf459fba5faf0592e193f0556be58bd4b7ffa1eb8959c7d8587ce",
  "implement": "c90fe5f3081f217b54f4147eaa896d880bc3e62b5e8ec78a6a7e9478b565fa9c",
  "implement-spec": "ac7b0e7cbe88fa9e9bd961274374e1f8f063a495045af8c3ce709c2c2054bdc2",
};

const skillHash = (file) =>
  createHash("sha256").update(fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n")).digest("hex");

export function install(repo, extra = [], agent = "codex") {
  if (!/^[a-z][a-z0-9-]*$/.test(agent)) throw Error("Invalid agent name");
  const available = fs.readdirSync(skills).filter(name =>
    fs.existsSync(path.join(skills, name, "SKILL.md")));
  const selected = new Set([...core, "release-it", "securize-it", "code-review", ...extra]);
  for (const name of selected) {
    if (!available.includes(name)) throw Error("Unknown skill " + name);
    for (const dependency of dependencies[name] || []) selected.add(dependency);
  }

  const ignore = path.join(repo.root, ".gitignore");
  const rules = fs.existsSync(ignore) ? fs.readFileSync(ignore, "utf8") : "";
  if (!rules.split(/\r?\n/).includes("/.ship-it/")) {
    const newline = rules.includes("\r\n") ? "\r\n" : "\n";
    const separator = rules && !rules.endsWith("\n") ? newline : "";
    fs.appendFileSync(ignore, separator + "/.ship-it/" + newline);
  }
  const catalog = path.join(repo.root, ".ship-it", "skills");
  fs.mkdirSync(catalog, { recursive: true });
  const helper = new URL("../bin/ship-it.mjs", import.meta.url);
  fs.writeFileSync(path.join(repo.root, ".ship-it", "cli.mjs"),
    "import " + JSON.stringify(helper.href) + ";\n");
  const manifest = path.join(catalog, "managed-skills.json");
  const managed = fs.existsSync(manifest) ? read(manifest) : {};
  for (const name of available) {
    const source = path.join(skills, name);
    const dest = path.join(catalog, name);
    const bundledFile = path.join(source, "SKILL.md");
    const localFile = path.join(dest, "SKILL.md");
    const bundled = skillHash(bundledFile);
    if (!fs.existsSync(dest)) {
      fs.cpSync(source, dest, { recursive: true });
    } else {
      if (!fs.existsSync(localFile)) continue;
      const local = skillHash(localFile);
      if (local === (managed[name] ?? previousBundledSkills[name]) && local !== bundled)
        fs.copyFileSync(bundledFile, localFile);
      else if (local !== bundled)
        continue;
    }
    managed[name] = bundled;
  }
  save(manifest, managed);
  const entries = agentSkills(repo.root, agent);
  fs.mkdirSync(entries, { recursive: true });
  for (const name of selected) {
    const dest = path.join(entries, name);
    if (fs.lstatSync(dest, { throwIfNoEntry: false })) continue;
    const source = path.join(catalog, name, "SKILL.md");
    const content = fs.readFileSync(source, "utf8");
    const header = content.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
    if (!header) throw Error("Missing skill frontmatter in " + source);
    fs.mkdirSync(dest);
    fs.writeFileSync(path.join(dest, "SKILL.md"),
      header[0] + relayBody(dest, source));
  }
  if (fs.existsSync(repo.config)) return;
  const pkg = path.join(repo.root, "package.json");
  const scripts = fs.existsSync(pkg) ? read(pkg).scripts || {} : {};
  const manager =
    ["pnpm-lock.yaml", "yarn.lock", "bun.lock"]
      .map((f, i) =>
        fs.existsSync(path.join(repo.root, f))
          ? ["pnpm", "yarn", "bun"][i]
          : null,
      )
      .find(Boolean) || "npm";
  const hooks = { setup: [], checks: [], acceptance: [] };
  if (manager !== "npm")
    hooks.setup.push(manager + " install --frozen-lockfile");
  else if (fs.existsSync(path.join(repo.root, "package-lock.json")))
    hooks.setup.push("npm ci");
  else if (fs.existsSync(pkg))
    hooks.setup.push("npm install --package-lock=false");
  for (const name of ["lint", "typecheck", "test", "build"])
    if (scripts[name]) hooks.checks.push(manager + " run " + name);
  if (scripts["test:e2e"]) hooks.acceptance.push(manager + " run test:e2e");
  save(repo.config, { agent, hooks, ciChecks: [], generated: [] });
}
