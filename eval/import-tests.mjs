// Turns tester results from /test.html (pasted WhatsApp messages or downloaded files) into a real-speech
// evaluation set, then scores it with the normal evaluation.
//   npm run tester:import -- results/*.txt            writes eval/real-speech.json and prints a summary
//   npm run eval -- --file eval/real-speech.json       the full report: exact prescriptions, unsafe passes, WER
// Each reading becomes a copy of its case (id "E01@priya#1") whose ASR transcript is what Chrome heard,
// under one source per microphone ("chrome-laptop", "chrome-headset", "chrome-phone"). Only the first
// attempt at each case counts unless --all-attempts is given (later attempts are retries after a mistake).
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
const { parseResultsText } = await import(pathToFileURL(path.join(here, '..', 'public', 'js', 'tester-core.js')).href);
const cases = JSON.parse(readFileSync(path.join(here, 'cases.json'), 'utf8'));
const byId = new Map(cases.dictations.map((c) => [c.id, c]));

const sessions = files.flatMap((f) => parseResultsText(readFileSync(f, 'utf8')));
// The same tester may send twice: keep each reading once.
const seen = new Set();
const dictations = [];
const testers = new Set();
let skipped = 0;
for (const s of sessions) {
  const who = String(s.tester || 'anon').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'anon';
  testers.add(who);
  for (const r of s.readings || []) {
    if (!allAttempts && r.attempt !== 1) continue;
    const kase = byId.get(r.caseId);
    const key = `${who}|${r.caseId}|${r.attempt}|${r.transcript}`;
    if (!kase || !r.transcript || seen.has(key)) { skipped += 1; continue; }
    seen.add(key);
    const source = `chrome-${['laptop', 'headset', 'phone'].includes(s.mic) ? s.mic : 'other'}`;
    dictations.push({ ...kase, id: `${kase.id}@${who}#${r.attempt}`, asr: { [source]: r.transcript } });
  }
}
const out = {
  _about: `Real-speech readings from the ClinVox tester page (/test.html), imported ${new Date().toISOString().slice(0, 10)} from ${files.length} file(s): ${testers.size} tester(s), ${dictations.length} reading(s)${allAttempts ? ' (all attempts)' : ' (first attempts only)'}. Each case is a copy of eval/cases.json with the transcript Chrome heard as its ASR source. Run: npm run eval -- --file eval/real-speech.json`,
  dictations,
  commands: [],
};
writeFileSync(outPath, `${JSON.stringify(out, null, 1)}\n`);
console.log(`Wrote ${path.relative(process.cwd(), outPath)}: ${dictations.length} readings from ${testers.size} tester(s)${skipped ? ` (${skipped} skipped: retries, unknown cases or duplicates)` : ''}.`);
console.log('By language:', ['english', 'hinglish', 'tenglish'].map((st) => `${st} ${dictations.filter((d) => d.style === st).length}`).join(', '));
console.log(`Next: npm run eval -- --file ${path.relative(process.cwd(), outPath)}`);
