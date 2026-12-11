// The Docker image (used by `docker compose up` and by the Render live site) copies only the files the
// Dockerfile names. A root-level module that server.js imports but the Dockerfile leaves out crashes the
// server at start-up, so check that every one of them is copied.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');

test('the Dockerfile copies every root-level module the server imports', () => {
  const copied = read('Dockerfile').split('\n').filter((l) => /^COPY\s/.test(l)).flatMap((l) => l.trim().split(/\s+/).slice(1, -1));
  assert.ok(copied.includes('public'), 'public/ is copied');
  const imported = [...read('server.js').matchAll(/from\s+'\.\/([^'/]+\.js)'/g)].map((m) => m[1]);
  assert.ok(imported.includes('server-speech.js'), 'server.js imports server-speech.js');
  for (const file of imported) assert.ok(copied.includes(file), `Dockerfile must COPY ${file}`);
  for (const file of ['server-speech.js']) {
    for (const m of read(file).matchAll(/from\s+'\.\/([^'/]+\.js)'/g)) assert.ok(copied.includes(m[1]), `Dockerfile must COPY ${m[1]} (imported by ${file})`);
  }
});
