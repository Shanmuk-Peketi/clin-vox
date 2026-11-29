// Tests for AI-assisted review (missing/unclear fields, voice-edit patches) and the OPD summary / CSV export.
// Run with: npm test   (uses Node's built-in test runner, no dependencies)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript } from '../public/js/parser.js';
import { sanitizeRecord, applyRecordPatch, shiftFieldPaths, validateRecord } from '../public/js/clinical.js';
import { summarizeDay, visitsToCsv, csvCell, CSV_COLUMNS } from '../public/js/report.js';

test('missingOrUnclear is kept, validated and de-duplicated', () => {
  const r = sanitizeRecord({
    patient: { name: 'Kiran' },
    missing_or_unclear: ['medications.0.durationDays', 'patient.age', 'medications.0.durationDays', 'patient.password', '<b>x</b>', 42],
  });
  assert.deepEqual(r.missingOrUnclear, ['medications.0.durationDays', 'patient.age']);
  assert.deepEqual(sanitizeRecord({}).missingOrUnclear, []);
  assert.deepEqual(parseTranscript('Patient Rajesh, 42, fever for 3 days').missingOrUnclear, []);
});

test('Voice-edit patch: allowed ops apply, others are rejected', () => {
  const r = parseTranscript('Patient Kiran, 27, sore throat for two days; Amoxicillin 500 three times a day, warm salt water gargles.');
  r.missingOrUnclear = ['medications.0.durationDays', 'diagnosis'];
  const { record, applied } = applyRecordPatch(r, [
    { op: 'replace', path: '/medications/0/durationDays', value: 5 },
    { op: 'replace', path: '/__proto__/polluted', value: 1 },
    { op: 'replace', path: '/medications/0/evil', value: 1 },
    { op: 'replace', path: '/medications/7/strength', value: 1 },
    { op: 'add', path: '/medications/-', value: { drug: 'Cetirizine', strength: 10, unit: 'mg', frequency: 'at bedtime', durationDays: 5 } },
    'not an op',
  ]);
  assert.equal(applied.length, 2);
  assert.equal(record.medications[0].durationDays, 5);
  assert.equal(record.medications[1].drug, 'Cetirizine');
  assert.deepEqual(record.missingOrUnclear, ['diagnosis'], 'the edited field is no longer unclear');
  assert.equal(validateRecord(record).ok, true);
  assert.equal(r.medications[0].durationDays, null, 'the input record is not mutated');
  assert.equal({}.polluted, undefined);
});

test('Voice-edit patch: removing a medicine keeps unclear paths aligned; unit edits clear the assumption', () => {
  const r = parseTranscript('Patient Rajesh, 42, fever for 3 days; Azithromycin 500 mg once daily for 5 days, Paracetamol 650 mg SOS');
  r.missingOrUnclear = ['medications.0.strength', 'medications.1.durationDays'];
  const { record } = applyRecordPatch(r, [{ op: 'remove', path: '/medications/0' }]);
  assert.deepEqual(record.medications.map((m) => m.drug), ['Paracetamol']);
  assert.deepEqual(record.missingOrUnclear, ['medications.0.durationDays']);

  const k = parseTranscript('Patient Kiran, 27; Amoxicillin 500 three times a day for 5 days');
  assert.equal(k.medications[0].unitAssumed, true);
  const out = applyRecordPatch(k, [{ op: 'replace', path: '/medications/0/unit', value: 'mg' }]).record;
  assert.equal(out.medications[0].unitAssumed, false);
  assert.deepEqual(applyRecordPatch(k, null).applied, []);
});

test('shiftFieldPaths drops the removed item and renumbers later ones', () => {
  assert.deepEqual(
    shiftFieldPaths(['complaints.0.durationDays', 'complaints.2.symptom', 'medications.1.unit', 'diagnosis'], 'complaints', 1),
    ['complaints.0.durationDays', 'complaints.1.symptom', 'medications.1.unit', 'diagnosis'],
  );
  assert.deepEqual(shiftFieldPaths(['medications.0.strength'], 'medications', 0), []);
});

const at = (h, day = 29) => new Date(2026, 10, day, h, 0).getTime(); // local time, Nov 2026

test('OPD summary counts today\'s confirmed visits', () => {
  const visits = [
    { id: 'a', confirmedAt: at(9), confirmedBy: 'voice', complaints: [{ symptom: 'Fever' }, { symptom: 'Dry cough' }], medications: [{ drug: 'Azithromycin' }, { drug: 'Paracetamol' }], followUpDays: 4 },
    { id: 'b', confirmedAt: at(11), confirmedBy: 'tap', complaints: [{ symptom: 'fever' }], medications: [{ drug: 'Paracetamol' }], followUpDays: null },
    { id: 'c', confirmedAt: at(10, 28), confirmedBy: 'voice', complaints: [{ symptom: 'Headache' }], medications: [{ drug: 'Ibuprofen' }] },
  ];
  const s = summarizeDay(visits, at(12));
  assert.equal(s.visits, 2);
  assert.equal(s.confirmedByVoice, 1);
  assert.equal(s.medicines, 3);
  assert.equal(s.followUps, 1);
  assert.deepEqual(s.topComplaints[0], { name: 'Fever', count: 2 });
  assert.deepEqual(s.topMedicines[0], { name: 'Paracetamol', count: 2 });
  assert.equal(summarizeDay([], at(12)).visits, 0);
});

test('CSV export: header, one row per visit, safe quoting', () => {
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(42), '42');

  const v = parseTranscript('Patient Rajesh, 42, fever for 3 days; Azithromycin 500 mg once daily for 5 days, review in 4 days');
  Object.assign(v, { id: 'v1', confirmedAt: Date.parse('2026-11-29T10:00:00Z'), confirmedBy: 'voice' });
  const lines = visitsToCsv([v]).split('\r\n');
  assert.equal(lines[0], CSV_COLUMNS.join(','));
  assert.ok(lines[1].startsWith('v1,2026-11-29T10:00:00.000Z,voice,Rajesh,42,'));
  assert.ok(lines[1].includes('Fever (3 days)'));
  assert.ok(lines[1].includes('Azithromycin 500 mg once daily 5 days'));
  assert.ok(lines[1].endsWith(',4'));
  assert.equal(lines.length, 3, 'header, one row, trailing newline');
});
