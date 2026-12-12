// "Explain to the patient" must say how much to take each time: "half tablet per dose, after food" used to be
// spoken as just "after food" (the half tablet was dropped), and without a food timing the amount was spoken in
// English inside a Hindi or Telugu sentence. A quarter tablet was counted as one everywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript } from '../public/js/parser.js';
import { medicineSentence, explainLines } from '../public/js/patient.js';
import { medicineLine } from '../public/js/patient-voice.js';
import { tabletsPerDose } from '../public/js/limits.js';

const med = (said) => parseTranscript(`Ravi 40 years male. ${said}`).medications[0];

test('half a tablet is said, with the food timing, in every language', () => {
  const m = med('Ondansetron 4 mg half tablet three times a day after food for 3 days');
  assert.equal(m.instructions, 'half tablet per dose, after food');
  assert.match(medicineSentence(m, 'en'), /half a tablet each time, after food, for 3 days\.$/);
  assert.match(medicineSentence(m, 'hi'), /हर बार आधी गोली, खाने के बाद, 3 दिन तक।$/);
  assert.match(medicineSentence(m, 'te'), /ప్రతిసారి సగం మాత్ర, భోజనం తర్వాత, 3 రోజులు\.$/);
});

test('two tablets are said in the patient\'s language, never in English inside Hindi or Telugu', () => {
  for (const said of ['Paracetamol 500 mg 2 tablets three times a day for 3 days', 'Paracetamol 500 mg 2 tablets three times a day after food for 3 days']) {
    const m = med(said);
    assert.match(medicineSentence(m, 'en'), /2 tablets each time/, said);
    assert.match(medicineSentence(m, 'hi'), /हर बार 2 गोली/, said);
    assert.match(medicineSentence(m, 'te'), /ప్రతిసారి 2 మాత్రలు/, said);
    for (const lang of ['hi', 'te']) assert.doesNotMatch(medicineSentence(m, lang), /tablets? per dose/, `${said} (${lang})`);
  }
});

test('one tablet is not said; a syrup keeps its ml; other instructions are kept as said', () => {
  const one = med('Paracetamol 650 mg 1 tablet thrice daily for 3 days');
  assert.doesNotMatch(medicineSentence(one, 'en'), /tablet/);
  const syrup = med('Paracetamol syrup 5 ml thrice daily after food for 3 days');
  assert.match(medicineSentence(syrup, 'hi'), /^Paracetamol 5 ml, .*खाने के बाद, 3 दिन तक।$/);
  const other = { drug: 'Metformin', strength: 500, unit: 'mg', frequency: 'twice daily', durationDays: 30, instructions: 'after food, with a glass of water' };
  assert.match(medicineSentence(other, 'en'), /after food, with a glass of water, for 30 days\.$/);
  assert.match(medicineSentence(other, 'te'), /భోజనం తర్వాత, with a glass of water, 30 రోజులు\.$/);
});

test('a quarter tablet is a quarter, in the explanation, the talking prescription and the dose checks', () => {
  assert.equal(tabletsPerDose('quarter tablet per dose'), 0.25);
  assert.equal(tabletsPerDose('¼ tablet'), 0.25);
  const m = med('Clonazepam 0.5 mg quarter tablet at bedtime for 5 days');
  assert.match(medicineSentence(m, 'en'), /a quarter of a tablet each time/);
  assert.match(medicineSentence(m, 'hi'), /हर बार चौथाई गोली/);
  assert.match(medicineLine(m, 'te'), /^Clonazepam 0\.5: పావు మాత్ర/);
});

test('the whole explanation still starts and ends as before', () => {
  const r = parseTranscript('Ravi 40 years male. Ondansetron 4 mg half tablet three times a day after food for 3 days. Review after 5 days');
  const lines = explainLines(r, 'hi').map((l) => l.text);
  assert.equal(lines[0], 'ये आपकी दवाइयाँ हैं।');
  assert.match(lines[1], /हर बार आधी गोली/);
  assert.equal(lines.at(-1), '5 दिन बाद फिर दिखाइए।');
});
