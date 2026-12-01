#!/usr/bin/env node
/**
 * Build release notes from git history.
 *
 * Usage:
 *   node release-notes.mjs [--from <ref> | --all-history] [--tag-prefix <prefix>] [--to <ref>] [--path <path>]... [--max <chars>] [--cwd <dir>] [--json]
 *
 * Defaults: --from = latest tag matching <tag-prefix>* (tag-prefix: v), --to = HEAD, --max = 500 (Google Play limit).
 * Understands Conventional Commits (feat:, fix:, perf:, ...). Non-conventional
 * subjects are kept as "Other changes".
 *
 * Output (markdown, or JSON with --json):
 *   - full changelog grouped by type (for the team / git tag message)
 *   - short user-facing notes, at most --max characters (for Play / TestFlight / testers)
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const argv = process.argv.slice(2);
const opts = { to: 'HEAD', max: 500, cwd: process.cwd(), json: false, tagPrefix: 'v', paths: [] };
function usageError(message) {
  console.error(message);
  process.exit(2);
}
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const value = () => {
    const v = argv[++i];
    if (!v || v.startsWith('-')) usageError(`Missing value for ${a}`);
    return v;
  };
  if (a === '--from') opts.from = value();
  else if (a === '--all-history') opts.allHistory = true;
  else if (a === '--tag-prefix') opts.tagPrefix = value();
  else if (a === '--to') opts.to = value();
  else if (a === '--max') opts.max = Number(value());
  else if (a === '--cwd') opts.cwd = path.resolve(value());
  else if (a === '--path') opts.paths.push(value());
  else if (a === '--json') opts.json = true;
  else usageError(`Unknown option: ${a}`);
}
if (opts.from && opts.allHistory) usageError('Choose --from or --all-history');
if (!Number.isSafeInteger(opts.max) || opts.max < 1) usageError('--max must be a positive integer');

const git = (...args) => {
  const r = spawnSync('git', args, { cwd: opts.cwd, encoding: 'utf8' });
  return { code: r.status, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
};

if (git('rev-parse', '--is-inside-work-tree').out !== 'true') {
  console.error('Not a git repository.');
  process.exit(1);
}

if (!opts.from && !opts.allHistory) {
  const d = git('describe', '--tags', '--abbrev=0', '--match', `${opts.tagPrefix}*`, opts.to);
  opts.from = d.code === 0 ? d.out : null;
}

const range = opts.from ? `${opts.from}..${opts.to}` : opts.to;
const log = git('log', '--no-merges', '--pretty=format:%h%x1f%s', range, '--', ...opts.paths);
if (log.code !== 0) {
  console.error(log.err || 'git log failed');
  process.exit(1);
}

const GROUPS = {
  feat: 'New features',
  fix: 'Bug fixes',
  perf: 'Performance',
  other: 'Other changes',
  internal: 'Internal',
};
const INTERNAL_TYPES = new Set(['chore', 'ci', 'build', 'docs', 'test', 'tests', 'refactor', 'style', 'revert']);

const grouped = Object.fromEntries(Object.keys(GROUPS).map((k) => [k, []]));
const re = /^(\w+)(\([^)]*\))?(!)?:\s*(.+)$/;

for (const line of log.out.split('\n').filter(Boolean)) {
  const [hash, subject] = line.split('\x1f');
  if (/^chore\(release\)/i.test(subject)) continue;
  const m = subject.match(re);
  let type = 'other';
  let text = subject;
  if (m) {
    const t = m[1].toLowerCase();
    text = m[4];
    type = t === 'feat' || t === 'feature' ? 'feat' : t === 'fix' || t === 'bugfix' ? 'fix' : t === 'perf' ? 'perf' : INTERNAL_TYPES.has(t) ? 'internal' : 'other';
    if (m[3]) text = `${text} (breaking)`;
  }
  text = text.charAt(0).toUpperCase() + text.slice(1);
  grouped[type].push({ hash, text });
}

// Full changelog
let full = `## Changes ${opts.from ? `since ${opts.from}` : '(all history)'}\n`;
let any = false;
for (const [k, title] of Object.entries(GROUPS)) {
  if (!grouped[k].length) continue;
  any = true;
  full += `\n### ${title}\n` + grouped[k].map((c) => `- ${c.text} (${c.hash})`).join('\n') + '\n';
}
if (!any) full += '\n_No commits in range._\n';

// Short user-facing notes, bounded by --max characters.
const items = ['feat', 'fix', 'perf', 'other'].flatMap(k => grouped[k].map(c => `• ${c.text}`));
let short = items.join('\n');
if (short.length > opts.max) {
  const completeItems = short.lastIndexOf('\n', opts.max);
  // Preserve whole bullets when possible. A single long subject still gets a useful excerpt.
  short = completeItems > 0 ? short.slice(0, completeItems) : short.slice(0, opts.max - 1).replace(/[\uD800-\uDBFF]$/u, '') + '…';
}

const result = {
  from: opts.from ?? null,
  to: opts.to,
  counts: Object.fromEntries(Object.entries(grouped).map(([k, v]) => [k, v.length])),
  full,
  short,
  shortLength: short.length,
};

if (opts.json) console.log(JSON.stringify(result, null, 2));
else console.log(`${full}\n## Short notes (${short.length}/${opts.max} chars)\n\n${short}\n`);
