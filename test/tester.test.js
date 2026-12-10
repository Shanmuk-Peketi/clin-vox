// Tester page logic (tester-core.js): which dictations a tester reads, how a reading is scored (same rules
// as eval/run.mjs), and the results text testers send on WhatsApp.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TESTER_SCRIPTS } from '../public/js/tester-scripts.js';
import { pickScripts, scoreReading, resultsToText, parseResultsText, RESULTS_HEADER } from '../public/js/tester-core.js';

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
