#!/usr/bin/env node
// One-time setup after cloning. Safe to run again: each step skips what is already done.
//
//   node scripts/setup.mjs            check tools, create infra/.env, install dependencies, start Docker stack
//   node scripts/setup.mjs --no-start same, without starting the Docker stack
//   node scripts/setup.mjs --e2e      also download the Chromium browser for the Playwright smoke test
//
// Needs Docker, Java 21 and Node ^20.19 or >=22.12. It never prints passwords: the ones it
// generates go straight into infra/.env, which git ignores.
import { spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------- pure helpers (tested in setup.test.mjs) ----------

/** Major version from `java -version` output ("21.0.5" -> 21, "1.8.0" -> 8), or null. */
export function parseJavaMajor(output) {
  const m = /version "(\d+)(?:\.(\d+))?/.exec(output ?? '');
  if (!m) return null;
  const first = Number(m[1]);
  return first === 1 && m[2] ? Number(m[2]) : first;
}

/** Vite 8 needs Node ^20.19.0 or >=22.12.0. */
export function nodeVersionOk(version) {
  const [major, minor] = version.replace(/^v/, '').split('.').map(Number);
  if (major === 20) return minor >= 19;
  if (major === 22) return minor >= 12;
  return major > 22;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/**
 * Random password of letters and digits only. Docker Compose and Spring read infra/.env with
 * different rules for quotes, `$` and `\`, so plain characters keep both reading the same value.
 */
export function generatePassword(length = 24) {
  let s = '';
  for (let i = 0; i < length; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

const KEY_LINE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;

/** Keys defined in an env file, in order. Comments and blank lines are skipped. */
export function envKeys(text) {
  return text
    .split(/\r?\n/)
    .map((line) => KEY_LINE.exec(line.trim()))
    .filter(Boolean)
    .map((m) => m[1]);
}

/** The example file with every value replaced by newValue(key); comments and order kept. */
export function buildEnv(exampleText, newValue = () => generatePassword()) {
  return exampleText
    .split(/\r?\n/)
    .map((line) => {
      const m = KEY_LINE.exec(line.trim());
      return m ? `${m[1]}=${newValue(m[1])}` : line;
    })
    .join('\n');
}

/** Keys from the example that envText lacks or leaves empty. Values are not returned. */
export function missingKeys(exampleText, envText) {
  const present = new Set(
    envText
      .split(/\r?\n/)
      .map((line) => KEY_LINE.exec(line.trim()))
      .filter((m) => m && m[2].trim() !== '')
      .map((m) => m[1]),
  );
  return envKeys(exampleText).filter((k) => !present.has(k));
}

/** Keys whose value in envText is still the example's placeholder. Values are not returned. */
export function placeholderKeys(exampleText, envText) {
  const values = (text) =>
    new Map(
      text
        .split(/\r?\n/)
        .map((line) => KEY_LINE.exec(line.trim()))
        .filter(Boolean)
        .map((m) => [m[1], m[2].trim()]),
    );
  const placeholders = values(exampleText);
  const actual = values(envText);
  return [...placeholders].filter(([k, v]) => v !== '' && actual.get(k) === v).map(([k]) => k);
}

// ---------- the setup run ----------

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const IS_WINDOWS = process.platform === 'win32';
const COMPOSE = ['compose', '-f', join(ROOT, 'infra', 'docker-compose.yml')];
const ENV_FILE = join(ROOT, 'infra', '.env');
const ENV_EXAMPLE = join(ROOT, 'infra', '.env.example');
const CAMUNDA_CONTAINER = 'claims-camunda';
const POSTGRES_VOLUME = 'claim-processing_postgres-data';
const PORTS = { 5432: 'Postgres', 8080: 'Camunda web/REST', 26500: 'Camunda gRPC', 9600: 'Camunda health', 8081: 'backend', 5173: 'frontend dev server' };

const problems = [];
const warnings = [];

function step(title) {
  console.log(`\n== ${title}`);
}
function ok(msg) {
  console.log(`   ok    ${msg}`);
}
function warn(msg) {
  console.log(`   warn  ${msg}`);
  warnings.push(msg);
}
function fail(msg) {
  console.log(`   FAIL  ${msg}`);
  problems.push(msg);
}

/** Quotes one argument for a cmd.exe command line (only fixed strings and paths reach it). */
function cmdQuote(s) {
  return /[\s"&|<>^()]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Runs a fixed command (no user input reaches it). Output is captured unless inherit is set.
 * On Windows, npm, npx and mvnw are .cmd files, which Node can only start through cmd.exe;
 * docker and java are .exe and start directly.
 */
function run(cmd, args, { cwd = ROOT, inherit = false } = {}) {
  const options = { cwd, encoding: 'utf8', stdio: inherit ? 'inherit' : 'pipe' };
  const viaCmd = IS_WINDOWS && (cmd === 'npm' || cmd === 'npx' || cmd.toLowerCase().endsWith('.cmd'));
  const r = viaCmd
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', `"${[cmd, ...args].map(cmdQuote).join(' ')}"`], {
        ...options,
        windowsVerbatimArguments: true,
      })
    : spawnSync(cmd, args, options);
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}`, error: r.error };
}

function portFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '127.0.0.1');
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function checkTools() {
  step('Checking tools');
  if (nodeVersionOk(process.version)) ok(`Node ${process.version}`);
  else fail(`Node ${process.version} is too old: Vite needs ^20.19 or >=22.12`);

  const java = run('java', ['-version']);
  const major = java.error ? null : parseJavaMajor(java.out);
  if (major === null) fail('Java not found: install JDK 21 and put it on PATH');
  else if (major < 21) fail(`Java ${major} found: the backend needs Java 21 or newer`);
  else ok(`Java ${major}`);

  const docker = run('docker', ['info', '--format', '{{.ServerVersion}}']);
  if (docker.error) fail('Docker not found: install Docker Desktop (or Docker Engine)');
  else if (docker.code !== 0) fail('Docker is installed but not running: start Docker Desktop');
  else ok(`Docker ${docker.out.trim()}`);

  if (docker.code === 0) {
    const compose = run('docker', ['compose', 'version', '--short']);
    if (compose.code === 0) ok(`Docker Compose ${compose.out.trim()}`);
    else fail('Docker Compose v2 not found (`docker compose`)');
  }
}

function stackRunning() {
  const r = run('docker', ['inspect', '-f', '{{.State.Running}}', CAMUNDA_CONTAINER]);
  return r.code === 0 && r.out.trim() === 'true';
}

async function checkPorts() {
  step('Checking ports');
  const ours = stackRunning();
  for (const [port, what] of Object.entries(PORTS)) {
    const usedByStack = ours && ['5432', '8080', '26500', '9600'].includes(port);
    if (usedByStack) continue;
    if (await portFree(Number(port))) ok(`${port} free (${what})`);
    else warn(`port ${port} (${what}) is in use: stop whatever holds it before starting that part`);
  }
  if (ours) ok('the claim-processing Docker stack is already running (its ports are in use by it)');
}

/** Returns true if this run created infra/.env. Never prints values. */
function ensureEnvFile() {
  step('Local credentials (infra/.env)');
  const example = readFileSync(ENV_EXAMPLE, 'utf8');
  if (!existsSync(ENV_FILE)) {
    writeFileSync(ENV_FILE, buildEnv(example), { encoding: 'utf8', mode: 0o600 });
    ok('created infra/.env with new random passwords. Nothing to edit: it is ready to use.');
    ok('the passwords are not printed and the file is git-ignored; the Camunda login is CAMUNDA_DEMO_PASSWORD in it');
    return true;
  }
  const current = readFileSync(ENV_FILE, 'utf8');
  const missing = missingKeys(example, current);
  const placeholders = placeholderKeys(example, current);
  if (missing.length) fail(`infra/.env lacks a value for: ${missing.join(', ')}. Add them (see infra/.env.example)`);
  if (placeholders.length) {
    warn(
      `infra/.env still uses the published example value for: ${placeholders.join(', ')}. ` +
        'Replace them with your own (letters, digits and dashes), or delete infra/.env and run this again ' +
        'to generate random ones. If Postgres has already started with them, reset it afterwards: ' +
        'docker compose -f infra/docker-compose.yml down -v (deletes all demo data)',
    );
  }
  if (!missing.length && !placeholders.length) ok('infra/.env exists and sets every key; left as is');
  return false;
}

function warnIfVolumePredatesEnv(createdEnv) {
  if (!createdEnv) return;
  const volume = run('docker', ['volume', 'inspect', POSTGRES_VOLUME]);
  if (volume.code === 0) {
    warn(
      `Postgres volume ${POSTGRES_VOLUME} already exists and keeps the passwords it was created with, ` +
        'so the new ones in infra/.env will not match. Either put the old passwords into infra/.env, ' +
        'or reset the stack (deletes all demo data): docker compose -f infra/docker-compose.yml down -v',
    );
  }
}

function installDependencies(withE2e) {
  step('Installing dependencies');
  const npm = (dir, label) => {
    const where = join(ROOT, dir);
    const args = existsSync(join(where, 'package-lock.json')) ? ['ci', '--no-audit', '--no-fund'] : ['install', '--no-audit', '--no-fund'];
    console.log(`   ...   npm ${args[0]} in ${dir} (${label})`);
    const r = run('npm', args, { cwd: where });
    if (r.code === 0) ok(`${dir} dependencies installed`);
    else fail(`npm ${args[0]} failed in ${dir}:\n${r.out.split('\n').slice(-8).join('\n')}`);
  };
  npm('frontend', 'UI');
  npm('.claude/skills/bpmn-modeler/scripts', 'BPMN lint');

  // Absolute path: Windows may be set not to run programs from the current folder.
  const mvnw = join(ROOT, 'backend', IS_WINDOWS ? 'mvnw.cmd' : 'mvnw');
  console.log('   ...   backend: downloading Maven dependencies and compiling (first time takes a few minutes)');
  const mvn = run(mvnw, ['-q', '-DskipTests', 'test-compile'], { cwd: join(ROOT, 'backend') });
  if (mvn.code === 0) ok('backend compiles');
  else fail(`backend build failed:\n${mvn.out.split('\n').slice(-12).join('\n')}`);

  if (withE2e) {
    console.log('   ...   Playwright Chromium (about 150 MB)');
    const pw = run('npx', ['playwright', 'install', 'chromium'], { cwd: join(ROOT, 'frontend') });
    if (pw.code === 0) ok('Playwright Chromium installed');
    else fail(`Playwright browser install failed:\n${pw.out.split('\n').slice(-6).join('\n')}`);
  }
}

async function startStack() {
  step('Starting the Docker stack (Postgres + Camunda)');
  const up = run('docker', [...COMPOSE, 'up', '-d']);
  if (up.code !== 0) {
    fail(`docker compose up failed:\n${up.out.split('\n').slice(-8).join('\n')}`);
    return;
  }
  console.log('   ...   waiting for Camunda to become healthy (usually 1-2 minutes)');
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    const r = run('docker', ['inspect', '-f', '{{.State.Health.Status}}', CAMUNDA_CONTAINER]);
    const status = r.out.trim();
    if (status === 'healthy') {
      ok('Camunda is healthy: Operate and Tasklist at http://localhost:8080');
      return;
    }
    if (status === 'unhealthy') break;
    await sleep(5000);
  }
  fail(`Camunda did not become healthy. Check: docker compose -f infra/docker-compose.yml logs orchestration`);
}

function nextSteps(started) {
  const mvnw = IS_WINDOWS ? '.\\mvnw.cmd' : './mvnw';
  console.log('\n== Next: start the app (two terminals, from the repo root)');
  if (!started) console.log('   0. docker compose -f infra/docker-compose.yml up -d   (wait until orchestration is healthy)');
  console.log(`   1. cd backend  && ${mvnw} spring-boot:run "-Dspring-boot.run.profiles=demo"   # API on :8081`);
  console.log('   2. cd frontend && npm run dev                                          # UI on http://localhost:5173');
  console.log('   Pick a user in "Acting as". Camunda Operate login: user "demo", password CAMUNDA_DEMO_PASSWORD in infra/.env.');
  console.log('   Demo script and tests: README.md');
}

async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--help') || args.has('-h')) {
    console.log('Usage: node scripts/setup.mjs [--no-start] [--e2e]');
    return;
  }
  const start = !args.has('--no-start');

  checkTools();
  if (problems.length) {
    console.log('\nFix the problems above, then run this again.');
    process.exitCode = 1;
    return;
  }
  await checkPorts();
  const createdEnv = ensureEnvFile();
  warnIfVolumePredatesEnv(createdEnv);
  installDependencies(args.has('--e2e'));
  if (start && !problems.length) await startStack();

  if (problems.length) {
    console.log(`\nSetup finished with ${problems.length} problem(s), listed above as FAIL. Fix them and run this again.`);
    process.exitCode = 1;
    return;
  }
  console.log(`\nSetup complete${warnings.length ? ` with ${warnings.length} warning(s) above` : ''}.`);
  nextSteps(start);
}

// Run only when executed directly, not when imported by the tests.
if (process.argv[1] && fileURLToPath(import.meta.url) === join(process.argv[1])) {
  main();
}
