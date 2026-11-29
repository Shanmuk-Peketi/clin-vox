// Acceptance tests for the on-device parser, safety checks and FHIR export.
// Run with: npm test   (uses Node's built-in test runner, no dependencies)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, parseCommand, normalizeText } from '../public/js/parser.js';
import { validateRecord, buildReadBack, buildRxText, sanitizeRecord } from '../public/js/clinical.js';
import { toFhirBundle } from '../public/js/fhir.js';

const med = (r, drug) => r.medications.find((m) => m.drug === drug);

test('English sample: Rajesh', () => {
  const r = parseTranscript('Patient Rajesh, 42, fever and dry cough for three days; prescribe Azithromycin 500 mg once daily for five days, Paracetamol 650 mg SOS, review in four days.');
  assert.equal(r.patient.name, 'Rajesh');
  assert.equal(r.patient.age, 42);
  assert.deepEqual(r.complaints.map((c) => [c.symptom, c.durationDays]), [['Fever', 3], ['Dry cough', 3]]);
  const az = med(r, 'Azithromycin');
  assert.equal(az.strength, 500);
  assert.equal(az.unit, 'mg');
  assert.equal(az.frequency, 'once daily');
  assert.equal(az.durationDays, 5);
  const pcm = med(r, 'Paracetamol');
  assert.equal(pcm.strength, 650);
  assert.equal(pcm.asNeeded, true);
  assert.equal(r.followUpDays, 4);
  assert.equal(r.medications.length, 2);
  assert.equal(validateRecord(r).ok, true);
});

test('Hindi + English sample: Sunita', () => {
  const r = parseTranscript('Sunita, 35 saal, do din se pet dard aur ulti; Ondansetron 4 mg BD for two days, ORS after every episode, follow up in two days.');
  assert.equal(r.patient.name, 'Sunita');
  assert.equal(r.patient.age, 35);
  assert.deepEqual(r.complaints.map((c) => [c.symptom, c.durationDays]), [['Abdominal pain', 2], ['Vomiting', 2]]);
  const ond = med(r, 'Ondansetron');
  assert.equal(ond.strength, 4);
  assert.equal(ond.frequency, 'twice daily');
  assert.equal(ond.durationDays, 2);
  const ors = med(r, 'ORS');
  assert.equal(ors.asNeeded, true);
  assert.equal(ors.frequency, 'after every episode');
  assert.equal(r.followUpDays, 2);
  assert.equal(validateRecord(r).ok, true);
});

test('Telugu + English sample: Lakshmi', () => {
  const r = parseTranscript('Lakshmi garu, 58, sugar levels ekkuva ga unnayi, BP normal; Metformin 500 mg twice daily after food continue cheyyandi, review in two weeks.');
  assert.equal(r.patient.name, 'Lakshmi');
  assert.equal(r.patient.age, 58);
  assert.ok(r.findings.includes('Blood sugar high'));
  assert.ok(r.findings.includes('BP normal'));
  const met = med(r, 'Metformin');
  assert.equal(met.strength, 500);
  assert.equal(met.frequency, 'twice daily');
  assert.equal(met.instructions, 'after food');
  assert.equal(met.ongoing, true);
  assert.equal(r.followUpDays, 14);
  const v = validateRecord(r);
  assert.equal(v.ok, true);
  assert.ok(v.warnings.some((w) => /sounds like Metronidazole/.test(w.message)), 'sound-alike warning expected');
});

test('Edge case: missing duration and unit are flagged', () => {
  const r = parseTranscript('Amoxicillin 500 three times a day');
  const amox = med(r, 'Amoxicillin');
  assert.equal(amox.strength, 500);
  assert.equal(amox.frequency, 'three times daily');
  assert.equal(amox.durationDays, null);
  const v = validateRecord(r);
  assert.equal(v.ok, false);
  assert.ok(v.blocking.some((b) => b.field === 'med.0.duration'));
  assert.ok(v.warnings.some((w) => w.field === 'med.0.unit'), 'unit-not-spoken warning expected');
});

test('Edge case: self-correction keeps the corrected strength', () => {
  const r = parseTranscript('Paracetamol 500, no, 650');
  const pcm = med(r, 'Paracetamol');
  assert.equal(pcm.strength, 650);
  assert.equal(pcm.unit, 'mg');
  const r2 = parseTranscript('Patient Ravi, 30, headache since yesterday; Paracetamol 500, no, make it 650 mg SOS, review in three days.');
  assert.equal(med(r2, 'Paracetamol').strength, 650);
  assert.equal(r2.complaints[0].durationDays, 1);
  assert.equal(validateRecord(r2).ok, true);
});

test('Indian dosing shorthand and brand names', () => {
  const r = parseTranscript('Patient Meena, 50 female, joint pains for 2 weeks; tab Dolo 650 1-0-1 for 5 days, Pan 40 before food OD for 5 days');
  assert.equal(r.patient.sex, 'Female');
  const pcm = med(r, 'Paracetamol');
  assert.equal(pcm.strength, 650);
  assert.equal(pcm.frequency, 'twice daily');
  assert.equal(pcm.spoken.toLowerCase(), 'dolo');
  const pan = med(r, 'Pantoprazole');
  assert.equal(pan.strength, 40);
  assert.equal(pan.instructions, 'before food');
  assert.equal(r.complaints[0].durationDays, 14);
});

test('Number words are normalised', () => {
  assert.match(normalizeText('Paracetamol six fifty for five days'), /650/);
  assert.match(normalizeText('forty two years'), /42 years/);
  assert.match(normalizeText('rendu rojulu'), /2 rojulu/);
  assert.match(normalizeText('ek hafte baad'), /1 hafte baad/);
});

test('Unusual strength is warned (fifteen vs fifty)', () => {
  const r = parseTranscript('Patient Asha, 40; Ondansetron 40 mg twice daily for 2 days');
  const v = validateRecord(r);
  assert.ok(v.warnings.some((w) => /unusual/.test(w.message)));
});

test('Voice commands', () => {
  const r = parseTranscript('Patient Kiran, 27, sore throat for two days; Amoxicillin 500 three times a day, warm salt water gargles.');
  assert.deepEqual(r.advice, ['Warm salt water gargles']);
  let c = parseCommand('Amoxicillin for five days', r);
  assert.deepEqual(c, { type: 'setDuration', index: 0, days: 5 });
  c = parseCommand('duration 5 days', r);
  assert.equal(c.type, 'setDuration');
  c = parseCommand('change amoxicillin to 250 mg', r);
  assert.deepEqual(c, { type: 'setStrength', index: 0, value: 250, unit: 'mg' });
  assert.equal(parseCommand('Confirm', r).type, 'confirm');
  assert.equal(parseCommand('discard this', r).type, 'discard');
  c = parseCommand('add cetirizine 10 mg at night for 5 days', r);
  assert.equal(c.type, 'addMeds');
  assert.equal(c.meds[0].drug, 'Cetirizine');
  assert.equal(c.meds[0].frequency, 'at bedtime');
  assert.equal(parseCommand('review in one week', r).days, 7);
});

test('Read-back asks for what is missing', () => {
  const r = parseTranscript('Patient Kiran, 27, sore throat for two days; Amoxicillin 500 three times a day');
  const text = buildReadBack(r);
  assert.match(text, /Duration for Amoxicillin\?/);
  const ok = parseTranscript('Patient Rajesh, 42, fever for 3 days; Paracetamol 650 mg SOS');
  assert.match(buildReadBack(ok), /Say Confirm to save\.$/);
});

test('AI output is sanitised into the same shape', () => {
  const r = sanitizeRecord({ patient: { name: 'X', age: '42', sex: 'm' }, medications: [{ drug: 'Paracetamol', strength: '650', unit: '', frequency: 'as needed (SOS)', as_needed: true }], follow_up_days: '3' });
  assert.equal(r.patient.age, 42);
  assert.equal(r.patient.sex, 'Male');
  assert.equal(r.medications[0].strength, 650);
  assert.equal(r.medications[0].unit, 'mg');
  assert.equal(r.medications[0].unitAssumed, true);
  assert.equal(r.followUpDays, 3);
});

test('FHIR bundle and text prescription', () => {
  const r = parseTranscript('Patient Rajesh, 42, fever for 3 days; Azithromycin 500 mg once daily for 5 days, review in 4 days');
  r.confirmedAt = Date.parse('2026-11-29T10:00:00Z');
  const b = toFhirBundle(r, { doctorName: 'Dr. Demo' });
  assert.equal(b.resourceType, 'Bundle');
  const types = b.entry.map((e) => e.resource.resourceType);
  for (const t of ['Patient', 'Encounter', 'Condition', 'MedicationRequest', 'Appointment']) assert.ok(types.includes(t), `missing ${t}`);
  const mr = b.entry.find((e) => e.resource.resourceType === 'MedicationRequest').resource;
  assert.equal(mr.dosageInstruction[0].timing.repeat.frequency, 1);
  assert.equal(mr.dosageInstruction[0].timing.repeat.boundsDuration.value, 5);
  const txt = buildRxText(r, { clinicName: 'Demo Clinic' });
  assert.match(txt, /1\. Azithromycin 500 mg: once daily, 5 days/);
});
