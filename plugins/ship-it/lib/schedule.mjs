import fs from "node:fs";
import path from "node:path";
import { lock, read, sleep } from "./system.mjs";
import { github, leaves, prerequisites } from "./github.mjs";
import { selectSpecs } from "./policy.mjs";
import { claim, worker, runDir } from "./worker.mjs";
const state = (r, id) => path.join(runDir(r, id), "state.json");
export async function schedule(
  r,
  ids,
  jobs = 3,
  { connect = github, work = worker, delay = () => sleep(15000), onNotice = console.error } = {},
) {
  const { specs, notice } = selectSpecs(ids);
  if (notice) onNotice(notice);
  const release = await lock(
    r.store + "\0scheduler:" + specs.slice().sort().join(","),
  );
  if (!release) throw Error("These specs already have a scheduler");
  const active = new Map();
  try {
    const hub = await connect(r.root);
    for (;;) {
      const groups = [];
      for (const parent of specs) {
        const children = await hub.list("issues/" + parent + "/sub_issues");
        if (!children.length)
          throw Error("No child tickets on spec #" + parent);
        groups.push(
          (await leaves(children, hub.list))
            .filter((t) => t.state === "open")
            .map((t) => String(t.number)),
        );
      }
      let pending = false;
      for (let i = 0; i < Math.max(...groups.map((g) => g.length)); i++)
        for (const group of groups) {
          const id = group[i];
          if (!id) continue;
          const f = state(r, id),
            s = fs.existsSync(f) ? read(f) : {};
          if (s.stage === "ready" || (s.error && !active.has(id))) continue;
          pending = true;
          if (active.has(id) || active.size >= jobs) continue;
          const deps = await prerequisites(hub, id);
          if (
            !(await Promise.all(deps.map((dep) => hub.merged(dep)))).every(
              Boolean,
            )
          )
            continue;
          const lease = await claim(r, id);
          if (!lease) continue;
          active.set(
            id,
            work(r, id, { hub, slot: lease.slot })
              .catch((e) => console.error("#" + id, e.message))
              .finally(() => {
                lease.release();
                active.delete(id);
              }),
          );
        }
      if (!pending && !active.size) return;
      await delay();
    }
  } finally {
    await Promise.allSettled(active.values());
    release();
  }
}
