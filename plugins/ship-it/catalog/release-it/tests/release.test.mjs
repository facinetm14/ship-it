import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const skill = fileURLToPath(new URL('../', import.meta.url));
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'release-it-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const app = path.join(root, 'mobile');
  const bin = path.join(root, 'bin');
  const calls = path.join(root, 'calls');
  const env = { ...process.env, PATH: bin + path.delimiter + process.env.PATH, CALLS: calls };
  fs.mkdirSync(app);
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(root, '.gitignore'), 'node_modules/\nbin/\ncalls\n');
  fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), '');
  const expo = path.join(root, 'node_modules/expo');
  fs.mkdirSync(expo, { recursive: true });
  writeJson(path.join(expo, 'package.json'), { name: 'expo' });
  writeJson(path.join(app, 'package.json'), {
    version: '1.0.9', dependencies: { expo: '*', 'expo-updates': '*' }, scripts: { lint: 'lint' },
  });
  writeJson(path.join(app, 'app.json'), { expo: { version: '1.0.9' } });
  const easFile = path.join(app, 'eas.json');
  const eas = readJson(path.join(skill, 'templates/eas.json'));
  eas.submit.beta.ios.ascAppId = eas.submit.production.ios.ascAppId = '123456789';
  writeJson(easFile, eas);
  const stub = `const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.CALLS, args.join(' ') + '\\n');
if (args[0] === 'expo') {
  const variant = process.env.APP_VARIANT || 'production';
  console.log(JSON.stringify({name: 'App', version: '1.0.9', extra: {eas: {projectId: 'project'}},
    ios: {bundleIdentifier: 'com.example.app'}, android: {package: 'com.example.' + variant},
    runtimeVersion: {policy: 'fingerprint'}, updates: {url: 'https://example.test/updates'}}));
} else if (args.includes('whoami')) {
  if (process.env.DENY_EAS) process.exit(1);
  console.log('release-account');
}`;
  fs.writeFileSync(path.join(bin, 'stub.cjs'), stub);
  for (const name of ['npx', 'pnpm']) {
    if (process.platform === 'win32') {
      fs.writeFileSync(path.join(bin, name + '.cmd'), `@"${process.execPath}" "%~dp0stub.cjs" %*\r\n`);
    } else {
      fs.writeFileSync(path.join(bin, name), '#!' + process.execPath + '\n' + stub, { mode: 0o755 });
    }
  }

  function git(...args) {
    const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  }
  function commit(message) {
    git('add', '.');
    git('commit', '-qm', message);
  }
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Release test');
  git('config', 'user.email', 'test@example.invalid');
  commit('feat: add mobile app');
  function run(script, ...args) {
    const r = spawnSync(process.execPath, [path.join(skill, 'scripts', script + '.mjs'), ...args], { cwd: app, env, encoding: 'utf8' });
    if (r.error) throw r.error;
    return r;
  }
  function check(platform, mode, ...args) {
    fs.writeFileSync(calls, '');
    const r = run('preflight', '--platform', platform, '--mode', mode, '--tag-prefix', 'mobile-v', '--no-fetch', '--json', ...args);
    assert.ok(r.stdout, r.stderr);
    const report = JSON.parse(r.stdout);
    assert.equal(r.status, report.ok ? 0 : 1);
    return { ...report, calls: fs.readFileSync(calls, 'utf8').trim() };
  }
  return { app, root, eas, easFile, env, git, commit, run, check };
}

test('all binary destinations resolve using hoisted dependencies and a workspace lockfile', t => {
  const f = fixture(t);
  for (const [platform, mode, options, builds, submit] of [
    ['android', 'beta', [], ['preview'], undefined],
    ['android', 'beta', ['--play-closed'], ['preview', 'production'], 'beta'],
    ['android', 'production', [], ['production'], 'production'],
    ['ios', 'beta', [], ['production'], 'beta'],
    ['ios', 'production', [], ['production'], 'production'],
  ]) {
    const r = f.check(platform, mode, ...options);
    assert.equal(r.ok, true, JSON.stringify(r.results));
    assert.equal(r.facts.packageManager, 'pnpm');
    assert.deepEqual(r.facts.buildProfiles, builds);
    assert.equal(r.facts.submitProfile, submit);
    assert.match(r.calls, /run lint/);
    assert.match(r.calls, /expo-doctor/);
  }
});

test('unsafe production settings stop before any external tool or quality command', t => {
  const f = fixture(t);
  for (const android of [
    { track: 'production', releaseStatus: 'completed' },
    { track: 'internal', releaseStatus: 'inProgress', rollout: 0.05 },
    { track: 'production', releaseStatus: 'inProgress', rollout: 0.5 },
    { track: 'production', releaseStatus: 'inProgress' },
  ]) {
    f.eas.submit.production.android = android;
    writeJson(f.easFile, f.eas);
    f.commit('build: update rollout');
    const r = f.check('android', 'production');
    assert.equal(r.ok, false);
    assert.equal(r.results.find(x => x.id === 'eas_json').status, 'fail');
    assert.equal(r.calls, '');
  }
});

test('APK alone ignores Play credentials, closed testing checks the actual inherited destination', t => {
  const f = fixture(t);
  f.eas.submit.beta = { extends: 'production' };
  writeJson(f.easFile, f.eas);
  assert.equal(f.check('android', 'beta').ok, true);
  const invalid = f.check('android', 'beta', '--play-closed');
  assert.equal(invalid.ok, false);
  assert.equal(invalid.calls, '');
  f.eas.submit.beta.android = { track: 'alpha', releaseStatus: 'completed', serviceAccountKeyPath: 'missing.json' };
  writeJson(f.easFile, f.eas);
  assert.equal(f.check('android', 'beta', '--play-closed').results.find(x => x.id === 'play_credentials').status, 'fail');
});

test('inherited platform env determines whether the preview ID is distinct', t => {
  const f = fixture(t);
  f.eas.build.base = f.eas.build.preview;
  f.eas.build.preview = { extends: 'base' };
  writeJson(f.easFile, f.eas);
  assert.equal(f.check('android', 'beta').ok, true);
  f.eas.build.base.android.env = { APP_VARIANT: 'production' };
  writeJson(f.easFile, f.eas);
  const r = f.check('android', 'beta');
  assert.equal(r.results.find(x => x.id === 'preview_variant').status, 'fail');
  assert.doesNotMatch(r.calls, /eas-cli|run lint|expo-doctor/);
});

test('custom Gradle task producing an APK blocks the closed-test store build', t => {
  const f = fixture(t);
  f.eas.build.production.android.gradleCommand = ':app:assembleRelease';
  writeJson(f.easFile, f.eas);
  const r = f.check('android', 'beta', '--play-closed');
  assert.equal(r.ok, false);
  assert.equal(r.calls, '');
});

test('production preflight rejects quality and doctor skips', t => {
  const f = fixture(t);
  for (const option of ['--skip-quality', '--skip-doctor']) {
    const r = f.run('preflight', '--platform', 'ios', '--mode', 'production', option);
    assert.equal(r.status, 2);
  }
});

test('a production OTA reuses the released binary version without store credentials', t => {
  const f = fixture(t);
  delete f.eas.submit;
  writeJson(f.easFile, f.eas);
  f.commit('fix: correct update');
  f.git('tag', 'mobile-v1.0.9');
  const r = f.check('android', 'production', '--ota');
  assert.equal(r.ok, true, JSON.stringify(r.results));
  assert.equal(r.facts.nextTag, undefined);
  assert.equal(r.facts.channel, 'production');
  assert.match(r.calls, /run lint/);
});

test('manual promotion keeps the source tag check without scheduling a build or submit', t => {
  const f = fixture(t);
  delete f.eas.submit;
  writeJson(f.easFile, f.eas);
  f.commit('build: use Play Console');
  const r = f.check('android', 'production', '--promote');
  assert.equal(r.ok, true, JSON.stringify(r.results));
  assert.deepEqual(r.facts.buildProfiles, []);
  assert.equal(r.facts.submitProfile, undefined);
  assert.equal(r.facts.nextTag, 'mobile-v1.0.9');
  f.git('tag', r.facts.nextTag);
  assert.equal(f.check('android', 'production', '--promote').ok, false);
});

test('failed auth with a token blocks quality and doctor', t => {
  const f = fixture(t);
  Object.assign(f.env, { DENY_EAS: '1', EXPO_TOKEN: 'fixture' });
  const r = f.check('ios', 'beta');
  assert.equal(r.results.find(x => x.id === 'eas_auth').status, 'fail');
  assert.doesNotMatch(r.calls, /run lint|expo-doctor/);
});

test('production notes include changes already tested in beta and can be scoped to mobile', t => {
  const f = fixture(t);
  f.git('tag', 'mobile-v1.0.8');
  fs.writeFileSync(path.join(f.app, 'example'), '');
  f.commit('fix: align text');
  f.git('tag', 'mobile-v1.0.9-beta.1');
  fs.writeFileSync(path.join(f.root, 'web'), '');
  f.commit('feat: web checkout');
  f.git('tag', 'v9.0.0');
  const r = f.check('android', 'production');
  assert.equal(r.facts.lastTag, 'mobile-v1.0.8');
  const notes = f.run('release-notes', '--from', r.facts.lastTag, '--to', r.facts.commit, '--path', '.', '--json');
  assert.equal(notes.status, 0, notes.stderr);
  assert.equal(JSON.parse(notes.stdout).short, '• Align text');
});

test('version dry-run and invalid package manifest preserve the app version', t => {
  const f = fixture(t);
  const appFile = path.join(f.app, 'app.json');
  const pkgFile = path.join(f.app, 'package.json');
  const dry = f.run('bump-version', 'patch', '--dry-run');
  assert.equal(JSON.parse(dry.stdout).to, '1.1.0');
  assert.equal(readJson(appFile).expo.version, '1.0.9');
  fs.writeFileSync(pkgFile, '{');
  assert.equal(f.run('bump-version', 'patch').status, 1);
  assert.equal(readJson(appFile).expo.version, '1.0.9');
  writeJson(pkgFile, { version: '1.0.9' });
  assert.equal(f.run('bump-version', 'patch').status, 0);
  assert.equal(readJson(appFile).expo.version, '1.1.0');
  assert.equal(readJson(pkgFile).version, '1.1.0');
});
