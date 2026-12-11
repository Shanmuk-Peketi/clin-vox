// Turns tester results from /test.html (pasted WhatsApp messages, an exported WhatsApp chat, or downloaded
// files) into numbers: a real-speech evaluation set plus two CSV files for the results sheet.
//   npm run tester:import -- results/*.txt            writes the files below and prints a summary
//   npm run eval -- --file eval/real-speech.json       the full report: exact prescriptions, unsafe passes, WER
// Writes (next to --out, default eval/real-speech.json):
//   real-speech.json            each reading as a copy of its case (id "E01@priya#1") whose ASR transcript is
//                               what Chrome (or Wispr Flow) heard, under one source per microphone ("chrome-laptop", ...,
//                               "wispr-flow")
//   real-speech-readings.csv    one row per reading (Part A), scored with the current code
//   real-speech-scenarios.csv   each tester's latest mark per Part B test
// Only the first attempt at each case counts unless --all-attempts is given (later attempts are retries).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const allAttempts = args.includes('--all-attempts');
const outPath = (() => { const i = args.indexOf('--out'); return i >= 0 ? args[i + 1] : path.join(here, 'real-speech.json'); })();
const files = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
if (!files.length) {
  console.error('Usage: npm run tester:import -- <results files...> [--all-attempts] [--out eval/real-speech.json]');
  process.exit(2);
}
const core = await import(pathToFileURL(path.join(here, '..', 'public', 'js', 'tester-core.js')).href);
const { parseResultsText, scoreReading, latestScenarios, toCsv, testerKey, TEST_CASES, SCENARIO_RESULTS, STYLE_LABEL } = core;
const cases = JSON.parse(readFileSync(path.join(here, 'cases.json'), 'utf8'));
const byId = new Map(cases.dictations.map((c) => [c.id, c]));

// Times in the sheet are India time ("2026-12-11 11:20"): a sheet cell keeps no time zone.
const localTime = (iso) => {
  const d = new Date(iso || '');
  if (Number.isNaN(d.getTime())) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
};

const sessions = files.flatMap((f) => parseResultsText(readFileSync(f, 'utf8')));
// The same tester may send twice (after Part A, again after Part B): keep each reading once.
const seen = new Set();
const dictations = [];
const readings = [];
const testers = new Set();
let skipped = 0;
for (const s of sessions) {
  const who = testerKey(s.tester);
  testers.add(who);
  const mic = ['laptop', 'headset', 'phone', 'flow'].includes(s.mic) ? s.mic : 'other';
  const source = mic === 'flow' ? 'wispr-flow' : `chrome-${mic}`; // Flow vs Chrome, compared by npm run eval
  for (const r of s.readings || []) {
    if (!allAttempts && r.attempt !== 1) continue;
    const kase = byId.get(r.caseId);
    const key = `${who}|${r.caseId}|${r.attempt}|${r.transcript}`;
    if (!kase || !r.transcript || seen.has(key)) { skipped += 1; continue; }
    seen.add(key);
    dictations.push({ ...kase, id: `${kase.id}@${who}#${r.attempt}`, asr: { [source]: r.transcript } });
    const now = scoreReading(kase, r.transcript); // today's code, so the sheet matches npm run eval
    readings.push({
      tester: who, language: STYLE_LABEL[kase.style] || kase.style, mic, case: kase.id, group: kase.group || '', attempt: r.attempt,
      heard: r.transcript, outcome: now.outcome, exact: now.rxExact ? 1 : 0, unsafe: now.unsafe ? 1 : 0,
      expected: now.want.join('; '), got: now.got.join('; '), page_outcome: r.outcome || '', time: localTime(r.at),
    });
  }
}
const titleOf = new Map(TEST_CASES.map((t) => [t.id, t.title]));
const marks = latestScenarios(sessions).map((m) => ({ ...m, title: titleOf.get(m.tc) || '', result: m.result ? SCENARIO_RESULTS[m.result] : '', time: localTime(m.at) }));

const out = {
  _about: `Real-speech readings from the ClinVox tester page (/test.html), imported ${new Date().toISOString().slice(0, 10)} from ${files.length} file(s): ${testers.size} tester(s), ${dictations.length} reading(s)${allAttempts ? ' (all attempts)' : ' (first attempts only)'}. Each case is a copy of eval/cases.json with the transcript Chrome heard as its ASR source. Run: npm run eval -- --file eval/real-speech.json`,
  dictations,
  commands: [],
};
const base = outPath.replace(/\.json$/i, '');
const rel = (p) => path.relative(process.cwd(), p);
writeFileSync(outPath, `${JSON.stringify(out, null, 1)}\n`);
// Column order = the results sheet's ("ClinVox real-speech test results": Readings and Part B tabs).
writeFileSync(`${base}-readings.csv`, toCsv(readings, ['tester', 'language', 'mic', 'case', 'outcome', 'exact', 'unsafe', 'heard', 'expected', 'got', 'group', 'attempt', 'page_outcome', 'time']));
writeFileSync(`${base}-scenarios.csv`, toCsv(marks, ['tester', 'tc', 'title', 'result', 'note', 'mic', 'time']));

// ---------- summary ----------
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '-');
const line = (label, rows) => {
  const n = rows.length;
  const right = rows.filter((r) => r.outcome === 'correct' || r.outcome === 'blocked-as-expected').length;
  const exact = rows.filter((r) => r.exact).length;
  const review = rows.filter((r) => r.outcome === 'blocked-for-review').length;
  const unsafe = rows.filter((r) => r.unsafe).length;
  return `  ${label.padEnd(18)} ${String(n).padStart(3)} read · ${right} right (${pct(right, n)}) · ${exact} exact (${pct(exact, n)}) · ${review} sent for review · ${unsafe} unsafe`;
};
console.log(`Read ${sessions.length} results block(s) from ${files.length} file(s): ${testers.size} tester(s)${skipped ? `, ${skipped} reading(s) skipped (retries, unknown cases or duplicates)` : ''}.`);
console.log(`\nPart A, ${allAttempts ? 'all attempts' : 'first tries'}, scored with the current code:`);
console.log(line('All', readings));
for (const st of ['english', 'hinglish', 'tenglish']) { const rows = readings.filter((r) => r.language === STYLE_LABEL[st]); if (rows.length) console.log(line(STYLE_LABEL[st], rows)); }
for (const mic of ['laptop', 'headset', 'phone', 'flow', 'other']) { const rows = readings.filter((r) => r.mic === mic); if (rows.length) console.log(line(mic === 'flow' ? 'Wispr Flow' : `mic: ${mic}`, rows)); }
const brand = readings.filter((r) => r.group === 'brand-safety');
if (brand.length) console.log(line('brand-safety', brand));
console.log('\nPart B, latest mark per tester:');
if (!marks.length) console.log('  no marks yet');
for (const t of TEST_CASES) {
  const rows = marks.filter((m) => m.tc === t.id);
  if (!rows.length) continue;
  const count = (k) => rows.filter((m) => m.result === SCENARIO_RESULTS[k]).length;
  const notes = rows.filter((m) => m.note).length;
  console.log(`  ${t.id} ${t.title.padEnd(52).slice(0, 52)} ${count('pass')} worked · ${count('fail')} didn't · ${count('skip')} not tried${notes ? ` · ${notes} note(s)` : ''}`);
}
console.log(`\nWrote ${rel(outPath)}, ${rel(`${base}-readings.csv`)} (${readings.length} rows), ${rel(`${base}-scenarios.csv`)} (${marks.length} rows).`);
console.log(`Next: npm run eval -- --file ${rel(outPath)}`);
