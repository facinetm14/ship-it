import { createInterface } from "node:readline";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";

export const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
export function save(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + "." + randomUUID();
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n");
  fs.renameSync(tmp, file);
}
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export function ticketId(value) {
  if (!/^[1-9]\d*$/.test(String(value)))
    throw Error("Expected a positive GitHub issue number");
  return String(value);
}
// npm installs JS launchers as .cmd files on Windows. Run their JS entrypoint
// directly so prompts, paths and GitHub arguments never pass through cmd.exe.
function windowsAgent(name) {
  const pkg = name === "codex" ? "@openai/codex" : "@anthropic-ai/claude-code";
  for (const directory of (process.env.PATH || "").split(path.delimiter)) {
    const native = path.join(directory, name + ".exe");
    if (fs.existsSync(native)) return [native];
    const manifest = path.join(directory, "node_modules", pkg, "package.json");
    if (fs.existsSync(manifest)) {
      const bin = read(manifest).bin;
      const entry = typeof bin === "string" ? bin : bin?.[name];
      if (entry) {
        const target = path.resolve(path.dirname(manifest), entry);
        return target.endsWith(".exe") ? [target] : [process.execPath, target];
      }
    }
  }
  return [name];
}
export function run(
  cwd,
  executable,
  args,
  { input, env, log, onLine, signal, shell = false } = {},
) {
  return new Promise((resolve, reject) => {
    const [program, ...prefix] =
      process.platform === "win32" &&
      !shell &&
      ["codex", "claude"].includes(executable)
        ? windowsAgent(executable)
        : [executable];
    const child = spawn(program, [...prefix, ...args], {
      cwd,
      env: { ...process.env, ...env },
      shell,
      signal,
      windowsHide: true,
    });
    let stdout = "",
      stderr = "";
    const collect = (stream, capture) =>
      stream.on("data", (chunk) => {
        if (log) fs.appendFileSync(log, chunk);
        capture(chunk);
      });
    if (onLine) createInterface({ input: child.stdout }).on("line", onLine);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    collect(child.stdout, (c) => {
      stdout = (stdout + c).slice(-2000000);
    });
    collect(child.stderr, (c) => {
      stderr = (stderr + c).slice(-16000);
    });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolve(stdout.trimEnd())
        : reject(
            Object.assign(
              Error(
                executable +
                  " exited " +
                  code +
                  "\n" +
                  (stderr || stdout).slice(-4000),
              ),
              { code },
            ),
          ),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
export async function repo() {
  const root = await run(process.cwd(), "git", [
    "rev-parse",
    "--show-toplevel",
  ]);
  const common = await run(root, "git", [
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]);
  return {
    root,
    store: path.join(common, "ship-it"),
    config: path.join(root, ".ship-it.json"),
  };
}
// A transaction gives each process an exclusive lease that dies with its OS handle.
export async function lock(key) {
  const pos = key.indexOf("\0");
  if (pos < 0) throw Error("Missing lease directory");
  const dir = path.join(key.slice(0, pos), "leases");
  fs.mkdirSync(dir, { recursive: true });
  const name = createHash("sha256")
    .update(key.slice(pos + 1))
    .digest("hex");
  const db = new DatabaseSync(path.join(dir, name + ".sqlite"));
  try {
    db.exec("BEGIN IMMEDIATE");
  } catch (e) {
    db.close();
    if (e.errcode === 5) return null;
    throw e;
  }
  return () => db.close();
}
