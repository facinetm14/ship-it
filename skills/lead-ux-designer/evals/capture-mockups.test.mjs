import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const script = fileURLToPath(new URL("../scripts/capture-mockups.mjs", import.meta.url));

test("capture keeps source files and honors the requested theme and format", async (t) => {
  const fixture = await mkdtemp(path.join(tmpdir(), "mockup-test-"));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const input = path.join(fixture, "input");
  const output = path.join(fixture, "output");
  await mkdir(input);
  const html = '<link rel="stylesheet" href="existing.css"><button>Confirm pickup</button>';
  const css = "button { color: navy }";
  await writeFile(path.join(input, "pickup-mobile.html"), html);
  await writeFile(path.join(input, "existing.css"), css);
  const capture = (...args) => run(process.execPath, [script, "--input", input, "--output", output, ...args]);

  for (const themes of ["", " , "]) {
    await assert.rejects(capture("--themes", themes), /--themes must be a non-empty list/);
  }
  await assert.rejects(capture("--cleanup"), /Unknown option/);
  assert.deepEqual(await readdir(fixture), ["input"]);

  await capture("--themes", "light", "--format", "jpg", "--quality", "90");
  assert.deepEqual(await readdir(output), ["pickup-mobile-light.jpg"]);
  const jpeg = await readFile(path.join(output, "pickup-mobile-light.jpg"));
  assert.deepEqual([...jpeg.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  assert.equal(await readFile(path.join(input, "pickup-mobile.html"), "utf8"), html);
  assert.equal(await readFile(path.join(input, "existing.css"), "utf8"), css);
});
