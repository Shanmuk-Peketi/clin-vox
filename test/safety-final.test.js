// Shorthand frequencies from an AI model or API client are normalised, so dose limits still apply.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeRecord, validateRecord, canonicalFrequency } from '../public/js/clinical.js';

test('shorthand frequencies are stored as full names', () => {
  assert.equal(canonicalFrequency('QID'), 'four times daily');
  assert.equal(canonicalFrequency('b.d.'), 'twice daily');
  assert.equal(canonicalFrequency('TDS'), 'three times daily');
  assert.equal(canonicalFrequency('twice daily'), 'twice daily');
});

test('Paracetamol 1000 mg QID with 2 tablets per dose is blocked as above the daily maximum', () => {
  const r = sanitizeRecord({ patient: { name: 'Ravi', age: 40 }, medications: [{ drug: 'Paracetamol', strength: 1000, unit: 'mg', frequency: 'QID', durationDays: 3, instructions: '2 tablets per dose' }] });
  assert.equal(r.medications[0].frequency, 'four times daily');
  const v = validateRecord(r);
  assert.equal(v.ok, false);
  assert.ok(v.blocking.some((b) => String(b.key || '').startsWith('maxdose:')), JSON.stringify(v.blocking));
});
