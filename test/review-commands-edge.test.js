// Review-screen commands that used to do the wrong thing: "all for 5 days" and "start again" added medicines
// called "All" and "Again", "symptoms improved" added a complaint called "Improved", and an allergy said on the
// review screen was "not understood" and never reached the allergy check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, parseCommand, allergyNote } from '../public/js/parser.js';
import { validateRecord } from '../public/js/clinical.js';

const rec = parseTranscript('Ravi 40 years male. Paracetamol 650 mg three times a day for 3 days. Azithromycin 500 mg once daily for 3 days.');
const cmd = (t) => parseCommand(t, rec);

test('"all for 5 days" sets every medicine\'s duration; it is never a medicine', () => {
  for (const [t, days] of [['all for 5 days', 5], ['all medicines for 1 week', 7], ['everything for 5 days', 5], ['both for five days', 5], ['sab 5 din', 5]]) {
    assert.deepEqual(cmd(t), { type: 'setDuration', index: -1, days, all: true }, t);
  }
});

test('words that are not medicines are never added as one', () => {
  for (const t of ['start again', 'start over', 'same for 5 days', 'again for 5 days']) {
    const c = cmd(t);
    assert.notEqual(c.type, 'addMeds', `${t}: ${JSON.stringify(c)}`);
  }
  // unlisted medicines still are
  assert.equal(cmd('add vitamin c 500 mg once daily for 10 days').meds[0].drug, 'Vitamin C');
  assert.equal(cmd('shelcal 500 once daily for 30 days').meds[0].drug, 'Shelcal');
  assert.equal(cmd('add b complex once daily for 10 days').meds[0].drug, 'B Complex');
});

test('how the symptoms are going is a note, not a complaint', () => {
  for (const t of ['symptoms improved', 'complaints persist', 'symptoms better', 'symptoms are same']) assert.equal(cmd(t).type, 'note', t);
  assert.deepEqual(cmd('complaint shoulder pain for 3 days'), { type: 'addComplaint', text: 'shoulder pain for 3 days' });
});

test('an allergy said on the review screen becomes a note the allergy check reads', () => {
  assert.equal(allergyNote('patient is allergic to sulfa'), 'Allergic to sulfa');
  assert.equal(allergyNote('Penicillin allergy.'), 'Allergic to penicillin');
  assert.equal(allergyNote('allergies: sulfa, penicillin'), 'Allergic to sulfa, penicillin');
  assert.equal(allergyNote('dust se allergy hai'), 'Allergic to dust');
  assert.equal(allergyNote('no known drug allergies'), 'No known drug allergies');
  assert.equal(allergyNote('NKDA'), 'No known drug allergies');
  for (const t of ['cetirizine for allergy', 'allergy medicine', 'add levocetirizine 5 mg at night for allergy', 'paracetamol 650 sos']) assert.equal(allergyNote(t), null, t);
  assert.deepEqual(cmd('patient is allergic to penicillin'), { type: 'note', text: 'Allergic to penicillin', allergy: true });

  // The note reaches the gate: amoxicillin is now held for the doctor's yes.
  const r = parseTranscript('Ravi 40 years male. Amoxicillin 500 mg three times a day for 5 days.');
  assert.equal(validateRecord(r).ok, true);
  r.notes = cmd('penicillin allergy').text;
  assert.match(validateRecord(r).blocking.map((b) => b.ask).join(' '), /allergic to penicillin, and Amoxicillin is a penicillin/);
  r.notes = cmd('no known drug allergies').text;
  assert.equal(validateRecord(r).ok, true);
});
