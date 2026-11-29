// Safety checks that need the doctor's confirmation: dose limits, frequencies, allergies,
// unlisted and approximately-matched drug names. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseTranscript } from '../public/js/parser.js';
import {
  validateRecord, sanitizeRecord, emptyRecord, applyRecordPatch, buildReadBack,
  pruneAcknowledgements, shiftAcknowledgements, ackKey,
} from '../public/js/clinical.js';
import { dosesPerDay, tabletsPerDose, findAllergies, DOSE_LIMITS } from '../public/js/limits.js';

// Built directly (not through sanitizeRecord), so optional fields such as heardAs are kept on any branch.
const blankMed = { drug: '', spoken: '', strength: null, unit: '', unitAssumed: false, frequency: '', asNeeded: false, durationDays: null, ongoing: false, instructions: '' };
const rx = (meds, extra = {}) => ({ ...emptyRecord(), patient: { name: 'Test Patient', age: 40, sex: '', phone: '' }, medications: meds.map((m) => ({ ...blankMed, ...m })), ...extra });
const acks = (v) => v.blocking.filter((b) => b.ack);
const confirmAll = (r) => ({ ...r, acknowledged: acks(validateRecord(r)).map((b) => b.key) });

test('Vitamin D3 60000 IU once daily is blocked until the doctor confirms it', () => {
  const r = parseTranscript('Patient Raju, 40; Vitamin D3 60000 IU once daily for 8 weeks');
  const v = validateRecord(r);
  assert.equal(v.ok, false);
  const issue = acks(v)[0];
  assert.equal(issue.key, 'freq:0:Vitamin D3');
  assert.equal(issue.field, 'med.0.frequency');
  assert.match(issue.message, /usually once weekly/);
  assert.match(issue.ask, /Say yes to keep it/);
  assert.match(buildReadBack(r, v), /usually given once a week/, 'the read-back asks about it');

  const confirmed = { ...r, acknowledged: [issue.key] };
  const v2 = validateRecord(confirmed);
  assert.equal(v2.ok, true);
  assert.ok(v2.warnings.some((w) => w.acknowledged && /confirmed by doctor/.test(w.message)), 'stays visible as a confirmed warning');

  const weekly = parseTranscript('Patient Raju, 40; Vitamin D3 60000 IU once a week for 8 weeks');
  assert.equal(validateRecord(weekly).ok, true, 'weekly is the usual dose');
});

test('Paracetamol 2000 mg four times a day (8 g/day) is blocked', () => {
  const r = parseTranscript('Patient Raju, 40; Paracetamol 2000 mg QID for 3 days');
  const v = validateRecord(r);
  assert.equal(v.ok, false);
  const issue = acks(v).find((b) => b.key === 'maxdose:0:Paracetamol');
  assert.ok(issue, 'max dose warning expected');
  assert.equal(issue.message, 'Paracetamol 8000 mg/day is above the usual maximum of 4000 mg/day');
  assert.match(issue.ask, /four times a day is 8 grams a day\. Say yes to keep it, or change the dose\./);
  assert.equal(validateRecord(confirmAll(r)).ok, true);
});

test('Daily dose counts tablets per dose, units and frequency', () => {
  const pcm = (strength, unit, frequency, instructions = '') => rx([{ drug: 'Paracetamol', strength, unit, frequency, durationDays: 3, instructions }]);
  assert.equal(validateRecord(pcm(1, 'g', 'four times daily')).ok, true, '4 g/day is the maximum, not above it');
  assert.equal(validateRecord(pcm(1.5, 'g', 'four times daily')).ok, false, '6 g/day');
  assert.equal(validateRecord(pcm(650, 'mg', 'three times daily', '2 tablets per dose')).ok, true, '3.9 g/day');
  assert.equal(validateRecord(pcm(650, 'mg', 'four times daily', '2 tablets per dose')).ok, false, '5.2 g/day');
  assert.equal(validateRecord(pcm(650, 'mg', 'every 4 hours')).ok, true, '3.9 g/day');
  assert.equal(validateRecord(pcm(1000, 'mg', 'every 4 hours')).ok, false, '6 g/day');
  const clon = (instructions) => rx([{ drug: 'Clonazepam', strength: 2, unit: 'mg', frequency: 'three times daily', durationDays: 5, instructions }]);
  assert.equal(validateRecord(clon('half tablet per dose')).ok, true, '3 mg/day');
  assert.equal(validateRecord(clon('')).ok, false, '6 mg/day');
  assert.equal(tabletsPerDose('2 tablets per dose'), 2);
  assert.equal(tabletsPerDose('after food, half tablet per dose'), 0.5);
  assert.equal(tabletsPerDose('10 tablets'), 1, 'a total quantity is not a dose');
  assert.equal(dosesPerDay({ frequency: 'once weekly' }), 1 / 7);
  assert.equal(dosesPerDay({ frequency: 'as needed (SOS)', asNeeded: true }), 1);
  for (const name of ['Paracetamol', 'Ibuprofen', 'Diclofenac', 'Tramadol', 'Metformin', 'Glimepiride', 'Amlodipine', 'Telmisartan', 'Atorvastatin',
    'Prednisolone', 'Clonazepam', 'Cetirizine', 'Levocetirizine', 'Montelukast', 'Ondansetron', 'Domperidone', 'Pantoprazole', 'Omeprazole']) {
    const { maxDaily, unit } = DOSE_LIMITS[name];
    assert.ok(maxDaily > 0, name);
    assert.equal(validateRecord(rx([{ drug: name, strength: maxDaily, unit, frequency: 'once daily', durationDays: 5 }])).blocking.filter((b) => b.ack).length, 0, `${name} at its maximum`);
    assert.ok(acks(validateRecord(rx([{ drug: name, strength: maxDaily, unit, frequency: 'twice daily', durationDays: 5 }]))).some((b) => b.key.startsWith('maxdose:')), `${name} at twice its maximum`);
  }
});

test('Allergy to penicillin blocks Amoxicillin; NSAID allergy blocks Ibuprofen; cephalosporins warn of cross-reaction', () => {
  const amox = parseTranscript('Patient Asha, 30, sore throat for 2 days; Amoxicillin 500 mg three times a day for 5 days');
  assert.equal(validateRecord(amox).ok, true);
  for (const note of ['Allergic to penicillin.', 'Nurse: penicillin allergy', 'penicillin se allergy hai', 'पेनिसिलिन से एलर्जी है', 'Allergies: sulfa, penicillin']) {
    const v = validateRecord({ ...amox, notes: note });
    assert.equal(v.ok, false, note);
    const issue = acks(v).find((b) => b.key === 'allergy:0:Amoxicillin');
    assert.ok(issue, note);
    assert.match(issue.message, /allergic to penicillin, and Amoxicillin is a penicillin/);
  }
  // Said in the dictation itself: the transcript is checked too.
  const said = 'Patient Asha 30 allergic to penicillin sore throat for 2 days Amoxicillin 500 mg three times a day for 5 days';
  assert.equal(validateRecord({ ...parseTranscript(said), transcript: said }).ok, false);
  const augmentin = rx([{ drug: 'Amoxicillin + Clavulanic acid', strength: 625, unit: 'mg', frequency: 'twice daily', durationDays: 5 }], { notes: 'allergy to penicillin' });
  assert.ok(acks(validateRecord(augmentin)).some((b) => b.key.startsWith('allergy:0:')));

  const ibu = rx([{ drug: 'Ibuprofen', strength: 400, unit: 'mg', frequency: 'three times daily', durationDays: 3 }], { notes: 'NSAID allergy' });
  assert.ok(acks(validateRecord(ibu)).some((b) => b.key === 'allergy:0:Ibuprofen'));
  const pcmOk = rx([{ drug: 'Paracetamol', strength: 650, unit: 'mg', frequency: 'three times daily', durationDays: 3 }], { notes: 'NSAID allergy' });
  assert.equal(validateRecord(pcmOk).ok, true, 'paracetamol is not an NSAID');

  const cef = rx([{ drug: 'Cefixime', strength: 200, unit: 'mg', frequency: 'twice daily', durationDays: 5 }], { notes: 'Allergic to penicillin' });
  const c = acks(validateRecord(cef)).find((b) => b.key === 'allergy:0:Cefixime');
  assert.ok(c);
  assert.match(c.message, /cross-react/);
  assert.equal(validateRecord(confirmAll(cef)).ok, true, 'confirming clears it');
});

test('Allergy wording that names no allergen is not flagged', () => {
  const amox = parseTranscript('Patient Asha, 30, sore throat for 2 days; Amoxicillin 500 mg three times a day for 5 days');
  for (const note of ['No known drug allergies', 'NKDA', 'koi allergy nahi', 'Denies any drug allergy', 'allergic rhinitis', 'Allergies: none']) {
    assert.equal(validateRecord({ ...amox, notes: note }).ok, true, note);
  }
  const cet = rx([{ drug: 'Cetirizine', strength: 10, unit: 'mg', frequency: 'at bedtime', durationDays: 5 }], { diagnosis: 'Allergic rhinitis', advice: ['Cetirizine for allergy', 'Avoid dust, dust allergy'] });
  assert.equal(validateRecord(cet).ok, true, 'a medicine given for an allergy is not an allergen');
  assert.deepEqual(findAllergies(['allergic to sulfa Azithromycin 500 mg OD']).map((a) => a.text), ['sulfa'], 'a dosed drug after the allergen starts the prescription');
  assert.deepEqual(findAllergies(['Allergic to penicillin, Azithromycin 500 mg OD for 3 days']).map((a) => a.text), ['penicillin']);
  const azi = rx([{ drug: 'Azithromycin', strength: 500, unit: 'mg', frequency: 'once daily', durationDays: 3 }], { notes: 'Allergies: sulfa, penicillin' });
  assert.equal(validateRecord(azi).ok, true, 'azithromycin is in neither class');
});

test('A drug outside the formulary is blocked until confirmed', () => {
  const r = rx([{ drug: 'Lorazepam', heardAs: 'Lorazepam', unlisted: true, strength: 1, unit: 'mg', frequency: 'at bedtime', durationDays: 5 }]);
  const v = validateRecord(r);
  assert.equal(v.ok, false);
  const issue = acks(v)[0];
  assert.equal(issue.key, 'unlisted:0:Lorazepam');
  assert.equal(issue.message, 'Lorazepam is not in the ClinVox drug list: check the name and dose');
  assert.equal(issue.ask, 'Lorazepam is not in my drug list. Is that correct?');
  assert.ok(!acks(v).some((b) => b.key.startsWith('snapped:')), 'an unlisted drug is not also reported as snapped');
  assert.equal(validateRecord({ ...r, acknowledged: [issue.key] }).ok, true);
});

test('An approximately matched drug name is blocked until confirmed', () => {
  const r = rx([{ drug: 'Cetirizine', heardAs: 'citrizine', strength: 10, unit: 'mg', frequency: 'at bedtime', durationDays: 5 }]);
  const v = validateRecord(r);
  assert.equal(v.ok, false);
  const issue = acks(v)[0];
  assert.equal(issue.key, 'snapped:0:Cetirizine');
  assert.equal(issue.message, "Heard 'citrizine', matched Cetirizine");
  assert.equal(validateRecord({ ...r, acknowledged: [issue.key] }).ok, true);
  // The parser's own fuzzy match (e.g. Lorazepam snapped to Clonazepam) is caught too.
  const lor = parseTranscript('Patient Raju, 40; Lorazepam 1 mg at night for 5 days');
  if (lor.medications[0]?.drug === 'Clonazepam') assert.ok(acks(validateRecord(lor)).some((b) => b.key === 'snapped:0:Clonazepam'));
  // Brand names and exact names are not approximate matches.
  const dolo = parseTranscript('Patient Meena, 50; tab Dolo 650 1-0-1 for 5 days, Pan 40 before food OD for 5 days');
  assert.equal(acks(validateRecord(dolo)).length, 0);
});

test('Confirmations never hide a real gap: missing details stay blocking and come first', () => {
  const r = parseTranscript('Patient Raju, 40; Paracetamol 2000 mg QID');
  const v = validateRecord(r);
  assert.equal(v.blocking[0].field, 'med.0.duration', 'the read-back asks the real gap first');
  assert.ok(!v.blocking[0].ack);
  const v2 = validateRecord(confirmAll(r));
  assert.equal(v2.ok, false);
  assert.deepEqual(v2.blocking.map((b) => b.field), ['med.0.duration']);
});

test('acknowledged is part of the record shape and an AI patch cannot set it', () => {
  assert.deepEqual(emptyRecord().acknowledged, []);
  assert.deepEqual(parseTranscript('Patient Raju, 40; Paracetamol 650 mg SOS').acknowledged, []);
  const long = 'x'.repeat(121);
  const s = sanitizeRecord({ acknowledged: ['maxdose:0:Paracetamol', 'maxdose:0:Paracetamol', 7, '', long, ...Array.from({ length: 60 }, (_, i) => `freq:${i}:X`)] });
  assert.equal(s.acknowledged[0], 'maxdose:0:Paracetamol');
  assert.equal(s.acknowledged.filter((k) => k === 'maxdose:0:Paracetamol').length, 1);
  assert.ok(!s.acknowledged.includes(long));
  assert.ok(s.acknowledged.length <= 50);
  assert.ok(s.acknowledged.every((k) => typeof k === 'string' && k.length <= 120));
  const r = parseTranscript('Patient Raju, 40; Paracetamol 2000 mg QID for 3 days');
  const { record, applied } = applyRecordPatch(r, [{ op: 'add', path: '/acknowledged/-', value: 'maxdose:0:Paracetamol' }]);
  assert.equal(applied.length, 0);
  assert.equal(validateRecord(record).ok, false);
});

test('Editing a medicine drops its confirmations; removing one keeps the others aligned', () => {
  const before = [
    { drug: 'Paracetamol', strength: 2000, unit: 'mg', frequency: 'four times daily', durationDays: 3 },
    { drug: 'Vitamin D3', strength: 60000, unit: 'IU', frequency: 'once daily', durationDays: 56 },
  ];
  const keys = [ackKey('maxdose', 0, 'Paracetamol'), ackKey('freq', 1, 'Vitamin D3')];
  assert.deepEqual(pruneAcknowledgements(keys, before, JSON.parse(JSON.stringify(before))), keys, 'nothing changed');
  for (const change of [{ strength: 3000 }, { frequency: 'three times daily' }, { durationDays: 5 }, { drug: 'Ibuprofen' }, { instructions: '2 tablets per dose' }]) {
    const after = [{ ...before[0], ...change }, before[1]];
    assert.deepEqual(pruneAcknowledgements(keys, before, after), [keys[1]], JSON.stringify(change));
  }
  assert.deepEqual(pruneAcknowledgements(keys, before, [before[0]]), [keys[0]], 'a medicine that is gone loses its confirmations');
  assert.deepEqual(shiftAcknowledgements(keys, 0), ['freq:0:Vitamin D3']);
  assert.deepEqual(shiftAcknowledgements(keys, 1), [keys[0]]);
  // The shifted key still confirms the same medicine at its new position.
  const r = rx([before[1]], { acknowledged: shiftAcknowledgements(keys, 0) });
  assert.equal(validateRecord(r).ok, true);
});

// The sample chips in the UI must still give the same results and never ask for a confirmation.
function chipTexts(name) {
  const src = readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
  const block = src.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\n\\];`))[1];
  return [...block.matchAll(/text: '([^']+)'/g)].map((m) => m[1]);
}

test('Sample chips: no confirmation needed, results unchanged', () => {
  const consult = chipTexts('SAMPLES');
  const intake = chipTexts('INTAKE_SAMPLES');
  assert.equal(consult.length, 5);
  assert.equal(intake.length, 3);
  const expectedOk = [true, true, true, false, true]; // "Missing duration" is blocked by its missing duration only
  consult.forEach((text, i) => {
    const r = { ...parseTranscript(text), transcript: text };
    const v = validateRecord(r);
    assert.equal(acks(v).length, 0, `${text}: ${acks(v).map((b) => b.message).join('; ')}`);
    assert.equal(v.ok, expectedOk[i], text);
  });
  for (const text of intake) {
    const r = { ...parseTranscript(text), transcript: text, notes: '' };
    assert.equal(acks(validateRecord(r)).length, 0, text);
  }
});
