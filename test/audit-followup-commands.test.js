// Follow-up to the review-command fixes: "add calcium tablets 500 mg once daily" changed the last medicine on the
// prescription instead of adding calcium, "add complaint persistent cough" became a note, and "no drug allergies"
// or "allergies none" were noted as "Allergic to no drug" / "Allergic to none".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, parseCommand, allergyNote } from '../public/js/parser.js';

const rec = parseTranscript('Ravi 40 years male. Paracetamol 650 mg three times a day for 3 days. Amoxicillin 500 mg three times a day for 5 days. Metformin 500 mg twice a day continue.');
const cmd = (t) => parseCommand(t, rec);

test('an unlisted medicine with "tablets" in its name is added, never put on the last medicine', () => {
  for (const [t, drug] of [['add calcium tablets 500 mg once daily', 'Calcium Tablets'], ['add zinc tablets 20 mg once daily for 14 days', 'Zinc Tablets'],
    ['add iron tablets once daily', 'Iron Tablets'], ['add multivitamin tablets once a day for 30 days', 'Multivitamin Tablets']]) {
    const c = cmd(t);
    assert.equal(c.type, 'addMeds', `${t}: ${JSON.stringify(c)}`);
    assert.equal(c.meds[0].drug, drug, t);
  }
  // still never a medicine called "Again", "Over" or "All"
  for (const t of ['start again', 'start over', 'add all of them', 'same for 5 days', 'again for 5 days']) assert.notEqual(cmd(t).type, 'addMeds', t);
  assert.deepEqual(cmd('all for 5 days'), { type: 'setDuration', index: -1, days: 5, all: true });
});

test('a complaint that starts like a status ("persistent cough") is a complaint', () => {
  for (const [t, text] of [['add complaint persistent cough for 2 weeks', 'persistent cough for 2 weeks'], ['complaint continuous fever', 'continuous fever'],
    ['complaint increased thirst', 'increased thirst'], ['c/o reduced appetite', 'reduced appetite'], ['complaint worsening breathlessness', 'worsening breathlessness']]) {
    assert.deepEqual(cmd(t), { type: 'addComplaint', text }, t);
  }
  for (const t of ['symptoms improved', 'complaints persist', 'symptoms are better', 'symptoms better', 'symptoms are same', 'symptoms same as before', 'symptoms have improved a lot']) {
    assert.equal(cmd(t).type, 'note', t);
  }
});

test('every way of saying "no allergies" is "No known drug allergies"', () => {
  for (const t of ['no drug allergies', 'no allergies', 'allergies none', 'allergy nil', 'nil allergies', 'no known allergies', 'NKDA', 'no known drug allergies',
    'allergies: none', 'she has no allergies', 'no history of allergy', 'allergy nahi hai', 'allergies not known']) {
    assert.equal(allergyNote(t), 'No known drug allergies', t);
  }
  for (const t of ['allergy medicine cetirizine', 'give allergy tablet', 'cetirizine for allergy']) assert.equal(allergyNote(t), null, t);
  assert.equal(allergyNote('patient is allergic to sulfa'), 'Allergic to sulfa');
  assert.equal(allergyNote('penicillin allergy'), 'Allergic to penicillin');
  assert.equal(allergyNote('allergies: sulfa, penicillin'), 'Allergic to sulfa, penicillin');
  assert.equal(allergyNote('dust se allergy hai'), 'Allergic to dust');
});
