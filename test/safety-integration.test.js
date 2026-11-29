// Cross-branch contract checks after merging the safety branches: the parser's heardAs/unlisted fields,
// the confirmable warnings in validateRecord, the "yes" voice command and the server's Save gate agree.
// Run with: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseTranscript, parseCommand, mergeRecords } from '../public/js/parser.js';
import { validateRecord, sanitizeRecord, buildReadBack, emptyRecord } from '../public/js/clinical.js';

const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));
const children = [];
const tmpDirs = [];
after(() => { children.forEach((c) => c.kill()); tmpDirs.forEach((d) => rmSync(d, { recursive: true, force: true })); });

function startServer() {
  const dataDir = mkdtempSync(join(tmpdir(), 'clinvox-integration-'));
  tmpDirs.push(dataDir);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER], {
      env: { PATH: process.env.PATH, PORT: '0', HOST: '127.0.0.1', LLM_API_KEY: '', DATA_DIR: dataDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(child);
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
      const m = out.match(/localhost:(\d+)/);
      if (m) resolve(`http://127.0.0.1:${m[1]}`);
    });
    child.on('exit', (code) => reject(new Error(`server exited (${code}): ${out}`)));
  });
}

const put = (base, id, record) => fetch(`${base}/api/visits/${id}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...record, id, confirmedAt: Date.now() }),
});

// What app.js handleCommand('acknowledge') does: confirm the warning just asked about (blocking[0]).
function sayYes(record) {
  assert.deepEqual(parseCommand('haan ji', record), { type: 'acknowledge' });
  const first = validateRecord(record).blocking[0];
  if (!first?.ack) return record;
  return { ...record, acknowledged: [...(record.acknowledged || []), first.key] };
}

test('an unlisted drug is kept under its own name, blocks Save until "yes", and the server agrees', async () => {
  const r = parseTranscript('Patient Meena, 40, anxiety; Lorazepam 1 mg at night for 5 days.');
  assert.equal(r.medications[0].drug, 'Lorazepam');
  assert.equal(r.medications[0].unlisted, true);
  const v = validateRecord(r);
  assert.equal(v.ok, false);
  assert.match(v.blocking[0].key, /^unlisted:0:/);
  assert.match(buildReadBack(r, v), /not in my drug list/);

  const base = await startServer();
  const refused = await put(base, 'v-unlisted', r);
  assert.equal(refused.status, 422, 'the server refuses an unconfirmed warning');

  const confirmed = sayYes(r);
  assert.equal(validateRecord(confirmed).ok, true);
  const saved = await put(base, 'v-unlisted', confirmed);
  assert.equal(saved.status, 200);
  const body = await saved.json();
  assert.deepEqual(body.acknowledged, confirmed.acknowledged, 'the confirmation is stored with the visit');
  assert.equal(body.medications[0].unlisted, true);
  assert.equal(body.medications[0].heardAs, 'Lorazepam');
});

test('two warnings need two "yes" answers; a missing detail is never confirmed by "yes"', () => {
  const r = parseTranscript('Patient Arun, 50, fever; Paracetamol 1000 mg four times a day for 3 days, 2 tablets per dose. Lorazepam 1 mg at night for 5 days.');
  let v = validateRecord(r);
  assert.equal(v.blocking.filter((b) => b.ack).length, 2);
  assert.match(buildReadBack(r, v), /2 warnings need your confirmation/);
  const once = sayYes(r);
  assert.equal(validateRecord(once).ok, false, 'one "yes" confirms one warning');
  assert.equal(validateRecord(sayYes(once)).ok, true);

  const missing = parseTranscript('Patient Kiran, 27; Lorazepam 1 mg at night.');
  v = validateRecord(missing);
  assert.equal(v.blocking[0].ack, undefined, 'the missing duration is asked first');
  assert.equal(validateRecord(sayYes(missing)).ok, false);
});

test('sanitizeRecord keeps every contract field, so the client and the server see the same record', () => {
  const r = parseTranscript('Patient Ravi, 30; amoxicilin 500 mg three times a day for 5 days, Lorazepam 1 mg at night for 5 days.');
  const keys = validateRecord(r).blocking.filter((b) => b.ack).map((b) => b.key);
  assert.ok(keys.some((k) => k.startsWith('snapped:0:')) && keys.some((k) => k.startsWith('unlisted:1:')), keys.join());
  const s = sanitizeRecord({ ...r, acknowledged: keys });
  assert.equal(s.medications[0].heardAs, 'amoxicilin');
  assert.equal(s.medications[0].unlisted, undefined);
  assert.equal(s.medications[1].unlisted, true);
  assert.deepEqual(s.acknowledged, keys);
  assert.equal(validateRecord(s).ok, true);
});

test('"stop X" said while adding more takes X off and records the advice; a stopped drug is never prescribed', () => {
  const base = mergeRecords(emptyRecord(), parseTranscript('Patient Raju, 60; Amlodipine 5 mg once daily, continue. Paracetamol 650 mg SOS.'));
  assert.equal(base.medications.length, 2);
  const extra = parseTranscript('Stop Amlodipine. Telmisartan 40 mg once daily, continue.', { expectName: false });
  assert.ok(!extra.medications.some((m) => m.drug === 'Amlodipine'));
  const merged = mergeRecords(base, extra);
  assert.deepEqual(merged.medications.map((m) => m.drug), ['Paracetamol', 'Telmisartan']);
  assert.ok(merged.advice.includes('Stop Amlodipine'));
  assert.equal(validateRecord(merged).ok, true);
});
