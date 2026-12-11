// Explaining a prescription to the patient by voice (public/js/patient.js), the teach-back check, the hands-free
// phrases that start it, and the server keeping the result.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, parseWake } from '../public/js/parser.js';
import {
  explainLines, medicineSentence, teachBackQuestion, parseCount, checkTeachBack, teachBackReply, teachBackRecord,
  teachBackSummary, patientLangFor, closingLine, cleanTeachBack,
} from '../public/js/patient.js';

const record = parseTranscript(
  'Patient Lakshmi, 58, diabetes and BP. Metformin 500 mg twice daily after food for 30 days, Olvance 20 mg once daily continue, Paracetamol 650 SOS for fever. Review after 14 days.',
  { expectName: true },
);

test('the explanation is built from fixed sentences in Telugu, Hindi and English', () => {
  const te = explainLines(record, 'te').map((l) => l.text);
  assert.equal(te[0], 'ఇవి మీ మందులు.');
  assert.equal(te[1], 'Metformin 500 mg, షుగర్ కోసం: రోజుకు రెండు సార్లు, ఉదయం మరియు రాత్రి, భోజనం తర్వాత, 30 రోజులు.');
  assert.match(te[2], /^Olvance \(Olmesartan\) 20 mg, బీపీ కోసం: రోజుకు ఒకసారి, ప్రతి రోజు వేసుకోండి/);
  assert.equal(te[3], 'Paracetamol 650 mg, జ్వరం లేదా నొప్పికి: అవసరమైనప్పుడు మాత్రమే.');
  assert.equal(te[4], '14 రోజుల తర్వాత మళ్ళీ రండి.');
  const hi = explainLines(record, 'hi').map((l) => l.text);
  assert.equal(hi[1], 'Metformin 500 mg, शुगर के लिए: दिन में दो बार, सुबह और रात, खाने के बाद, 30 दिन तक।');
  const en = explainLines(record, 'en').map((l) => l.text);
  assert.equal(en[1], 'Metformin 500 mg, for blood sugar: twice a day, morning and night, after food, for 30 days.');
  assert.deepEqual(explainLines(record, 'te').map((l) => l.medIndex), [undefined, 0, 1, 2, undefined]);
  // An instruction with no template is kept as the doctor said it, never machine-translated.
  assert.match(medicineSentence({ drug: 'Metformin', strength: 500, unit: 'mg', frequency: 'once daily', instructions: 'with a glass of water' }, 'hi'), /with a glass of water/);
});

test('the teach-back question asks about the first medicine taken on a schedule', () => {
  const q = teachBackQuestion(record, 'te');
  assert.equal(q.kind, 'timesPerDay');
  assert.equal(q.medicine, 'Metformin');
  assert.equal(q.expected, 2);
  assert.equal(q.text, 'Metformin రోజుకు ఎన్ని సార్లు వేసుకోవాలి?');
  const daysOnly = { medications: [{ drug: 'Ondansetron', strength: 4, unit: 'mg', frequency: 'after every episode', durationDays: 2 }] };
  assert.deepEqual(teachBackQuestion(daysOnly, 'en'), { kind: 'days', medIndex: 0, medicine: 'Ondansetron', expected: 2, text: 'For how many days will you take Ondansetron?' });
  assert.equal(teachBackQuestion({ medications: [{ drug: 'Paracetamol', frequency: 'as needed (SOS)' }] }, 'en'), null);
});

test('spoken answers are understood in Telugu, Hindi and English, in either script', () => {
  const cases = {
    'rendu sarlu': 2, 'రెండు సార్లు': 2, 'రెండుసార్లు': 2, 'do baar': 2, 'दो बार': 2, twice: 2, '2 times a day': 2,
    'subah aur raat': 2, 'ఉదయం, రాత్రి': 2, 'oka tablet rendu sarlu': 2, 'दिन में दो बार': 2,
    teen: 3, mudu: 3, 3: 3, okasari: 1, 'ఒకసారి': 1, 'raat ko ek': 1, "I don't know": null, '': null,
  };
  for (const [said, want] of Object.entries(cases)) assert.equal(parseCount(said), want, said);
});

test('right, wrong and unclear answers get the right reply, and two answers are kept', () => {
  const q = teachBackQuestion(record, 'te');
  const right = checkTeachBack('రెండు సార్లు', q);
  assert.deepEqual(right, { value: 2, correct: true });
  assert.equal(teachBackReply(right, q, 'te'), 'సరిగ్గా చెప్పారు.');
  const wrong = checkTeachBack('okasari', q);
  assert.deepEqual(wrong, { value: 1, correct: false });
  assert.equal(teachBackReply(wrong, q, 'hi'), 'नहीं, Metformin दिन में 2 बार लेनी है। फिर से सुनिए।');
  assert.equal(teachBackReply(checkTeachBack('hmm', q), q, 'en'), 'Sorry, I did not catch that. Please say it again.');
  const tb = teachBackRecord(q, 'te', [{ heard: 'okasari', ...wrong }, { heard: 'rendu sarlu', ...right }]);
  assert.equal(tb.understood, true);
  assert.equal(teachBackSummary(tb), 'Explained to the patient by voice in Telugu. Teach-back (how many times a day for Metformin): understood ✓.');
  assert.equal(teachBackSummary(teachBackRecord(q, 'hi', [{ heard: 'ek', value: 1, correct: false }])),
    'Explained to the patient by voice in Hindi. Teach-back (how many times a day for Metformin): not understood ✗, explain in person.');
  assert.equal(closingLine(false, 'en'), 'Please ask the doctor or nurse to explain once more.');
  assert.equal(patientLangFor('te-IN'), 'te');
  assert.equal(patientLangFor('hi-IN'), 'hi');
  assert.equal(patientLangFor('en-IN'), 'en');
});

test('"ClinVox, explain to the patient" and "ClinVox, pharmacist check" work hands-free for both roles', () => {
  for (const role of ['doctor', 'nurse']) {
    for (const t of ['ClinVox, explain to the patient', 'ClinVox, patient ko samjhao', 'ClinVox, patient ki cheppandi', 'ClinVox, tell the patient']) {
      assert.deepEqual(parseWake(t, { role }), { intent: 'explain' }, `${role}: ${t}`);
    }
    for (const t of ['ClinVox, pharmacist check', 'ClinVox, check the medicine', 'ClinVox, dawai check karo', 'ClinVox, mandulu check cheyyandi']) {
      assert.deepEqual(parseWake(t, { role }), { intent: 'dispense' }, `${role}: ${t}`);
    }
  }
  assert.equal(parseWake('explain to the patient', { role: 'doctor' }), null, 'needs the wake word');
});

test('the server keeps the teach-back result only in its known shape', () => {
  const kept = cleanTeachBack({ lang: 'te', kind: 'timesPerDay', medicine: 'Metformin', expected: '2', tries: [{ heard: 'rendu', value: '2', correct: 1, extra: 'x' }], understood: 1, at: '2026-12-11T10:00:00Z', evil: '<script>' });
  assert.deepEqual(kept, { lang: 'te', kind: 'timesPerDay', medicine: 'Metformin', expected: 2, tries: [{ heard: 'rendu', value: 2, correct: true }], understood: true, at: '2026-12-11T10:00:00Z' });
  assert.equal(cleanTeachBack(null), undefined);
  assert.equal(cleanTeachBack({ lang: 'fr' }).lang, 'en');
});
