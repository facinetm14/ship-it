const POLL_MS = 15_000;

export function browserQaPolicy(value) {
  if (value === undefined) return null;
  if (!value || typeof value.workflow !== "string" || !/^[\w.-]+\.ya?ml$/.test(value.workflow) ||
      typeof value.job !== "string" || !value.job.trim() ||
      (value.step !== undefined && (typeof value.step !== "string" || !value.step.trim())) ||
      !Array.isArray(value.protectedPaths) || !value.protectedPaths.length ||
      value.protectedPaths.some((p) => typeof p !== "string" ||
        !/^[\w.-]+(?:\/[\w.-]+)*$/.test(p) ||
        p.split("/").some((part) => part === "." || part === "..")) ||
      (value.timeoutSeconds !== undefined && (!Number.isInteger(value.timeoutSeconds) ||
        value.timeoutSeconds < 1 || value.timeoutSeconds > 3600))) {
    throw Error("Set browserQa to a workflow filename, exact job name, protectedPaths and optional timeoutSeconds (1–3600)");
  }
  return {
    workflow: value.workflow,
    job: value.job,
    step: value.step ?? "Run Playwright",
    timeoutSeconds: value.timeoutSeconds ?? 600,
    protectedPaths: [...new Set([".github/workflows/" + value.workflow, ...value.protectedPaths])],
  };
}

export async function assertProtectedQa(git, { base, sha, browserQaPolicy: policy }) {
  if (!policy) return;
  for (const file of policy.protectedPaths) {
    await git("cat-file", "-e", base + ":" + file).catch(() => {
      throw Error("Browser QA blocked: protected path missing at base: " + file);
    });
  }
  const touched = await git("diff", "--name-only", "--no-renames", base, sha, "--", ...policy.protectedPaths);
  if (touched) throw Error("Browser QA blocked: candidate modifies protected QA inputs");
}

function evidenceUrl(url) {
  return typeof url === "string" && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+(?:\/job\/\d+)?$/.test(url)
    ? url
    : undefined;
}

export async function browserQaResult(hub, s, now = Date.now()) {
  const { browserQaPolicy: policy, sha } = s;
  if (!policy) return null;
  const previous = s.browserQaEvidence;
  const startedAt = previous?.sha === sha ? previous.startedAt : now;
  const evidence = { sha, startedAt, job: policy.job };
  // Explicitly bound GH API calls, including a stalled connection. Each explicit
  // resume still gets a short poll so a late successful rerun can be accepted.
  const signal = AbortSignal.timeout(
    Math.min(8000, Math.max(1000, startedAt + policy.timeoutSeconds * 1000 - now)),
  );
  const pending = (reason) => now - startedAt >= policy.timeoutSeconds * 1000
    ? { ...evidence, status: "blocked", reason: "Timed out: " + reason }
    : { ...evidence, status: "pending", reason };
  const blocked = (reason) => ({ ...evidence, status: "blocked", reason });
  try {
    const params = new URLSearchParams({ event: "push", head_sha: sha, branch: s.branch, per_page: "100" });
    const data = JSON.parse(await hub.qaApi(
      "actions/workflows/" + encodeURIComponent(policy.workflow) + "/runs?" + params, signal,
    ));
    const current = data.workflow_runs.filter((run) =>
      run.head_sha === sha && run.head_branch === s.branch && run.event === "push" &&
      run.head_repository?.full_name?.toLowerCase() === hub.name.toLowerCase(),
    ).sort((a, b) => b.id - a.id)[0];
    if (!current) return pending("No browser QA workflow run for this commit");
    if (!Number.isSafeInteger(current.id) || !Number.isSafeInteger(current.run_attempt))
      return blocked("Browser QA run identity could not be verified");
    evidence.url = evidenceUrl(current.html_url);
    if (current.status !== "completed") return pending("Browser QA workflow has not completed");
    const result = JSON.parse(await hub.qaApi(
      "actions/runs/" + current.id + "/attempts/" + current.run_attempt + "/jobs?per_page=100", signal,
    ));
    const jobs = result.jobs.filter((job) => job.name === policy.job);
    if (result.total_count !== result.jobs.length || jobs.length !== 1)
      return blocked("Expected one browser QA job with the configured name");
    const [job] = jobs;
    if (job.head_sha !== sha || job.run_id !== current.id)
      return blocked("Browser QA job is not bound to the candidate commit and workflow run");
    evidence.url = evidenceUrl(job.html_url) ?? evidence.url;
    if (job.status !== "completed") return pending("Browser QA job has not completed");
    const steps = job.steps?.filter((step) => step.name === policy.step) ?? [];
    if (steps.length !== 1 || steps[0].status !== "completed")
      return blocked("Expected one completed Playwright step with the configured name");
    if (steps[0].conclusion === "failure" && job.conclusion === "failure") return { ...evidence, status: "failed", reason: "Browser QA job failed" };
    if (steps[0].conclusion !== "success" || job.conclusion !== "success" || current.conclusion !== "success")
      return blocked("Browser QA did not succeed (" + (steps[0].conclusion || "unknown") + "/" + (job.conclusion || "unknown") + "/" + (current.conclusion || "unknown") + ")");
    return { ...evidence, status: "passed", reason: "Browser QA succeeded for this commit" };
  } catch {
    return pending("Browser QA evidence unavailable");
  }
}

export const qaPollDelay = (s) => Math.min(
  POLL_MS, Math.max(0, s.browserQaEvidence.startedAt + s.browserQaPolicy.timeoutSeconds * 1000 - Date.now()),
);
