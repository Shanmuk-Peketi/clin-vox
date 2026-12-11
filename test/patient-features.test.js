// The three patient-facing features: child dose checks (weight/age), calling tokens aloud, and the
// talking prescription (patient-language instructions, QR payload, QR encoder, nurse "explain" command).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, parseCommand, parseWake } from '../public/js/parser.js';
import { validateRecord, buildReadBack } from '../public/js/clinical.js';
import { childContext, childDoseIssue, estimatedWeight, weightFromFindings } from '../public/js/limits.js';
import { queueEvents, announcementQueue, announcementText, shortLang } from '../public/js/announce.js';
import { patientInstructions, patientSpeech, medicineLine, doseSchedule, packRx, unpackRx, listenUrl, adviceLine } from '../public/js/patient-voice.js';
import { encodeQr, qrSvg } from '../public/js/qr.js';

const med = (o) => ({ drug: 'Paracetamol', strength: 650, unit: 'mg', frequency: 'three times daily', asNeeded: false, durationDays: 3, ongoing: false, instructions: '', ...o });
const rec = (o = {}) => ({ patient: { name: 'Aarav', age: 2, sex: 'Male', phone: '' }, complaints: [], findings: ['Weight 12 kg'], diagnosis: '', medications: [med()], advice: [], followUpDays: null, notes: '', acknowledged: [], ...o });

// ---------- child dose checks ----------
test('child: weight from the vitals, else the usual weight for age', () => {
  assert.equal(weightFromFindings(['BP 110/70 mmHg', 'Weight 12 kg']), 12);
  assert.equal(weightFromFindings(['Temperature 101°F']), null);
  assert.equal(estimatedWeight(0.5), 7);
  assert.equal(estimatedWeight(2), 12);
  assert.equal(estimatedWeight(8), 31);
  assert.equal(childContext({ age: 35 }, []), null, 'adults get no child checks');
  assert.equal(childContext({ age: null }, []), null);
  assert.deepEqual(childContext({ age: 2 }, ['Weight 11.5 kg']), { age: 2, weight: 11.5, estimated: false });
  assert.deepEqual(childContext({ age: 2 }, []), { age: 2, weight: 12, estimated: true });
});

test('child: an adult Paracetamol dose blocks until the doctor uses the child dose or confirms', () => {
  const v = validateRecord(rec());
  assert.equal(v.ok, false);
  const issue = v.blocking.find((b) => b.key === 'child:0:Paracetamol');
  assert.ok(issue, 'child dose issue');
  assert.equal(issue.ack, true);
  assert.deepEqual(issue.suggest, { strength: 180, unit: 'mg' });
  assert.match(issue.message, /max 180 mg per dose \(15 mg\/kg per dose for 12 kg\)/);
  assert.match(buildReadBack(rec(), v), /Say use suggested dose, or yes to keep it\./);
  // The suggested dose passes, with no "unusual strength" noise for a child.
  const fixed = validateRecord(rec({ medications: [med({ strength: 180 })] }));
  assert.equal(fixed.ok, true);
  assert.ok(!fixed.warnings.some((w) => /unusual/.test(w.message)));
  // Or the doctor confirms the higher dose.
  const kept = validateRecord(rec({ acknowledged: ['child:0:Paracetamol'] }));
  assert.equal(kept.ok, true);
  assert.ok(kept.warnings.some((w) => /confirmed by doctor/.test(w.message)));
});

test('child: daily limit, age bands, drugs not given to children, adults untouched', () => {
  // Amoxicillin 500 mg three times a day = 1500 mg/day = 125 mg/kg/day for 12 kg (limit 90).
  const amox = childDoseIssue(med({ drug: 'Amoxicillin', strength: 500 }), 'Amoxicillin', { age: 2, weight: 12, estimated: false });
  assert.match(amox.message, /90 mg\/kg a day/);
  assert.equal(amox.suggest.strength, 360);
  // Cetirizine: 5 mg a day at 3 years, whatever the weight.
  assert.match(childDoseIssue(med({ drug: 'Cetirizine', strength: 10, frequency: 'once daily' }), 'Cetirizine', { age: 3, weight: 14, estimated: false }).message, /5 mg a day at 3 yrs/);
  assert.equal(childDoseIssue(med({ drug: 'Cetirizine', strength: 10, frequency: 'once daily' }), 'Cetirizine', { age: 8, weight: 25, estimated: false }), null);
  // Not for children.
  assert.match(childDoseIssue(med({ drug: 'Ciprofloxacin', strength: 500 }), 'Ciprofloxacin', { age: 7, weight: 22, estimated: false }).message, /not usually given to children/);
  assert.match(childDoseIssue(med({ drug: 'Doxycycline', strength: 100 }), 'Doxycycline', { age: 6, weight: 20, estimated: false }).message, /under 8/);
  // Heavier than 40 kg: adult dosing.
  assert.equal(childDoseIssue(med(), 'Paracetamol', { age: 11, weight: 45, estimated: false }), null);
  // Adults: no child warning at all.
  const adult = validateRecord(rec({ patient: { name: 'Ramesh', age: 45 }, findings: [] }));
  assert.equal(adult.ok, true);
});

test('child: no weight recorded -> estimate for age, and a warning to weigh the child', () => {
  const r = parseTranscript('Baby Riya, 8 months, fever; Paracetamol 250 mg SOS');
  assert.ok(Math.abs(r.patient.age - 8 / 12) < 0.01);
  const v = validateRecord(r);
  assert.ok(v.warnings.some((w) => /weight not recorded.*about 8 kg/i.test(w.message)));
  const b = v.blocking.find((x) => x.key === 'child:0:Paracetamol');
  assert.match(b.message, /estimated for age/);
  assert.match(b.ask, /^The patient is an 8 month old child/);
});

test('child: dictated in Hindi with the weight, parsed and checked end to end', () => {
  const r = parseTranscript('Aarav, 3 saal, vajan 14 kilo, bukhar; Paracetamol 500 mg TDS for 3 days');
  assert.equal(r.patient.age, 3);
  assert.ok(r.findings.includes('Weight 14 kg'));
  const v = validateRecord(r);
  assert.equal(v.blocking.find((b) => b.key === 'child:0:Paracetamol')?.suggest?.strength, 210);
});

test('"use suggested dose" voice command, in English, Hindi and Telugu', () => {
  for (const t of ['use suggested dose', 'use the suggested dose', 'use the child dose', 'suggested dose lagao', 'child dose pettandi', 'okay use recommended dose']) {
    assert.equal(parseCommand(t, rec()).type, 'useSuggested', t);
  }
  assert.equal(parseCommand('yes', rec()).type, 'acknowledge');
});

// ---------- calling tokens ----------
const appt = (o) => ({ id: 'a1', token: 5, status: 'waiting', patient: { name: 'Ravi Kumar' }, language: 'hi-IN', ...o });

test('tokens: the first look announces nothing; a call-in, a "call again" and a ready prescription do', () => {
  let { events, snapshot } = queueEvents(null, [appt({ status: 'with-doctor' })]);
  assert.equal(events.length, 0);
  ({ events, snapshot } = queueEvents({ a1: { status: 'waiting', recalledAt: 0 } }, [appt({ status: 'with-doctor' })]));
  assert.deepEqual(events.map((e) => e.kind), ['call']);
  ({ events } = queueEvents(snapshot, [appt({ status: 'with-doctor' })]));
  assert.equal(events.length, 0, 'no repeat while nothing changes');
  ({ events, snapshot } = queueEvents(snapshot, [appt({ status: 'with-doctor', recalledAt: 99 })]));
  assert.deepEqual(events.map((e) => e.kind), ['call'], 'call again');
  ({ events } = queueEvents(snapshot, [appt({ status: 'ready' })]));
  assert.deepEqual(events.map((e) => e.kind), ['ready']);
});

test('tokens: called in the patient\'s language first, then the clinic\'s, first name only', () => {
  const q = announcementQueue('call', appt(), ['en', 'hi']);
  assert.deepEqual(q.map((x) => x.lang), ['hi-IN', 'en-IN']);
  assert.equal(q[0].text, 'टोकन नंबर 5, Ravi। कृपया डॉक्टर के कमरे में जाइए।');
  assert.equal(q[1].text, "Token number 5, Ravi. Please go to the doctor's room.");
  assert.ok(!q.some((x) => /Kumar/.test(x.text)), 'surname is not called out');
  assert.match(announcementText('ready', appt(), 'te'), /^టోకెన్ నంబర్ 5, Ravi\. మీ మందుల చీటీ/);
  assert.equal(shortLang('te-IN'), 'te');
  assert.equal(shortLang(''), 'en');
});

// ---------- talking prescription ----------
const rx = () => ({
  ...parseTranscript('Patient Rajesh Kumar, 42, mobile 9876543210, fever and dry cough for three days; diagnosis viral fever; Azithromycin 500 mg once daily after food for five days, Paracetamol 650 mg SOS, Cetirizine 10 mg at night for 5 days, Metformin 500 mg twice daily continue, plenty of fluids, review in four days.'),
  confirmedAt: new Date(2026, 11, 8, 11).getTime(),
});

test('talking prescription: timetable from the frequency and instructions', () => {
  assert.deepEqual(doseSchedule(med({ frequency: 'twice daily' })).slots, [1, 0, 0, 1]);
  assert.deepEqual(doseSchedule(med({ frequency: 'three times daily', instructions: '2 tablets per dose' })).slots, [2, 2, 0, 2]);
  assert.deepEqual(doseSchedule(med({ drug: 'Cetirizine', frequency: 'once daily' })).slots, [0, 0, 0, 1], 'antihistamine at night');
  assert.deepEqual(doseSchedule(med({ frequency: 'once daily', instructions: 'at night' })).slots, [0, 0, 0, 1]);
  assert.equal(doseSchedule(med({ frequency: 'as needed (SOS)', asNeeded: true })).mode, 'sos');
  assert.equal(doseSchedule(med({ instructions: 'before food' })).food, 'before');
  assert.equal(doseSchedule(med({ instructions: 'khali pet' })).food, 'empty');
  assert.equal(doseSchedule(med({ drug: 'ORS', strength: null, unit: 'sachet', frequency: 'after every episode' })).mode, 'episode');
});

test('talking prescription: one sentence per medicine in Hindi, Telugu and English', () => {
  const m = med({ drug: 'Azithromycin', strength: 500, frequency: 'once daily', durationDays: 5, instructions: 'after food' });
  assert.equal(medicineLine(m, 'hi'), 'Azithromycin 500: 1 गोली, सुबह, खाना खाने के बाद, 5 दिन तक।');
  assert.equal(medicineLine(m, 'te'), 'Azithromycin 500: 1 మాత్ర, ఉదయం, భోజనం తర్వాత, 5 రోజులు.');
  assert.equal(medicineLine(m, 'en'), 'Azithromycin 500: 1 tablet, morning, after food, for 5 days.');
  assert.equal(medicineLine(med({ instructions: 'half tablet per dose', frequency: 'twice daily', durationDays: 7 }), 'hi'), 'Paracetamol 650: आधी गोली, सुबह और रात, 1 हफ़्ते तक।');
  assert.equal(medicineLine(med({ drug: 'Metformin', strength: 500, frequency: 'twice daily', durationDays: null, ongoing: true }), 'te'), 'Metformin 500: 1 మాత్ర, ఉదయం మరియు రాత్రి, రోజూ వేసుకోండి, మీ అంతట మీరు ఆపకండి.');
  const p = patientInstructions(rx(), 'hi');
  assert.equal(p.hello, 'नमस्ते Rajesh जी। आपकी दवाइयाँ ऐसे लेनी हैं।');
  assert.equal(p.medicines.length, 4);
  assert.deepEqual(p.advice, ['खूब पानी पिएँ।']);
  assert.equal(p.review, 'शनिवार, 12 दिसंबर को डॉक्टर को दोबारा दिखाने आइए।');
  assert.match(patientSpeech(rx(), 'te'), /^నమస్కారం Rajesh గారు\./);
  assert.equal(adviceLine('Stop Amlodipine', 'hi'), 'Amlodipine बंद कर दें।');
  assert.equal(adviceLine('Come fasting for the blood test', 'te'), 'Come fasting for the blood test.', 'unknown advice is kept as said');
});

test('talking prescription: the QR payload round-trips and carries no private details', () => {
  const r = rx();
  const packed = packRx(r, { clinicName: 'Demo Clinic', lang: 'te' });
  assert.ok(!/9876543210|viral|fever|cough|Kumar/i.test(decodeURIComponent(packed)), 'no phone, diagnosis, complaints or surname');
  const back = unpackRx(packed);
  assert.equal(back.lang, 'te');
  assert.equal(back.clinicName, 'Demo Clinic');
  assert.equal(back.patient.name, 'Rajesh');
  for (const l of ['hi', 'te', 'en']) assert.equal(patientSpeech(back, l), patientSpeech(r, l), l);
  assert.equal(unpackRx('garbage'), null);
  assert.equal(unpackRx(''), null);
  const url = listenUrl('http://192.168.1.20:3000/', r, { lang: 'hi' });
  assert.match(url, /^http:\/\/192\.168\.1\.20:3000\/listen\.html#2~hi~/);
  assert.ok(url.length < 300, `short link (${url.length})`);
});

test('QR encoder: size for the payload, finder patterns, timing pattern, SVG', () => {
  const url = listenUrl('http://192.168.1.20:3000', rx(), { clinicName: 'Demo Clinic', lang: 'hi' });
  const m = encodeQr(url);
  const ver = (m.length - 17) / 4;
  assert.ok(Number.isInteger(ver) && ver >= 5 && ver <= 12, `version ${ver}`);
  const finder = (x0, y0) => [0, 1, 2, 3, 4, 5, 6].every((i) => m[y0][x0 + i] && m[y0 + 6][x0 + i] && m[y0 + i][x0] && m[y0 + i][x0 + 6]) && m[y0 + 3][x0 + 3];
  assert.ok(finder(0, 0) && finder(m.length - 7, 0) && finder(0, m.length - 7), 'three finder patterns');
  for (let i = 8; i < m.length - 8; i++) assert.equal(m[6][i], i % 2 === 0, 'timing row');
  assert.deepEqual(encodeQr('HELLO'), encodeQr('HELLO'), 'deterministic');
  assert.equal(encodeQr('HELLO').length, 21, 'version 1');
  assert.match(qrSvg('HELLO'), /^<svg [^>]*viewBox="0 0 29 29"/);
  assert.throws(() => encodeQr('x'.repeat(4000)), RangeError);
});

test('"explain" voice command (nurse or doctor), with the language in any order', () => {
  const nurse = (t) => parseWake(t, { role: 'nurse', awake: true });
  assert.deepEqual(nurse('explain'), { intent: 'explain' });
  assert.deepEqual(nurse('explain in hindi'), { intent: 'explain', lang: 'hi' });
  assert.deepEqual(nurse('patient ko hindi mein samjhao'), { intent: 'explain', lang: 'hi' });
  assert.deepEqual(nurse('हिंदी में समझाओ'), { intent: 'explain', lang: 'hi' });
  assert.deepEqual(nurse('telugu lo cheppandi'), { intent: 'explain', lang: 'te' });
  assert.deepEqual(nurse('తెలుగులో చెప్పండి'), { intent: 'explain', lang: 'te' });
  assert.deepEqual(nurse('mandulu vivarinchandi'), { intent: 'explain' });
  assert.deepEqual(parseWake('ClinVox, explain in English', { role: 'nurse' }), { intent: 'explain', lang: 'en' });
  assert.equal(nurse('read back'), null);
  assert.equal(nurse('explain the diagnosis'), null);
  assert.deepEqual(parseWake('hindi mein samjhao', { role: 'doctor', awake: true }), { intent: 'explain', lang: 'hi' }, 'the doctor may explain too');
  assert.deepEqual(nurse('print and hand over'), { intent: 'printHandover' }, 'existing intents unchanged');
});
