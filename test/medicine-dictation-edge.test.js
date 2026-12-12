// Medicine dictation as doctors say it, that used to go wrong: "six fifty three times a day" (59 times a day),
// "Pan 40 before breakfast" (no frequency), "then taper" (dropped), eye drops and gels (asked "mg or ml?"),
// "Pantoprazole 40 mg IV" (printed as a tablet), "15 mg/kg" (saved as 15 mg).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, parseMedAttributes, normalizeText } from '../public/js/parser.js';
import { validateRecord } from '../public/js/clinical.js';
import { medicineSentence } from '../public/js/patient.js';
import { medicineLine } from '../public/js/patient-voice.js';

const rx = (said) => parseTranscript(`Ravi 40 years male. ${said}`);
const med = (said) => rx(said).medications[0];
const asks = (r) => validateRecord(r).blocking.map((b) => b.ask || b.message).join(' || ');

test('the count before "times" is never part of the dose', () => {
  assert.equal(normalizeText('paracetamol six fifty three times a day'), 'paracetamol 650 3 times a day');
  for (const [said, strength, frequency] of [
    ['Paracetamol six fifty three times a day for three days', 650, 'three times daily'],
    ['Paracetamol five hundred three times a day for 3 days', 500, 'three times daily'],
    ['Amoxicillin two fifty two times a day for 5 days', 250, 'twice daily'],
  ]) {
    const m = med(said);
    assert.equal(m.strength, strength, said);
    assert.equal(m.frequency, frequency, said);
  }
});

test('a bare "3 times" is a day\'s count; "1 time a week" is weekly', () => {
  assert.equal(med('Paracetamol 650 mg after food 3 times for 2 weeks').frequency, 'three times daily');
  assert.equal(med('Amoxicillin 500 2 times for 5 days').frequency, 'twice daily');
  assert.equal(med('Vitamin D3 60000 IU 1 time a week for 8 weeks').frequency, 'once weekly');
  assert.equal(med('Vitamin D3 60000 IU 3 times a week for 2 weeks').frequency, '');
});

test('one time of day and no frequency is once a day; a review-screen detail only sets the instruction', () => {
  assert.equal(med('Pan 40 before breakfast for 10 days').frequency, 'once daily');
  assert.equal(med('Telma 40 morning for 30 days').frequency, 'once daily');
  assert.equal(med('Metformin 500 morning and night for 30 days').frequency, 'twice daily');
  assert.equal(med('Cetirizine 10 at night for 5 days').frequency, 'at bedtime');
  assert.equal(parseMedAttributes('in the morning').frequency, undefined);
});

test('"then taper" is kept, and said after the duration to the patient', () => {
  const m = med('Prednisolone 40 mg once daily for 5 days then taper');
  assert.equal(m.instructions, 'then taper as advised');
  assert.match(medicineSentence(m, 'en'), /for 5 days, then reduce slowly, as the doctor told you\.$/);
  assert.match(medicineLine(m, 'hi'), /5 दिन तक, फिर डॉक्टर के बताए अनुसार धीरे-धीरे कम करें।$/);
});

test('eye and ear drops are counted in drops, with where they go', () => {
  const r = rx('Ciplox eye drops 2 drops 4 times a day for 5 days');
  const m = r.medications[0];
  assert.deepEqual([m.drug, m.strength, m.unit, m.instructions], ['Ciprofloxacin', 2, 'drops', 'eye drops']);
  assert.equal(validateRecord(r).ok, true, asks(r));
  assert.match(medicineLine(m, 'hi'), /^Ciprofloxacin: आँख में 2 बूंद/);
  assert.match(medicineLine(m, 'te'), /^Ciprofloxacin: కంటిలో 2 చుక్కలు/);
  assert.match(medicineSentence(m, 'en'), /in the eye/);
  assert.equal(med('Ciplox ear drops 3 drops twice daily for 5 days').instructions, 'ear drops');
});

test('a gel needs no strength; a route is printed with the medicine', () => {
  const gel = rx('Diclofenac gel apply locally thrice daily for 7 days');
  assert.equal(gel.medications[0].instructions, 'apply locally');
  assert.equal(validateRecord(gel).ok, true, asks(gel));
  assert.match(medicineLine(gel.medications[0], 'en'), /apply on the skin/);
  assert.equal(med('Pantoprazole 40 mg IV once daily for 3 days').instructions, 'IV');
  const two = rx('Paracetamol 650 SOS. Injection Ceftriaxone 1 gram IV twice daily for 5 days');
  assert.equal(two.medications[0].instructions, '');
  assert.equal(two.medications[1].instructions, 'injection, IV');
  assert.doesNotMatch(medicineSentence(two.medications[1], 'en'), /\bIV\b/); // for the nurse, not the patient
  assert.equal(med('Salbutamol inhaler 2 puffs SOS').instructions, ''); // puffs already say inhaler
});

test('a dose per kg is never a strength: the doctor is asked for the dose in mg', () => {
  for (const said of ['Paracetamol syrup 15 mg/kg three times a day for 3 days', 'Paracetamol 15 mg per kg every 6 hours for 3 days']) {
    const r = rx(said);
    const m = r.medications[0];
    assert.equal(m.strength, null, said);
    assert.equal(m.instructions, '15 mg/kg per dose', said);
    assert.match(asks(r), /What strength for Paracetamol\?/, said);
    assert.doesNotMatch(medicineSentence({ ...m, strength: 250, unit: 'mg' }, 'hi'), /mg\/kg/);
  }
});
