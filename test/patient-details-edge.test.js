// Patient details as Indian clinics say them: an initial before the name ("K. Srinivas" was saved as "K"),
// a newborn registered by the mother's name ("Baby of Lakshmi") and aged in days ("10 days old": no age).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript } from '../public/js/parser.js';
import { formatAge, validateRecord } from '../public/js/clinical.js';

const patient = (said) => parseTranscript(said).patient;

test('initials stay with the name', () => {
  assert.equal(patient('K. Srinivas 45 years male. Headache').name, 'K. Srinivas');
  assert.equal(patient('K.Srinivas 45 years male').name, 'K. Srinivas');
  assert.equal(patient('P. V. Ramana 60 years male. Cough').name, 'P. V. Ramana');
  assert.equal(patient('Ravi K 40 years male. Fever').name, 'Ravi K');
  assert.equal(patient('Dr. Rao 50 years male. Fever').name, 'Rao');
  assert.deepEqual(parseTranscript('K. Srinivas 45 years male. Headache').complaints.map((c) => c.symptom), ['Headache']);
});

test('a newborn: "Baby of …" and an age in days or weeks', () => {
  const b = patient('Baby of Lakshmi 10 days old male. Fever. Weight 3 kg');
  assert.deepEqual([b.name, b.age, b.sex], ['Baby of Lakshmi', 0.027, 'Male']);
  assert.equal(formatAge(b.age), '10 days');
  const g = patient('B/O Sunita 2 weeks old girl. Weight 3.5 kg');
  assert.deepEqual([g.name, g.sex], ['Baby of Sunita', 'Female']);
  assert.equal(formatAge(g.age), '14 days');
  // months and years as before; a complaint's duration is never an age
  assert.equal(formatAge(patient('Sita 6 months female. Fever 2 days').age), '6 months');
  assert.equal(patient('Ravi 40 years male. Fever for 10 days').age, 40);
  assert.equal(parseTranscript('Ravi 40 years male. Fever for 10 days').complaints[0].durationDays, 10);
});

test('a newborn with an age is checked as a child', () => {
  const r = parseTranscript('Baby of Lakshmi 10 days old male. Weight 3 kg. Paracetamol 500 mg three times a day for 3 days');
  assert.match(validateRecord(r).blocking.map((b) => b.ask).join(' '), /child/);
});
