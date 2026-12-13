// A complaint's duration is never the patient's age: "bukhar 3 din ka hai", "cough 1 week old" made the patient a
// newborn (the child dose check then asked about every medicine) and the complaint lost its duration.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, mergeRecords } from '../public/js/parser.js';
import { validateRecord } from '../public/js/clinical.js';

const said = (s, o) => { const r = parseTranscript(s, o); return [r.patient.age, r.complaints.map((c) => [c.symptom, c.durationDays])]; };

test('a complaint said with "N days old" or "N din ka" keeps its duration and gives no age', () => {
  const doctor = { expectName: false };
  assert.deepEqual(said('bukhar 3 din ka hai', doctor), [null, [['Fever', 3]]]);
  assert.deepEqual(said('khansi 2 hafte ki hai', doctor), [null, [['Cough', 14]]]);
  assert.deepEqual(said('cough 1 week old', doctor), [null, [['Cough', 7]]]);
  assert.deepEqual(said('ear discharge 3 days old', doctor), [null, [['Ear discharge', 3]]]);
  assert.deepEqual(said('3 days old cough', doctor), [null, [['Cough', 3]]]);
  assert.deepEqual(said('Ravi male, cough 2 weeks old'), [null, [['Cough', 14]]]);
  assert.deepEqual(said('Ravi male cough 2 weeks old'), [null, [['Cough', 14]]]);
  assert.deepEqual(said('Ravi 40 male bukhar 3 din ka hai'), [40, [['Fever', 3]]]);
});

test('the queue patient keeps the age the nurse took', () => {
  const queue = { patient: { name: 'Ravi', age: 40, sex: 'Male' }, complaints: [], findings: [], medications: [], advice: [], notes: '' };
  const r = mergeRecords(queue, parseTranscript('bukhar 3 din ka hai Paracetamol 650 mg three times a day for 3 days', { expectName: false }));
  assert.equal(r.patient.age, 40);
  assert.deepEqual(r.complaints.map((c) => [c.symptom, c.durationDays]), [['Fever', 3]]);
  assert.equal(validateRecord(r).blocking.some((b) => /child/i.test(b.ask || '')), false);
});

test('a newborn is still aged in days', () => {
  assert.deepEqual(said('Baby of Lakshmi, 10 days old, fever 2 days'), [0.027, [['Fever', 2]]]);
  assert.equal(parseTranscript('B/O Sunita, 2 weeks old, jaundice').patient.age, 0.038);
  assert.equal(parseTranscript('Lakshmi ka baby 10 din ka, bukhar').patient.age, 0.027);
  assert.equal(parseTranscript('newborn 10 days old, jaundice').patient.age, 0.027);
  assert.equal(parseTranscript('Ravi, 10 days old, male, jaundice').patient.age, 0.027);
  assert.equal(parseTranscript('Ravi 3 weeks old baby boy, fever 1 day').patient.age, 0.058);
  assert.equal(parseTranscript('Ravi 6 months male fever 2 days').patient.age, 0.5);
});
