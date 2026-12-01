import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { read, save } from "./system.mjs";
export const skills = fileURLToPath(new URL("../skills/", import.meta.url));
const core =
  "grill-with-docs grilling domain-modeling to-spec to-prd to-issues retro to-tickets implement-spec implement tdd review triage".split(
    " ",
  );
export function install(repo, extra = [], agent = "codex") {
  if (!["codex", "claude"].includes(agent))
    throw Error("Choose codex or claude");
  const available = fs.readdirSync(skills);
  for (const name of extra)
    if (!available.includes(name)) throw Error("Unknown skill " + name);
  for (const name of new Set([...core, ...extra])) {
    const dest = path.join(
      repo.root,
      agent === "claude" ? ".claude" : ".agents",
      "skills",
      name,
    );
    fs.cpSync(path.join(skills, name), dest, {
      recursive: true,
      force: false,
      errorOnExist: false,
    });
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
