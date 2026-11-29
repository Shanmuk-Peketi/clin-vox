// Acceptance tests for the on-device parser, safety checks and FHIR export.
// Run with: npm test   (uses Node's built-in test runner, no dependencies)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, parseCommand, normalizeText } from '../public/js/parser.js';
import { validateRecord, buildReadBack, buildRxText, sanitizeRecord } from '../public/js/clinical.js';
import { toFhirBundle } from '../public/js/fhir.js';

const who = (p) => ({ name: p.name, age: p.age, sex: p.sex });
const med = (r, drug) => r.medications.find((m) => m.drug === drug);

test('English sample: Rajesh', () => {
  const r = parseTranscript('Patient Rajesh, 42, fever and dry cough for three days; prescribe Azithromycin 500 mg once daily for five days, Paracetamol 650 mg SOS, review in four days.');
  assert.equal(r.patient.name, 'Rajesh');
  assert.equal(r.patient.age, 42);
  assert.deepEqual(r.complaints.map((c) => [c.symptom, c.durationDays]), [['Fever', 3], ['Dry cough', 3]]);
  const az = med(r, 'Azithromycin');
  assert.equal(az.strength, 500);
  assert.equal(az.unit, 'mg');
  assert.equal(az.frequency, 'once daily');
  assert.equal(az.durationDays, 5);
  const pcm = med(r, 'Paracetamol');
  assert.equal(pcm.strength, 650);
  assert.equal(pcm.asNeeded, true);
  assert.equal(r.followUpDays, 4);
  assert.equal(r.medications.length, 2);
  assert.equal(validateRecord(r).ok, true);
});

test('Hindi + English sample: Sunita', () => {
  const r = parseTranscript('Sunita, 35 saal, do din se pet dard aur ulti; Ondansetron 4 mg BD for two days, ORS after every episode, follow up in two days.');
  assert.equal(r.patient.name, 'Sunita');
  assert.equal(r.patient.age, 35);
  assert.deepEqual(r.complaints.map((c) => [c.symptom, c.durationDays]), [['Abdominal pain', 2], ['Vomiting', 2]]);
  const ond = med(r, 'Ondansetron');
  assert.equal(ond.strength, 4);
  assert.equal(ond.frequency, 'twice daily');
  assert.equal(ond.durationDays, 2);
  const ors = med(r, 'ORS');
  assert.equal(ors.asNeeded, true);
  assert.equal(ors.frequency, 'after every episode');
  assert.equal(r.followUpDays, 2);
  assert.equal(validateRecord(r).ok, true);
});

test('Telugu + English sample: Lakshmi', () => {
  const r = parseTranscript('Lakshmi garu, 58, sugar levels ekkuva ga unnayi, BP normal; Metformin 500 mg twice daily after food continue cheyyandi, review in two weeks.');
  assert.equal(r.patient.name, 'Lakshmi');
  assert.equal(r.patient.age, 58);
  assert.ok(r.findings.includes('Blood sugar high'));
  assert.ok(r.findings.includes('BP normal'));
  const met = med(r, 'Metformin');
  assert.equal(met.strength, 500);
  assert.equal(met.frequency, 'twice daily');
  assert.equal(met.instructions, 'after food');
  assert.equal(met.ongoing, true);
  assert.equal(r.followUpDays, 14);
  const v = validateRecord(r);
  assert.equal(v.ok, true);
  assert.ok(v.warnings.some((w) => /sounds like Metronidazole/.test(w.message)), 'sound-alike warning expected');
});

test('Edge case: missing duration and unit are flagged', () => {
  const r = parseTranscript('Amoxicillin 500 three times a day');
  const amox = med(r, 'Amoxicillin');
  assert.equal(amox.strength, 500);
  assert.equal(amox.frequency, 'three times daily');
  assert.equal(amox.durationDays, null);
  const v = validateRecord(r);
  assert.equal(v.ok, false);
  assert.ok(v.blocking.some((b) => b.field === 'med.0.duration'));
  assert.ok(v.warnings.some((w) => w.field === 'med.0.unit'), 'unit-not-spoken warning expected');
});

test('Edge case: self-correction keeps the corrected strength', () => {
  const r = parseTranscript('Paracetamol 500, no, 650');
  const pcm = med(r, 'Paracetamol');
  assert.equal(pcm.strength, 650);
  assert.equal(pcm.unit, 'mg');
  const r2 = parseTranscript('Patient Ravi, 30, headache since yesterday; Paracetamol 500, no, make it 650 mg SOS, review in three days.');
  assert.equal(med(r2, 'Paracetamol').strength, 650);
  assert.equal(r2.complaints[0].durationDays, 1);
  assert.equal(validateRecord(r2).ok, true);
});

test('Indian dosing shorthand and brand names', () => {
  const r = parseTranscript('Patient Meena, 50 female, joint pains for 2 weeks; tab Dolo 650 1-0-1 for 5 days, Pan 40 before food OD for 5 days');
  assert.equal(r.patient.sex, 'Female');
  const pcm = med(r, 'Paracetamol');
  assert.equal(pcm.strength, 650);
  assert.equal(pcm.frequency, 'twice daily');
  assert.equal(pcm.spoken.toLowerCase(), 'dolo');
  const pan = med(r, 'Pantoprazole');
  assert.equal(pan.strength, 40);
  assert.equal(pan.instructions, 'before food');
  assert.equal(r.complaints[0].durationDays, 14);
});

test('Number words are normalised', () => {
  assert.match(normalizeText('Paracetamol six fifty for five days'), /650/);
  assert.match(normalizeText('forty two years'), /42 years/);
  assert.match(normalizeText('rendu rojulu'), /2 rojulu/);
  assert.match(normalizeText('ek hafte baad'), /1 hafte baad/);
});

test('Unusual strength is warned (fifteen vs fifty)', () => {
  const r = parseTranscript('Patient Asha, 40; Ondansetron 40 mg twice daily for 2 days');
  const v = validateRecord(r);
  assert.ok(v.warnings.some((w) => /unusual/.test(w.message)));
});

test('Voice commands', () => {
  const r = parseTranscript('Patient Kiran, 27, sore throat for two days; Amoxicillin 500 three times a day, warm salt water gargles.');
  assert.deepEqual(r.advice, ['Warm salt water gargles']);
  let c = parseCommand('Amoxicillin for five days', r);
  assert.deepEqual(c, { type: 'setDuration', index: 0, days: 5 });
  c = parseCommand('duration 5 days', r);
  assert.equal(c.type, 'setDuration');
  c = parseCommand('change amoxicillin to 250 mg', r);
  assert.deepEqual(c, { type: 'setStrength', index: 0, value: 250, unit: 'mg' });
  assert.equal(parseCommand('Confirm', r).type, 'confirm');
  assert.equal(parseCommand('discard this', r).type, 'discard');
  c = parseCommand('add cetirizine 10 mg at night for 5 days', r);
  assert.equal(c.type, 'addMeds');
  assert.equal(c.meds[0].drug, 'Cetirizine');
  assert.equal(c.meds[0].frequency, 'at bedtime');
  assert.equal(parseCommand('review in one week', r).days, 7);
});

test('Read-back asks for what is missing', () => {
  const r = parseTranscript('Patient Kiran, 27, sore throat for two days; Amoxicillin 500 three times a day');
  const text = buildReadBack(r);
  assert.match(text, /Duration for Amoxicillin\?/);
  const ok = parseTranscript('Patient Rajesh, 42, fever for 3 days; Paracetamol 650 mg SOS');
  assert.match(buildReadBack(ok), /Say Save to send it to the nurse\.$/);
});

test('AI output is sanitised into the same shape', () => {
  const r = sanitizeRecord({ patient: { name: 'X', age: '42', sex: 'm' }, medications: [{ drug: 'Paracetamol', strength: '650', unit: '', frequency: 'as needed (SOS)', as_needed: true }], follow_up_days: '3' });
  assert.equal(r.patient.age, 42);
  assert.equal(r.patient.sex, 'Male');
  assert.equal(r.medications[0].strength, 650);
  assert.equal(r.medications[0].unit, 'mg');
  assert.equal(r.medications[0].unitAssumed, true);
  assert.equal(r.followUpDays, 3);
});

test('FHIR bundle and text prescription', () => {
  const r = parseTranscript('Patient Rajesh, 42, fever for 3 days; Azithromycin 500 mg once daily for 5 days, review in 4 days');
  r.confirmedAt = Date.parse('2026-11-29T10:00:00Z');
  const b = toFhirBundle(r, { doctorName: 'Dr. Demo' });
  assert.equal(b.resourceType, 'Bundle');
  const types = b.entry.map((e) => e.resource.resourceType);
  for (const t of ['Patient', 'Encounter', 'Condition', 'MedicationRequest', 'Appointment']) assert.ok(types.includes(t), `missing ${t}`);
  const mr = b.entry.find((e) => e.resource.resourceType === 'MedicationRequest').resource;
  assert.equal(mr.dosageInstruction[0].timing.repeat.frequency, 1);
  assert.equal(mr.dosageInstruction[0].timing.repeat.boundsDuration.value, 5);
  const txt = buildRxText(r, { clinicName: 'Demo Clinic' });
  assert.match(txt, /1\. Azithromycin 500 mg: once daily, 5 days/);
});

// ---------- Patient name in English, Hindi and Telugu ----------
// Chrome returns native script for hi-IN / te-IN, so both script and romanized forms are covered.
const NAME_CASES = [
  // English
  { lang: 'English', text: 'Patient Rajesh, 42, fever', name: 'Rajesh', age: 42 },
  { lang: 'English', text: 'Name is Anita Desai, 31 years, female, headache', name: 'Anita Desai', age: 31 },
  { lang: 'English', text: 'Mr. Suresh Babu, 50 years old, cough', name: 'Suresh Babu', age: 50 },
  // Hindi (Devanagari, as Chrome hi-IN returns it)
  { lang: 'Hindi', text: 'मरीज़ का नाम सुनीता है, 35 साल, दो दिन से पेट दर्द', name: 'Sunita', age: 35 },
  { lang: 'Hindi', text: 'राजेश जी, 42 साल, बुखार', name: 'Rajesh', age: 42 },
  { lang: 'Hindi', text: 'श्रीमती प्रिया शर्मा, 29 साल, महिला', name: 'Priya Sharma', age: 29 },
  // Hindi (romanized / Hinglish)
  { lang: 'Hindi', text: 'patient ka naam Sunita hai, 35 saal', name: 'Sunita', age: 35 },
  // Telugu (Telugu script, as Chrome te-IN returns it)
  { lang: 'Telugu', text: 'పేషెంట్ పేరు లక్ష్మి గారు, 58 సంవత్సరాలు, షుగర్ ఎక్కువగా ఉంది', name: 'Lakshmi', age: 58 },
  { lang: 'Telugu', text: 'రమేష్, 40, జ్వరం', name: 'Ramesh', age: 40 },
  { lang: 'Telugu', text: 'వెంకట్ గారు, 65 ఏళ్ళు, మగ', name: 'Venkat', age: 65 },
  // Telugu (romanized)
  { lang: 'Telugu', text: 'patient peru Lakshmi garu, 58', name: 'Lakshmi', age: 58 },
];

for (const c of NAME_CASES) {
  test(`Patient name (${c.lang}): ${c.text}`, () => {
    const r = parseTranscript(c.text);
    assert.equal(r.patient.name, c.name);
    assert.equal(r.patient.age, c.age);
  });
}

// ---------- Full consultations dictated in script, no punctuation (as Chrome hi-IN / te-IN returns them) ----------
const meds = (r) => r.medications.map((m) => `${m.drug} ${m.strength} ${m.unit} | ${m.frequency} | ${m.durationDays ?? (m.ongoing ? 'continue' : '')} | ${m.instructions}`);

test('Sex in English, Hindi and Telugu', () => {
  const cases = [
    ['Patient Kiran, 27, male, sore throat', 'Male'], ['Anita, 31, female, headache', 'Female'],
    ['राजेश 42 साल पुरुष बुखार', 'Male'], ['राजेश 42 साल मेल बुखार', 'Male'],
    ['सुनीता 35 साल महिला पेट दर्द', 'Female'], ['सुनीता 35 साल फीमेल पेट दर्द', 'Female'],
    ['రమేష్ 40 సంవత్సరాలు మగ జ్వరం', 'Male'], ['రమేష్ 40 సంవత్సరాలు మేల్ జ్వరం', 'Male'],
    ['లక్ష్మి గారు 58 సంవత్సరాలు ఆడ', 'Female'], ['లక్ష్మి గారు 58 సంవత్సరాలు ఫిమేల్', 'Female'],
  ];
  for (const [text, sex] of cases) assert.equal(parseTranscript(text).patient.sex, sex, text);
});

test('Full Hindi consultation in Devanagari', () => {
  const r = parseTranscript('मरीज का नाम प्रिया है उम्र पैंतीस साल महिला सिर दर्द दो दिन से डायग्नोसिस वायरल फीवर पैरासिटामोल छह सौ पचास एमजी दिन में तीन बार पांच दिन खाने के बाद तीन दिन बाद दिखाएं');
  assert.deepEqual(who(r.patient), { name: 'Priya', age: 35, sex: 'Female' });
  assert.deepEqual(r.complaints.map((c) => [c.symptom, c.durationDays]), [['Headache', 2]]);
  assert.equal(r.diagnosis, 'Viral fever');
  assert.deepEqual(meds(r), ['Paracetamol 650 mg | three times daily | 5 | after food']);
  assert.equal(r.followUpDays, 3);
});

test('Full Hindi consultation: findings, continue, follow-up in a month', () => {
  const r = parseTranscript('मोहन जी साठ साल पुरुष बीपी हाई है एम्लोडिपिन 5 mg रोज एक बार सुबह जारी रखें एक महीने बाद आइए');
  assert.deepEqual(who(r.patient), { name: 'Mohan', age: 60, sex: 'Male' });
  assert.deepEqual(r.findings, ['BP high']);
  assert.deepEqual(meds(r), ['Amlodipine 5 mg | once daily | continue | in the morning']);
  assert.equal(r.followUpDays, 30);
});

test('Full Telugu consultation in Telugu script', () => {
  const r = parseTranscript('రమేష్ గారు యాభై ఎనిమిది సంవత్సరాలు మగ దగ్గు జలుబు నాలుగు రోజుల నుండి అజిత్రోమైసిన్ 500 ఎంజి రోజుకు ఒకసారి మూడు రోజులు భోజనం ముందు రెండు వారాల తర్వాత రండి');
  assert.deepEqual(who(r.patient), { name: 'Ramesh', age: 58, sex: 'Male' });
  assert.deepEqual(r.complaints.map((c) => [c.symptom, c.durationDays]), [['Cough', 4], ['Cold / runny nose', 4]]);
  assert.deepEqual(meds(r), ['Azithromycin 500 mg | once daily | 3 | before food']);
  assert.equal(r.followUpDays, 14);
});

test('Full Telugu consultation: findings, diagnosis, continue', () => {
  const r = parseTranscript('పేషెంట్ పేరు సునీత ముప్పై ఐదు ఏళ్ళు ఆడ షుగర్ ఎక్కువగా ఉంది బీపీ నార్మల్ డయాగ్నోసిస్ డయాబెటిస్ మెట్ఫార్మిన్ 500 mg రోజుకు రెండు సార్లు కంటిన్యూ');
  assert.deepEqual(who(r.patient), { name: 'Sunita', age: 35, sex: 'Female' });
  assert.deepEqual([...r.findings].sort(), ['BP normal', 'Blood sugar high']);
  assert.equal(r.diagnosis, 'Diabetes');
  assert.deepEqual(meds(r), ['Metformin 500 mg | twice daily | continue | ']);
});

test('Full English consultation without punctuation', () => {
  const r = parseTranscript('patient Kiran 27 male sore throat for 2 days diagnosis pharyngitis amoxicillin 500 mg three times a day for 5 days review in 1 week');
  assert.deepEqual(who(r.patient), { name: 'Kiran', age: 27, sex: 'Male' });
  assert.deepEqual(r.complaints.map((c) => [c.symptom, c.durationDays]), [['Sore throat', 2]]);
  assert.equal(r.diagnosis, 'Pharyngitis');
  assert.deepEqual(meds(r), ['Amoxicillin 500 mg | three times daily | 5 | ']);
  assert.equal(r.followUpDays, 7);
});

test('Number words in script: "छह सौ पचास" = 650, "యాభై ఎనిమిది" = 58, "दो तीन" stays 2 3', async () => {
  const { romanizeIndic } = await import('../public/js/translit.js');
  assert.equal(romanizeIndic('छह सौ पचास'), '650');
  assert.equal(romanizeIndic('యాభై ఎనిమిది'), '58');
  assert.equal(romanizeIndic('दो तीन दिन'), 'do 3 din');
});

// ---------- "Add more": merging extra dictation into an existing record ----------
test('Add more: new medicine appended, existing kept, changes applied', async () => {
  const { mergeRecords } = await import('../public/js/parser.js');
  const base = parseTranscript('Patient Ravi Kumar, 35, male, fever for 2 days; Paracetamol 650 mg three times a day for 3 days, review in 3 days.');
  const extra = parseTranscript('cough for 2 days; Cetirizine 10 mg at night for 5 days; Paracetamol for 5 days; drink plenty of fluids; review in 1 week');
  const r = mergeRecords(base, extra);
  assert.equal(r.patient.name, 'Ravi Kumar');
  assert.deepEqual(r.complaints.map((c) => c.symptom), ['Fever', 'Cough']);
  assert.deepEqual(r.medications.map((m) => `${m.drug} ${m.strength} ${m.durationDays}`), ['Paracetamol 650 5', 'Cetirizine 10 5']);
  assert.ok(r.advice.some((a) => /fluids/i.test(a)));
  assert.equal(r.followUpDays, 7);
  assert.equal(base.medications.length, 1, 'base record is not modified');
});

test('Add more in Hindi and Telugu script', async () => {
  const { mergeRecords } = await import('../public/js/parser.js');
  const base = parseTranscript('राजेश 42 साल पुरुष बुखार 3 दिन से पैरासिटामोल 650 एमजी दिन में तीन बार पांच दिन');
  const hi = mergeRecords(base, parseTranscript('सेटिरिज़िन 10 mg रात को पांच दिन'));
  assert.deepEqual(hi.medications.map((m) => m.drug), ['Paracetamol', 'Cetirizine']);
  const te = mergeRecords(base, parseTranscript('అజిత్రోమైసిన్ 500 ఎంజి రోజుకు ఒకసారి మూడు రోజులు'));
  assert.deepEqual(te.medications.map((m) => m.drug), ['Paracetamol', 'Azithromycin']);
  assert.deepEqual(who(te.patient), { name: 'Rajesh', age: 42, sex: 'Male' });
});

// ---------- Voice commands in English, Hindi and Telugu ----------
test('Voice commands: confirm, negated confirm, discard, edits in three languages', () => {
  const rec = parseTranscript('Patient Ravi, 30; Paracetamol 650 mg three times a day; Amoxicillin 500 mg twice daily');
  const type = (t) => parseCommand(t, rec).type;
  for (const t of ['confirm', 'save it', 'कन्फर्म', 'కన్ఫర్మ్']) assert.equal(type(t), 'confirm', t);
  for (const t of ["don't confirm", 'do not save', 'confirm mat karo', 'कन्फर्म मत करो', 'కన్ఫర్మ్ వద్దు']) assert.equal(type(t), 'notConfirm', t);
  for (const t of ['discard', 'डिस्कार्ड', 'వద్దు']) assert.equal(type(t), 'discard', t);
  for (const t of ['read back', 'रीड बैक']) assert.equal(type(t), 'readback', t);
  for (const t of ['Amoxicillin for 5 days', 'अमोक्सिसिलिन पांच दिन', 'అమోక్సిసిలిన్ ఐదు రోజులు']) {
    assert.deepEqual(parseCommand(t, rec), { type: 'setDuration', index: 1, days: 5 }, t);
  }
  for (const t of ['remove Amoxicillin', 'अमोक्सिसिलिन हटाओ', 'అమోక్సిసిలిన్ తీసేయండి']) {
    assert.deepEqual(parseCommand(t, rec), { type: 'removeMed', index: 1 }, t);
  }
  for (const t of ['add Cetirizine 10 mg at night for 5 days', 'सेटिरिज़िन 10 mg रात को पांच दिन ऐड करो', 'సెటిరిజిన్ 10 mg యాడ్ చేయండి']) {
    const c = parseCommand(t, rec);
    assert.equal(c.type, 'addMeds', t);
    assert.equal(c.meds[0].drug, 'Cetirizine', t);
  }
});

test('FHIR: other sex, local onset date, UCUM dose units', () => {
  const r = parseTranscript('Patient Asha, 30, fever for 2 days; Paracetamol 650 mg three times a day for 3 days');
  r.patient.sex = 'Other';
  r.confirmedAt = new Date(2026, 10, 29, 1, 30).getTime(); // 01:30 local time
  const b = toFhirBundle(r, {});
  const res = (t) => b.entry.map((e) => e.resource).filter((x) => x.resourceType === t);
  assert.equal(res('Patient')[0].gender, 'other');
  assert.equal(res('Condition')[0].onsetDateTime, '2026-11-27');
  assert.deepEqual(res('MedicationRequest')[0].dosageInstruction[0].doseAndRate[0].doseQuantity, { value: 650, unit: 'mg', system: 'http://unitsofmeasure.org', code: 'mg' });
});

// ---------- Patient history and suggestions (nurse / doctor workflow) ----------
test('Intake parsing: phone, vitals in English, Hindi and Telugu; phone digits never become a dose', () => {
  const en = parseTranscript('Patient Ravi Kumar, 35, male, mobile 98765 43210, fever for 2 days, BP 130/80, temperature 101, pulse 92, weight 68 kg');
  assert.equal(en.patient.phone, '9876543210');
  assert.deepEqual(en.findings, ['BP 130/80 mmHg', 'Temperature 101°F', 'Pulse 92/min', 'Weight 68 kg']);
  assert.equal(en.medications.length, 0);
  const hi = parseTranscript('मरीज का नाम सुनीता है 35 साल महिला मोबाइल 9876543210 पेट दर्द दो दिन से बीपी 110/70 टेम्परेचर 99 वजन 58 किलो');
  assert.equal(hi.patient.phone, '9876543210');
  assert.deepEqual(hi.findings, ['BP 110/70 mmHg', 'Temperature 99°F', 'Weight 58 kg']);
  const te = parseTranscript('లక్ష్మి గారు 58 సంవత్సరాలు ఆడ ఫోన్ 9123456789 తల నొప్పి మూడు రోజుల నుండి బీపీ 140/90 షుగర్ 210 బరువు 70 కిలోలు');
  assert.equal(te.patient.phone, '9123456789');
  assert.deepEqual(te.findings, ['BP 140/90 mmHg', 'Blood sugar 210 mg/dL', 'Weight 70 kg']);
});

test('Patient history: prescriptions first, intakes if none, suggestions skip medicines already added', async () => {
  const { patientHistory, samePatient } = await import('../public/js/clinical.js');
  const ravi = { name: 'Ravi Kumar', age: 35, phone: '9876543210' };
  assert.ok(samePatient({ name: 'ravi kumar', age: 36 }, { patient: { name: 'Ravi Kumar', age: 35 } }), 'same name, age within 2 years');
  assert.ok(!samePatient({ name: 'Ravi Kumar', age: 60 }, { patient: { name: 'Ravi Kumar', age: 35 } }), 'different age: different person');
  assert.ok(samePatient({ name: 'R. Kumar', phone: '+91 98765 43210' }, { patient: ravi }), 'same mobile number');
  const visits = [
    { id: 'old', confirmedAt: 1, patient: ravi, medications: [{ drug: 'Amlodipine', strength: 5, unit: 'mg' }] },
    { id: 'new', confirmedAt: 2, patient: ravi, medications: [{ drug: 'Metformin', strength: 500, unit: 'mg', frequency: 'twice daily', ongoing: true }, { drug: 'Paracetamol', strength: 650, unit: 'mg' }] },
  ];
  const h = patientHistory(ravi, visits, [], { current: { medications: [{ drug: 'Paracetamol' }] } });
  assert.deepEqual(h.prescriptions.map((v) => v.id), ['new', 'old']);
  assert.deepEqual(h.suggestions.map((m) => m.drug), ['Metformin']);
  const appts = [{ id: 'a1', createdAt: 5, patient: { name: 'Sita', age: 40 }, findings: ['BP 120/80 mmHg'] }];
  const sita = patientHistory({ name: 'Sita', age: 41 }, visits, appts);
  assert.equal(sita.prescriptions.length, 0);
  assert.deepEqual(sita.intakes.map((a) => a.id), ['a1']);
  assert.equal(patientHistory({ name: 'Nobody' }, visits, appts).isNew, true);
});

test('Voice commands: save and print, send, note, same as last time', () => {
  const rec = parseTranscript('Patient Ravi, 30; Paracetamol 650 mg three times a day for 3 days');
  for (const t of ['save and print', 'print', 'प्रिंट', 'ప్రింట్ చేయండి']) assert.deepEqual(parseCommand(t, rec), { type: 'confirm', print: true }, t);
  for (const t of ['send', 'send to doctor', 'भेजो']) assert.deepEqual(parseCommand(t, rec), { type: 'confirm' }, t);
  assert.equal(parseCommand("don't print", rec).type, 'notConfirm');
  assert.deepEqual(parseCommand('note patient is a smoker', rec), { type: 'note', text: 'patient is a smoker' });
  for (const t of ['same as last time', 'repeat last prescription', 'पिछली दवाई', 'అదే మందులు']) assert.equal(parseCommand(t, rec).type, 'repeatLast', t);
});

test('Voice commands on the review screen: misspellings, other verbs, unlisted medicines, re-stating a medicine', () => {
  const rec = parseTranscript('Patient Ravi, 30, fever; Paracetamol 650 mg three times a day for 3 days; Amoxicillin 500 mg twice daily for 5 days');
  const add = (t) => { const c = parseCommand(t, rec); assert.equal(c.type, 'addMeds', t); return c.meds[0]; };
  assert.equal(add('add citrizine at night for 5 days').drug, 'Cetirizine');
  assert.equal(add('add cetrizine 10 mg').drug, 'Cetirizine');
  assert.equal(add('add paracitamol 500 SOS').drug, 'Paracetamol');
  assert.equal(add('give cetirizine 10 mg at night for 5 days').frequency, 'at bedtime');
  assert.equal(add('start pantoprazole 40 mg once daily for 7 days').durationDays, 7);
  const vit = add('add vitamin C 500 mg once daily for 10 days');
  assert.deepEqual([vit.drug, vit.strength, vit.unit, vit.frequency, vit.durationDays], ['Vitamin C', 500, 'mg', 'once daily', 10]);
  assert.equal(add('add B complex once daily for 15 days').drug, 'B Complex');
  assert.deepEqual(parseCommand('amoxicilin for 7 days', rec), { type: 'setDuration', index: 1, days: 7 });
  assert.deepEqual(parseCommand('make paracetamol 500 mg', rec), { type: 'setStrength', index: 0, value: 500, unit: 'mg' });
  const up = parseCommand('paracetamol 500 mg twice daily for 5 days', rec);
  assert.equal(up.type, 'updateMed');
  assert.deepEqual([up.index, up.med.strength, up.med.frequency, up.med.durationDays], [0, 500, 'twice daily', 5]);
  assert.deepEqual(parseCommand('stop amoxicillin', rec), { type: 'removeMed', index: 1 });
  // fuzzy matching never turns ordinary words into drugs
  assert.equal(parseTranscript('Patient Ravi, 30, fever and cough for two days, review after three days').medications.length, 0);
});

test('Anything said on the review screen merges in: vitals replace old readings, no false names', async () => {
  const { mergeRecords } = await import('../public/js/parser.js');
  const rec = parseTranscript('Patient Kiran, 27, fever; BP 130/80, temperature 100');
  assert.deepEqual(parseCommand('name is Kiran Kumar', rec), { type: 'setName', name: 'Kiran Kumar' });
  const said = (t) => parseTranscript(t, { expectName: false });
  assert.deepEqual(said('temperature 101').findings, ['Temperature 101°F']);
  assert.equal(said('temperature 101').patient.age, null, '"temperature 101" is not a patient aged 101');
  assert.deepEqual(said('weight 70 kg').findings, ['Weight 70 kg']);
  assert.deepEqual(said('टेम्परेचर 101').findings, ['Temperature 101°F']);
  assert.deepEqual(said('advice drink plenty of water').advice, ['Drink plenty of water']);
  const merged = mergeRecords(rec, said('BP 120 by 80'));
  assert.deepEqual(merged.findings, ['BP 120/80 mmHg', 'Temperature 100°F']);
});

// ---------- Nurse and doctor role-play cases, as Chrome writes them ----------
test('Nurse intakes: BP "by" in Hindi/Telugu script, Telugu names, mixed languages', () => {
  const hi = parseTranscript('मरीज का नाम सुनीता देवी है उम्र 35 साल महिला मोबाइल नंबर 9988776655 पेट दर्द और उल्टी दो दिन से बीपी 110 बाय 70 टेम्परेचर 99 वजन 58 किलो');
  assert.deepEqual([hi.patient.name, hi.patient.age, hi.patient.phone], ['Sunita Devi', 35, '9988776655']);
  assert.deepEqual(hi.findings, ['BP 110/70 mmHg', 'Temperature 99°F', 'Weight 58 kg']);
  const te = parseTranscript('పేషెంట్ పేరు రవి వయసు 45 సంవత్సరాలు మగ జ్వరం దగ్గు మూడు రోజుల నుండి బీపీ 130 బై 80 టెంపరేచర్ 101');
  assert.deepEqual(te.findings, ['BP 130/80 mmHg', 'Temperature 101°F']);
  const sri = parseTranscript('శ్రీనివాస్ 35 ఏళ్ళు మగ కడుపు నొప్పి రెండు రోజుల నుండి వాంతులు బీపీ 120/80');
  assert.equal(sri.patient.name, 'Srinivas');
  assert.deepEqual(sri.complaints.map((c) => c.symptom), ['Abdominal pain', 'Vomiting']);
  assert.deepEqual(parseTranscript('Mohan 58 male chest heaviness for one week').complaints.map((c) => c.symptom), ['Chest pain']);
});

test('Doctor prescriptions for different cases in three languages', () => {
  const line = (m) => [m.drug, m.strength, m.unit, m.frequency, m.durationDays ?? (m.ongoing ? 'cont' : ''), m.instructions].filter((x) => x !== '' && x != null).join(' ');
  const rx = (t) => parseTranscript(t, { expectName: false });
  const uti = rx('diagnosis urinary tract infection. Ciprofloxacin 500 mg twice daily for 5 days, Paracetamol 650 SOS, drink 3 litres water daily');
  assert.deepEqual(uti.medications.map(line), ['Ciprofloxacin 500 mg twice daily 5', 'Paracetamol 650 mg as needed (SOS)']);
  const asthma = rx('Montelukast 10 mg at bedtime for 14 days, Salbutamol inhaler 2 puffs SOS');
  assert.deepEqual(asthma.medications.map(line), ['Montelukast 10 mg at bedtime 14', 'Salbutamol 2 puffs as needed (SOS)']);
  const htn = rx('Telmisartan 40 mg once daily in the morning continue');
  assert.deepEqual(htn.medications.map(line), ['Telmisartan 40 mg once daily cont in the morning']);
  const hinglish = rx('Paracetamol 650 din mein teen baar 3 din tak, Cetirizine 10 raat ko 5 din');
  assert.deepEqual(hinglish.medications.map(line), ['Paracetamol 650 mg three times daily 3', 'Cetirizine 10 mg at bedtime 5']);
  const ors = rx('ORS after every loose motion');
  assert.deepEqual(ors.medications.map(line), ['ORS after every episode']);
  for (const [t, dx] of [['डायग्नोसिस गैस्ट्राइटिस', 'Gastritis'], ['డయాగ్నోసిస్ హైపర్టెన్షన్', 'Hypertension'], ['डायग्नोसिस टाइफाइड', 'Typhoid'], ['డయాగ్నోసిస్ యూరినరీ ట్రాక్ట్ ఇన్ఫెక్షన్', 'Urinary tract infection'], ['डायग्नोसिस डेंगू', 'Dengue']]) {
    assert.equal(rx(t).diagnosis, dx, t);
  }
  const te = rx('పారాసెటమాల్ 650 ఎంజి రోజుకి మూడు సార్లు మూడు రోజులు సెటిరిజిన్ 10 ఎంజి రాత్రి ఐదు రోజులు మూడు రోజుల తర్వాత రండి');
  assert.deepEqual(te.medications.map(line), ['Paracetamol 650 mg three times daily 3', 'Cetirizine 10 mg at bedtime 5']);
  assert.equal(te.followUpDays, 3);
});

test('Send / save words in Hindi and Telugu', () => {
  const rec = parseTranscript('Patient Ravi, 30; Paracetamol 650 mg three times a day for 3 days');
  for (const t of ['भेज दो', 'పంపండి', 'सेव करो', 'సేవ్ చేయండి', 'कन्फर्म करो']) assert.equal(parseCommand(t, rec).type, 'confirm', t);
  for (const t of ['फिर से पढ़ो', 'మళ్ళీ చదవండి']) assert.equal(parseCommand(t, rec).type, 'readback', t);
});
