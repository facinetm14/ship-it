import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { read, sleep } from "./system.mjs";

const file = (dir, deadline) =>
  path.join(dir, "decision-" + deadline + ".json");
export function answer(dir, state, value, at = Date.now()) {
  if (
    !["decision", "ui-decision"].includes(state.stage) ||
    at >= state.deadline ||
    !["yes", "no"].includes(value)
  )
    throw Error("Expected yes or no for a pending decision");
  const temp = path.join(dir, randomUUID());
  fs.writeFileSync(temp, JSON.stringify({ value, at }));
  try {
    fs.linkSync(temp, file(dir, state.deadline));
  } finally {
    fs.unlinkSync(temp);
  }
}
export async function awaitDecisionDetailed(dir, deadline) {
  const target = file(dir, deadline);
  while (Date.now() < deadline && !fs.existsSync(target))
    await sleep(Math.min(500, deadline - Date.now()));
  if (!fs.existsSync(target)) return { value: "no", source: "timeout" };
  const reply = read(target);
  return {
    value: reply.at < deadline && reply.value === "yes" ? "yes" : "no",
    source: reply.at < deadline ? "user" : "timeout",
  };
}
export async function awaitDecision(dir, deadline) {
  return (await awaitDecisionDetailed(dir, deadline)).value;
}
