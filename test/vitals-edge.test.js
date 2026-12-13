// Vitals said in other units, and readings that cannot be right: "Weight 150 pounds" was saved as 150 kg (and
// used for a child's dose checks), "Height 5 feet 6 inches" was dropped, and "BP 80 by 130" passed silently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript } from '../public/js/parser.js';
import { validateRecord, vitalWarnings } from '../public/js/clinical.js';
import { weightFromFindings, childContext } from '../public/js/limits.js';

const vitals = (s) => parseTranscript(`Ravi 35 male ${s}`, { intake: true }).findings;

test('a weight in pounds is converted to kg', () => {
  assert.deepEqual(vitals('weight 150 pounds'), ['Weight 68 kg (150 lb)']);
  assert.deepEqual(vitals('weight 40 lbs'), ['Weight 18.1 kg (40 lb)']);
  assert.deepEqual(vitals('weight 70 kg'), ['Weight 70 kg']);
  assert.equal(weightFromFindings(['Weight 68 kg (150 lb)']), 68);
  assert.equal(weightFromFindings(['Wt 40 lb']), 18.1); // typed in the form
  // A 5-year-old of 40 lb is checked as 18 kg, not 40.
  assert.equal(childContext({ age: 5 }, ['Weight 18.1 kg (40 lb)']).weight, 18.1);
});

test('height in feet and inches is converted to cm', () => {
  assert.deepEqual(vitals('height 5 feet 6 inches'), ['Height 168 cm (5 ft 6 in)']);
  assert.deepEqual(vitals('height 5 ft 6'), ['Height 168 cm (5 ft 6 in)']);
  assert.deepEqual(vitals('height 6 feet'), ['Height 183 cm (6 ft)']);
  assert.deepEqual(vitals('height 165 cm'), ['Height 165 cm']);
});

test('readings that cannot be right, or are dangerous, are flagged to check (never blocked)', () => {
  assert.match(vitalWarnings(['BP 80/130 mmHg']).join(), /first number is usually the higher one/);
  assert.match(vitalWarnings(['BP 250/150 mmHg']).join(), /very high/);
  assert.match(vitalWarnings(['BP 70/40 mmHg']).join(), /low/);
  assert.match(vitalWarnings(['SpO2 980%']).join(), /not possible/);
  assert.match(vitalWarnings(['SpO2 85%']).join(), /low/);
  assert.match(vitalWarnings(['Temperature 30°C']).join(), /check it/);
  assert.match(vitalWarnings(['Temperature 106°F']).join(), /check it/);
  assert.match(vitalWarnings(['Pulse 200/min']).join(), /check it/);
  assert.match(vitalWarnings(['Blood sugar 450 mg/dL']).join(), /check it/);
  assert.deepEqual(vitalWarnings(['BP 130/80 mmHg', 'Pulse 72/min', 'Temperature 101°F', 'Temperature 38.5°C', 'SpO2 97%', 'Blood sugar 140 mg/dL', 'Weight 70 kg']), []);
  const r = parseTranscript('Ravi 40 years male. BP 80 by 130. Paracetamol 650 mg SOS');
  const v = validateRecord(r);
  assert.equal(v.ok, true);
  assert.ok(v.warnings.some((w) => w.field === 'findings' && /BP 80\/130/.test(w.message)));
});
