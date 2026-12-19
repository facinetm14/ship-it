import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { report, validation } from "./agents.mjs";

const text = (value) => typeof value === "string" && value.trim() &&
  value.length <= 800 && !/[\r\n]/.test(value);

export function qaRecipeEnabled(value) {
  if (value !== undefined && typeof value !== "boolean")
    throw Error("Set qaRecipe to true or false");
  return value === true;
}

export const recipePath = (dir) => path.join(dir, "recette-qa.md");

export function qaPlanningPrompt({ brief, criteria, guidance, grill, browserAvailable }) {
  return [
    guidance, grill, brief,
    "Apply only the questioning and document-reading part of grill-with-docs. Do not publish, edit or re-approve a spec. Comments are context, not approval.",
    "Frame the QA recipe using approved documents and the base checkout, before any implementation. Return JSON only. If a material decision is unresolved, return one specific question with status blocked.",
    browserAvailable ? "Use Playwright for relevant browser scenarios." :
      "No required Playwright CI is configured. If browser QA is material, report it as a blocker; do not silently substitute a weaker check.",
    "Use synthetic data and only approved rules. Cover every criterion. Include targeted negative and boundary cases as applicable, not an exhaustive suite.",
    ...criteria.map((criterion, i) => "C" + (i + 1) + ": " + criterion),
  ].join("\n");
}

export const qaPlanSchema =
  '{"status":"ready","scenarios":[{"criterion":1,"kind":"positive"|"negative"|"boundary","method":"playwright"|"command","given":"setup","when":"action","expected":"observable result"}]} OR {"status":"blocked","question":"specific unresolved product decision"}';
export const qaRunSchema =
  '[{"criterion":1,"status":"pass"|"fail"|"unverified","command":"executed command or tool","observed":"actual result"}] (criterion refers to the scenario number S1, S2, ...)';

export function approvedRecipe(raw, criteria, { specHash, browserQaPolicy }) {
  const result = report(raw);
  if (result?.status === "blocked" && text(result.question)) return { question: result.question.trim() };
  const scenarios = result?.scenarios;
  if (result?.status !== "ready" || !Array.isArray(scenarios) || !scenarios.length ||
      scenarios.length > Math.max(40, criteria.length * 3) ||
      scenarios.some((s) => !s || !Number.isInteger(s.criterion) ||
        s.criterion < 1 || s.criterion > criteria.length ||
        !["positive", "negative", "boundary"].includes(s.kind) ||
        !["playwright", "command"].includes(s.method) ||
        !["given", "when", "expected"].every((key) => text(s[key]))) ||
      criteria.some((_, i) => !scenarios.some((s) => s.criterion === i + 1)))
    throw Error("Invalid QA recipe: cover every approved criterion with a concrete scenario");
  if (scenarios.some((s) => s.method === "playwright") && !browserQaPolicy)
    return { question: "Playwright scenarios require a configured browserQa CI workflow before this ticket starts" };
  return {
    specHash,
    criteria,
    scenarios: scenarios.map(({ criterion, kind, method, given, when, expected }) => ({
      criterion, kind, method, given: given.trim(), when: when.trim(), expected: expected.trim(),
    })),
  };
}

function recipeMarkdown(recipe) {
  return [
    "# Recette QA",
    "",
    "Approved scope fingerprint: " + recipe.specHash,
    "",
    "## Acceptance criteria",
    ...recipe.criteria.map((criterion, i) => "- C" + (i + 1) + ": " + criterion),
    "",
    "## Scenarios",
    ...recipe.scenarios.flatMap((s, i) => [
      "",
      "### S" + (i + 1) + " (C" + s.criterion + ", " + s.kind + ", " + s.method + ")",
      "- Given: " + s.given,
      "- When: " + s.when,
      "- Expected: " + s.expected,
    ]),
    "",
  ].join("\n");
}

export function writeRecipe(dir, recipe) {
  const file = recipePath(dir), temp = file + "." + randomUUID() + ".tmp";
  fs.writeFileSync(temp, recipeMarkdown(recipe));
  fs.renameSync(temp, file);
}

export function assertRecipe(dir, state) {
  if (!state.qaRecipeEnabled) return;
  if (!state.qaRecipe || state.qaRecipe.specHash !== state.specHash)
    throw Error("QA recipe missing for the approved scope");
  if (!fs.existsSync(recipePath(dir)) ||
      fs.readFileSync(recipePath(dir), "utf8") !== recipeMarkdown(state.qaRecipe))
    throw Error("QA recipe changed outside the workflow. Restore the approved artifact.");
}

export function assertQaReplay(dir, state) {
  assertRecipe(dir, state);
  if (!state.qaRecipeEnabled) return;
  if (state.qaResults?.sha !== state.sha ||
      qaReplayResult(state.qaResults?.rows, state).some((row) => row.status !== "pass"))
    throw Error("The current commit has not passed the approved QA recipe");
}

export function qaReplayPrompt(dir, state, guidance) {
  assertRecipe(dir, state);
  return [
    guidance,
    "Replay the approved recipe at " + recipePath(dir) + " on commit " + state.sha + ".",
    "Execute each scenario in order. A Playwright scenario requires a real Playwright run. Return JSON only; criterion is the scenario number, not the linked acceptance criterion.",
    "Do not change the app, tests or recipe. Use only synthetic inputs. Report unverified if execution is blocked.",
  ].join("\n");
}

export function qaReplayResult(raw, state) {
  const rows = validation(raw, state.qaRecipe.scenarios);
  return rows.map(({ criterion, status, command, observed }, i) => {
    if (state.qaRecipe.scenarios[i].method === "playwright" &&
        status !== "unverified" && !/playwright/i.test(command))
      return { criterion, status: "unverified", command, observed: "No Playwright execution reported" };
    return { criterion, status, command, observed };
  });
}
