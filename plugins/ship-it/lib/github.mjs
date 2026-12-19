import { run, ticketId } from "./system.mjs";
export function hasChildren(issue) {
  return (
    issue.sub_issues_summary?.total > 0 ||
    issue.body?.includes("<!-- ship-it:children -->")
  );
}
export async function leaves(children, list) {
  const result = [];
  for (const child of children) {
    if (hasChildren(child))
      result.push(
        ...(await leaves(
          await list("issues/" + child.number + "/sub_issues"),
          list,
        )),
      );
    else result.push(child);
  }
  return result;
}
export async function prerequisites(hub, id, issue) {
  const seen = new Set(),
    blockers = new Set();
  while (id) {
    if (seen.has(id)) throw Error("Cycle in ticket ancestry");
    seen.add(id);
    for (const dep of await hub.list(
      "issues/" + id + "/dependencies/blocked_by",
    ))
      blockers.add(dep.number);
    issue ??= await hub.issue(id);
    id = issue.body?.match(/^Parent #(\d+)\s*$/m)?.[1];
    issue = null;
  }
  return [...blockers];
}
export async function github(root) {
  const githubUrl =
    /^(?:https?:\/\/|(?:ssh:\/\/)?git@)github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i;
  const configured = await run(root, "git", [
    "config",
    "--get",
    "remote.origin.url",
  ]);
  const match =
    configured.match(githubUrl) ||
    (await run(root, "git", ["remote", "get-url", "origin"])).match(githubUrl);
  if (!match) throw Error("Expected origin to be a github.com repository");
  const gh = (...args) => run(root, "gh", args, { env: { GH_REPO: match[1] } });
  const info = JSON.parse(
    await gh(
      "repo",
      "view",
      match[1],
      "--json",
      "nameWithOwner,defaultBranchRef",
    ),
  );
  const api = (endpoint, ...args) =>
    gh("api", "repos/" + info.nameWithOwner + "/" + endpoint, ...args);
  const qaApi = (endpoint, signal) =>
    run(root, "gh", ["api", "repos/" + info.nameWithOwner + "/" + endpoint], {
      env: { GH_REPO: match[1] },
      signal,
    });
  async function list(endpoint) {
    const rows = [];
    const [pathname, query] = endpoint.split("?");
    const params = new URLSearchParams(query);
    params.set("per_page", "100");
    for (let page = 1; ; page++) {
      params.set("page", String(page));
      const items = JSON.parse(await api(pathname + "?" + params));
      rows.push(...items);
      if (items.length < 100) return rows;
    }
  }
  const issue = (id) =>
    gh(
      "issue",
      "view",
      ticketId(id),
      "--json",
      "number,title,body,state,comments,url",
    ).then(JSON.parse);
  const branch = info.defaultBranchRef.name;
  async function merged(id) {
    const children = await list("issues/" + ticketId(id) + "/sub_issues");
    if (children.length) {
      for (const leaf of await leaves(children, list))
        if (!(await mergedPr(leaf.number))) return false;
      return true;
    }
    return mergedPr(id);
  }
  async function mergedPr(id) {
    const data = await gh(
      "pr",
      "list",
      "--state",
      "merged",
      "--head",
      "ship-it/ticket-" + ticketId(id),
      "--base",
      branch,
      "--json",
      "number",
    );
    return JSON.parse(data).length > 0;
  }
  return { gh, api, qaApi, list, issue, merged, branch, name: info.nameWithOwner };
}
export function validateGraph(graph) {
  if (
    !Array.isArray(graph.criteria) ||
    !graph.criteria.length ||
    new Set(graph.criteria).size !== graph.criteria.length ||
    graph.criteria.some((c) => typeof c !== "string" || !c.trim())
  )
    throw Error("Provide unique spec acceptance criteria");
  if (!Array.isArray(graph.tickets) || !graph.tickets.length)
    throw Error("Provide tickets");
  const byKey = new Map(graph.tickets.map((t) => [t.key, t]));
  if (byKey.size !== graph.tickets.length) throw Error("Duplicate ticket keys");
  const ordered = [],
    seen = new Set(),
    pending = new Set(),
    coverage = new Set();
  function visit(t) {
    if (seen.has(t.key)) return;
    if (pending.has(t.key)) throw Error("Cyclic graph");
    if (
      !/^[a-z0-9-]+$/.test(t.key) ||
      !t.title?.trim() ||
      !t.behavior?.trim() ||
      !Array.isArray(t.criteria) ||
      !t.criteria.length ||
      t.criteria.some((c) => typeof c !== "string" || !c.trim()) ||
      !Array.isArray(t.blocksOn) ||
      t.blocksOn.length > 3 ||
      new Set(t.blocksOn).size !== t.blocksOn.length ||
      !Array.isArray(t.covers) ||
      !t.covers.length
    )
      throw Error("Invalid ticket " + t.key);
    pending.add(t.key);
    for (const c of t.covers) {
      if (!graph.criteria.includes(c))
        throw Error("Unknown spec criterion " + c);
      coverage.add(c);
    }
    for (const k of t.blocksOn) {
      if (!byKey.has(k)) throw Error("Unknown prerequisite " + k);
      visit(byKey.get(k));
    }
    pending.delete(t.key);
    seen.add(t.key);
    ordered.push(t);
  }
  graph.tickets.forEach(visit);
  if (coverage.size !== graph.criteria.length)
    throw Error("Incomplete spec coverage");
  return ordered;
}
export async function publish(hub, parent, graph) {
  const ordered = validateGraph(graph);
  const existing = await hub.list("issues?state=all&per_page=100");
  const children = await hub.list("issues/" + parent + "/sub_issues");
  const numbers = new Map();
  for (const t of ordered) {
    const marker = "<!-- ship-it:" + parent + "/" + t.key + " -->";
    const body = [
      marker,
      "Parent #" + parent,
      t.behavior,
      "Spec criteria: " + t.covers.join(", "),
      "## Acceptance criteria",
      ...t.criteria.map((c) => "- [ ] " + c),
    ].join("\n\n");
    let issue = existing.find(
      (i) => !i.pull_request && i.body?.includes(marker),
    );
    if (!issue)
      issue = JSON.parse(
        await hub.api("issues", "-f", "title=" + t.title, "-f", "body=" + body),
      );
    if (!children.some((c) => c.id === issue.id))
      await hub.api(
        "issues/" + parent + "/sub_issues",
        "-F",
        "sub_issue_id=" + issue.id,
      );
    const blockers = await hub.list(
      "issues/" + issue.number + "/dependencies/blocked_by",
    );
    for (const key of t.blocksOn) {
      const dep = numbers.get(key);
      if (!blockers.some((b) => b.id === dep.id))
        await hub.api(
          "issues/" + issue.number + "/dependencies/blocked_by",
          "-F",
          "issue_id=" + dep.id,
        );
    }
    numbers.set(t.key, issue);
  }
  const current = await hub.issue(parent);
  const section = [
    "<!-- ship-it:children -->",
    ...Array.from(
      numbers.values(),
      (i) => "- [" + (i.state === "closed" ? "x" : " ") + "] #" + i.number,
    ),
    "<!-- /ship-it:children -->",
  ].join("\n");
  const body =
    (current.body || "").replace(
      /\n*<!-- ship-it:children -->[\s\S]*?<!-- \/ship-it:children -->/,
      "",
    ) +
    "\n\n" +
    section;
  if (current.body !== body)
    await hub.api("issues/" + parent, "-X", "PATCH", "-f", "body=" + body);
}
