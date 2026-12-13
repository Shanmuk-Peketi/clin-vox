// A recorded allergy is shown, not only checked: on the review screen (the issues box) and on the printed and
// copied prescription, so the pharmacist and the next doctor see it too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript } from '../public/js/parser.js';
import { recordAllergies, buildRxText, validateRecord } from '../public/js/clinical.js';

const rec = (said, extra = {}) => ({ ...parseTranscript(said), transcript: said, ...extra });

test('allergies from the dictation, the nurse intake and the notes', () => {
  assert.deepEqual(recordAllergies(rec('Ravi 40 years male. Allergic to penicillin. Paracetamol 650 SOS')), ['penicillin']);
  assert.deepEqual(recordAllergies(rec('Ravi 40 years male. Paracetamol 650 SOS', { transcript: 'Nurse intake: Ravi, sulfa allergy' })), ['sulfa']);
  assert.deepEqual(recordAllergies(rec('Ravi 40 years male. Paracetamol 650 SOS', { notes: 'Allergic to sulfa, penicillin' })).length, 1);
  assert.deepEqual(recordAllergies(rec('Ravi 40 years male. No known drug allergies. Paracetamol 650 SOS')), []);
  assert.deepEqual(recordAllergies(rec('Ravi 40 years male. Not allergic to penicillin. Paracetamol 650 SOS')), []);
  assert.deepEqual(recordAllergies({}), []);
});

test('the copied prescription says the allergy right after the patient', () => {
  const r = rec('Ravi 40 years male. Allergic to penicillin. Azithromycin 500 mg once daily for 3 days');
  const lines = buildRxText(r).split('\n');
  const at = lines.findIndex((l) => l.startsWith('Patient: Ravi'));
  assert.equal(lines[at + 1], 'Allergies: penicillin');
  assert.doesNotMatch(buildRxText(rec('Ravi 40 years male. Azithromycin 500 mg once daily for 3 days')), /Allergies/);
});

test('the gate still checks the same allergies it shows', () => {
  const r = rec('Ravi 40 years male. Allergic to penicillin. Amoxicillin 500 mg three times a day for 5 days');
  assert.deepEqual(recordAllergies(r), ['penicillin']);
  assert.match(validateRecord(r).blocking.map((b) => b.message).join(' '), /allergic to penicillin/);
});
