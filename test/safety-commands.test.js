// Voice command precision on the review screen (parseCommand): Save only on a short save phrase,
// removing one medicine never discards the visit, durations are never read as strengths,
// "remove the last medicine", and short affirmatives ("yes", "haan ji", "avunu") as acknowledge.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, parseCommand } from '../public/js/parser.js';

const threeMeds = () => parseTranscript('Patient Ravi, 30; Paracetamol 650 mg three times a day; Amoxicillin 500 mg twice daily; Cetirizine 10 mg at night for 5 days');
const oneMed = () => parseTranscript('Patient Ravi, 30; Paracetamol 650 mg three times a day');

test('Save/Confirm only on a short save phrase, never when something clinical is said with it', () => {
  const rec = threeMeds();
  for (const t of ['send him for chest x-ray', 'save this as a note', 'save as draft', 'confirm with pharmacist', 'send for CBC and LFT',
    'send the patient for x-ray', 'print the lab report', 'yes add cetirizine 10 mg']) {
    assert.notEqual(parseCommand(t, rec).type, 'confirm', t);
  }
  const add = parseCommand('add cetirizine 10 mg at night for 5 days and send for CBC', rec);
  assert.equal(add.type, 'addMeds');
  assert.deepEqual([add.meds[0].drug, add.meds[0].strength, add.meds[0].frequency, add.meds[0].durationDays], ['Cetirizine', 10, 'at bedtime', 5]);

  for (const t of ['Save', 'save it', 'save karo', 'save cheyyandi', 'confirm', 'Confirmed.', 'send', 'Send to nurse', 'send to doctor',
    'haan confirm', 'sari confirm', 'ok save', 'please save it now', 'Okay, confirm.', 'save it doctor', 'yes save', 'correct, save it',
    'save and send to nurse', 'confirm the prescription', 'nurse ko send karo',
    'कन्फर्म', 'सेव करो', 'सेव कर दीजिए', 'भेजो', 'नर्स को भेजो', 'डॉक्टर को भेजो', 'హా సేవ్', 'సేవ్ చేయండి', 'కన్ఫర్మ్ చేయండి', 'నర్స్ కి పంపండి']) {
    assert.deepEqual(parseCommand(t, rec), { type: 'confirm' }, t);
  }
  for (const t of ['save and print', 'print', 'confirm and print', 'print it', 'प्रिंट', 'सेव और प्रिंट', 'ప్రింట్ చేయండి']) {
    assert.deepEqual(parseCommand(t, rec), { type: 'confirm', print: true }, t);
  }
  for (const t of ["Don't save", 'do not confirm', 'confirm mat karo', 'save vaddu', 'save na karo', "don't print", 'कन्फर्म मत करो', 'కన్ఫర్మ్ వద్దు']) {
    assert.equal(parseCommand(t, rec).type, 'notConfirm', t);
  }
});

test('Cancelling or stopping one medicine removes it; only a bare "cancel"/"discard" discards the visit', () => {
  const rec = threeMeds();
  for (const t of ['cancel cetirizine', 'cetirizine vaddu', 'cetirizine hata do', 'cetirizine teeseyandi', 'cetirizine band karo', 'stop cetirizine',
    'Remove Cetirizine', 'Cetirizine hatao', 'cetirizine cancel karo', 'please remove citrizine',
    'सेटिरिज़िन हटा दो', 'सेटिरिज़िन कैंसल करो', 'सेटिरिज़िन बंद करो', 'సెటిరిజిన్ వద్దు', 'సెటిరిజిన్ తీసేయండి', 'సెటిరిజిన్ ఆపండి']) {
    assert.deepEqual(parseCommand(t, rec), { type: 'removeMed', index: 2 }, t);
  }
  for (const t of ['cancel', 'discard', 'cancel this prescription', 'discard this', 'please discard everything', 'cancel karo', 'cancel cheyandi',
    'రద్దు చేయండి', 'रद्द करो', 'डिस्कार्ड', 'వద్దు']) {
    assert.equal(parseCommand(t, rec).type, 'discard', t);
  }
  // A negated verb never removes, and a cancelled test is not a discarded visit.
  for (const t of ["don't stop cetirizine", 'do not remove cetirizine', 'cetirizine band mat karo', 'cetirizine ko mat hatao', 'cetirizine hatao mat']) {
    assert.notEqual(parseCommand(t, rec).type, 'removeMed', t);
  }
  assert.notEqual(parseCommand('cancel the x-ray', rec).type, 'discard');
  // A medicine that is not on this prescription: never discard, never remove another one.
  assert.deepEqual(parseCommand('remove amlodipine', rec), { type: 'unknown', ask: 'Amlodipine is not on this prescription.' });
  assert.deepEqual(parseCommand('cancel amlodipine', rec), { type: 'unknown', ask: 'Amlodipine is not on this prescription.' });
  // "stop X" / "X vaddu" for a medicine not prescribed here is left to the dictation parser (advice "Stop X").
  assert.deepEqual(parseCommand('stop amlodipine', rec), { type: 'unknown' });
  assert.deepEqual(parseCommand('amlodipine vaddu', rec), { type: 'unknown' });
});

test('Numbers followed by days/weeks are durations, never strengths; the corrected value wins', () => {
  const rec = threeMeds();
  assert.deepEqual(parseCommand('change Amoxicillin to 7 days', rec), { type: 'setDuration', index: 1, days: 7 });
  assert.deepEqual(parseCommand('change amoxicillin to 2 weeks', rec), { type: 'setDuration', index: 1, days: 14 });
  assert.deepEqual(parseCommand('అమోక్సిసిలిన్ ఏడు రోజులు', rec), { type: 'setDuration', index: 1, days: 7 });
  for (const t of ['Paracetamol for five days, no, make it three days', 'पैरासिटामोल पांच दिन, नहीं, तीन दिन', 'పారాసిటమాల్ ఐదు రోజులు, కాదు, మూడు రోజులు']) {
    assert.deepEqual(parseCommand(t, rec), { type: 'setDuration', index: 0, days: 3 }, t);
  }
  assert.deepEqual(parseCommand('Paracetamol for five days, no, make it three days', oneMed()), { type: 'setDuration', index: 0, days: 3 });
  const up = parseCommand('paracetamol 650 for 5 days no 3 days', rec);
  assert.deepEqual([up.type, up.index, up.med.strength, up.med.durationDays], ['updateMed', 0, 650, 3]);
  // Strengths: with a unit, or a bare number that is one of the medicine's usual strengths.
  assert.deepEqual(parseCommand('Change Paracetamol to 500 mg', rec), { type: 'setStrength', index: 0, value: 500, unit: 'mg' });
  assert.deepEqual(parseCommand('change amoxicillin to 250', rec), { type: 'setStrength', index: 1, value: 250, unit: '' });
  assert.deepEqual(parseCommand('Paracetamol 500, no, make it 650', rec), { type: 'setStrength', index: 0, value: 650, unit: '' });
  assert.deepEqual(parseCommand('make it 500 mg', oneMed()), { type: 'setStrength', index: 0, value: 500, unit: 'mg' });
  // A bare number that is not a usual strength: ask, change nothing.
  const ask = parseCommand('change amoxicillin to 7', rec);
  assert.equal(ask.type, 'unknown');
  assert.match(ask.ask, /Amoxicillin 7.*milligrams or 7 days/);
  assert.equal(parseCommand('make it 1-0-1', rec).type, 'unknown', 'a dosing pattern is not a strength of 1');
});

test('"make it twice daily" sets the frequency of the only, the missing or the last medicine', () => {
  assert.deepEqual(parseCommand('make it twice daily', oneMed()), { type: 'setFrequency', index: 0, frequency: 'twice daily', asNeeded: false });
  assert.deepEqual(parseCommand('make it twice daily', threeMeds()), { type: 'setFrequency', index: 2, frequency: 'twice daily', asNeeded: false });
  assert.deepEqual(parseCommand('make it 3 times a day', threeMeds()), { type: 'setFrequency', index: 2, frequency: 'three times daily', asNeeded: false });
  // The read-back asked "Duration for Amoxicillin?": "make it 5 days" answers it.
  const missing = parseTranscript('Patient Kiran, 27; Amoxicillin 500 mg three times a day; Paracetamol 650 mg SOS');
  assert.deepEqual(parseCommand('make it 5 days', missing), { type: 'setDuration', index: 0, days: 5 });
  assert.equal(parseCommand('make it twice daily', parseTranscript('Patient Kiran, 27, fever')).type, 'unknown');
});

test('"remove the last medicine" removes the last one, it does not repeat the last prescription', () => {
  const rec = threeMeds();
  for (const t of ['remove the last medicine', 'remove last', 'delete the last one', 'last wali davai hatao', 'లాస్ట్ ది తీసేయండి']) {
    assert.deepEqual(parseCommand(t, rec), { type: 'removeMed', index: 2 }, t);
  }
  assert.notEqual(parseCommand('remove last', parseTranscript('Patient Kiran, 27, fever')).type, 'removeMed');
  for (const t of ['same as last time', 'repeat last prescription', 'पिछली दवाई', 'అదే మందులు']) assert.equal(parseCommand(t, rec).type, 'repeatLast', t);
});

test('Short affirmatives are "acknowledge" only when they are the whole utterance', () => {
  const rec = threeMeds();
  for (const t of ['yes', 'Yes.', 'haan', 'haan ji', 'avunu', 'correct', 'yes correct', 'Yes, correct.', 'theek hai', 'sahi hai', 'ok yes',
    'हाँ', 'हां जी', 'जी हाँ', 'ठीक है', 'सही है', 'అవును', 'అవునండి']) {
    assert.deepEqual(parseCommand(t, rec), { type: 'acknowledge' }, t);
  }
  for (const t of ['ok', 'ji', 'yes save', 'haan confirm', 'yes add cetirizine 10 mg', 'correct the dose', 'haan cetirizine hatao']) {
    assert.notEqual(parseCommand(t, rec).type, 'acknowledge', t);
  }
  assert.deepEqual(parseCommand('haan confirm', rec), { type: 'confirm' });
});

test('The existing good commands still work', () => {
  const rec = parseTranscript('Patient Ravi, 30; Paracetamol 650 mg three times a day; Amoxicillin 500 mg twice daily');
  assert.deepEqual(parseCommand('Save', rec), { type: 'confirm' });
  assert.deepEqual(parseCommand('Confirm', rec), { type: 'confirm' });
  assert.deepEqual(parseCommand('Send to nurse', rec), { type: 'confirm' });
  assert.deepEqual(parseCommand('save karo', rec), { type: 'confirm' });
  assert.deepEqual(parseCommand('Amoxicillin for 5 days', rec), { type: 'setDuration', index: 1, days: 5 });
  assert.deepEqual(parseCommand('for 5 days', rec), { type: 'setDuration', index: 0, days: 5 });
  assert.deepEqual(parseCommand('Change Paracetamol to 500 mg', rec), { type: 'setStrength', index: 0, value: 500, unit: 'mg' });
  const add = parseCommand('Add Cetirizine 10 mg at night for 5 days', rec);
  assert.equal(add.type, 'addMeds');
  assert.deepEqual([add.meds[0].drug, add.meds[0].strength, add.meds[0].unit, add.meds[0].frequency, add.meds[0].durationDays], ['Cetirizine', 10, 'mg', 'at bedtime', 5]);
  const withCet = threeMeds();
  assert.deepEqual(parseCommand('Remove Cetirizine', withCet), { type: 'removeMed', index: 2 });
  assert.deepEqual(parseCommand('Cetirizine hatao', withCet), { type: 'removeMed', index: 2 });
  assert.deepEqual(parseCommand('Review in 1 week', rec), { type: 'followUp', days: 7 });
  assert.deepEqual(parseCommand('Read back', rec), { type: 'readback' });
  assert.deepEqual(parseCommand("Don't save", rec), { type: 'notConfirm' });
  assert.deepEqual(parseCommand('discard', rec), { type: 'discard' });
  assert.deepEqual(parseCommand('note patient is a smoker', rec), { type: 'note', text: 'patient is a smoker' });
  assert.deepEqual(parseCommand('name is Kiran Kumar', rec), { type: 'setName', name: 'Kiran Kumar' });
});
