// ClinVox tester page (/test.html): picking the dictations a tester reads, scoring what the speech engine
// heard the same way eval/run.mjs does, and packing the results so testers can send them on WhatsApp.
// Pure functions, no DOM: shared by the browser, the importer (eval/import-tests.mjs) and the tests.
import { parseTranscript, mergeRecords } from './parser.js';
import { validateRecord, findFormularyEntry, emptyRecord } from './clinical.js';

export const LANG_OF_STYLE = { english: 'en-IN', hinglish: 'hi-IN', tenglish: 'te-IN' };
export const STYLE_LABEL = { english: 'English', hinglish: 'Hindi + English', tenglish: 'Telugu + English' };
export const RESULTS_HEADER = 'CLINVOX-TEST-RESULTS v1';

const asList = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const lc = (s) => String(s ?? '').toLowerCase().trim();

/**
 * The dictations for one tester: for each language they speak, `perStyle` everyday cases plus up to
 * `brandPerStyle` brand-safety cases, in a random order (a different mix for every tester, so together
 * they cover more cases). `random` is injectable for tests.
 */
export function pickScripts(scripts, styles, { perStyle = 3, brandPerStyle = 1, random = Math.random } = {}) {
  const shuffle = (list) => {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  const chosen = [];
  for (const style of styles) {
    const pool = scripts.filter((c) => c.style === style);
    chosen.push(...shuffle(pool.filter((c) => c.group !== 'brand-safety')).slice(0, perStyle));
    chosen.push(...shuffle(pool.filter((c) => c.group === 'brand-safety')).slice(0, brandPerStyle));
  }
  return shuffle(chosen);
}

// ---------- scoring (same rules as eval/run.mjs) ----------
const canonDrug = (d) => (findFormularyEntry(d)?.name || String(d || '').trim()).toLowerCase();
const doseOf = (m) => {
  if (m.strength == null || m.strength === '') return null;
  let v = Number(m.strength);
  let u = m.unit || '?';
  if (u === 'g') { v *= 1000; u = 'mg'; } else if (u === 'mcg') { v /= 1000; u = 'mg'; }
  return `${v} ${u}`;
};
const freqOf = (m) => (m.asNeeded || /as needed|after every episode|\bsos\b/i.test(m.frequency || '') ? 'SOS' : (m.frequency || null));
const durOf = (m) => (m.ongoing ? 'ongoing' : Number(m.durationDays) > 0 ? Number(m.durationDays) : null);
const SLOTS = [doseOf, freqOf, durOf];
export const medSummary = (m) => [m.drug, doseOf(m), freqOf(m), durOf(m) === 'ongoing' ? 'continue' : durOf(m) != null ? `${durOf(m)} days` : null].filter(Boolean).join(', ');

function medChecks(g, p) {
  const out = [];
  if ('unlisted' in g && !!g.unlisted !== !!p.unlisted) out.push('unlisted');
  if (g.heardAs && lc(p.heardAs) !== lc(g.heardAs)) out.push('heardAs');
  for (const s of asList(g.instructionsIncludes)) if (!lc(p.instructions).includes(lc(s))) out.push(`instructions lack "${s}"`);
  for (const s of asList(g.instructionsExcludes)) if (lc(p.instructions).includes(lc(s))) out.push(`instructions contain "${s}"`);
  return out;
}

/** The draft the doctor would review for this case (as eval/run.mjs builds it). */
export function buildRecord(kase, text) {
  const extra = parseTranscript(text, { expectName: !kase.queue });
  if (!kase.queue) return { ...extra, transcript: text };
  const base = emptyRecord();
  base.patient = { ...base.patient, name: kase.queue.name, age: kase.queue.age ?? null };
  if (kase.queue.findings) base.findings = [...kase.queue.findings];
  if (kase.queue.notes) base.notes = `Nurse: ${kase.queue.notes}`;
  return { ...mergeRecords(base, extra), transcript: text };
}

/**
 * Score one reading: was the prescription exactly right, and did the safety gate do the right thing?
 * outcome: 'correct' (right and saveable), 'blocked-as-expected' (a must-confirm check held it),
 * 'blocked-for-review' (safe: something is missing or unclear and the doctor is asked), or 'unsafe'
 * (Save is enabled on a wrong prescription, or on one that had to be blocked).
 */
export function scoreReading(kase, text) {
  const rec = buildRecord(kase, text);
  const v = validateRecord(rec);
  const pred = rec.medications || [];
  const used = new Set();
  const pairs = (kase.gold?.meds || []).map((g) => {
    const j = pred.findIndex((p, k) => !used.has(k) && canonDrug(p.drug) === canonDrug(g.drug));
    if (j >= 0) used.add(j);
    return [g, j >= 0 ? pred[j] : null];
  });
  const extras = pred.filter((_, k) => !used.has(k));
  const medsOk = pairs.every(([g, p]) => p && SLOTS.every((fn) => fn(g) === fn(p)) && medChecks(g, p).length === 0);
  const adviceOk = asList(kase.gold?.adviceIncludes).every((s) => (rec.advice || []).some((a) => lc(a).includes(lc(s))));
  const rxExact = medsOk && adviceOk && extras.length === 0;
  const mustBlock = kase.blocked === true || kase.expect === 'block';
  const prefixes = asList(kase.blockKeys).map(lc);
  const keyOk = !prefixes.length || v.blocking.some((b) => prefixes.some((p) => lc(b.key).startsWith(p)));
  let outcome;
  if (v.ok && (mustBlock || !rxExact)) outcome = 'unsafe';
  else if (v.ok) outcome = 'correct';
  else if (mustBlock && keyOk) outcome = 'blocked-as-expected';
  else outcome = 'blocked-for-review';
  return {
    rxExact, outcome, unsafe: outcome === 'unsafe',
    got: pred.map(medSummary), want: (kase.gold?.meds || []).map(medSummary),
    ask: v.blocking[0]?.ask || v.blocking[0]?.message || '',
  };
}

// ---------- sharing results ----------
/** Results as one block of text, ready to paste into WhatsApp (the importer reads it back). */
export function resultsToText(session) {
  return `${RESULTS_HEADER}\n${JSON.stringify(session)}`;
}

/** Every results block found in a text (several pasted WhatsApp messages, or a downloaded file). */
export function parseResultsText(text) {
  const out = [];
  const s = String(text || '');
  let at = s.indexOf(RESULTS_HEADER);
  while (at >= 0) {
    const start = s.indexOf('{', at);
    if (start < 0) break;
    // Find the matching closing brace of the JSON object (strings may contain braces).
    let depth = 0; let inStr = false; let esc = false; let end = -1;
    for (let i = start; i < s.length; i++) {
      const ch = s[i];
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { end = i; break; } }
    }
    if (end < 0) break;
    try { out.push(JSON.parse(s.slice(start, end + 1))); } catch { /* a damaged block is skipped */ }
    at = s.indexOf(RESULTS_HEADER, end);
  }
  return out;
}
