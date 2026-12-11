// Tester page logic (tester-core.js): which dictations a tester reads, how a reading is scored (same rules
// as eval/run.mjs), and the results text testers send on WhatsApp.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TESTER_SCRIPTS } from '../public/js/tester-scripts.js';
import {
  pickScripts, scoreReading, resultsToText, parseResultsText, RESULTS_HEADER,
  TEST_CASES, SCENARIO_RESULTS, latestScenarios, toCsv, testerKey,
} from '../public/js/tester-core.js';
import { parseTranscript, parseCommand } from '../public/js/parser.js';
import { validateRecord } from '../public/js/clinical.js';
import { checkDispense } from '../public/js/dispense.js';
import { teachBackQuestion, checkTeachBack } from '../public/js/patient.js';

const byId = new Map(TESTER_SCRIPTS.map((c) => [c.id, c]));

test('tester-scripts.js is up to date with eval/cases.json (run npm run tester:scripts)', () => {
  const cases = JSON.parse(readFileSync(new URL('../eval/cases.json', import.meta.url), 'utf8')).dictations;
  const skip = new Set(['asr-error', 'misspelt', 'snapped']);
  const want = cases.filter((c) => (c.script || 'latin') === 'latin' && !(c.tags || []).some((t) => skip.has(t)));
  assert.deepEqual(TESTER_SCRIPTS.map((c) => c.id), want.map((c) => c.id));
  for (const c of want) assert.equal(byId.get(c.id).say, c.say, c.id);
});

test('every script read exactly as written scores as the evaluation does (no unsafe pass)', () => {
  const tally = {};
  for (const c of TESTER_SCRIPTS) {
    const r = scoreReading(c, c.say);
    tally[r.outcome] = (tally[r.outcome] || 0) + 1;
    assert.notEqual(r.outcome, 'unsafe', c.id);
  }
  assert.ok(tally.correct > 60, JSON.stringify(tally));
  assert.ok(tally['blocked-as-expected'] >= 15, JSON.stringify(tally));
});

test('a misheard reading is scored as wrong, and an unsafe save is caught', () => {
  const e01 = byId.get('E01'); // Azithromycin 500 mg once daily for 3 days, Paracetamol 650 mg SOS
  const wrong = scoreReading(e01, 'Azithromycin 250 mg once daily for 3 days, Paracetamol 650 mg SOS, review after 3 days.');
  assert.equal(wrong.rxExact, false);
  assert.equal(wrong.outcome, 'unsafe');
  assert.ok(wrong.got.some((m) => /Azithromycin, 250 mg/.test(m)), wrong.got.join());
  // The brand-safety case read correctly is held for the doctor to confirm.
  assert.equal(scoreReading(byId.get('B01'), byId.get('B01').say).outcome, 'blocked-as-expected');
  // A reading that loses the duration is blocked for review: safe, not perfect.
  assert.equal(scoreReading(e01, 'Azithromycin 500 mg once daily, Paracetamol 650 mg SOS').outcome, 'blocked-for-review');
});

test('pickScripts gives each tester the languages they chose, everyday and brand-safety cases', () => {
  let seed = 7;
  const random = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  const picked = pickScripts(TESTER_SCRIPTS, ['english', 'tenglish'], { perStyle: 3, brandPerStyle: 1, random });
  assert.equal(picked.length, 8);
  assert.ok(picked.every((c) => ['english', 'tenglish'].includes(c.style)));
  assert.equal(picked.filter((c) => c.group === 'brand-safety').length, 2);
  assert.equal(new Set(picked.map((c) => c.id)).size, picked.length, 'no case twice');
});

test('results survive the trip through WhatsApp text (several messages, extra chatter)', () => {
  const a = { v: 1, tester: 'Priya', mic: 'phone', readings: [{ caseId: 'E01', attempt: 1, transcript: 'He said "Azithromycin {500}" mg' }] };
  const b = { v: 1, tester: 'Ravi', mic: 'laptop', readings: [] };
  const pasted = `[11/12, 11:20] Priya: ${resultsToText(a)}\n[11/12, 11:31] Ravi: hi!\n${resultsToText(b)}\nthanks`;
  assert.ok(pasted.includes(RESULTS_HEADER));
  assert.deepEqual(parseResultsText(pasted), [a, b]);
  assert.deepEqual(parseResultsText('no results here'), []);
});

// ---------- Part B: the tests testers run in the app (also listed in the tester guide) ----------
const say = (id, i = 0) => TEST_CASES.find((t) => t.id === id).say[i].text.replace('(your first name)', 'Priya');
const draft = (text) => ({ ...parseTranscript(text, { expectName: true }), transcript: text });

test('Part B tests are complete, numbered in order, the core ones first', () => {
  assert.deepEqual(TEST_CASES.map((t) => t.id), ['TC1', 'TC2', 'TC3', 'TC4', 'TC5', 'TC6', 'TC7', 'TC8', 'TC9', 'TC10']);
  const firstExtra = TEST_CASES.findIndex((t) => !t.core);
  assert.ok(firstExtra > 0 && TEST_CASES.slice(firstExtra).every((t) => !t.core), 'core tests come first');
  for (const t of TEST_CASES) {
    assert.ok(t.title && t.steps && t.expect, t.id);
    assert.ok(Array.isArray(t.say), t.id);
  }
  assert.deepEqual(Object.keys(SCENARIO_RESULTS), ['pass', 'fail', 'skip']);
});

test('every Part B test does what its "should happen" says', () => {
  // TC1: a clean prescription, saveable, and "save" by voice saves it.
  const tc1 = draft(say('TC1'));
  assert.equal(validateRecord(tc1).ok, true);
  assert.match(tc1.medications.map((m) => `${m.drug} ${m.strength} ${m.frequency} ${m.durationDays}`).join(), /Paracetamol 650 three times daily 3/);
  assert.equal(parseCommand('save', tc1).type, 'confirm');
  // TC2: the missing duration blocks, and "five days" fills it.
  const tc2 = draft(say('TC2'));
  const v2 = validateRecord(tc2);
  assert.equal(v2.ok, false);
  assert.ok(v2.blocking.some((b) => /Amoxicillin: duration missing/.test(b.message)), JSON.stringify(v2.blocking));
  assert.deepEqual(parseCommand('five days', tc2), { type: 'setDuration', index: 0, days: 5 });
  // TC3: Oleanz in a blood-pressure visit is held, the read-back asks about Olvance, and the voice swap fixes it.
  const tc3 = draft(say('TC3'));
  assert.equal(tc3.patient.name, 'Priya');
  const v3 = validateRecord(tc3);
  assert.ok(v3.blocking.some((b) => b.key.startsWith('lasa:0') && /Did you mean Olvance/.test(b.ask)), JSON.stringify(v3.blocking));
  const swap = parseCommand('change it to Olvance', tc3);
  assert.equal(swap.type, 'replaceDrug');
  assert.equal(swap.drug, 'Olmesartan');
  const fixed = { ...tc3, medications: tc3.medications.map((m) => ({ ...m, drug: swap.drug, heardAs: 'Olvance' })) };
  assert.equal(validateRecord(fixed).ok, true);
  // TC4: Linamac waits for "I've checked".
  const v4 = validateRecord(draft(say('TC4')));
  assert.ok(v4.blocking.length && v4.blocking.every((b) => b.ack) && v4.blocking.some((b) => b.key.startsWith('brand:0')), JSON.stringify(v4.blocking));
  // TC5: the pharmacist check on TC3's saved prescription.
  assert.equal(checkDispense(fixed, 'Oleanz 20').verdict, 'stop');
  assert.equal(checkDispense(fixed, 'Olvance 20').verdict, 'ok');
  // TC6: the penicillin allergy holds Augmentin.
  const v6 = validateRecord(draft(say('TC6')));
  assert.ok(v6.blocking.some((b) => b.key.startsWith('allergy:0')), JSON.stringify(v6.blocking));
  // TC7: both language lines are clean prescriptions (Metformin keeps its sound-alike note).
  const hi = draft(say('TC7', 0));
  assert.equal(validateRecord(hi).ok, true);
  assert.match(hi.medications.map((m) => `${m.drug} ${m.strength}`).join(), /Ondansetron 4/);
  // TC9: the teach-back on TC1's prescription asks about Paracetamol, three times a day.
  const tb = teachBackQuestion(tc1, 'te');
  assert.equal(tb.expected, 3);
  assert.equal(checkTeachBack('okasari', tb).correct, false);
  assert.equal(checkTeachBack('moodu sarlu', tb).correct, true);
  assert.equal(checkTeachBack('teen baar', teachBackQuestion(tc1, 'hi')).correct, true);
  const te = validateRecord(draft(say('TC7', 1)));
  assert.equal(te.ok, true);
  assert.ok(te.warnings.some((w) => /Metronidazole/.test(w.message)));
});

test('Part B marks travel with the results; each tester\'s latest mark per test wins', () => {
  const first = { tester: 'Priya S', mic: 'phone', readings: [], scenarios: { TC1: { result: 'fail', note: 'nothing', at: '2026-12-11T05:40:00.000Z' } } };
  const later = { tester: 'priya s', mic: 'phone', readings: [], scenarios: {
    TC1: { result: 'pass', note: '', at: '2026-12-11T05:50:00.000Z' },
    TC3: { result: 'fail', note: 'heard Olean', at: '2026-12-11T05:52:00.000Z' },
    TC4: { note: 'save stayed grey?', at: '2026-12-11T05:53:00.000Z' },
  } };
  const other = { tester: 'Ravi', mic: 'laptop', readings: [], scenarios: { TC2: { result: 'skip', at: '2026-12-11T06:00:00.000Z' } } };
  const back = parseResultsText(`${resultsToText(later)}\n${resultsToText(first)}\n${resultsToText(other)}`);
  assert.equal(back.length, 3);
  const marks = latestScenarios(back);
  assert.deepEqual(marks.map((m) => [m.tester, m.tc, m.result, m.note]), [
    ['priya-s', 'TC1', 'pass', ''], ['priya-s', 'TC3', 'fail', 'heard Olean'], ['priya-s', 'TC4', null, 'save stayed grey?'], ['ravi', 'TC2', 'skip', ''],
  ]);
  assert.equal(testerKey('  Sai Teja!! '), 'sai-teja');
});

test('CSV cells are quoted when needed and never run as formulas', () => {
  const csv = toCsv([{ a: 'plain', b: 'say "save", then print\nok', c: '=HYPERLINK("x")' }, { a: 3, b: null }], ['a', 'b', 'c']);
  assert.equal(csv, 'a,b,c\nplain,"say ""save"", then print\nok","\'=HYPERLINK(""x"")"\n3,,\n');
});

test('the importer turns pasted results into an eval set and two CSV files for the sheet', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'clinvox-import-'));
  try {
    const e01 = byId.get('E01');
    const session = {
      v: 1, tester: 'Priya', mic: 'headset', styles: ['english'], caseIds: ['E01', 'B01'], index: 2,
      readings: [
        { caseId: 'E01', style: 'english', attempt: 1, transcript: e01.say, outcome: 'correct', at: '2026-12-11T05:30:00.000Z' },
        { caseId: 'E01', style: 'english', attempt: 2, transcript: e01.say, outcome: 'correct', at: '2026-12-11T05:31:00.000Z' },
        { caseId: 'B01', style: 'english', attempt: 1, transcript: byId.get('B01').say, outcome: 'blocked-as-expected', at: '2026-12-11T05:32:00.000Z' },
      ],
      scenarios: { TC1: { result: 'pass', at: '2026-12-11T05:40:00.000Z' }, TC3: { result: 'fail', note: 'heard "Olean", not Oleanz', at: '2026-12-11T05:45:00.000Z' } },
    };
    const results = path.join(dir, 'whatsapp.txt');
    writeFileSync(results, `[11/12/26, 11:20 am] Priya: ${resultsToText(session)}\n[11/12/26, 11:21 am] Priya: done!\n`);
    const out = path.join(dir, 'real-speech.json');
    const script = fileURLToPath(new URL('../eval/import-tests.mjs', import.meta.url));
    const log = execFileSync(process.execPath, [script, results, '--out', out], { encoding: 'utf8' });
    assert.match(log, /1 tester/);
    assert.match(log, /TC3 .* 0 worked · 1 didn't/);
    const evalSet = JSON.parse(readFileSync(out, 'utf8'));
    assert.deepEqual(evalSet.dictations.map((d) => d.id), ['E01@priya#1', 'B01@priya#1'], 'first tries only');
    assert.deepEqual(Object.keys(evalSet.dictations[0].asr), ['chrome-headset']);
    const readings = readFileSync(path.join(dir, 'real-speech-readings.csv'), 'utf8').trim().split('\n');
    assert.equal(readings[0], 'tester,language,mic,case,outcome,exact,unsafe,heard,expected,got,group,attempt,page_outcome,time');
    assert.equal(readings.length, 3);
    assert.match(readings[2], /^priya,English,headset,B01,blocked-as-expected,1,0,.*,brand-safety,1,blocked-as-expected,2026-12-11 11:02$/);
    const marks = readFileSync(path.join(dir, 'real-speech-scenarios.csv'), 'utf8').trim().split('\n');
    assert.equal(marks[0], 'tester,tc,title,result,note,mic,time');
    assert.match(marks[2], /^priya,TC3,Look-alike brand.*,Didn’t work,"heard ""Olean"", not Oleanz",headset,2026-12-11 11:15$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readings dictated with Wispr Flow are imported under their own speech source', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'clinvox-flow-'));
  try {
    const e01 = byId.get('E01');
    const session = { v: 1, tester: 'Ravi', mic: 'flow', styles: ['english'], caseIds: ['E01'], index: 1,
      readings: [{ caseId: 'E01', style: 'english', attempt: 1, transcript: e01.say, outcome: 'correct', at: '2026-12-11T09:00:00.000Z' }] };
    const results = path.join(dir, 'flow.txt');
    writeFileSync(results, resultsToText(session));
    const out = path.join(dir, 'real-speech.json');
    const script = fileURLToPath(new URL('../eval/import-tests.mjs', import.meta.url));
    const log = execFileSync(process.execPath, [script, results, '--out', out], { encoding: 'utf8' });
    assert.match(log, /Wispr Flow\s+1 read/);
    const evalSet = JSON.parse(readFileSync(out, 'utf8'));
    assert.deepEqual(Object.keys(evalSet.dictations[0].asr), ['wispr-flow']);
    assert.match(readFileSync(path.join(dir, 'real-speech-readings.csv'), 'utf8'), /\nravi,English,flow,E01,correct,1,0,/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
