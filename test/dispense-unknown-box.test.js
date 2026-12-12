// The pharmacist says a box ClinVox does not know ("Ecosprin 75"): it was answered "I did not hear a medicine
// name". It is stopped when it is not on the prescription, and checked by name when the doctor prescribed it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript } from '../public/js/parser.js';
import { checkDispense } from '../public/js/dispense.js';

const rec = parseTranscript('Ravi 40 years male. Paracetamol 650 mg three times a day for 3 days. Shelcal 500 mg once daily for 30 days.');

test('a box outside the drug list and the prescription is stopped', () => {
  for (const said of ['Ecosprin 75', 'two strips of Ecosprin 75']) {
    const r = checkDispense(rec, said);
    assert.equal(r.verdict, 'stop', said);
    assert.equal(r.speech, 'Stop. Ecosprin 75 is not on this prescription. Check the generic name on the box.');
  }
});

test('a box outside the drug list that the doctor prescribed is checked against it', () => {
  assert.equal(checkDispense(rec, 'Shelcal 500').verdict, 'check');
  assert.deepEqual(checkDispense(rec, 'Shelcal 500').pending, ['Paracetamol 650 mg']);
  assert.equal(checkDispense(rec, 'Shelcal 250').verdict, 'stop');
});

test('nothing said is still "not heard"; known boxes are unchanged', () => {
  assert.equal(checkDispense(rec, 'okay give him the box').verdict, 'empty');
  assert.equal(checkDispense(rec, '').verdict, 'empty');
  assert.equal(checkDispense(rec, 'Dolo 650').verdict, 'ok');
});
