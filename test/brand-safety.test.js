// Brand safety: look-alike / sound-alike (LASA) brand names, as described for India in The Lancet Regional
// Health - Southeast Asia (2024). Olvance (olmesartan, blood pressure) sounds like Oleanz (olanzapine, an
// antipsychotic); "Linamac" is sold for both linagliptin (diabetes) and lenalidomide (cancer).
// The gate makes the doctor confirm a sound-alike that does not fit the visit, or a brand shared by two
// medicines; the prescription prints the generic name, the brand said and what the medicine is for.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, parseCommand } from '../public/js/parser.js';
import {
  validateRecord, buildReadBack, buildRxText, brandOf, useOf, visitUses, soundAlikeMismatch, sanitizeRecord,
  pruneAcknowledgements,
} from '../public/js/clinical.js';

// The draft the doctor reviews: the parsed dictation plus the dictated text (as app.js keeps it).
const draft = (text) => ({ ...parseTranscript(text), transcript: text });
const keys = (v) => v.blocking.map((b) => b.key || b.field);

test('a sound-alike brand that does not fit the visit blocks Save and asks about the other brand', () => {
  const r = draft('Ramesh, 56, BP 160 by 100, hypertension. Oleanz 20 mg once daily, continue.');
  assert.equal(r.medications[0].drug, 'Olanzapine');
  const v = validateRecord(r);
  assert.equal(v.ok, false);
  assert.deepEqual(keys(v), ['lasa:0:Olanzapine']);
  assert.match(v.blocking[0].ask, /You said Oleanz\. That is Olanzapine/);
  assert.match(v.blocking[0].ask, /high blood pressure\. Did you mean Olvance\?/);
  assert.match(v.blocking[0].message, /Did you mean Olvance \(olmesartan\)\?/);
  // The read-back asks the question, so a hands-free doctor hears it.
  assert.match(buildReadBack(r, v), /Did you mean Olvance\?/);
  // The doctor can still keep it ("yes"): then it saves.
  const ok = validateRecord({ ...r, acknowledged: ['lasa:0:Olanzapine'] });
  assert.equal(ok.ok, true);
  assert.ok(ok.warnings.some((w) => /confirmed by doctor/.test(w.message)));
});

test('the same sound-alike is not blocked when it fits the visit, or when nothing points either way', () => {
  for (const text of [
    'Ramesh, 56, BP 160 by 100, hypertension. Olvance 20 mg once daily, continue.', // olmesartan for BP
    'Kavya, 30, schizophrenia follow up. Oleanz 10 mg at bedtime, continue.', // olanzapine for psychosis
    'Kavya, 30. Oleanz 10 mg at bedtime, continue.', // no clue in the visit: only the usual reminder
  ]) {
    const v = validateRecord(draft(text));
    assert.equal(v.ok, true, text);
    assert.ok(v.warnings.some((w) => /sounds like/.test(w.message)), `reminder expected: ${text}`);
  }
});

test('a normal BP reading or "BP normal" is not a high blood pressure visit', () => {
  assert.equal(visitUses({ findings: ['BP 120/80'] }).has('bp'), false);
  assert.equal(visitUses({ transcript: 'BP normal, sugar levels high' }).has('bp'), false);
  assert.equal(visitUses({ transcript: 'BP normal, sugar levels high' }).has('sugar'), true);
  assert.equal(visitUses({ findings: ['BP 150/96'] }).has('bp'), true);
  assert.equal(visitUses({ transcript: 'bp high hai' }).has('bp'), true);
  assert.equal(visitUses({ diagnosis: 'Hypertension' }).has('bp'), true);
  assert.equal(visitUses({ transcript: 'sugar is normal' }).has('sugar'), false);
});

test('native script (Telugu, Hindi) is read for what the visit is about', () => {
  assert.equal(visitUses({ transcript: 'బీపీ ఎక్కువగా ఉంది' }).has('bp'), true);
  assert.equal(visitUses({ transcript: 'मरीज को बीपी हाई है' }).has('bp'), true);
  assert.equal(visitUses({ transcript: 'షుగర్ ఎక్కువ' }).has('sugar'), true);
  const v = validateRecord(draft('రమేష్ 56 సంవత్సరాలు బీపీ ఎక్కువగా ఉంది Oleanz 20 mg roju okasari continue cheyyandi'));
  assert.deepEqual(keys(v), ['lasa:0:Olanzapine']);
});

test('the existing sound-alike pairs only block on a clear mismatch', () => {
  // Metformin for a diabetic stays a reminder (the Lakshmi sample).
  const lakshmi = validateRecord(draft('Lakshmi garu, 58, sugar levels ekkuva ga unnayi, BP normal; Metformin 500 mg twice daily after food continue cheyyandi, review in two weeks.'));
  assert.equal(lakshmi.ok, true);
  // Metformin dictated for loose motions, where metronidazole fits: the doctor must confirm.
  const v = validateRecord(draft('Ravi, 30, loose motions for 3 days. Metformin 400 mg three times daily for 5 days.'));
  assert.ok(keys(v).includes('lasa:0:Metformin'), keys(v).join());
  assert.match(v.blocking.find((b) => b.key === 'lasa:0:Metformin').ask, /Did you mean Metronidazole\?/);
  assert.equal(soundAlikeMismatch('Metformin', 'Metronidazole', new Set(['infection'])), 'an infection or loose motions');
  assert.equal(soundAlikeMismatch('Metformin', 'Metronidazole', new Set(['infection', 'sugar'])), null);
  assert.equal(soundAlikeMismatch('Paracetamol', 'Metronidazole', new Set(['infection'])), null);
});

test('one brand name sold for two different medicines is confirmed', () => {
  const r = draft('Lakshmi garu, 58, sugar levels ekkuva ga unnayi; Linamac 5 mg once daily, continue cheyyandi.');
  const m = r.medications[0];
  assert.equal(m.drug, 'Linagliptin');
  const v = validateRecord(r);
  assert.deepEqual(keys(v), ['brand:0:Linagliptin']);
  assert.match(v.blocking[0].ask, /Linamac is the brand name of two different medicines: Linagliptin, for blood sugar, and lenalidomide, a cancer medicine\. Is Linagliptin correct\?/);
  assert.equal(validateRecord({ ...r, acknowledged: ['brand:0:Linagliptin'] }).ok, true);
  // Said by its generic name, nothing is ambiguous.
  assert.equal(validateRecord(draft('Lakshmi garu, 58, diabetes; Linagliptin 5 mg once daily, continue.')).ok, true);
  // Medzol: pantoprazole or midazolam.
  const medzol = validateRecord(draft('Suresh, 40, acidity. Medzol 40 mg once daily before breakfast for 14 days.'));
  assert.deepEqual(keys(medzol), ['brand:0:Pantoprazole']);
});

test('the prescription prints the generic name, the brand said and what it is for', () => {
  const r = sanitizeRecord(draft('Ramesh, 56, hypertension. Olvance 20 mg once daily, continue. Dolo 650 SOS for fever.'));
  assert.equal(brandOf(r.medications[0]), 'Olvance');
  const txt = buildRxText(r);
  assert.match(txt, /1\. Olmesartan \(Olvance\) 20 mg: once daily, continue \[for blood pressure\]/);
  assert.match(txt, /2\. Paracetamol \(Dolo\) 650 mg/);
  assert.match(txt, /\[for fever or pain\]/);
});

test('brandOf shows real brands only, not abbreviations or synonyms', () => {
  assert.equal(brandOf({ drug: 'Paracetamol', spoken: 'pcm' }), '');
  assert.equal(brandOf({ drug: 'Paracetamol', spoken: 'acetaminophen' }), '');
  assert.equal(brandOf({ drug: 'Paracetamol', spoken: 'Paracetamol' }), '');
  assert.equal(brandOf({ drug: 'Paracetamol', spoken: 'dolo' }), 'Dolo');
  assert.equal(brandOf({ drug: 'Pantoprazole + Domperidone', spoken: 'pan d' }), 'Pan D');
  assert.equal(brandOf({ drug: 'Telmisartan + Amlodipine', spoken: 'telma am' }), 'Telma AM');
  assert.equal(brandOf({ drug: 'Montelukast + Levocetirizine', spoken: 'montair lc' }), 'Montair LC');
  assert.equal(brandOf({ drug: 'Cefixime', spoken: 'taxim-o' }), 'Taxim-O');
  assert.equal(brandOf({ drug: 'Lorazepam', spoken: 'lorazepam' }), '');
  assert.equal(useOf('Olvance'), 'blood pressure');
  assert.equal(useOf('Lorazepam'), '');
});

test('voice: "change Oleanz to Olvance" and "I meant Olvance" swap the medicine and keep its details', () => {
  const rec = parseTranscript('Ramesh, 56, BP 160 by 100, hypertension. Oleanz 20 mg once daily, continue.');
  const want = { type: 'replaceDrug', index: 0, drug: 'Olmesartan', spoken: 'olvance' };
  for (const said of ['change Oleanz to Olvance', 'change it to Olvance', 'replace oleanz with olvance', 'no, I meant Olvance', 'I meant olvance', 'kaadu, olvance', 'nahi, I meant Olvance']) {
    assert.deepEqual(parseCommand(said, rec), want, said);
  }
  // Numbers and timings are still dose edits, not a swap.
  assert.equal(parseCommand('change it to 10 mg', rec).type, 'setStrength');
  assert.equal(parseCommand('change oleanz to twice daily', rec).type, 'setFrequency');
  // Swapping to the drug already there, or from a drug not on the record, does nothing.
  assert.equal(parseCommand('change olvance to oleanz', rec).type, 'unknown');
  // "No, <medicine>" only swaps a sound-alike; otherwise it is read as before.
  const fever = parseTranscript('Ravi, 30, fever. Paracetamol 650 mg thrice daily for 3 days.');
  assert.notEqual(parseCommand('no, olvance', fever).type, 'replaceDrug');
});

test('swapping the medicine drops the confirmation that was given for the old one', () => {
  const before = [{ drug: 'Olanzapine', strength: 20, unit: 'mg', frequency: 'once daily', ongoing: true }];
  const after = [{ ...before[0], drug: 'Olmesartan' }];
  assert.deepEqual(pruneAcknowledgements(['lasa:0:Olanzapine'], before, after), []);
  // After the swap, the visit fits the new medicine: nothing left to confirm.
  const r = draft('Ramesh, 56, BP 160 by 100, hypertension. Oleanz 20 mg once daily, continue.');
  r.medications[0] = { ...r.medications[0], drug: 'Olmesartan', spoken: 'olvance' };
  assert.equal(validateRecord(r).ok, true);
});
