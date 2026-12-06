import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { ticketId } from "./system.mjs";

function localFiles(root) {
  const base = path.join(root, ".scratch");
  if (!fs.existsSync(base)) return [];
  const found = [];
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && entry.name.endsWith(".md")) found.push(file);
    }
  };
  visit(base);
  return found;
}

function localNumber(value) {
  if (!/^[1-9]\d*$/.test(String(value)))
    throw Error("Expected a positive local ticket number");
  return String(value);
}

export function resolveTicket(root, value, requestedSource) {
  if (typeof value !== "string" || !value.trim())
    throw Error("Provide a ticket number or local Markdown ticket path");
  const explicitPath = value.endsWith(".md") || value.includes("/") || value.includes("\\");
  const source = requestedSource || (explicitPath ? "local" : "remote");
  if (!["remote", "local"].includes(source))
    throw Error("Ticket source must be remote or local");
  if (source === "remote") {
    if (explicitPath) throw Error("A Markdown path requires --source local");
    return { id: ticketId(value), source, ticketLabel: "#" + value };
  }

  let file;
  if (explicitPath) {
    file = path.resolve(root, value);
    const scratch = path.resolve(root, ".scratch") + path.sep;
    if (!file.startsWith(scratch))
      throw Error("Local tickets must be inside .scratch/");
    if (!fs.existsSync(file) || !fs.statSync(file).isFile())
      throw Error("Local ticket file not found: " + value);
  } else {
    const number = localNumber(value);
    const matches = localFiles(root).filter((candidate) =>
      path.basename(path.dirname(candidate)) === "issues" &&
      path.basename(candidate).startsWith(number + "-") &&
      path.basename(candidate).endsWith(".md"),
    );
    if (!matches.length) throw Error("No local ticket #" + number + " found under .scratch/");
    if (matches.length > 1)
      throw Error("Multiple local tickets match #" + number + "; provide the .scratch/ path");
    file = matches[0];
  }

  const relative = path.relative(root, file).split(path.sep).join("/");
  const hash = createHash("sha256").update(relative).digest("hex").slice(0, 12);
  return { id: "local-" + hash, source, localPath: relative, ticketLabel: relative };
}

export function readLocalTicket(root, relative) {
  const file = path.resolve(root, relative);
  const scratch = path.resolve(root, ".scratch") + path.sep;
  if (!file.startsWith(scratch) || !fs.existsSync(file))
    throw Error("Local ticket file is missing or outside .scratch/: " + relative);
  const realScratch = fs.realpathSync(path.join(root, ".scratch")) + path.sep;
  if (!fs.realpathSync(file).startsWith(realScratch))
    throw Error("Local ticket resolves outside .scratch/: " + relative);
  const markdown = fs.readFileSync(file, "utf8");
  const title = markdown.match(/^#\s+(.+)\s*$/m)?.[1] || path.basename(file, ".md");
  const status = markdown.match(/^Status:\s*(.+)$/im)?.[1]?.trim().toLowerCase();
  const comments = markdown.match(/^## Comments\s*\n([\s\S]*)$/im)?.[1] || "";
  return {
    number: path.basename(file).match(/^(\d+)-/)?.[1] || null,
    title,
    body: markdown,
    state: status && /^(closed|done|complete)$/.test(status) ? "CLOSED" : "OPEN",
    comments,
    url: "",
    localPath: relative,
  };
}
