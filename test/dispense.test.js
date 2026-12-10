// Pharmacist check (dispense.js): what the pharmacist hands over, against the saved prescription.
// A sound-alike brand, a brand shared by two medicines, a wrong strength or a medicine that is not
// prescribed is stopped; another brand of the same medicine is accepted.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript } from '../public/js/parser.js';
import { sanitizeRecord } from '../public/js/clinical.js';
import { checkDispense } from '../public/js/dispense.js';

const rx = (text) => sanitizeRecord(parseTranscript(text));
const bp = rx('Ramesh, 56, hypertension. Olvance 20 mg once daily, continue. Dolo 650 SOS for fever.');
const dm = rx('Lakshmi, 58, diabetes. Linamac 5 mg once daily, continue.');
const statuses = (r) => r.items.map((x) => `${x.level}:${x.status}`);

test('the right medicines and strengths pass', () => {
  const r = checkDispense(bp, 'Olvance 20 and Dolo 650');
  assert.equal(r.verdict, 'ok');
  assert.deepEqual(statuses(r), ['ok:match', 'ok:match']);
  assert.deepEqual(r.pending, []);
});

test('a sound-alike brand is stopped, with what it is and what was prescribed', () => {
  const r = checkDispense(bp, 'Oleanz 20');
  assert.equal(r.verdict, 'stop');
  assert.deepEqual(statuses(r), ['stop:sound-alike']);
  assert.match(r.items[0].message, /STOP: Oleanz is Olanzapine, for mental illness \(antipsychotic\)\. The prescription says Olvance \(Olmesartan\), for blood pressure/);
  assert.match(r.speech, /^Stop\. Oleanz is Olanzapine/);
  // The prescribed medicine was not handed over: it stays on the list.
  assert.deepEqual(r.pending, ['Olvance (Olmesartan) 20 mg', 'Dolo (Paracetamol) 650 mg']);
});

test('a wrong strength is stopped', () => {
  const r = checkDispense(bp, 'olmesartan 40 mg');
  assert.deepEqual(statuses(r), ['stop:wrong-strength']);
  assert.match(r.items[0].message, /The prescription is Olvance \(Olmesartan\) 20 mg, not 40 mg/);
});

test('another brand of the same medicine is accepted; a medicine not prescribed is stopped', () => {
  assert.deepEqual(statuses(checkDispense(bp, 'Crocin 650')), ['ok:substitute']);
  assert.match(checkDispense(bp, 'Crocin 650').items[0].message, /Crocin is Paracetamol, the same medicine as Dolo/);
  assert.deepEqual(statuses(checkDispense(bp, 'Azithral 500')), ['stop:not-prescribed']);
});

test('a brand shared by two medicines asks to check the box, and the other medicine is stopped', () => {
  const ask = checkDispense(dm, 'Linamac 5');
  assert.deepEqual(statuses(ask), ['check:shared-brand']);
  assert.match(ask.items[0].message, /Linamac is also the brand name of lenalidomide, a cancer medicine\. The prescription is Linagliptin/);
  const stop = checkDispense(dm, 'Linamac 5 lenalidomide');
  assert.deepEqual(statuses(stop), ['stop:shared-brand-other']);
  assert.deepEqual(statuses(checkDispense(dm, 'linagliptin 5 mg')), ['ok:match']);
});

test('unknown names and empty input ask the pharmacist to check', () => {
  assert.deepEqual(statuses(checkDispense(bp, 'shelcal 500 mg')), ['check:unknown']);
  const none = checkDispense(bp, '');
  assert.equal(none.verdict, 'empty');
  assert.match(none.speech, /did not hear a medicine name/);
});
