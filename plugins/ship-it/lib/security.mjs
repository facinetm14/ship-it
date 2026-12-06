import { guidance } from "./install.mjs";
import { findings, report } from "./agents.mjs";

export const securitySchema = '{"checks":["inspected code and control"],"findings":[{"severity":"critical"|"high"|"medium"|"low","evidence":"file, line and required fix","impact":"consequence"}]}';

export function securityPrompt(repo, agent, base, sha) {
  return [guidance(repo, agent, "secu-check"),
    `Review git diff ${base}...${sha} independently in read-only mode. Record the surfaces actually inspected. Return only JSON matching ${securitySchema}. Use an empty findings array if clean.`,
  ].join("\n");
}

export function securityResult(raw, sha) {
  const result = report(raw);
  if (!Array.isArray(result?.checks) || !result.checks.length ||
      result.checks.some(check => typeof check !== "string" || !check.trim()) ||
      !Array.isArray(result.findings))
    throw Error("Expected inspected surfaces and findings from secu-check");
  return { sha, checks: result.checks, findings: findings(result.findings) };
}
