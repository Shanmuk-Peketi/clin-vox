// Nurse notes by voice: a note said in the intake dictation fills the Notes box (shown to the doctor), and the
// review-screen note command works with the wake word ("ClinVox, note …") and the label on screen ("nurse notes …").
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, parseCommand, mergeRecords, noteWords } from '../public/js/parser.js';
import { validateRecord } from '../public/js/clinical.js';

const intake = (s) => parseTranscript(s, { intake: true });
const rec = { kind: 'intake', patient: { name: 'Ravi' }, complaints: [], findings: [], medications: [], advice: [], notes: '' };

test('Intake dictation: the note goes to Notes, the vitals and complaints stay where they were', () => {
  let r = intake('Ravi Kumar 35 male fever for 2 days BP 120 by 80 notes allergic to penicillin came with her son');
  assert.equal(r.notes, 'Allergic to penicillin came with her son');
  assert.deepEqual(r.findings, ['BP 120/80 mmHg']);
  assert.deepEqual(r.complaints.map((c) => [c.symptom, c.durationDays]), [['Fever', 2]]);
  assert.equal(r.patient.name, 'Ravi Kumar');
  r = intake('Ravi Kumar 35 male fever for 2 days BP 120 by 80. Nurse notes: allergic to penicillin.');
  assert.equal(r.notes, 'Allergic to penicillin');
  // said in the middle, with no full stops: a vital or a complaint with its duration ends the note
  r = intake('Ravi Kumar 35 male nurse notes known asthmatic on salbutamol inhaler temperature 101');
  assert.equal(r.notes, 'Known asthmatic on salbutamol inhaler');
  assert.deepEqual(r.findings, ['Temperature 101°F']);
  assert.deepEqual(r.medications, []);
  r = intake('Ravi Kumar 35 male nurse notes came with relative fever for 2 days');
  assert.equal(r.notes, 'Came with relative');
  assert.deepEqual(r.complaints.map((c) => [c.symptom, c.durationDays]), [['Fever', 2]]);
  // Hindi and Telugu script ("नोट्स" / "నోట్స్" romanize to "nots")
  r = intake('रवि 35 साल 2 दिन से बुखार नर्स नोट्स पेनिसिलिन से एलर्जी');
  assert.ok(r.notes, 'Hindi note kept');
  assert.deepEqual(r.complaints.map((c) => c.symptom), ['Fever']);
  assert.ok(intake('రవి 35 సంవత్సరాలు నోట్స్ పెన్సిలిన్ అలర్జీ').notes, 'Telugu note kept');
  // no note said: nothing in Notes
  assert.equal(intake('Ravi Kumar 35 male fever for 2 days BP 120 by 80').notes, '');
});

test('Consultation dictation: only a note before the first medicine; one after a medicine stays with it', () => {
  const r = parseTranscript('Ravi 45 male, note: smoker. Amoxicillin 500 mg three times a day for 5 days, note: take after food');
  assert.equal(r.notes, 'Smoker');
  assert.equal(r.medications.length, 1);
  assert.equal(r.medications[0].drug, 'Amoxicillin');
  // the note does not swallow a medicine when nothing ends it
  const s = parseTranscript('Ravi 45 male note known smoker Paracetamol 650 mg three times a day for 3 days');
  assert.equal(s.notes, 'Known smoker');
  assert.equal(s.medications[0].drug, 'Paracetamol');
  assert.equal(validateRecord(s).ok, true);
});

test('Review screen: "nurse notes …", "ClinVox, note …" and other ways of saying a note', () => {
  for (const t of ['note allergic to penicillin', 'Note: allergic to penicillin', 'notes allergic to penicillin',
    'nurse notes allergic to penicillin', 'Nurse note: allergic to penicillin', "nurse's note allergic to penicillin",
    'ClinVox note allergic to penicillin', 'ClinVox, nurse notes allergic to penicillin', 'clean box note allergic to penicillin',
    'add a note allergic to penicillin', 'add nurse note allergic to penicillin', 'add to the notes allergic to penicillin',
    'write a note allergic to penicillin', 'note down allergic to penicillin', 'doctor note allergic to penicillin']) {
    assert.deepEqual(parseCommand(t, rec), { type: 'note', text: 'allergic to penicillin' }, t);
  }
  assert.equal(parseCommand('नोट्स पेनिसिलिन से एलर्जी', rec).type, 'note');
  assert.equal(parseCommand('నోట్స్ పెన్సిలిన్ అలర్జీ', rec).type, 'note');
  // not a note: "not …", lymph nodes, a word that only contains "note"
  for (const t of ['not allergic to penicillin', 'nodes palpable', 'footnote added']) assert.notEqual(parseCommand(t, rec).type, 'note', t);
  // a note is never a save, even with "save" in it
  assert.equal(parseCommand('nurse notes save the old report', rec).type, 'note');
});

test('noteWords keeps the words after the label, in the script they were said in', () => {
  assert.equal(noteWords('ClinVox, nurse notes: allergic to penicillin'), 'allergic to penicillin');
  assert.equal(noteWords('Note that he smokes'), 'he smokes');
  assert.equal(noteWords('add to the notes diabetic on insulin'), 'diabetic on insulin');
  assert.equal(noteWords('नोट्स पेनिसिलिन से एलर्जी'), 'पेनिसिलिन से एलर्जी');
  assert.equal(noteWords('నోట్ పెన్సిలిన్ అలర్జీ'), 'పెన్సిలిన్ అలర్జీ');
});

test('mergeRecords adds a new note under the earlier ones, once', () => {
  const base = { ...rec, notes: 'Nurse: came with her son' };
  assert.equal(mergeRecords(base, { notes: 'Smoker' }).notes, 'Nurse: came with her son\nSmoker');
  assert.equal(mergeRecords(base, { notes: '' }).notes, 'Nurse: came with her son');
  assert.equal(mergeRecords({ ...rec }, { notes: 'Smoker' }).notes, 'Smoker');
  assert.equal(mergeRecords(base, { notes: 'came with her son' }).notes, 'Nurse: came with her son');
});
