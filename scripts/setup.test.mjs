// Tests for the decision-making parts of scripts/setup.mjs. Run: node --test scripts/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseJavaMajor,
  nodeVersionOk,
  generatePassword,
  envKeys,
  buildEnv,
  missingKeys,
  placeholderKeys,
} from './setup.mjs';

test('reads the Java major version from `java -version` output', () => {
  assert.equal(parseJavaMajor('openjdk version "21.0.5" 2024-10-15\nOpenJDK Runtime Environment'), 21);
  assert.equal(parseJavaMajor('java version "17.0.2" 2022-01-18 LTS'), 17);
  assert.equal(parseJavaMajor('openjdk version "1.8.0_402"'), 8);
  assert.equal(parseJavaMajor('command not found'), null);
});

test('accepts only the Node versions Vite 8 supports (^20.19 or >=22.12)', () => {
  for (const ok of ['v20.19.0', 'v20.20.1', 'v22.12.0', 'v24.1.0']) assert.equal(nodeVersionOk(ok), true, ok);
  for (const bad of ['v18.20.0', 'v20.18.3', 'v21.7.0', 'v22.11.0']) assert.equal(nodeVersionOk(bad), false, bad);
});

test('generates passwords of letters and digits only, different each time', () => {
  const a = generatePassword(24);
  const b = generatePassword(24);
  assert.match(a, /^[A-Za-z0-9]{24}$/);
  assert.notEqual(a, b);
});

const example = [
  '# comment line stays',
  'POSTGRES_PASSWORD=change-me-postgres',
  '',
  'CAMUNDA_DB_PASSWORD=change-me-camunda',
  '  # indented comment',
  'CLAIMS_DB_PASSWORD=change-me-claims',
].join('\n');

test('lists the keys an env file defines, ignoring comments and blank lines', () => {
  assert.deepEqual(envKeys(example), ['POSTGRES_PASSWORD', 'CAMUNDA_DB_PASSWORD', 'CLAIMS_DB_PASSWORD']);
});

test('builds .env from the example: every value replaced, comments and order kept', () => {
  let n = 0;
  const env = buildEnv(example, () => `pw${++n}`);
  assert.equal(
    env,
    [
      '# comment line stays',
      'POSTGRES_PASSWORD=pw1',
      '',
      'CAMUNDA_DB_PASSWORD=pw2',
      '  # indented comment',
      'CLAIMS_DB_PASSWORD=pw3',
    ].join('\n'),
  );
  assert.ok(!env.includes('change-me'));
});

test('reports keys from the example that an existing .env lacks', () => {
  assert.deepEqual(missingKeys(example, 'POSTGRES_PASSWORD=x\nCLAIMS_DB_PASSWORD=y\n'), ['CAMUNDA_DB_PASSWORD']);
  assert.deepEqual(missingKeys(example, 'POSTGRES_PASSWORD=x\nCAMUNDA_DB_PASSWORD=z\nCLAIMS_DB_PASSWORD=y'), []);
});

test('reports keys still set to the example placeholder value', () => {
  const copied = 'POSTGRES_PASSWORD=change-me-postgres\nCAMUNDA_DB_PASSWORD=Xy7real\nCLAIMS_DB_PASSWORD=change-me-claims\n';
  assert.deepEqual(placeholderKeys(example, copied), ['POSTGRES_PASSWORD', 'CLAIMS_DB_PASSWORD']);
  assert.deepEqual(placeholderKeys(example, buildEnv(example)), []);
});

test('a key with an empty value counts as missing', () => {
  assert.deepEqual(missingKeys(example, 'POSTGRES_PASSWORD=\nCAMUNDA_DB_PASSWORD=z\nCLAIMS_DB_PASSWORD=y'), ['POSTGRES_PASSWORD']);
});

test('Docker Compose publishes every port on 127.0.0.1 only, not on the network', async () => {
  const { readFileSync } = await import('node:fs');
  const compose = readFileSync(new URL('../infra/docker-compose.yml', import.meta.url), 'utf8');
  const published = [...compose.matchAll(/^\s*-\s*"([^"]+)"/gm)].map((m) => m[1]).filter((p) => /^\S*\d+:\d+$/.test(p));
  assert.ok(published.length >= 4, `expected the published ports, found ${published.join(', ')}`);
  for (const p of published) assert.match(p, /^127\.0\.0\.1:\d+:\d+$/, `port ${p} is reachable from the network`);
});
