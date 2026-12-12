// Complaints by voice: "add complaint shoulder and neck stiffness" was turned into a medicine, and complaints outside
// the fixed symptom list (neck stiffness, shoulder pain, knee pain, swelling of feet) were dropped from the dictation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, parseCommand, complaintsFrom } from '../public/js/parser.js';

const intake = { kind: 'intake', patient: { name: 'Ravi', age: 35, sex: 'Male' }, complaints: [{ symptom: 'Fever', durationDays: 2 }], findings: [], medications: [], advice: [], notes: '' };
const consult = { ...intake, kind: 'consult' };
const said = (s) => parseTranscript(s, { intake: true }).complaints.map((c) => [c.symptom, c.durationDays]);

test('"add complaint …" is a complaint command, never a medicine', () => {
  for (const [s, text] of [['add complaint shoulder and neck stiffness', 'shoulder and neck stiffness'], ['complaint shoulder and neck stiffness for 3 days', 'shoulder and neck stiffness for 3 days'],
    ['add a complaint knee pain', 'knee pain'], ['complaints shoulder pain', 'shoulder pain'], ['c/o neck stiffness', 'neck stiffness'], ['add symptom swelling in legs', 'swelling in legs'],
    ['complains of giddiness', 'giddiness'], ['ClinVox, add complaint neck stiffness', 'neck stiffness'], ['takleef gardan mein dard', 'gardan mein dard']]) {
    assert.deepEqual(parseCommand(s, consult), { type: 'addComplaint', text }, s);
  }
  for (const s of ['neck pain for 2 days', 'shoulder pain since 1 week', 'add neck pain', 'also has shoulder pain', 'shoulder and neck stiffness for 3 days']) {
    assert.notEqual(parseCommand(s, consult).type, 'addMeds', s);
  }
  assert.equal(parseCommand('add Paracetamol 650 mg twice a day for 3 days', consult).type, 'addMeds'); // medicines still added
  assert.equal(parseCommand('add vitamin c 500 mg once daily for 10 days', consult).type, 'addMeds');
});

test('complaintsFrom: known names when that is all that was said, otherwise the words as said', () => {
  assert.deepEqual(complaintsFrom('shoulder and neck stiffness for 3 days'), [{ symptom: 'Shoulder and neck stiffness', durationDays: 3 }]);
  assert.deepEqual(complaintsFrom('fever and cough for 2 days'), [{ symptom: 'Fever', durationDays: 2 }, { symptom: 'Cough', durationDays: 2 }]);
  assert.deepEqual(complaintsFrom('fever with chills'), [{ symptom: 'Fever with chills', durationDays: null }]); // "chills" is not dropped
  assert.deepEqual(complaintsFrom('cough and lump in throat'), [{ symptom: 'Cough and lump in throat', durationDays: null }]);
  assert.deepEqual(complaintsFrom('giddiness'), [{ symptom: 'Dizziness', durationDays: null }]);
  assert.deepEqual(complaintsFrom('left knee pain since 1 week'), [{ symptom: 'Left knee pain', durationDays: 7 }]);
  assert.equal(complaintsFrom('गर्दन में दर्द 3 दिन से')[0].durationDays, 3);
  assert.equal(complaintsFrom('మెడ నొప్పి 2 రోజులు')[0].durationDays, 2);
  assert.deepEqual(complaintsFrom('for 3 days'), []);
});

test('Complaints about a part of the body are kept from the dictation', () => {
  assert.deepEqual(said('Ravi 35 male shoulder and neck stiffness for 3 days BP 130 by 80'), [['Shoulder and neck stiffness', 3]]);
  assert.deepEqual(said('Ravi 35 male complains of neck stiffness and shoulder pain since 1 week'), [['Neck stiffness', 7], ['Shoulder pain', 7]]);
  assert.deepEqual(said('Ravi 35 male fever 2 days, neck pain 3 days, knee pain'), [['Fever', 2], ['Neck pain', 3], ['Knee pain', null]]);
  assert.deepEqual(said('Ravi 35 male c/o swelling of feet 5 days'), [['Swelling of feet', 5]]);
  assert.deepEqual(said('Ravi 35 male constipation for 4 days and palpitations'), [['Constipation', 4], ['Palpitations', 4]]);
  // the fixed names stay: back pain, chest pain, joint pain
  assert.deepEqual(said('Ravi 50 male back pain 2 weeks chest pain'), [['Back pain', 14], ['Chest pain', 14]]);
  // a complaint is not a name
  const r = parseTranscript('Neck pain for 3 days, Ravi 35 male');
  assert.notEqual(r.patient.name, 'Neck Pain');
  assert.equal(parseTranscript('Ravi 35 male neck pain 3 days').patient.name, 'Ravi');
  // "apply on knee" after a medicine is not a complaint
  assert.deepEqual(parseTranscript('Ravi 35 male fever 2 days Paracetamol 650 mg TDS for 3 days apply on knee').complaints.map((c) => c.symptom), ['Fever']);
});
