// Regression tests for the failures testers found on the integrated safety batch:
// a strength read as a duration ("Dolo 650 din mein teen baar"), no check on implausible durations,
// "not on an empty stomach" read as "before food", stops after a dosing code, duplicate orders merged,
// a replaced medicine kept, correction words taken for drug names, dropped diet advice, compound commands.
// Run with: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseTranscript, parseCommand } from '../public/js/parser.js';
import { validateRecord, buildReadBack } from '../public/js/clinical.js';

// The draft app.js builds from a dictation: transcript kept, nothing confirmed yet.
const said = (text) => ({ ...parseTranscript(text), transcript: text, acknowledged: [] });
const meds = (r) => r.medications.map((m) => [m.drug, m.strength, m.unit, m.frequency, m.durationDays]);
const ackKeys = (v) => v.blocking.filter((b) => b.ack).map((b) => b.key);

// app.js handleCommand 'updateMed', reduced to the fields these tests need.
function applyUpdate(record, cmd) {
  assert.equal(cmd.type, 'updateMed');
  const m = record.medications[cmd.index];
  const n = cmd.med;
  if (n.strength != null) { m.strength = n.strength; if (n.unit) { m.unit = n.unit; m.unitAssumed = Boolean(n.unitAssumed); } }
  if (n.frequency) m.frequency = n.frequency;
  if (n.durationDays != null) { m.durationDays = n.durationDays; m.ongoing = false; }
  return record;
}

test('a number before "din mein N baar" / "roju N sarlu" / "roju okasari" is the strength, not the duration', () => {
  for (const text of [
    'Patient Mohan, 48; Dolo 650 din mein teen baar paanch din.',
    'Patient Mohan, 48; Paracetamol 650 din mein teen baar paanch din',
    'Patient Mohan, 48; Dolo 650 roju moodu sarlu, aidu rojulu',
    'Patient Mohan, 48 saal, teen din se bukhar; Dolo 650 din mein teen baar paanch din ke liye, aaram karein.',
  ]) {
    const r = said(text);
    assert.deepEqual(meds(r), [['Paracetamol', 650, 'mg', 'three times daily', 5]], text);
    assert.equal(validateRecord(r).ok, true, text);
  }
  assert.deepEqual(meds(said('Patient Mohan, 48; Telma 40 roju okasari 30 rojulu')), [['Telmisartan', 40, 'mg', 'once daily', 30]]);
  assert.deepEqual(meds(said('Patient Mohan, 48; Paracetamol 650 mg roju rendu sarlu 5 rojulu')), [['Paracetamol', 650, 'mg', 'twice daily', 5]]);
  // Real durations right before a frequency are untouched.
  assert.deepEqual(meds(said('Patient Mohan, 48; Amoxicillin 500 mg for 5 days 3 times a day')), [['Amoxicillin', 500, 'mg', 'three times daily', 5]]);
  assert.deepEqual(meds(said('Patient Mohan, 48; Paracetamol 650 mg 5 din, din mein teen baar')), [['Paracetamol', 650, 'mg', 'three times daily', 5]]);
  assert.deepEqual(meds(said('Patient Mohan, 48; Amoxicillin 500 mg moodu rojulu roju moodu sarlu')), [['Amoxicillin', 500, 'mg', 'three times daily', 3]]);
});

test('an implausible duration needs the doctor\'s confirmation (also after a voice fix of the strength)', () => {
  // "650 din" said as the duration: saveable before; now blocked until confirmed.
  const r = said('Patient Mohan, 48; Dolo 650 mg din mein teen baar 650 din.');
  assert.deepEqual(meds(r), [['Paracetamol', 650, 'mg', 'three times daily', 650]]);
  let v = validateRecord(r);
  assert.equal(v.ok, false);
  assert.deepEqual(ackKeys(v), ['duration:0:Paracetamol']);
  assert.match(buildReadBack(r, v), /Paracetamol for 650 days\. Is that duration correct\?/);
  v = validateRecord({ ...r, acknowledged: ['duration:0:Paracetamol'] });
  assert.equal(v.ok, true, 'the doctor can confirm it');
  assert.ok(v.warnings.some((w) => /650 days.*confirmed by doctor/.test(w.message)));

  // Duration equal to the strength: "Telma 40 roju" (no other duration), then "Telmisartan 40 mg".
  const t = said('Patient Mohan, 48; Telma 40 roju');
  applyUpdate(t, parseCommand('Telmisartan 40 mg', t));
  t.medications[0].frequency = 'once daily';
  assert.deepEqual(meds(t), [['Telmisartan', 40, 'mg', 'once daily', 40]]);
  assert.deepEqual(ackKeys(validateRecord(t)), ['duration:0:Telmisartan']);

  // Longer than 180 days; 6 months and ordinary short courses are not flagged.
  assert.deepEqual(ackKeys(validateRecord(said('Patient Om, 50; Metformin 500 mg BD for 7 months'))), ['duration:0:Metformin']);
  for (const text of [
    'Patient Om, 50; Metformin 500 mg BD for 6 months',
    'Patient Om, 50; Prednisolone 5 mg once daily for 5 days',
    'Patient Om, 50; Cetirizine 10 mg at night for 10 days',
  ]) assert.equal(validateRecord(said(text)).ok, true, text);
  // "Continue" is not a fixed duration.
  assert.equal(validateRecord(said('Patient Om, 50; Telmisartan 40 mg OD continue')).ok, true);
});

test('"not on an empty stomach" / "khali pet nahi" is after food, never before food', () => {
  for (const [text, drug] of [
    ['Patient Om, 40; Paracetamol 650 mg twice daily for 3 days, not on empty stomach, no driving for 2 days', 'Paracetamol'],
    ['Patient Om, 40; Ibuprofen 400 mg twice daily for 3 days, khali pet nahi, review after 5 days', 'Ibuprofen'],
    ['Patient Om, 40; Ibuprofen 400 mg BD for 3 days, do not take on an empty stomach', 'Ibuprofen'],
    ['Patient Om, 40; Ibuprofen 400 mg BD 3 din khali pet mat lena', 'Ibuprofen'],
    ['Patient Om, 40; Ibuprofen 400 mg BD 3 din, khali pet par na lein', 'Ibuprofen'],
    ['Patient Om, 40; Ibuprofen 400 mg BD for 3 days parakadupuna vaddu', 'Ibuprofen'],
  ]) {
    const m = said(text).medications.find((x) => x.drug === drug);
    assert.equal(m.instructions, 'after food', text);
  }
  const r = said('Patient Om, 40; Paracetamol 650 mg twice daily for 3 days, not on empty stomach, no driving for 2 days');
  assert.deepEqual(r.advice, ['No driving for 2 days']);
  // Without a negation it is still before food.
  assert.equal(said('Patient Lata, 60; Pantoprazole 40 mg OD khali pet 14 din').medications[0].instructions, 'before food');
  assert.equal(said('Patient Lata, 60; Pantoprazole 40 mg OD parakadupuna 14 rojulu').medications[0].instructions, 'before food');
  assert.equal(said('Patient Lata, 60; Pantoprazole 40 mg once daily on empty stomach for 14 days').medications[0].instructions, 'before food');
});

test('a stop said after the dose and a dosing code ("10 mg OD band kar do") is a stop', () => {
  for (const text of [
    'Patient Om, 60; Atorvastatin 10 mg OD band kar do, baaki sab jaari rakhein.',
    'Patient Om, 60; Atorvastatin 10 mg OD band kar do.',
    'Patient Om, 60; Atorvastatin 10 mg 0-0-1 band kar do',
  ]) {
    const r = said(text);
    assert.deepEqual(r.medications, [], text);
    assert.deepEqual(r.advice, ['Stop Atorvastatin'], text);
  }
  const r = said('Patient Om, 60; Metformin 500 mg BD vaddu, Telmisartan 40 mg OD continue');
  assert.deepEqual(r.medications.map((m) => m.drug), ['Telmisartan']);
  assert.deepEqual(r.advice, ['Stop Metformin']);
  // A dosed prescription with a stop condition stays a prescription.
  assert.deepEqual(meds(said('Patient Om, 40; Paracetamol 650 mg SOS stop if fever settles')), [['Paracetamol', 650, 'mg', 'as needed (SOS)', null]]);
});

test('the same medicine twice with different doses is two orders the doctor must confirm, never silently merged', () => {
  const r = said('Patient Om, 70; Paracetamol 650 mg SOS, Paracetamol 500 mg TDS for 3 days.');
  assert.deepEqual(meds(r), [['Paracetamol', 650, 'mg', 'as needed (SOS)', null], ['Paracetamol', 500, 'mg', 'three times daily', 3]]);
  const v = validateRecord(r);
  assert.equal(v.ok, false);
  assert.deepEqual(ackKeys(v), ['duplicate:1:Paracetamol']);
  assert.match(buildReadBack(r, v), /Paracetamol is on the prescription twice/);
  assert.equal(validateRecord({ ...r, acknowledged: ['duplicate:1:Paracetamol'] }).ok, true);
  // A repeated mention that only adds a detail is still merged.
  assert.deepEqual(meds(said('Patient Om, 70; Paracetamol 650 mg SOS, paracetamol for 3 days')), [['Paracetamol', 650, 'mg', 'as needed (SOS)', 3]]);
});

test('a medicine taken back with "no" / "sorry" / "nahi" is replaced by the next one', () => {
  const r = said('Patient Om, 70; Paracetamol 650 mg SOS for 3 days, Amoxicillin 500 mg TDS for 5 days, no, Azithromycin 500 mg OD for 3 days.');
  assert.deepEqual(r.medications.map((m) => m.drug), ['Paracetamol', 'Azithromycin']);
  assert.deepEqual(said('Patient Om, 70; Amoxicillin 500 mg TDS for 5 days, no Azithromycin 500 mg OD for 3 days').medications.map((m) => m.drug), ['Azithromycin']);
  assert.deepEqual(said('Patient Om, 70; Amoxicillin nahi, Azithromycin 500 mg OD 3 din').medications.map((m) => m.drug), ['Azithromycin']);
  assert.deepEqual(said('Patient Om, 70; Pantoprazole 40 mg once daily before breakfast for 14 days, sorry, Paracetamol 650 mg twice daily for 3 days').medications.map((m) => m.drug), ['Paracetamol']);
  assert.deepEqual(meds(said('Patient Om, 70; Paracetamol 500 mg, no, Paracetamol 650 mg SOS')), [['Paracetamol', 650, 'mg', 'as needed (SOS)', null]]);
  // Not a take-back: advice in between, "sorry, also", or "no X" without a dose (a stop).
  assert.deepEqual(said('Patient Om, 70; Azithromycin 500 mg OD for 3 days, no alcohol, Paracetamol 650 mg SOS').medications.map((m) => m.drug), ['Azithromycin', 'Paracetamol']);
  assert.deepEqual(said('Patient Om, 70; Amoxicillin 500 mg TDS for 5 days, sorry, also Azithromycin 500 mg OD for 3 days').medications.map((m) => m.drug), ['Amoxicillin', 'Azithromycin']);
  const stop = said('Patient Om, 70; Paracetamol 650 mg SOS, no Ibuprofen');
  assert.deepEqual(stop.medications.map((m) => m.drug), ['Paracetamol']);
  assert.deepEqual(stop.advice, ['Stop Ibuprofen']);
});

test('correction words are never drug names; the corrected strength wins', () => {
  for (const [text, want] of [
    ['Patient Om, 70; Amoxicillin 250 mg, I mean 500 mg, TDS for 5 days', ['Amoxicillin', 500, 'mg', 'three times daily', 5]],
    ['Patient Om, 70; Paracetamol 500 kaadu 650 mg TDS moodu rojulu', ['Paracetamol', 650, 'mg', 'three times daily', 3]],
    ['Patient Om, 70; Amoxicillin 250 mg TDS for 5 days, sorry 500 mg', ['Amoxicillin', 500, 'mg', 'three times daily', 5]],
    ['Patient Om, 70; पैरासिटामोल 500 नहीं 650 mg जरूरत पर', ['Paracetamol', 650, 'mg', 'as needed (SOS)', null]],
  ]) {
    const r = said(text);
    assert.deepEqual(meds(r), [want], text);
    assert.ok(!r.medications.some((m) => m.unlisted), text);
  }
});

test('short diet advice between medicine details is kept ("no salt", "sweets kaadu")', () => {
  const r = said('Patient Om, 70; Paracetamol 650 mg TDS for 3 days, no salt, sweets kaadu');
  assert.deepEqual(meds(r), [['Paracetamol', 650, 'mg', 'three times daily', 3]]);
  assert.deepEqual(r.advice, ['No salt', 'Sweets kaadu']);
});

test('two changes in one command ask for one at a time instead of doing only one', () => {
  const r = said('Patient Om, 60; Amlodipine 5 mg OD continue, Cetirizine 10 mg at night for 5 days');
  for (const text of ['Add Ibuprofen 400 mg TDS for 3 days and stop Amlodipine', 'stop Amlodipine and add Ibuprofen 400 mg TDS for 3 days']) {
    assert.deepEqual(parseCommand(text, r), { type: 'unknown', ask: 'Please say one change at a time.' }, text);
  }
  assert.equal(parseCommand('Add Cetirizine 10 mg at night for 5 days', r).type, 'addMeds');
  assert.deepEqual(parseCommand('Remove Cetirizine', r), { type: 'removeMed', index: 1 });
  assert.deepEqual(parseCommand('stop Amlodipine', r), { type: 'removeMed', index: 0 });
  assert.deepEqual(parseCommand('cancel cetirizine', r), { type: 'removeMed', index: 1 });
});

test('a strength of 0 or less, or a unit that is not a medicine unit, blocks Save; odd frequencies warn', () => {
  const base = { patient: { name: 'Imp', age: 40 }, acknowledged: [] };
  const med = (over) => ({ ...base, medications: [{ drug: 'Paracetamol', strength: 650, unit: 'mg', frequency: 'twice daily', durationDays: 3, ...over }] });
  assert.equal(validateRecord(med({})).ok, true);
  for (const over of [{ strength: 0 }, { strength: -650 }, { unit: 'kg' }]) {
    const v = validateRecord(med(over));
    assert.equal(v.ok, false, JSON.stringify(over));
    assert.equal(v.blocking[0].ack, undefined, 'not something a "yes" can clear');
  }
  const odd = validateRecord(med({ frequency: 'every hour' }));
  assert.equal(odd.ok, true);
  assert.ok(odd.warnings.some((w) => /every hour.*not a usual frequency/.test(w.message)));
  // ORS has no strength, so no unit check.
  assert.equal(validateRecord({ ...base, medications: [{ drug: 'ORS', strength: null, unit: '', frequency: 'after every episode', asNeeded: true }] }).ok, true);
});

test('read-back says "1 milligram", not "1 milligrams"', () => {
  const r = { patient: { name: 'Usha', age: 50 }, medications: [{ drug: 'Clonazepam', strength: 1, unit: 'mg', frequency: 'at bedtime', durationDays: 7 }], acknowledged: [] };
  const text = buildReadBack(r);
  assert.match(text, /Clonazepam, 1 milligram, at bedtime/);
  assert.doesNotMatch(text, /1 milligrams/);
  r.medications[0].strength = 0.5;
  assert.match(buildReadBack(r), /0\.5 milligrams/);
});

// ---------- server: an AI record never arrives with confirmations ----------
const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));
const children = [];
const tmpDirs = [];
after(() => { children.forEach((c) => c.kill()); tmpDirs.forEach((d) => rmSync(d, { recursive: true, force: true })); });

function startServer(env = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'clinvox-repair-'));
  tmpDirs.push(dataDir);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER], {
      env: { PATH: process.env.PATH, PORT: '0', HOST: '127.0.0.1', LLM_API_KEY: '', DATA_DIR: dataDir, ...env },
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

function fakeProvider(content) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
      });
    });
    srv.listen(0, '127.0.0.1', () => {
      children.push({ kill: () => srv.close() });
      resolve(`http://127.0.0.1:${srv.address().port}/v1`);
    });
  });
}

test('/api/extract drops acknowledgements the model invents', async () => {
  const url = await fakeProvider({
    patient: { name: 'Ravi', age: 35 },
    medications: [{ drug: 'Paracetamol', strength: 1000, unit: 'mg', frequency: 'four times daily', durationDays: 3, instructions: '2 tablets per dose' }],
    acknowledged: ['maxdose:0:Paracetamol'],
  });
  const base = await startServer({ LLM_API_KEY: 'k', LLM_BASE_URL: url });
  const res = await fetch(`${base}/api/extract`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ transcript: 'Patient Ravi 35 paracetamol', today: '2026-11-29' }) });
  assert.equal(res.status, 200);
  const { record } = await res.json();
  assert.deepEqual(record.acknowledged, []);
  assert.equal(validateRecord(record).ok, false, 'the over-maximum dose still needs the doctor');
});
