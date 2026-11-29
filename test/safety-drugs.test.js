// Drug matching safety: a real drug is never swapped for a formulary drug that sounds alike, drugs outside
// the formulary are kept (flagged unlisted), and combination brands keep all their ingredients.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseTranscript, parseCommand, closeDrugName, fuzzyFormulary, knownUnlistedDrug } from '../public/js/parser.js';
import { FORMULARY, sanitizeRecord, validateRecord, findFormularyEntry } from '../public/js/clinical.js';
import { KNOWN_DRUGS } from '../public/js/known-drugs.js';

const meds = (t) => parseTranscript(t).medications;
const only = (t) => {
  const m = meds(t);
  assert.equal(m.length, 1, `one medicine expected in: ${t} (got ${m.map((x) => x.drug).join(', ')})`);
  return m[0];
};

test('real drugs outside the formulary are never swapped for a sound-alike formulary drug', () => {
  const cases = [
    ['Patient Ram, 40; Lorazepam 1 mg at bedtime for 7 days', 'Lorazepam', 'Clonazepam', [1, 'mg', 'at bedtime', 7]],
    ['Patient Ram, 40; Esomeprazole 40 mg once daily before food for 14 days', 'Esomeprazole', 'Omeprazole', [40, 'mg', 'once daily', 14]],
    ['Patient Ram, 40; ampicillin 500 mg three times daily for 5 days', 'Ampicillin', 'Amoxicillin', [500, 'mg', 'three times daily', 5]],
    ['Patient Ram, 40; cefepime 1 g twice daily for 5 days', 'Cefepime', 'Cefixime', [1, 'g', 'twice daily', 5]],
    ['Patient Ram, 40; lansoprazole 30 mg once daily for 14 days', 'Lansoprazole', 'Pantoprazole', [30, 'mg', 'once daily', 14]],
    ['Patient Ram, 40; prednisone 10 mg once daily for 5 days', 'Prednisone', 'Prednisolone', [10, 'mg', 'once daily', 5]],
    ['Patient Ram, 40; cloxacillin 500 mg four times daily for 5 days', 'Cloxacillin', 'Amoxicillin', [500, 'mg', 'four times daily', 5]],
  ];
  for (const [text, drug, notThis, [strength, unit, frequency, days]] of cases) {
    const m = only(text);
    assert.equal(m.drug, drug, text);
    assert.notEqual(m.drug, notThis, text);
    assert.equal(m.unlisted, true, `${drug} is flagged unlisted`);
    assert.equal(m.heardAs.toLowerCase(), drug.toLowerCase(), `${drug} keeps the spoken name`);
    assert.deepEqual([m.strength, m.unit, m.frequency, m.durationDays], [strength, unit, frequency, days], text);
  }
});

test('unlisted drugs are still parsed (dose, timing, duration, SOS, continue) and never saved silently', () => {
  const noDose = only('Patient Ram, 40; Lorazepam at bedtime for 7 days');
  assert.deepEqual([noDose.drug, noDose.unlisted, noDose.frequency, noDose.durationDays, noDose.strength], ['Lorazepam', true, 'at bedtime', 7, null]);
  assert.equal(validateRecord(parseTranscript('Patient Ram, 40; Lorazepam at bedtime for 7 days')).ok, false, 'strength still required');

  const [traz, glip] = meds('Patient Ram, 40; trazodone 50 mg at bedtime for 14 days; glipizide 5 mg once daily continue');
  assert.deepEqual([traz.drug, traz.strength, traz.frequency, traz.durationDays], ['Trazodone', 50, 'at bedtime', 14]);
  assert.deepEqual([glip.drug, glip.strength, glip.frequency, glip.ongoing], ['Glipizide', 5, 'once daily', true]);

  const sos = only('Patient Ram, 40; mefenamic acid 500 mg SOS');
  assert.deepEqual([sos.drug, sos.unlisted, sos.strength, sos.asNeeded], ['Mefenamic Acid', true, 500, true]);

  // a one-letter slip of an unlisted drug stays as heard, never becomes the formulary sound-alike
  const slip = only('Patient Ram, 40; lorazapam 1 mg at night for 7 days');
  assert.deepEqual([slip.drug, slip.unlisted, slip.heardAs], ['Lorazapam', true, 'lorazapam']);

  // a drug name nobody knows, said with a dose, is kept under its spoken name too
  const odd = only('Patient Ram, 40; shelcal 500 mg once daily for 30 days');
  assert.deepEqual([odd.drug, odd.unlisted, odd.heardAs, odd.strength, odd.durationDays], ['Shelcal', true, 'shelcal', 500, 30]);
});

test('two-word drug names are kept whole ("folic acid", not "Acid")', () => {
  const [folic, iron] = meds('Patient Ram, 40; folic acid 5 mg once daily for 3 months, ferrous ascorbate 100 mg once daily after food for 3 months');
  assert.deepEqual([folic.drug, folic.strength, folic.unit, folic.frequency, folic.durationDays], ['Folic Acid', 5, 'mg', 'once daily', 90]);
  assert.deepEqual([iron.drug, iron.instructions], ['Ferrous Ascorbate', 'after food']);
  assert.equal(only('Patient Ram, 40; tranexamic acid 500 mg three times daily for 3 days').drug, 'Tranexamic Acid');
});

test('history, allergies and advice never turn into unlisted medicines', () => {
  const cases = [
    'Patient Ravi, 50, known diabetic on insulin, fever 3 days; Paracetamol 650 mg SOS',
    'Patient Asha, 28, allergic to penicillin, sore throat 2 days; Paracetamol 650 mg SOS',
    'Patient Gopal, 60, hypothyroid on thyroxine since 5 years, cough 1 week; Paracetamol 650 mg SOS',
    'Patient Kamal, 33; Paracetamol 650 mg SOS; avoid caffeine, warm saline gargles three times a day, high protein diet',
    'Patient Rani, 45, vitamin B12 deficiency; Paracetamol 650 mg SOS',
    'Patient Madhu, 40, fever 2 days; Paracetamol 650 mg SOS',
  ];
  for (const t of cases) assert.deepEqual(meds(t).map((m) => m.drug), ['Paracetamol'], t);
  const r = parseTranscript(cases[0]);
  assert.deepEqual(r.complaints.map((c) => [c.symptom, c.durationDays]), [['Fever', 3]]);
  assert.equal(parseTranscript(cases[5]).patient.name, 'Madhu');
  assert.ok(parseTranscript(cases[3]).advice.includes('Avoid caffeine'));
});

test('misheard formulary names are matched and keep heardAs; exact names and brands get none', () => {
  const [cet, amox, azi] = meds('Patient Ram, 40; citrizine 10 mg at night for 5 days, amoxicilin 500 mg tds for 5 days, azithromicin 500 mg od for 3 days');
  assert.deepEqual([cet.drug, cet.heardAs, cet.unlisted], ['Cetirizine', 'citrizine', undefined]);
  assert.deepEqual([amox.drug, amox.heardAs], ['Amoxicillin', 'amoxicilin']);
  assert.deepEqual([azi.drug, azi.heardAs], ['Azithromycin', 'azithromicin']);
  assert.equal(only('Patient Ram, 40; add citrizine at night for 5 days').heardAs, 'citrizine');
  for (const t of ['Patient Ram, 40; Paracetamol 650 mg SOS', 'Patient Ram, 40; Dolo 650 SOS', 'Patient Ram, 40; Pan 40 once daily for 5 days', 'Patient Ram, 40; Pan D 40 once daily for 5 days']) {
    const m = only(t);
    assert.equal('heardAs' in m, false, `no heardAs for an exact name: ${t}`);
    assert.equal('unlisted' in m, false, `formulary drug is not unlisted: ${t}`);
  }
});

test('combination brands keep both ingredients', () => {
  const combos = [
    ['Pan D', 'Pantoprazole + Domperidone'], ['Pan-D', 'Pantoprazole + Domperidone'], ['Pantop D', 'Pantoprazole + Domperidone'],
    ['Pan DSR', 'Pantoprazole + Domperidone SR'],
    ['Montair LC', 'Montelukast + Levocetirizine'], ['Montair-LC', 'Montelukast + Levocetirizine'], ['Montek LC', 'Montelukast + Levocetirizine'],
    ['Montelukast LC', 'Montelukast + Levocetirizine'], ['Levocet M', 'Montelukast + Levocetirizine'],
    ['Combiflam', 'Ibuprofen + Paracetamol'],
    ['Telma H', 'Telmisartan + Hydrochlorothiazide'], ['Telma AM', 'Telmisartan + Amlodipine'],
  ];
  for (const [brand, generic] of combos) {
    const m = only(`Patient Ram, 40; ${brand} once daily for 10 days`);
    assert.equal(m.drug, generic, brand);
    assert.deepEqual([m.frequency, m.durationDays], ['once daily', 10], brand);
    assert.equal(m.spoken, brand);
  }
  const panD = only('Patient Ram, 40; Pan D 40 before food once daily for 10 days');
  assert.deepEqual([panD.drug, panD.strength, panD.unit, panD.instructions], ['Pantoprazole + Domperidone', 40, 'mg', 'before food']);
  // a combination still needs its strength before it can be saved, like any other medicine
  assert.equal(validateRecord(parseTranscript('Patient Ram, 40; Combiflam SOS')).ok, false);
});

test('single-drug brands are unchanged: Pan 40, Montair 10, Dolo 650, Crocin, Azithral, Augmentin, Telma 40', () => {
  const [pan, mont] = meds('Patient Meena, 50; Pan 40 before food OD for 5 days, Montair 10 at night for 14 days');
  assert.deepEqual([pan.drug, pan.strength, pan.instructions], ['Pantoprazole', 40, 'before food']);
  assert.deepEqual([mont.drug, mont.strength, mont.frequency], ['Montelukast', 10, 'at bedtime']);
  const brands = [
    ['tab Dolo 650 1-0-1 for 5 days', 'Paracetamol', 650],
    ['Crocin 500 mg SOS', 'Paracetamol', 500],
    ['Azithral 500 once daily for 3 days', 'Azithromycin', 500],
    ['Augmentin 625 twice daily for 5 days', 'Amoxicillin + Clavulanic acid', 625],
    ['Telma 40 once daily continue', 'Telmisartan', 40],
  ];
  for (const [said, drug, strength] of brands) {
    const m = only(`Patient Ram, 40; ${said}`);
    assert.deepEqual([m.drug, m.strength, m.unit], [drug, strength, 'mg'], said);
    assert.equal('unlisted' in m, false, said);
  }
});

test('all 8 sample chips still produce the right records', () => {
  const src = readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
  const chips = (name) => {
    const block = src.slice(src.indexOf(`const ${name} = [`), src.indexOf('];', src.indexOf(`const ${name} = [`)));
    return [...block.matchAll(/text: '((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]);
  };
  const consult = chips('SAMPLES');
  const intake = chips('INTAKE_SAMPLES');
  assert.equal(consult.length, 5);
  assert.equal(intake.length, 3);
  const row = (m) => [m.drug, m.strength, m.unit, m.frequency, m.durationDays, m.asNeeded, m.ongoing];
  const expected = [
    [['Azithromycin', 500, 'mg', 'once daily', 5, false, false], ['Paracetamol', 650, 'mg', 'as needed (SOS)', null, true, false]],
    [['Ondansetron', 4, 'mg', 'twice daily', 2, false, false], ['ORS', null, '', 'after every episode', null, true, false]],
    [['Metformin', 500, 'mg', 'twice daily', null, false, true]],
    [['Amoxicillin', 500, 'mg', 'three times daily', null, false, false]],
    [['Paracetamol', 650, 'mg', 'as needed (SOS)', null, true, false]],
  ];
  consult.forEach((text, i) => {
    const r = parseTranscript(text);
    assert.deepEqual(r.medications.map(row), expected[i], text);
    for (const m of r.medications) assert.equal('heardAs' in m || 'unlisted' in m, false, `${m.drug} in sample ${i}`);
  });
  assert.equal(validateRecord(parseTranscript(consult[3])).ok, false, 'missing-duration sample stays blocked');
  const names = intake.map((text) => {
    const r = parseTranscript(text);
    assert.equal(r.medications.length, 0, text);
    return r.patient.name;
  });
  assert.deepEqual(names, ['Ravi Kumar', 'Sunita', 'Lakshmi']);
});

test('voice commands never act on a different real drug', () => {
  const rec = parseTranscript('Patient Ravi, 30; Clonazepam 0.5 mg at bedtime for 7 days; Omeprazole 20 mg once daily for 14 days');
  const touches = (c, i) => c.index === i && ['removeMed', 'setDuration', 'setStrength', 'setFrequency', 'updateMed'].includes(c.type);
  assert.equal(touches(parseCommand('stop lorazepam', rec), 0), false, 'stop lorazepam must not remove Clonazepam');
  assert.equal(touches(parseCommand('remove esomeprazole', rec), 1), false, 'remove esomeprazole must not remove Omeprazole');
  assert.equal(touches(parseCommand('lorazepam for 10 days', rec), 0), false, 'lorazepam for 10 days must not change Clonazepam');
  assert.deepEqual(parseCommand('stop clonazepam', rec), { type: 'removeMed', index: 0 });
  const add = parseCommand('add lorazepam 1 mg at night for 5 days', rec);
  assert.equal(add.type, 'addMeds');
  assert.deepEqual([add.meds[0].drug, add.meds[0].unlisted, add.meds[0].strength, add.meds[0].durationDays], ['Lorazepam', true, 1, 5]);
  const combo = parseCommand('add pan d before food for 7 days', rec);
  assert.equal(combo.meds[0].drug, 'Pantoprazole + Domperidone');
});

test('matching helpers: distinct real drugs are never close; typos still are', () => {
  for (const [a, b] of [['lorazepam', 'clonazepam'], ['esomeprazole', 'omeprazole'], ['ampicillin', 'amoxicillin'], ['cefepime', 'cefixime'], ['lansoprazole', 'pantoprazole'], ['prednisone', 'prednisolone']]) {
    assert.equal(closeDrugName(a, b), false, `${a} vs ${b}`);
    assert.equal(fuzzyFormulary(a), null, a);
    assert.equal(knownUnlistedDrug(a), a);
  }
  assert.equal(closeDrugName('amoxycillin', 'amoxicillin'), true, 'two spellings of one drug');
  for (const [typo, drug] of [['citrizine', 'Cetirizine'], ['cetrizine', 'Cetirizine'], ['amoxicilin', 'Amoxicillin'], ['azithromicin', 'Azithromycin'], ['paracitamol', 'Paracetamol'], ['clonazepan', 'Clonazepam']]) {
    assert.equal(fuzzyFormulary(typo)?.name, drug, typo);
    assert.equal(knownUnlistedDrug(typo), null, typo);
  }
});

test('Hindi script: a drug outside the formulary stays itself', () => {
  const m = only('मरीज रवि 30 साल लोराज़ेपाम 1 mg रात को 7 दिन');
  assert.deepEqual([m.drug, m.unlisted, m.strength, m.frequency, m.durationDays], ['Lorazepam', true, 1, 'at bedtime', 7]);
});

test('sanitizeRecord keeps heardAs and recomputes unlisted from the formulary', () => {
  const s = sanitizeRecord({
    patient: { name: 'X' },
    medications: [
      { drug: 'Lorazepam', heardAs: 'lorazepam', unlisted: true, strength: 1, unit: 'mg', frequency: 'at bedtime', durationDays: 5 },
      { drug: 'Cetirizine', heardAs: 'citrizine', unlisted: true }, // stale flag: Cetirizine is in the formulary
      { drug: 'Paracetamol', strength: 650, unit: 'mg' },
      { drug: 'Vitamin C' }, // e.g. from the AI model, which never sets the flag
    ],
  });
  const [lor, cet, pcm, vitc] = s.medications;
  assert.deepEqual([lor.heardAs, lor.unlisted], ['lorazepam', true]);
  assert.deepEqual([cet.heardAs, 'unlisted' in cet], ['citrizine', false]);
  assert.equal('heardAs' in pcm || 'unlisted' in pcm, false, 'no new keys on a plain formulary medicine');
  assert.equal(vitc.unlisted, true);
  // the parser's output survives a round trip
  const parsed = parseTranscript('Patient Ram, 40; Lorazepam 1 mg at bedtime for 7 days; citrizine 10 mg at night for 5 days');
  assert.deepEqual(sanitizeRecord(parsed).medications.map((m) => [m.drug, m.heardAs, m.unlisted]), [['Lorazepam', 'Lorazepam', true], ['Cetirizine', 'citrizine', undefined]]);
});

test('formulary and known-drug list are consistent', () => {
  const seen = new Map();
  for (const e of FORMULARY) {
    for (const a of [e.name.toLowerCase(), ...e.aliases]) {
      assert.equal(a, a.toLowerCase(), `alias ${a} is lowercase`);
      assert.ok(!seen.has(a) || seen.get(a) === e.name, `alias "${a}" belongs to both ${seen.get(a)} and ${e.name}`);
      seen.set(a, e.name);
    }
  }
  for (const name of ['Pantoprazole + Domperidone', 'Montelukast + Levocetirizine', 'Ibuprofen + Paracetamol', 'Pantoprazole', 'Montelukast']) {
    assert.ok(findFormularyEntry(name), name);
  }
  assert.ok(KNOWN_DRUGS.size > 500);
  for (const d of KNOWN_DRUGS) assert.match(d, /^[a-z]+(?: [a-z0-9]+)*$/, d);
  for (const d of ['lorazepam', 'esomeprazole', 'rabeprazole', 'lansoprazole', 'prednisone', 'trazodone', 'glipizide', 'ampicillin', 'cefepime', 'ceftriaxone', 'folic acid']) {
    assert.ok(KNOWN_DRUGS.has(d), d);
  }
  // spelling variants of formulary drugs must not be "known other drugs", or they would stop matching
  for (const d of ['cetrizine', 'levocetrizine', 'gargle', 'madhu', 'insulin', 'caffeine', 'saline', 'protein']) assert.equal(KNOWN_DRUGS.has(d), false, d);
});
