// Varied ways of saying the patient's details, as Chrome writes them (no punctuation, script or roman):
// ages (years, months, "and a half"), phone numbers, durations vs ages, and review-screen commands
// that must never turn patient details into medicines.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, parseCommand } from '../public/js/parser.js';
import { validateRecord, emptyRecord, formatAge } from '../public/js/clinical.js';

const P = (s) => parseTranscript(s);

test('Age said many ways in English, Hindi and Telugu', () => {
  for (const [s, age] of [
    ['patient Ravi aged 45 male', 45], ['patient name Ravi age is 45 male', 45], ['Ravi is a 45 year old male', 45],
    ['patient Ravi forty five years male', 45], ['patient ka naam Ravi hai 45 saal purush', 45],
    ['मरीज का नाम रवि है उम्र पैंतालीस साल पुरुष', 45], ['नाम सीता उम्र अड़सठ साल महिला', 68],
    ['patient peru Ravi vayasu 45 samvatsaralu magavaru', 45], ['పేషెంట్ పేరు రవి వయసు నలభై ఐదు సంవత్సరాలు', 45],
    ['patient Ravi Kumar age 45 saal male', 45], ['peru Ravi age 45 years male', 45],
  ]) assert.equal(P(s).patient.age, age, s);
});

test('Babies: an age in months is stored in years and shown in months', () => {
  for (const [s, age] of [
    ['baby Ravi 6 months male', 0.5], ['naam Ravi 6 mahine ka bachcha', 0.5], ['नाम रवि 6 महीने का बच्चा', 0.5],
    ['పేరు రవి 9 నెలల పాప', 0.75], ['patient Ravi age 18 months male', 1.5],
    ['baby Ravi 2 and a half years male', 2.5], ['naam Ravi dedh saal ka bachcha', 1.5], ['Patient Ravi 1.5 years male', 1.5],
  ]) assert.equal(P(s).patient.age, age, s);
  assert.deepEqual([0.5, 0.75, 1.5, 1, 45, null].map(formatAge), ['6 months', '9 months', '18 months', '1 yr', '45 yrs', '']);
});

test('A duration is never taken as the age', () => {
  let r = P('Ravi 10 din se bukhar');
  assert.equal(r.patient.age, null); assert.equal(r.complaints[0].durationDays, 10);
  r = P('Sunita 3 hafte se khansi');
  assert.equal(r.patient.age, null); assert.equal(r.complaints[0].durationDays, 21);
  assert.equal(P('Patient Ravi 6 months male fever 2 days').patient.age, 0.5);
  r = P('Ravi 3 months cough');
  assert.equal(r.patient.age, null); assert.equal(r.complaints[0].durationDays, 90);
  r = P('Patient Ravi, joint pain since 2 years, age 60');
  assert.equal(r.patient.age, 60); assert.equal(r.complaints[0].durationDays, 730);
  r = P('naam Ravi 50 saal joint pain 2 saal se');
  assert.equal(r.patient.age, 50); assert.equal(r.complaints[0].durationDays, 730);
  r = P('patient Ravi 40 male cough for 2 months');
  assert.equal(r.patient.age, 40); assert.equal(r.complaints[0].durationDays, 60);
});

test('Sex words in Telugu roman; Telugu "rojuluga" and "saarlu"', () => {
  assert.equal(P('peru Sita 40 yellu aada').patient.sex, 'Female');
  assert.equal(P('పేరు రవి 40 సంవత్సరాలు జ్వరం మూడు రోజులుగా').complaints[0].durationDays, 3);
  const m = P('peru Ravi 40 yellu paracetamol 650 mg roju ki rendu saarlu aidu rojulu').medications[0];
  assert.equal(m.frequency, 'twice daily'); assert.equal(m.durationDays, 5);
});

test('Mobile numbers said digit by digit, in groups, or in Hindi', () => {
  for (const s of [
    'Patient Ravi 40 male mobile nine eight seven six five four three two one zero',
    'Patient Ravi 40 male mobile number 98 76 54 32 10', 'Patient Ravi 40 male mobile 9 8 7 6 5 4 3 2 1 0',
    'नाम रवि 40 साल मोबाइल नंबर नौ आठ सात छह पांच चार तीन दो एक शून्य', 'Patient Ravi 40 male mobile +91 98765 43210',
  ]) { const p = P(s).patient; assert.equal(p.phone, '9876543210', s); assert.equal(p.age, 40, s); }
});

test('"every 8 hours", "every 12 hours" are frequencies', () => {
  assert.equal(P('Patient Ravi 40 male paracetamol 500 mg every 8 hours 3 days').medications[0].frequency, 'three times daily');
  assert.equal(P('Patient Ravi 40 male amoxicillin 500 mg every 12 hours 5 days').medications[0].frequency, 'twice daily');
});

test('Review screen: patient details are never added as a medicine', () => {
  const rec = { ...emptyRecord(), medications: [{ drug: 'Amoxicillin', strength: 500, unit: 'mg', frequency: 'three times daily', durationDays: 5 }] };
  for (const s of ['age 50', 'age is 45', 'umar 45 saal', 'patient is 45 years old', 'height 160 cm', 'mobile 9876543210', '45 years male']) {
    const c = parseCommand(s, rec);
    assert.ok(c.type !== 'addMeds' && c.type !== 'setAttrs' && !c.ask, `${s} → ${JSON.stringify(c)}`);
  }
  assert.deepEqual(parseCommand('stop amoxicillin after 3 days', rec), { type: 'setDuration', index: 0, days: 3 });
  assert.equal(parseCommand('stop amoxicillin', rec).type, 'removeMed');
});

test('An allergy the nurse heard reaches the doctor\'s Save gate', () => {
  const draft = {
    ...emptyRecord(), patient: { name: 'Asha', age: 30, sex: 'Female' },
    transcript: 'Nurse intake: Patient Asha, 30, female, allergic to penicillin, fever 2 days',
    medications: [{ drug: 'Amoxicillin', strength: 500, unit: 'mg', frequency: 'three times daily', durationDays: 5 }],
  };
  const v = validateRecord(draft);
  assert.equal(v.ok, false);
  assert.match(JSON.stringify(v), /allergic to penicillin/i);
});

test('Age in months said with "hai" or between commas', () => {
  for (const s of ['patient ka naam Ravi hai 6 mahine', 'patient Ravi, 6 months, male']) assert.equal(P(s).patient.age, 0.5, s);
});

// ---------- tester findings: wake word, wrong desk, "add medicine" ----------
import { parseWake as pw, wakeHint, parseCommand as pc } from '../public/js/parser.js';

test('wake word: the ways Chrome mishears "ClinVox" still wake it', () => {
  for (const w of ['hey Clinton box next patient', 'Hey kleenex, next patient.', 'hey clint fox next patient', 'hey clean fox next patient',
    'hey clean books next patient', 'hey Glenn vox next patient', 'hey clinvox next patient', 'clean box next patient']) {
    assert.deepEqual(pw(w, { role: 'doctor' }), { intent: 'next' }, w);
  }
  assert.deepEqual(pw('hey kleenex', { role: 'nurse' }), { intent: 'wake' });
  assert.deepEqual(pw('Clinton box new patient', { role: 'nurse' }), { intent: 'intake' });
  // still only at the start, and still only commands
  assert.equal(pw('clean the box next patient', { role: 'doctor' }), null);
  assert.equal(pw('kleenex box please', { role: 'doctor' }), null);
});

test('wake word + a command of the other desk gets a spoken hint; room talk gets none', () => {
  assert.match(wakeHint('ClinVox, next patient', { role: 'nurse' }), /new patient/);
  assert.match(wakeHint('next patient', { role: 'nurse', awake: true }), /new patient/);
  assert.match(wakeHint('ClinVox print', { role: 'doctor' }), /next patient/);
  for (const t of ['ClinVox next patient is waiting outside', 'ClinVox what is the time', 'next patient', 'ClinVox']) {
    assert.equal(wakeHint(t, { role: 'nurse' }), null, t);
  }
  assert.equal(wakeHint('ClinVox next patient', {}), null); // no role yet
});

test('"add medicine" without a name asks which one, and never adds a drug called "Add"', () => {
  const rec = { patient: { name: 'Anil' }, complaints: [], findings: [], diagnosis: '', medications: [{ drug: 'Paracetamol', strength: 650, unit: 'mg', frequency: 'three times daily', durationDays: 3 }], advice: [], acknowledged: [] };
  for (const c of ['add', 'add medicine', 'add a medicine', 'add one more medicine', 'add tablet', 'one more medicine', 'dawai add karo', 'add another']) {
    const r = pc(c, rec);
    assert.equal(r.type, 'unknown', c);
    assert.match(r.ask, /Which medicine/, c);
  }
  const more = pc('add one more cetirizine 10 mg at night for 5 days', rec);
  assert.deepEqual(more.meds.map((m) => [m.drug, m.strength, m.frequency, m.durationDays]), [['Cetirizine', 10, 'at bedtime', 5]]);
  // after "Which medicine?", the name alone is added
  const named = pc('cetirizine 10 mg once daily for 5 days', rec);
  assert.equal(named.type, 'addMeds');
  assert.equal(named.meds[0].drug, 'Cetirizine');
});

test('"Pan D 1 daily": the 1 is how many, not 1 mg; a real strength stays', () => {
  const rec = { patient: {}, complaints: [], findings: [], diagnosis: '', medications: [], advice: [], acknowledged: [] };
  const pand = pc('add Pan D 1 daily for 5 days', rec).meds[0];
  assert.equal(pand.drug, 'Pantoprazole + Domperidone');
  assert.equal(pand.strength, null);
  assert.equal(pand.frequency, 'once daily');
  const glim = pc('add glimepiride 1 daily continue', rec).meds[0];
  assert.equal(glim.strength, 1); // 1 mg is a real Glimepiride strength
});

test('Telugu / Hindi "add cheyyandi / add karo" in the middle adds only the medicine', () => {
  const rec = { patient: {}, complaints: [], findings: [], diagnosis: '', medications: [], advice: [], acknowledged: [] };
  const r = pc('cetirizine add cheyyandi 10 mg at night 5 days', rec);
  assert.deepEqual(r.meds.map((m) => [m.drug, m.strength, m.frequency, m.durationDays]), [['Cetirizine', 10, 'at bedtime', 5]]);
  const h = pc('cetirizine add karo 10 mg raat ko 5 din', rec);
  assert.deepEqual(h.meds.map((m) => m.drug), ['Cetirizine']);
});

test('nurse "send to doctor" in Telugu and Hindi, as Chrome writes it, sends; negatives do not', () => {
  const rec = { kind: 'intake', patient: { name: 'Anil', age: 40 }, complaints: [{ symptom: 'Fever', durationDays: 2 }], findings: [], diagnosis: '', medications: [], advice: [], acknowledged: [] };
  for (const c of ['doctor daggaraku pampandi', 'doctor garu daggaraku pampandi', 'doctor daggarki pampandi', 'avunu pampandi', 'send to doctor garu',
    'డాక్టర్ దగ్గరకు పంపండి', 'డాక్టర్ గారి దగ్గరకు పంపండి', 'డాక్టర్ కి పంపండి', 'పంపండి',
    'डॉक्टर के पास भेज दो', 'डॉक्टर को भेजो', 'भेज दो', 'doctor ke paas bhejo', 'nurse daggaraku pampandi']) {
    assert.equal(parseCommand(c, rec).type, 'confirm', c);
  }
  for (const c of ['doctor daggaraku pampakandi', 'doctor ko mat bhejo', 'send him to the doctor for x-ray', 'doctor daggaraku vellandi']) {
    assert.notEqual(parseCommand(c, rec).type, 'confirm', c);
  }
});
