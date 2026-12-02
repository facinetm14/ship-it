import fs from "node:fs";
import path from "node:path";
import { read } from "./system.mjs";

const slotDir = (repo) => path.join(repo.store, "interactive-slots");
const slotFile = (repo, slot) => path.join(slotDir(repo), String(slot) + ".json");
const stateFile = (repo, ticket) =>
  path.join(repo.store, "runs", String(ticket), "state.json");

function holder(repo, slot) {
  const file = slotFile(repo, slot);
  if (!fs.existsSync(file)) return null;
  try {
    const value = read(file);
    return { ...value, file };
  } catch {
    return {
      file,
      started: fs.statSync(file).mtimeMs,
      unreadable: true,
    };
  }
}

function stale(repo, value, now = Date.now()) {
  if (!value) return false;
  if (!value.ticket) return now - (value.started || 0) > 60000;
  const file = stateFile(repo, value.ticket);
  if (fs.existsSync(file)) {
    try {
      const state = read(file);
      if (state.stage === "ready") return true;
    } catch {
      // A state file that is being atomically replaced is not stale by itself.
    }
  }
  return now - (value.started || 0) > 24 * 60 * 60 * 1000;
}

export function slotForTicket(repo, ticket, jobs = 3) {
  for (let slot = 0; slot < jobs; slot++) {
    const value = holder(repo, slot);
    if (value?.ticket === String(ticket) && !stale(repo, value)) return slot;
  }
  return null;
}

export function occupiedSlots(repo, jobs = 3) {
  let count = 0;
  for (let slot = 0; slot < jobs; slot++) {
    const value = holder(repo, slot);
    if (value && !stale(repo, value)) count++;
  }
  return count;
}

export function acquireSlot(repo, ticket, jobs = 3) {
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > 3)
    throw Error("Use 1–3 interactive slots");
  fs.mkdirSync(slotDir(repo), { recursive: true });
  ticket = String(ticket);
  for (let slot = 0; slot < jobs; slot++) {
    const value = holder(repo, slot);
    if (value?.ticket === ticket && !stale(repo, value)) return slot;
    if (value && stale(repo, value)) fs.rmSync(value.file, { force: true });
  }
  for (let slot = 0; slot < jobs; slot++) {
    const file = slotFile(repo, slot);
    let fd;
    try {
      fd = fs.openSync(file, "wx");
    } catch (e) {
      if (e.code === "EEXIST") continue;
      throw e;
    }
    try {
      fs.writeFileSync(
        fd,
        JSON.stringify({ ticket, slot, started: Date.now() }) + "\n",
      );
    } catch (e) {
      fs.rmSync(file, { force: true });
      throw e;
    } finally {
      fs.closeSync(fd);
    }
    return slot;
  }
  return null;
}

export function releaseSlot(repo, ticket) {
  ticket = String(ticket);
  for (let slot = 0; slot < 3; slot++) {
    const value = holder(repo, slot);
    if (value?.ticket === ticket) fs.rmSync(value.file, { force: true });
  }
}
