// Dictation safety: spoken self-corrections, dose caps, stopped medicines, tablet counts and the
// number forms speech recognition produces. English, Hinglish, Tenglish and native script.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, normalizeText, mergeRecords } from '../public/js/parser.js';
import { validateRecord } from '../public/js/clinical.js';

const said = (t) => parseTranscript(t, { expectName: false });
const one = (t) => {
  const r = said(t);
  assert.equal(r.medications.length, 1, `one medicine expected in: ${t}`);
  return r.medications[0];
};
const slots = (m) => [m.frequency, m.durationDays];
const blockedOn = (r, field) => validateRecord(r).blocking.some((b) => b.field === field);

// ---------- 1. self-corrections ----------
test('Self-correction: the corrected duration or frequency wins (English, Hinglish, Tenglish)', () => {
  const cases = [
    ['Azithral 500 once a day for three days, no, make it five days', 'once daily', 5],
    ['Amoxicillin 500 mg three times daily for 5 days, no, twice daily', 'twice daily', 5],
    ['Paracetamol 650 mg twice daily for 3 days, no, 5 days', 'twice daily', 5],
    ['Paracetamol 650 mg TDS, no, BD for 5 days', 'twice daily', 5],
    ['Ibuprofen 400 mg BD for 5 days, no, 3 days, after food', 'twice daily', 3],
    ['Cefixime 200 mg twice daily for 5 days, actually 7 days', 'twice daily', 7],
    ['Cetirizine 10 mg at night for 5 days, sorry, 7 days', 'at bedtime', 7],
    ['Paracetamol 650 mg teen din nahi, paanch din, din mein do baar', 'twice daily', 5],
    ['Paracetamol 650 mg teen baar nahi, do baar, paanch din', 'twice daily', 5],
    ['Paracetamol 650 mg moodu rojulu kaadu, aidu rojulu, rendu sarlu', 'twice daily', 5],
    ['Paracetamol 650 mg moodu sarlu, kaadu, rendu sarlu, aidu rojulu', 'twice daily', 5],
  ];
  for (const [t, freq, days] of cases) assert.deepEqual(slots(one(t)), [freq, days], t);
  assert.equal(one('Azithral 500 once a day for three days, no, make it five days').drug, 'Azithromycin');
});

test('Self-correction in Devanagari and Telugu script', () => {
  assert.deepEqual(slots(one('पैरासिटामोल 650 एमजी तीन दिन नहीं, पांच दिन, दिन में दो बार')), ['twice daily', 5]);
  assert.deepEqual(slots(one('पैरासिटामोल 650 एमजी दिन में तीन बार नहीं, दो बार, पांच दिन')), ['twice daily', 5]);
  assert.deepEqual(slots(one('పారాసిటమాల్ 650 ఎంజి మూడు రోజులు కాదు, ఐదు రోజులు, రోజుకు రెండు సార్లు')), ['twice daily', 5]);
});

test('Self-correction: switching between SOS and a fixed frequency', () => {
  const sosToTds = one('Paracetamol 650 mg SOS, no, TDS for 3 days');
  assert.deepEqual([sosToTds.frequency, sosToTds.asNeeded], ['three times daily', false]);
  const tdsToSos = one('Paracetamol 650 mg TDS, no, SOS');
  assert.equal(tdsToSos.asNeeded, true);
  assert.equal(tdsToSos.frequency, 'as needed (SOS)');
});

test('Self-correction of strength still works, and only between two strengths', () => {
  assert.equal(one('Paracetamol 500, no, 650').strength, 650);
  assert.equal(one('Paracetamol 500, no, make it 650 mg SOS').strength, 650);
  // "no alcohol" is not a correction: the second number is not a strength.
  assert.equal(one('Azithromycin 500 mg once daily for 3 days, no alcohol, 2 litres water daily').strength, 500);
});

test('Advice is never taken as a correction', () => {
  const cases = [
    ['Azithromycin 500 mg once daily for 3 days, no alcohol for 7 days', 'once daily', 3],
    ['Metronidazole 400 mg teen baar 5 din, 7 din tak sharab nahi', 'three times daily', 5],
    ['Metronidazole 400 mg three times daily for 5 days, 7 din tak sharab nahi', 'three times daily', 5],
    ['Doxycycline 100 mg twice daily for 7 days, actually avoid sun for 14 days', 'twice daily', 7],
    ['Azithromycin 500 mg once daily for 3 days no alcohol for 7 days', 'once daily', 3],
  ];
  for (const [t, freq, days] of cases) assert.deepEqual(slots(one(t)), [freq, days], t);
  // The advice itself is kept.
  assert.deepEqual(said('Azithromycin 500 mg once daily for 3 days, no alcohol for 7 days').advice, ['No alcohol for 7 days']);
  assert.deepEqual(said('Doxycycline 100 mg twice daily for 7 days, actually avoid sun for 14 days').advice, ['Avoid sun for 14 days']);
});

// ---------- 2. caps ----------
test('Caps are an instruction, never the frequency', () => {
  const cases = [
    ['Paracetamol 650 mg SOS, maximum 4 times a day, for 3 days', 'max 4 times a day'],
    ['Paracetamol 650 mg SOS, max 4 times a day', 'max 4 times a day'],
    ['Paracetamol 650 mg SOS not more than 3 times a day', 'max 3 times a day'],
    ['Paracetamol 650 mg SOS, no more than 3 times a day', 'max 3 times a day'],
    ['Ibuprofen 400 mg as needed up to 3 times a day for 5 days', 'max 3 times a day'],
    ['Paracetamol 650 mg SOS, din mein 4 baar se zyada nahi', 'max 4 times a day'],
    ['Paracetamol 650 mg SOS, zyada se zyada chaar baar', 'max 4 times a day'],
    ['Paracetamol 650 mg SOS, naalugu sarla kante ekkuva vaddu', 'max 4 times a day'],
    ['Paracetamol 500 mg SOS, not more than 8 tablets a day', 'max 8 tablets a day'],
  ];
  for (const [t, instr] of cases) {
    const m = one(t);
    assert.equal(m.asNeeded, true, t);
    assert.equal(m.frequency, 'as needed (SOS)', t);
    assert.equal(m.instructions, instr, t);
  }
  // A cap alone does not say how often: Save stays blocked until the doctor says it.
  const r = said('Paracetamol 650 mg, maximum 4 times a day, for 3 days');
  assert.equal(r.medications[0].frequency, '');
  assert.ok(blockedOn(r, 'med.0.frequency'));
  const hi = one('पैरासिटामोल 650 एमजी एसओएस, दिन में चार बार से ज़्यादा नहीं');
  assert.deepEqual([hi.frequency, hi.instructions], ['as needed (SOS)', 'max 4 times a day']);
  const te = one('పారాసిటమాల్ 650 ఎంజి ఎస్ఓఎస్, రోజుకు నాలుగు సార్ల కంటే ఎక్కువ వద్దు');
  assert.deepEqual([te.frequency, te.instructions], ['as needed (SOS)', 'max 4 times a day']);
});

// ---------- 3. stopped medicines ----------
test('Stopped medicines are not prescribed; the advice says "Stop <Drug>"', () => {
  const r = said('Stop Amlodipine 5 mg once daily. Continue Telmisartan 40 mg once daily for 30 days');
  assert.deepEqual(r.medications.map((m) => [m.drug, m.strength, m.frequency, m.durationDays]), [['Telmisartan', 40, 'once daily', 30]]);
  assert.deepEqual(r.advice, ['Stop Amlodipine']);
  const cases = [
    ['Amlodipine band karo, Telmisartan 40 mg once daily for 30 days', 'Amlodipine', 'Telmisartan'],
    ['Amlodipine 5 mg band kar do. Telmisartan 40 mg once daily for 30 days', 'Amlodipine', 'Telmisartan'],
    ['Metformin vaddu, Glimepiride 1 mg once daily for 30 days', 'Metformin', 'Glimepiride'],
    ['Metformin aapandi. Glimepiride 1 mg once daily for 30 days', 'Metformin', 'Glimepiride'],
    ['no Paracetamol, Cetirizine 10 mg at night for 5 days', 'Paracetamol', 'Cetirizine'],
    ['Cetirizine 10 mg at night for 5 days, discontinue Paracetamol', 'Paracetamol', 'Cetirizine'],
  ];
  for (const [t, stopped, kept] of cases) {
    const x = said(t);
    assert.deepEqual(x.medications.map((m) => m.drug), [kept], t);
    assert.deepEqual(x.advice, [`Stop ${stopped}`], t);
  }
});

test('Stopped medicines in Devanagari and Telugu script', () => {
  const hi = said('एम्लोडिपिन बंद करो, टेल्मिसार्टन 40 mg रोज एक बार 30 दिन');
  assert.deepEqual(hi.medications.map((m) => [m.drug, m.durationDays]), [['Telmisartan', 30]]);
  assert.deepEqual(hi.advice, ['Stop Amlodipine']);
  const te = said('మెట్ఫార్మిన్ ఆపండి, గ్లిమెపిరైడ్ 1 mg రోజుకు ఒకసారి 30 రోజులు');
  assert.deepEqual(te.medications.map((m) => [m.drug, m.durationDays]), [['Glimepiride', 30]]);
  assert.deepEqual(te.advice, ['Stop Metformin']);
  const te2 = said('మెట్ఫార్మిన్ వద్దు');
  assert.deepEqual([te2.medications.length, te2.advice], [0, ['Stop Metformin']]);
});

test('"Continue X" binds to the medicine after it, never the one before', () => {
  const r = said('Paracetamol 650 mg SOS. Continue Telmisartan 40 mg once daily');
  assert.equal(r.medications[0].ongoing, false, 'Paracetamol is not continued');
  assert.equal(r.medications[1].drug, 'Telmisartan');
  assert.equal(r.medications[1].ongoing, true);
  // Telugu / Hindi word order puts "continue" after its medicine.
  assert.equal(said('Metformin 500 mg twice daily continue cheyyandi').medications[0].ongoing, true);
  const lead = parseTranscript('Patient Ravi, 60, continue Metformin 500 mg twice daily');
  assert.equal(lead.patient.name, 'Ravi');
  assert.equal(lead.medications[0].ongoing, true);
});

test('Stops that are not stops: negated, conditional, "no" mid-clause, a dose change', () => {
  const keep = said("Don't stop Amlodipine 5 mg once daily");
  assert.deepEqual(keep.medications.map((m) => [m.drug, m.ongoing]), [['Amlodipine', true]]);
  assert.deepEqual(keep.advice, []);
  const cond = said('Amoxicillin 500 mg TDS for 5 days, stop Amoxicillin if rash appears');
  assert.deepEqual(cond.medications.map((m) => [m.drug, m.durationDays]), [['Amoxicillin', 5]]);
  assert.deepEqual(cond.advice, ['Stop Amoxicillin if rash appears']);
  const condHi = said('Amoxicillin 500 mg TDS 5 din, agar rash ho to Amoxicillin band karo');
  assert.deepEqual(condHi.medications.map((m) => m.drug), ['Amoxicillin']);
  assert.match(condHi.advice[0], /rash.*Amoxicillin band karo/i);
  // "no" that does not start a clause is not a stop.
  assert.deepEqual(said('Paracetamol 500 no Ibuprofen 400 mg twice daily for 3 days').medications.map((m) => m.drug), ['Paracetamol', 'Ibuprofen']);
  assert.equal(parseTranscript('Patient Ravi, 60, no allergies, Paracetamol 650 mg SOS').medications.length, 1);
  // Dose change: the new prescription stands, without a contradictory "Stop" line.
  const change = said('Stop Amlodipine 5 mg, start Amlodipine 10 mg once daily for 30 days');
  assert.deepEqual(change.medications.map((m) => [m.drug, m.strength]), [['Amlodipine', 10]]);
  assert.deepEqual(change.advice, []);
});

test('"Stop X" in extra dictation takes X off the record', () => {
  const base = said('Amlodipine 5 mg once daily continue, Paracetamol 650 mg SOS');
  const merged = mergeRecords(base, said('stop Amlodipine'));
  assert.deepEqual(merged.medications.map((m) => m.drug), ['Paracetamol']);
  assert.ok(merged.advice.includes('Stop Amlodipine'));
});

// ---------- 4. tablet counts ----------
test('Tablets per dose go into the instructions; strength stays per tablet', () => {
  const cases = [
    ['Paracetamol 500 mg do goli teen baar 3 din', '2 tablets per dose'],
    ['Paracetamol 500 mg do goli din mein teen baar teen din', '2 tablets per dose'],
    ['Paracetamol 500 mg 2 tablets three times a day for 3 days', '2 tablets per dose'],
    ['Paracetamol 500 mg two tablets three times a day for 3 days', '2 tablets per dose'],
    ['Paracetamol 500 mg ek goli teen baar 3 din', '1 tablet per dose'],
    ['Paracetamol 500 mg rendu tablets moodu sarlu 3 rojulu', '2 tablets per dose'],
    ['Paracetamol 500 mg half tablet three times a day for 3 days', 'half tablet per dose'],
    ['Paracetamol 500 mg aadhi goli teen baar 3 din', 'half tablet per dose'],
    ['Paracetamol 500 mg ara matra moodu sarlu 3 rojulu', 'half tablet per dose'],
  ];
  for (const [t, instr] of cases) {
    const m = one(t);
    assert.deepEqual([m.strength, m.unit, m.frequency, m.durationDays, m.instructions], [500, 'mg', 'three times daily', 3, instr], t);
  }
  const hi = one('पैरासिटामोल 500 एमजी दो गोली दिन में तीन बार तीन दिन');
  assert.deepEqual([hi.strength, hi.frequency, hi.instructions], [500, 'three times daily', '2 tablets per dose']);
  const te = one('పారాసిటమాల్ 500 ఎంజి రెండు మాత్రలు రోజుకు మూడు సార్లు మూడు రోజులు');
  assert.deepEqual([te.strength, te.frequency, te.instructions], [500, 'three times daily', '2 tablets per dose']);
  // A tablet count is never read as the strength.
  const noStrength = said('Paracetamol 2 tablets three times a day for 3 days');
  assert.equal(noStrength.medications[0].strength, null);
  assert.ok(blockedOn(noStrength, 'med.0.strength'));
  // "Dolo 650 tab" is a strength, not 650 tablets.
  assert.deepEqual([one('Dolo 650 tab twice daily for 3 days').strength, one('Dolo 650 tab twice daily for 3 days').instructions], [650, '']);
});

test('Fraction and multi-tablet dosing patterns', () => {
  const cases = [
    ['Paracetamol 500 mg 1/2-0-1/2 for 3 days', 'twice daily', 'half tablet per dose'],
    ['Paracetamol 500 mg ½-0-½ for 3 days', 'twice daily', 'half tablet per dose'],
    ['Paracetamol 500 mg 1/2-1/2-1/2 for 3 days', 'three times daily', 'half tablet per dose'],
    ['Paracetamol 500 mg 2-0-2 for 3 days', 'twice daily', '2 tablets per dose'],
    ['Metformin 500 mg 1-0-2 for 30 days', 'twice daily', '1 tablet morning + 2 tablets night'],
    ['Dolo 650 1-0-1 for 5 days', 'twice daily', ''],
    ['Paracetamol 500 mg 1-1-1-1 for 3 days', 'four times daily', ''],
  ];
  for (const [t, freq, instr] of cases) {
    const m = one(t);
    assert.deepEqual([m.frequency, m.instructions], [freq, instr], t);
  }
});

test('A dose pattern or count that cannot be understood leaves the frequency empty (Save blocked)', () => {
  for (const t of [
    'Paracetamol 500 mg 1/3-0-1/3 for 3 days',
    'Paracetamol 650 mg SOS 1/3-0-1/3',
    'Paracetamol 650 mg 0-0-0 for 3 days',
    'Paracetamol 500 mg 2 tablets 1-0-1 for 3 days',
    'Paracetamol 500 mg 2 tablets three times daily, 1 tablet, for 3 days',
  ]) {
    const r = said(t);
    assert.equal(r.medications[0].frequency, '', t);
    assert.equal(r.medications[0].asNeeded, false, t);
    assert.ok(blockedOn(r, 'med.0.frequency'), t);
  }
  // A corrected count is fine.
  assert.equal(one('Paracetamol 500 mg 2 tablets, no, 1 tablet, TDS for 3 days').instructions, '1 tablet per dose');
});

// ---------- 5. number forms from speech recognition ----------
test('Spaced and spelled dosing patterns: "1 0 1", "one zero one"', () => {
  assert.match(normalizeText('Paracetamol 650 mg 1 0 1 for 5 days'), /650 mg 1-0-1 for 5 days/);
  assert.deepEqual(slots(one('Paracetamol 650 mg 1 0 1 for 5 days')), ['twice daily', 5]);
  assert.deepEqual(slots(one('Dolo 650 1 0 1 for 5 days')), ['twice daily', 5]);
  assert.deepEqual(slots(one('Paracetamol 650 mg one zero one for five days')), ['twice daily', 5]);
  assert.deepEqual(slots(one('Paracetamol 650 mg 1 1 1 for 5 days')), ['three times daily', 5]);
  // A mobile number read digit by digit is one phone number, never a dosing pattern.
  assert.match(normalizeText('mobile 9 8 7 6 5 4 3 2 1 0'), /mobile 9876543210/);
});

test('Spelled dosing codes: "bee dee" = BD, "tee dee es" = TDS; initials in names untouched', () => {
  assert.deepEqual(slots(one('Paracetamol 650 mg bee dee for 5 days')), ['twice daily', 5]);
  assert.deepEqual(slots(one('Paracetamol 650 mg tee dee es for 5 days')), ['three times daily', 5]);
  assert.deepEqual(slots(one('Paracetamol 650 mg b d for 5 days')), ['twice daily', 5]);
  assert.deepEqual(slots(one('Paracetamol 650 mg t d s x 5 days')), ['three times daily', 5]);
  assert.deepEqual(slots(one('Pantoprazole 40 mg oh dee for 5 days')), ['once daily', 5]);
  assert.equal(normalizeText('Patient B. D. Sharma, 40'), 'Patient B. D. Sharma, 40');
});

test('"6:50 mg" / "6.50 mg" / "6 50 mg" is never read as 6 mg: strength left empty, Save blocked', () => {
  for (const t of ['Paracetamol 6:50 mg twice daily for 5 days', 'Paracetamol 6.50 mg twice daily for 5 days', 'Paracetamol 6 50 mg twice daily for 5 days']) {
    const r = said(t);
    assert.equal(r.medications[0].strength, null, t);
    assert.ok(blockedOn(r, 'med.0.strength'), t);
  }
  assert.equal(one('Paracetamol six fifty mg twice daily for 5 days').strength, 650);
  assert.equal(one('Paracetamol 6:50 mg, no, 650 mg twice daily for 3 days').strength, 650);
  // Real decimal strengths are untouched.
  assert.equal(one('Clonazepam 0.25 mg at night for 7 days').strength, 0.25);
  assert.equal(one('Amlodipine 2.5 mg once daily for 30 days').strength, 2.5);
});

test('"subah shaam" and friends: twice / three times daily', () => {
  const cases = [
    ['Paracetamol 650 mg subah shaam 5 din', 'twice daily'],
    ['Paracetamol 650 mg subah aur shaam 5 din', 'twice daily'],
    ['Paracetamol 650 mg subah dopahar shaam 5 din', 'three times daily'],
    ['Paracetamol 650 mg udayam sayantram 5 rojulu', 'twice daily'],
    ['पैरासिटामोल 650 एमजी सुबह शाम पांच दिन', 'twice daily'],
    ['పారాసిటమాల్ 650 ఎంజి ఉదయం రాత్రి ఐదు రోజులు', 'twice daily'],
  ];
  for (const [t, freq] of cases) assert.deepEqual(slots(one(t)), [freq, 5], t);
});

test('Follow-up "in a week", "after a week", "vaaram tarvata" = 7 days', () => {
  for (const t of [
    'Paracetamol 650 mg SOS, review in a week',
    'Paracetamol 650 mg SOS, come back after a week',
    'Paracetamol 650 mg SOS, after a week.',
    'Paracetamol 650 mg SOS, vaaram tarvata randi',
    'Paracetamol 650 mg SOS, hafte baad dikhaiye',
    'పారాసిటమాల్ 650 ఎంజి ఎస్ఓఎస్, వారం తర్వాత రండి',
  ]) assert.equal(said(t).followUpDays, 7, t);
  assert.equal(said('review after a fortnight').followUpDays, 14);
  assert.equal(said('Paracetamol 650 mg SOS, review in a month').followUpDays, 30);
  // "twice in a day" is not a 1-day course.
  assert.deepEqual(slots(one('Paracetamol 650 mg twice in a day for 5 days')), ['twice daily', 5]);
});

test('An explicit duration wins over "continue"', () => {
  const m = one('Metformin 500 mg twice daily continue for 3 months');
  assert.deepEqual([m.durationDays, m.ongoing], [90, false]);
  assert.equal(one('Amlodipine 2.5 mg once daily continue').ongoing, true);
});
