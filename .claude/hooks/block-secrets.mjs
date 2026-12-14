#!/usr/bin/env node
// PreToolUse guardrail (CLAUDE.md: never read, print or commit secrets).
// Reads the hook payload (JSON) from stdin. Exits 2 with a reason on stderr to block the tool
// call; exits 0 to allow it. Blocks:
//   - Read, Edit, Write, MultiEdit, Grep, Glob on credential and secret files;
//   - Bash / PowerShell commands that mention such a file, use `git commit --no-verify` (or -n),
//     or run `git commit` while a sensitive file is staged (or would be, with -a/--all).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const ALLOWED_ENV = new Set(['.env.example', '.env.template']);

/** Why a concrete path is sensitive, or null. Case-insensitive; works on / or \ paths. */
export function sensitivePath(raw) {
  if (!raw) return null;
  const path = String(raw).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  if (!path) return null;
  const segments = path.split('/');
  const base = segments[segments.length - 1];

  if (base === '.env' || (base.startsWith('.env.') && !ALLOWED_ENV.has(base))) return '.env file';
  if (/^credentials\./.test(base)) return 'credentials file';
  if (/^secrets\./.test(base)) return 'secrets file';
  if (/^service-account.*\.json$/.test(base)) return 'service account key';
  if (/zeebe.*secret/.test(base)) return 'Zeebe secret';
  if (/camunda.*credentials.*\.json$/.test(base)) return 'Camunda credentials';
  if (/client-secret/.test(base)) return 'client secret';
  if (segments.includes('.camunda')) return 'file in .camunda/';
  if (/\.(pem|key|p12|pfx|keystore|tfstate)$/.test(base) || /jks$/.test(base)) return 'key, certificate or keystore';
  if (segments.includes('.ssh')) return 'file in .ssh/';
  if (segments.includes('.aws')) return 'file in .aws/';
  if (/(^|\/)\.config\/gcloud(\/|$)/.test(path)) return 'file in .config/gcloud/';
  return null;
}

// Fragments that make a glob target secrets (e.g. **/.env*, *.pem, **/.ssh/**).
const GLOB_FRAGMENTS = [
  ['.env', '.env file'], ['credentials', 'credentials file'], ['secrets.', 'secrets file'],
  ['service-account', 'service account key'], ['secret', 'secret file'], ['.camunda', 'file in .camunda/'],
  ['.pem', 'key or certificate'], ['.key', 'key file'], ['.p12', 'keystore'], ['.pfx', 'keystore'],
  ['jks', 'keystore'], ['.keystore', 'keystore'], ['.tfstate', 'Terraform state'],
  ['.ssh', 'file in .ssh/'], ['.aws', 'file in .aws/'], ['gcloud', 'file in .config/gcloud/'],
];

/** Why a path or glob targets secrets, or null. */
export function sensitiveTarget(raw) {
  if (!raw) return null;
  const text = String(raw).replace(/\\/g, '/').toLowerCase();
  if (!/[*?[{]/.test(text)) return sensitivePath(text);
  const tail = text.split('/').pop();
  if (ALLOWED_ENV.has(tail)) return null;
  for (const [fragment, why] of GLOB_FRAGMENTS) if (text.includes(fragment)) return `${why} (glob ${raw})`;
  return null;
}

/** Splits a shell command into word-like tokens. */
const tokens = (command) => command.split(/[\s"'`=;|&<>(),]+/).filter(Boolean);

/** Git Bash style /d/dir → D:/dir on Windows, so git can run there. */
const nativePath = (p) => (process.platform === 'win32' ? p.replace(/^\/([a-z])\//i, '$1:/') : p);

function stagedSensitive(dir, includeUnstaged) {
  const run = (args) => {
    try {
      return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return '';
    }
  };
  const files = run(['diff', '--cached', '--name-only']).split('\n');
  if (includeUnstaged) files.push(...run(['diff', '--name-only']).split('\n'));
  return files.map((f) => f.trim()).filter(Boolean).find((f) => sensitivePath(f));
}

/** Why a shell command must be blocked, or null. */
export function checkCommand(command, cwd) {
  if (!command) return null;
  for (const t of tokens(command)) {
    const why = sensitiveTarget(t);
    if (why) return `the command references a ${why}: ${t}`;
  }
  // Each `git ... commit ...` segment, with the working directory a preceding `cd` set.
  let dir = cwd || process.cwd();
  for (const segment of command.split(/&&|\|\||;|\n/)) {
    const words = tokens(segment);
    if (words[0] === 'cd' && words[1]) {
      const target = resolve(nativePath(dir), nativePath(words[1]));
      if (existsSync(target)) dir = target;
      continue;
    }
    const gitAt = words.indexOf('git');
    if (gitAt < 0 || !words.slice(gitAt + 1).includes('commit')) continue;
    const args = words.slice(words.indexOf('commit', gitAt) + 1);
    if (args.includes('--no-verify') || args.includes('-n')) return 'git commit --no-verify (or -n) skips the commit hooks';
    const all = args.includes('--all') || args.some((a) => /^-[a-z]*a[a-z]*$/i.test(a));
    const file = stagedSensitive(nativePath(dir), all);
    if (file) return `git commit would include a sensitive file: ${file}`;
  }
  return null;
}

/** Why a tool call must be blocked, or null. */
export function check(payload) {
  const tool = payload?.tool_name ?? '';
  const input = payload?.tool_input ?? {};
  switch (tool) {
    case 'Read': case 'Edit': case 'Write': case 'MultiEdit': {
      const why = sensitiveTarget(input.file_path);
      return why && `${tool} targets a ${why}: ${input.file_path}`;
    }
    case 'Grep': {
      for (const field of ['path', 'glob']) {
        const why = sensitiveTarget(input[field]);
        if (why) return `Grep ${field} targets a ${why}`;
      }
      return null;
    }
    case 'Glob': {
      for (const field of ['pattern', 'path']) {
        const why = sensitiveTarget(input[field]);
        if (why) return `Glob ${field} targets a ${why}`;
      }
      return null;
    }
    case 'Bash': case 'PowerShell':
      return checkCommand(input.command, payload.cwd);
    default:
      return null;
  }
}

async function main() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    process.stderr.write('block-secrets: could not parse the hook payload; blocking to be safe.\n');
    process.exit(2);
  }
  const reason = check(payload);
  if (reason) {
    process.stderr.write(`Blocked by the secret-file guardrail (.claude/hooks/block-secrets.mjs): ${reason}. `
      + 'Credential and secret files must not be read, searched, edited or committed. Ask the user to handle them.\n');
    process.exit(2);
  }
  process.exit(0);
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('block-secrets.mjs')) {
  await main();
}
