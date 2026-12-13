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

// ---------- Indian accents, as speech recognition writes them ----------
import { normalizeText as norm } from '../public/js/parser.js';

test('strengths said digit by digit: "six five zero" is 650, never 6+5+0 = 11', () => {
  const med = (t) => parseTranscript(t).medications[0];
  assert.equal(med('Paracetamol six five zero mg three times a day for three days').strength, 650);
  assert.equal(med('Azithromycin five zero zero mg once daily for 3 days').strength, 500);
  assert.equal(med('Paracetamol one zero zero zero mg SOS').strength, 1000);
  assert.equal(med('Amoxicillin five double zero mg TDS for 5 days').strength, 500);
  assert.equal(med('Vitamin D3 six zero zero zero zero IU once a week for 8 weeks').strength, 60000);
  const p = med('paracetamol six five zero three times a day for three days'); // "three" goes with "times"
  assert.deepEqual([p.strength, p.frequency, p.durationDays], [650, 'three times daily', 3]);
  const m = med('Metformin five zero zero one zero one continue'); // 500, then the pattern 1-0-1
  assert.deepEqual([m.strength, m.frequency], [500, 'twice daily']);
  assert.equal(norm('one zero one'), '1-0-1'); // dosing patterns unchanged
});

test('Indian-accent spellings: "tree times", "fife days", split drug names', () => {
  const med = (t) => parseTranscript(t).medications;
  assert.deepEqual(med('Paracetamol 650 mg tree times a day for tree days').map((x) => [x.frequency, x.durationDays]), [['three times daily', 3]]);
  assert.equal(med('Azithromycin 500 mg once daily for fife days')[0].durationDays, 5);
  for (const [said, drug] of [['Para cetamol 650 mg', 'Paracetamol'], ['Azithro mycin 500 mg', 'Azithromycin'], ['Met formin 500 mg', 'Metformin'], ['Panto prazole 40 mg', 'Pantoprazole']]) {
    const m = med(`${said} once daily for 5 days`);
    assert.deepEqual(m.map((x) => x.drug), [drug], said);
  }
  assert.deepEqual(med('ऐड पैन डी रोज़ एक बार पांच दिन').map((x) => x.drug), ['Pantoprazole + Domperidone']);
  assert.equal(med('cetirizine 10 mg rathri 5 rojulu')[0].frequency, 'at bedtime');
  assert.equal(med('dolo 650 when fever')[0].asNeeded, true);
  assert.equal(med('Crocin 650 bukhar ho to')[0].asNeeded, true);
});

test('intake: sex, age and phone as an Indian accent is written', () => {
  const pt = (t) => parseTranscript(t, { expectName: true }).patient;
  for (const [t, sex] of [['Ravi 35 years mail', 'Male'], ['Sunita 30 years femail', 'Female'], ['Sunita 30 years fe male', 'Female'],
    ['Ravi 35 years gents', 'Male'], ['Sunita 30 years ladies', 'Female'], ['सुनीता 30 साल लेडीज़', 'Female'], ['రవి 35 సంవత్సరాలు మెయిల్', 'Male'], ['లక్ష్మి 58 సంవత్సరాలు ఆడవారు', 'Female']]) {
    assert.equal(pt(t).sex, sex, t);
  }
  for (const t of ['mobile number is 98765, 43210', 'phone number 98765. 43210', 'mobile number 9.876543210', 'mobile number double nine eight seven six five four three two one']) {
    assert.match(pt(`Ravi 35 male ${t}`).phone, /^9\d{9}$/, t);
  }
  assert.equal(pt('Ravi 35 years after meal fever').sex, '', '"meal" is not "male"');
});

test('wake word and commands as an Indian accent is written', () => {
  for (const w of ['clin wox next patient', 'clean works next patient', 'clean walks next patient', 'klinwaks next patient', 'kilinvox next patient', 'clinvox next patients', 'clinvox naxt patient']) {
    assert.deepEqual(pw(w, { role: 'doctor' }), { intent: 'next' }, w);
  }
  const rec = { patient: {}, complaints: [], findings: [], diagnosis: '', medications: [{ drug: 'Amoxicillin', strength: 500, unit: 'mg', frequency: 'three times daily', durationDays: null }], advice: [], acknowledged: [] };
  for (const [c, type] of [['sef', 'confirm'], ['seve', 'confirm'], ['conform', 'confirm'], ['yas', 'acknowledge'], ['reed back', 'readback'], ['fife days', 'setDuration']]) {
    assert.equal(pc(c, rec).type, type, c);
  }
});

test('mobile number read digit by digit with no "phone" before it; Hindi "मैं/मेन" for male only right after the age', () => {
  const pt = (t) => parseTranscript(t, { expectName: true }).patient;
  for (const t of ['Ravi 35 male nine eight seven six five four three two one zero', 'Ravi 35 male 9 8 7 6 5 4 3 2 1 0',
    'रवि 35 साल पुरुष नौ आठ सात छह पांच चार तीन दो एक शून्य', 'రవి 35 మగ తొమ్మిది ఎనిమిది ఏడు ఆరు ఐదు నాలుగు మూడు రెండు ఒకటి సున్నా']) {
    assert.equal(pt(t).phone, '9876543210', t);
  }
  assert.equal(pt('Ravi 35 male one two three four five six seven eight nine zero').phone, '', 'not a mobile number (starts with 1)');
  assert.equal(pt('रवि 35 साल मैं').sex, 'Male');
  assert.equal(pt('रवि 35 साल मेन, बुखार दो दिन से').sex, 'Male');
  for (const t of ['रवि 35 साल मैं ठीक हूं', 'मैं रवि हूं 35 साल', 'रवि 35 साल में पहली बार']) assert.equal(pt(t).sex, '', t);
});

// ---------- "clear": take back what was heard wrong ----------
test('clear: the latest medicine, a named one, and fields to say again', () => {
  const r = parseTranscript('Ravi, 50, phone 9848012345, fever 3 days; Dolo 650 TDS for 3 days, Pan D 40 mg OD for 5 days. Advice rest. Follow up in 5 days.');
  for (const c of ['clear', 'clear it', 'clear medicine', 'clear the last medicine', 'clear last one', 'clear karo', 'last wali clear karo', 'క్లియర్ చేయండి']) {
    assert.deepEqual(parseCommand(c, r), { type: 'removeMed', index: 1, cleared: true }, c);
  }
  assert.deepEqual(parseCommand('clear Dolo', r), { type: 'removeMed', index: 0, cleared: true });
  assert.deepEqual(parseCommand('Dolo clear karo', r), { type: 'removeMed', index: 0, cleared: true });
  const fields = {
    'clear phone': 'phone', 'clear mobile number': 'phone', 'remove phone': 'phone', 'delete the mobile number': 'phone',
    'phone number clear karo': 'phone', 'mobile number teeseyandi': 'phone', 'फ़ोन नंबर क्लियर करो': 'phone', 'ఫోన్ నంబర్ క్లియర్ చేయండి': 'phone',
    'clear name': 'name', 'clear age': 'age', 'clear sex': 'sex', 'clear advice': 'advice', 'clear follow up': 'followUp',
    'clear complaints': 'complaints', 'clear diagnosis': 'diagnosis', 'clear notes': 'notes', 'clear allergies': 'allergies',
    'clear vitals': 'findings', 'clear all medicines': 'medications',
  };
  for (const [c, field] of Object.entries(fields)) assert.deepEqual(parseCommand(c, r), { type: 'clearField', field }, c);
  assert.deepEqual(parseCommand('clear BP', r), { type: 'removeFinding', label: 'BP' });
});

test('clear: never a medicine, an allergy or advice by accident; "clear all" asks', () => {
  const r = parseTranscript('Ravi, 50; Dolo 650 TDS for 3 days.');
  assert.equal(parseCommand('clear all', r).type, 'unknown');
  assert.ok(parseCommand('clear all', r).ask);
  assert.deepEqual(parseCommand('advice clear liquid diet', r), { type: 'advice', text: 'clear liquid diet' });
  for (const c of ['chest clear', 'lungs are clear', 'clear liquid diet']) {
    assert.ok(!['removeMed', 'clearField', 'addMeds'].includes(parseCommand(c, r).type), c);
  }
  // Nothing to take back on an intake: ask what to clear.
  const intake = parseTranscript('Ravi, 50, fever 3 days', { intake: true });
  assert.ok(parseCommand('clear', intake).ask);
});

test('"add phone number …", "add age 45": a patient detail, never a medicine called "Phone"', () => {
  const r = parseTranscript('Ravi, 50, male, phone 9848012345, fever 3 days. Dolo 650 TDS for 3 days.');
  for (const c of ['add phone number 9988776655', 'add mobile number 9988776655', 'add phone 9988776655', 'add age 45', 'add weight 60 kg', 'add BP 130 by 85', 'update pulse 90']) {
    assert.equal(parseCommand(c, r).type, 'unknown', c); // read like dictation, which fills the field
  }
  assert.deepEqual(parseCommand('add name Ravi Kumar', r), { type: 'setName', name: 'Ravi Kumar' });
  assert.equal(parseCommand('add Cetirizine 10 mg at night for 5 days', r).type, 'addMeds');
});
