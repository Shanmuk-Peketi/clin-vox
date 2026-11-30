// Safety on the server side: the Save gate cannot be skipped by calling the API directly, PIN guessing
// is limited per address, and the spoken read-back ends with the word the UI uses ("Save").
// Run with: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseTranscript } from '../public/js/parser.js';
import { buildReadBack } from '../public/js/clinical.js';

const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));
const children = [];
const tmpDirs = [];
after(() => { children.forEach((c) => c.kill()); tmpDirs.forEach((d) => rmSync(d, { recursive: true, force: true })); });
const newDataDir = () => { const d = mkdtempSync(join(tmpdir(), 'clinvox-safety-')); tmpDirs.push(d); return d; };

function startServer(env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER], {
      env: { PATH: process.env.PATH, PORT: '0', HOST: '127.0.0.1', LLM_API_KEY: '', DATA_DIR: newDataDir(), ...env },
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

const api = (base, path, method = 'GET', body, headers = {}) => fetch(`${base}${path}`, {
  method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}),
});

// A request sent from a chosen local address, so the server sees a second client IP.
const fromAddress = (base, path, localAddress, headers = {}) => new Promise((resolve, reject) => {
  const u = new URL(base);
  const req = http.request({ host: u.hostname, port: u.port, path, localAddress, headers }, (res) => { res.resume(); resolve(res.statusCode); });
  req.on('error', reject);
  req.end();
});

const goodVisit = (id) => ({
  id,
  patient: { name: 'Rajesh', age: 42, sex: 'Male' },
  complaints: [{ symptom: 'Fever', durationDays: 3 }],
  medications: [{ drug: 'Paracetamol', strength: 650, unit: 'mg', frequency: 'three times daily', durationDays: 3 }],
  confirmedAt: Date.now(),
});

test('server refuses to store an unsafe prescription as confirmed (422 unsafe_record)', async () => {
  const base = await startServer();
  const empty = await api(base, '/api/visits/v-empty', 'PUT', { patient: { name: 'Rajesh' }, medications: [] });
  assert.equal(empty.status, 422, 'no medicines and no advice is refused');
  const body = await empty.json();
  assert.equal(body.error, 'unsafe_record');
  assert.ok(Array.isArray(body.blocking) && body.blocking.length >= 1);
  assert.match(body.blocking.join(' | '), /No medicines or advice/);

  const noDuration = goodVisit('v-nodur');
  delete noDuration.medications[0].durationDays;
  const r2 = await api(base, '/api/visits/v-nodur', 'PUT', noDuration);
  assert.equal(r2.status, 422, 'a medicine without a duration is refused');
  assert.match((await r2.json()).blocking.join(' | '), /Paracetamol: duration missing/);

  const noStrength = goodVisit('v-nostr');
  delete noStrength.medications[0].strength;
  assert.equal((await api(base, '/api/visits/v-nostr', 'PUT', noStrength)).status, 422, 'a medicine without a strength is refused');

  const noFrequency = goodVisit('v-nofreq');
  noFrequency.medications[0].frequency = '';
  assert.equal((await api(base, '/api/visits/v-nofreq', 'PUT', noFrequency)).status, 422, 'a medicine without a frequency is refused');

  const noName = goodVisit('v-noname');
  noName.patient.name = '';
  assert.equal((await api(base, '/api/visits/v-noname', 'PUT', noName)).status, 422, 'a prescription without a patient name is refused');

  assert.equal((await api(base, '/api/visits/v-array', 'PUT', [])).status, 422, 'a JSON array is not a record');

  let data = await (await api(base, '/api/clinic')).json();
  assert.equal(data.visits.length, 0, 'nothing unsafe was stored');

  // Safe records still save: a complete prescription, an SOS medicine, and a deliberate advice-only visit.
  assert.equal((await api(base, '/api/visits/v-ok', 'PUT', goodVisit('v-ok'))).status, 200);
  const sos = goodVisit('v-sos');
  sos.medications = [{ drug: 'Paracetamol', strength: 650, unit: 'mg', frequency: 'as needed (SOS)', asNeeded: true }];
  assert.equal((await api(base, '/api/visits/v-sos', 'PUT', sos)).status, 200);
  const adviceOnly = { ...goodVisit('v-advice'), medications: [], advice: ['Rest and fluids'] };
  assert.equal((await api(base, '/api/visits/v-advice', 'PUT', adviceOnly)).status, 200);

  // Editing a saved prescription into an unsafe one is refused and the saved version is kept.
  const broken = goodVisit('v-ok');
  broken.medications[0].durationDays = null;
  assert.equal((await api(base, '/api/visits/v-ok', 'PUT', broken)).status, 422);
  data = await (await api(base, '/api/clinic')).json();
  assert.deepEqual(data.visits.map((v) => v.id), ['v-ok', 'v-sos', 'v-advice']);
  assert.equal(data.visits[0].medications[0].durationDays, 3, 'the earlier safe version is untouched');
  assert.ok(data.visits.every((v) => v.status === 'confirmed'));

  // Nurse intake goes to the queue without medicines and is not affected by the prescription gate.
  const intake = await api(base, '/api/appointments', 'POST', { patient: { name: 'Sunita', age: 35 }, complaints: [{ symptom: 'Vomiting', durationDays: 2 }] });
  assert.equal(intake.status, 201);
});

test('the English UI sample, parsed on-device, passes the server gate', async () => {
  const base = await startServer();
  const record = parseTranscript('Patient Rajesh, 42, fever and dry cough for three days; prescribe Azithromycin 500 mg once daily for five days, Paracetamol 650 mg SOS, review in four days.');
  const res = await api(base, '/api/visits/sample-en', 'PUT', { ...record, id: 'sample-en', status: 'confirmed', confirmedAt: Date.now(), confirmedBy: 'voice' });
  assert.equal(res.status, 200);
  const saved = await res.json();
  assert.deepEqual(saved.medications.map((m) => m.drug), ['Azithromycin', 'Paracetamol']);
  const missing = parseTranscript('Patient Kiran, 27, sore throat for two days; Amoxicillin 500 three times a day, warm salt water gargles.');
  assert.equal((await api(base, '/api/visits/sample-missing', 'PUT', { ...missing, id: 'sample-missing' })).status, 422, 'the "Missing duration" sample cannot be saved');
});

test('PIN guessing: 10 wrong PINs per address, then 429 with Retry-After; other addresses unaffected', async () => {
  const base = await startServer({ CLINIC_PIN: '4321' });
  const pin = (p) => ({ 'X-Clinic-Pin': p });

  // Requests without a PIN are how the app asks for one: they are not guesses and are not counted.
  for (let i = 0; i < 15; i++) assert.equal((await api(base, '/api/clinic')).status, 401);
  assert.equal((await api(base, '/api/clinic', 'GET', null, pin('4321'))).status, 200, 'missing-PIN requests did not lock anyone out');

  const statuses = [];
  for (let i = 0; i < 10; i++) statuses.push((await api(base, '/api/clinic', 'GET', null, pin(String(1000 + i)))).status);
  assert.deepEqual(statuses, Array(10).fill(401), 'the first 10 wrong PINs are plain 401s');

  const locked = await api(base, '/api/clinic', 'GET', null, pin('9999'));
  assert.equal(locked.status, 429, 'the 11th wrong PIN is refused with 429');
  const retry = Number(locked.headers.get('retry-after'));
  assert.ok(retry > 0 && retry <= 600, `Retry-After is a number of seconds within the 10-minute window (got ${retry})`);
  assert.equal((await locked.json()).error, 'pin_locked');

  // While locked, even the right PIN from this address is refused, so guessing cannot continue.
  assert.equal((await api(base, '/api/clinic', 'GET', null, pin('4321'))).status, 429);
  assert.equal((await api(base, '/api/visits/x', 'PUT', goodVisit('x'), pin('4321'))).status, 429, 'writes are locked too');
  for (let i = 0; i < 30; i++) assert.equal((await api(base, '/api/clinic', 'GET', null, pin(String(2000 + i)))).status, 429);

  // Public routes are not behind the PIN and keep working.
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.equal((await fetch(`${base}/api/config`)).status, 200);

  // Another device (a different client address) with the right PIN is not affected.
  try {
    assert.equal(await fromAddress(base, '/api/clinic', '127.0.0.2', pin('4321')), 200, 'the right PIN from another address still works');
    assert.equal(await fromAddress(base, '/api/clinic', '127.0.0.2', pin('0000')), 401, 'another address gets its own count');
  } catch (err) {
    if (err.code !== 'EADDRNOTAVAIL') throw err;
    console.log('# skipped the second-address check: 127.0.0.2 is not available on this machine');
  }
});

test('PIN limit is off when no CLINIC_PIN is set (default docker compose)', async () => {
  const base = await startServer();
  for (let i = 0; i < 15; i++) assert.equal((await api(base, '/api/clinic', 'GET', null, { 'X-Clinic-Pin': String(i) })).status, 200);
});

test('read-back ends with "Say Save to send it to the nurse." and reads the advice before the follow-up', () => {
  const r = parseTranscript('Patient Meena, 30, fever for 2 days; Paracetamol 650 mg twice daily for 3 days, advice drink plenty of fluids, review in 3 days');
  const text = buildReadBack(r);
  assert.match(text, /Say Save to send it to the nurse\.$/);
  assert.doesNotMatch(text, /Confirm/);
  assert.match(text, /Advice: drink plenty of fluids\. Review in 3 days\./, 'advice comes right before the follow-up');
  assert.ok(text.indexOf('Paracetamol') < text.indexOf('Advice:'), 'advice comes after the medicines');

  const rec = { patient: { name: 'Asha', age: 6 }, complaints: [], medications: [{ drug: 'ORS', unit: 'sachet', frequency: 'after every episode', durationDays: 2 }], advice: ['ORS after every loose stool.', 'Drink plenty of fluids'], followUpDays: 2 };
  const t2 = buildReadBack(rec);
  assert.match(t2, /Advice: ORS after every loose stool; drink plenty of fluids\. Review in 2 days\. Say Save to send it to the nurse\.$/, 'acronyms keep their capitals, trailing dots are dropped');

  // Still blocked: no "Save" prompt, the missing detail is asked instead.
  const blocked = parseTranscript('Patient Kiran, 27, sore throat for two days; Amoxicillin 500 three times a day, warm salt water gargles.');
  const t3 = buildReadBack(blocked);
  assert.match(t3, /Duration for Amoxicillin\?$/);
  assert.doesNotMatch(t3, /Say Save/);
});

test('read-back asks for missing details before warnings that only need a "yes"', () => {
  const rec = { patient: { name: 'Ravi' }, medications: [{ drug: 'Amlodipine', strength: 50, unit: 'mg', frequency: 'once daily', durationDays: 30 }] };
  const ackOnly = { ok: false, blocking: [{ field: 'med.0.strength', key: 'maxdose:0:Amlodipine', message: 'Amlodipine 50 mg is above the usual maximum', ask: 'Amlodipine 50 milligrams is above the usual maximum. Say yes to confirm', ack: true }], warnings: [] };
  assert.match(buildReadBack(rec, ackOnly), /above the usual maximum\. Say yes to confirm\.$/);
  const mixed = { ...ackOnly, blocking: [...ackOnly.blocking, { field: 'patient.name', message: 'Patient name is missing', ask: 'What is the patient name?' }] };
  const t = buildReadBack(rec, mixed);
  assert.match(t, /What is the patient name\?$/, 'a missing detail is asked first');
  assert.doesNotMatch(t, /details are missing/, 'a warning needing a yes is not counted as a missing detail');
});
