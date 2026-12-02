#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const { values } = parseArgs({
  options: {
    input: { type: "string", default: "." },
    output: { type: "string", default: "./captures" },
    format: { type: "string", default: "png" },
    quality: { type: "string", default: "90" },
    themes: { type: "string", default: "light,dark" },
  },
});
const input = path.resolve(values.input);
const output = path.resolve(values.output);
const format = values.format;
const quality = Number(values.quality);
const themes = new Set(values.themes.split(",").map((theme) => theme.trim()));

if (!["png", "jpg"].includes(format)) {
  throw new Error("--format must be png or jpg");
}
if (format === "jpg" && (!values.quality.trim() || !Number.isInteger(quality) || quality < 0 || quality > 100)) {
  throw new Error("--quality must be an integer from 0 to 100");
}
for (const theme of themes) {
  if (theme !== "light" && theme !== "dark") {
    throw new Error("--themes must be a non-empty list of light and/or dark");
  }
}

const files = (await fs.readdir(input))
  .filter((file) => file.endsWith(".html"))
  .sort();

if (!files.length) {
  throw new Error(`No HTML prototypes found in ${input}`);
}

await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch();

try {
  for (const file of files) {
    const mobile = file.toLowerCase().includes("mobile");
    const name = path.basename(file, ".html");
    for (const theme of themes) {
      const page = await browser.newPage({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
        deviceScaleFactor: mobile ? 3 : 2,
        colorScheme: theme,
      });
      await page.goto(pathToFileURL(path.join(input, file)).href, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts?.ready);
      const target = path.join(output, `${name}-${theme}.${format}`);
      await page.screenshot({
        path: target,
        fullPage: true,
        type: format === "jpg" ? "jpeg" : "png",
        ...(format === "jpg" ? { quality } : {}),
      });
      await page.close();
      console.log(target);
    }
  }
} finally {
  await browser.close();
}
