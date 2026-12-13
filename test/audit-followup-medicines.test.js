// Follow-up to the medicine-dictation fixes: a medicine with two times of day ("after breakfast and after dinner")
// was saved as once daily, and a complaint's place ("itching in the eyes") printed a tablet as eye drops.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript } from '../public/js/parser.js';
import { validateRecord } from '../public/js/clinical.js';
import { medicineSentence } from '../public/js/patient.js';
import { medicineLine } from '../public/js/patient-voice.js';

const rx = (said) => parseTranscript(`Ravi 40 years male. ${said}`);
const med = (said) => rx(said).medications[0];

test('two times of day are never once daily: the doctor is asked how often', () => {
  for (const s of ['Metformin 500 mg after breakfast and after dinner for 30 days', 'Metformin 500 mg before breakfast and dinner for 30 days',
    'Metformin 500 mg after lunch and dinner for 30 days', 'Paracetamol 650 mg morning and afternoon for 3 days', 'Paracetamol 650 mg subah dopahar 3 din',
    'Paracetamol 650 mg subah aur dopahar 3 din', 'Paracetamol 650 mg udayam madhyahnam 3 rojulu']) {
    const r = rx(s);
    assert.equal(r.medications[0].frequency, '', s);
    const v = validateRecord(r);
    assert.equal(v.ok, false, s);
    assert.ok(v.blocking.some((b) => b.field === 'med.0.frequency'), s);
  }
  // one time of day still is
  assert.equal(med('Pan 40 before breakfast for 10 days').frequency, 'once daily');
  assert.equal(med('Telma 40 morning for 30 days').frequency, 'once daily');
  assert.equal(med('Pantoprazole 40 mg subah khali pet 14 din').frequency, 'once daily');
  assert.equal(med('Pantoprazole 40 mg in the morning before breakfast for 14 days').frequency, 'once daily');
  assert.equal(med('Metformin 500 morning and night for 30 days').frequency, 'twice daily');
});

test('a complaint in the eye, ear or nose does not make a tablet drops', () => {
  for (const s of ['Amoxicillin 500 mg three times a day for 5 days for infection in the ear', 'Cetirizine 10 mg once daily for 5 days for itching in the eyes',
    'Levocetirizine 5 mg once daily for 5 days for blockage in the nose', 'Cetirizine tablet 10 mg once daily for 5 days, 1 drop of blood in the eye']) {
    const m = med(s);
    assert.doesNotMatch(m.instructions, /eye drops|ear drops|in the nose/, s);
    assert.equal(m.unit, 'mg', s);
  }
  // drops and sprays still go where they are put
  assert.equal(med('Ciplox eye drops 2 drops 4 times a day for 5 days').instructions, 'eye drops');
  assert.equal(med('Ciplox ear drops 3 drops twice daily for 5 days').instructions, 'ear drops');
  assert.equal(med('Moxifloxacin 1 drop in each eye 4 times a day for 5 days').instructions, 'eye drops');
  assert.equal(med('Xylometazoline 2 drops in each nostril twice daily for 3 days').instructions, 'in the nose');
  assert.equal(med('Pantoprazole 40 mg IV once daily for 3 days').instructions, 'IV');
});

test('one drop is "1 drop" to the patient', () => {
  const m = med('Moxifloxacin 1 drop in each eye 4 times a day for 5 days');
  assert.match(medicineSentence(m, 'en'), /^Moxifloxacin 1 drop:/);
  assert.match(medicineLine(m, 'te'), /కంటిలో 1 చుక్క,/);
  assert.match(medicineLine(med('Ciplox eye drops 2 drops 4 times a day for 5 days'), 'te'), /2 చుక్కలు/);
});
