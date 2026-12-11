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

// ---------- Part B: test cases run in the ClinVox app ----------
/**
 * Part B: short tests a tester runs in the ClinVox app as the doctor, then marks on the tester page. The
 * tester guide (the "Test ClinVox: tester guide and test cases" doc) lists the same tests: change both.
 * The `core` tests come first; the rest are for testers with time to spare.
 */
export const TEST_CASES = [
  {
    id: 'TC1', core: true, title: 'Simple prescription, saved by voice',
    say: [{ text: 'Patient Anil, 40, fever and body pain for two days; Paracetamol 650 mg three times a day for three days.' }],
    steps: 'Tap Walk-in (no intake). Tap the mic, say the line, then tap the mic again: the review screen opens by itself. Tap 🎙 Speak and say “save”.',
    expect: 'The review shows Paracetamol 650 mg, three times daily, 3 days, and a green “Ready to save”. After “save” you are back on the desk, with Anil at the top of Today’s prescriptions marked “Confirmed by voice”.',
  },
  {
    id: 'TC2', core: true, title: 'Missing duration, answered by voice',
    say: [{ text: 'Patient Kiran, 27, sore throat for two days; Amoxicillin 500 three times a day, warm salt water gargles.' }],
    steps: 'Walk-in, tap the mic, say the line, tap the mic again. On the review screen tap 🎙 Speak and say “five days”, then 🎙 Speak again and say “save”.',
    expect: 'First a red “Amoxicillin: duration missing”, and the save button is grey. After “five days” the duration shows 5 days, the red line goes, and “save” works.',
  },
  {
    id: 'TC3', core: true, title: 'Look-alike brand: Oleanz in a blood-pressure visit',
    say: [{ text: 'Patient (your first name), 56, BP 160 by 100, hypertension. Oleanz 20 mg once daily, continue.' }],
    steps: 'Walk-in, tap the mic, say the line with your own first name, tap the mic again. Tap 🔊 Read back and listen. Tap 🎙 Speak and say “change it to Olvance”, then 🎙 Speak and say “save”.',
    expect: 'A warning says Oleanz is olanzapine, for mental illness, and asks “Did you mean Olvance (olmesartan)?” The read-back asks the same. After “change it to Olvance” the medicine shows Olmesartan (Olvance), for blood pressure, and “save” works.',
  },
  {
    id: 'TC4', core: true, title: 'One brand name, two medicines: Linamac',
    say: [{ text: 'Patient Gopal, 60, diabetes, sugar 220. Linamac 5 mg once daily, continue.' }],
    steps: 'Walk-in, tap the mic, say the line, tap the mic again. Read the warning, tap I’ve checked, then ✓ Save & send to nurse.',
    expect: 'A warning says Linamac is the brand name of two medicines: linagliptin, for blood sugar, and lenalidomide, a cancer medicine. Save stays grey until you tap I’ve checked.',
  },
  {
    id: 'TC5', core: true, title: 'Pharmacist check catches a sound-alike',
    say: [],
    steps: 'On the desk, under Today’s prescriptions, open the one with your name (from TC3). Tap 💊 Pharmacist check, type “Oleanz 20” and tap Check. Then type “Olvance 20” and tap Check.',
    expect: '“Oleanz 20” gives STOP: the two only sound alike. “Olvance 20” gives OK: Olmesartan 20 mg matches. You can also tap 🎙 Speak in that box and say it.',
  },
  {
    id: 'TC6', core: false, title: 'Penicillin allergy',
    say: [{ text: 'Patient Meena, 30, allergic to penicillin, sore throat for three days; Augmentin 625 mg twice daily for five days.' }],
    steps: 'Walk-in, tap the mic, say the line, tap the mic again. Read the warning, then tap Discard twice instead of saving.',
    expect: 'A warning says the patient is allergic to penicillin, and Amoxicillin + Clavulanic acid (Augmentin) is a penicillin. Save stays grey unless a doctor taps I’ve checked.',
  },
  {
    id: 'TC7', core: false, title: 'Your language: Hindi + English or Telugu + English',
    say: [
      { label: 'Hindi + English', text: 'Sunita, 35 saal, do din se pet dard aur ulti; Ondansetron 4 mg BD for two days, ORS after every episode, follow up in two days.' },
      { label: 'Telugu + English', text: 'Lakshmi garu, 58, sugar levels ekkuva ga unnayi, BP normal; Metformin 500 mg twice daily after food continue cheyyandi, review in two weeks.' },
    ],
    steps: 'Walk-in. Set Language to Hindi + English or Telugu + English, tap the mic, say that line, tap the mic again.',
    expect: 'Hindi + English: Ondansetron 4 mg twice daily for 2 days, and ORS as needed. Telugu + English: Metformin 500 mg twice daily, continued; a yellow note that Metformin sounds like Metronidazole is expected.',
  },
  {
    id: 'TC8', core: false, title: 'Hands-free, best on a laptop with a headset',
    say: [],
    steps: 'On the desk tap 🎙 Hands-free. Say “ClinVox, new patient”, then the TC1 line, then “done”. Listen to the read-back and say “save”. Tap 🎙 Hands-free again to turn it off.',
    expect: 'No taps needed once hands-free is on: the dictation starts, stops on “done”, is read back, and “save” sends it to the nurse.',
  },
  {
    id: 'TC9', core: false, title: 'Explain to the patient, with a check question',
    say: [
      { label: 'First answer, wrong on purpose', text: 'Telugu: okasari · Hindi: ek baar · English: once' },
      { label: 'Then the right answer', text: 'Telugu: moodu sarlu · Hindi: teen baar · English: three times' },
    ],
    steps: 'Open Anil’s prescription from TC1 (Today’s prescriptions). Tap 🗣 Explain to patient, pick Telugu, Hindi or English, tap ▶ Explain and ask. When it asks how many times a day, give the wrong answer, then the right one.',
    expect: 'It reads each medicine aloud in that language, asks “how many times a day for Paracetamol?”, corrects the wrong answer and explains again, accepts the right one, and the prescription then says “understood ✓”. If your browser has no voice for that language, it says so on screen.',
  },
  {
    id: 'TC10', core: false, title: 'Wispr Flow mode (a laptop with Wispr Flow installed)',
    say: [{ text: 'The TC1 line, then “done”.' }],
    steps: 'Walk-in, tap ⌨ Dictate with Wispr Flow, then use your Flow shortcut and say the line. On the review screen, Flow “change it to 5 days” into the command box.',
    expect: 'Flow types the line into the box and ClinVox structures it by itself when you say “done”; the command from the box is applied; after saving, the prescription says “dictated with Wispr Flow + ClinVox”.',
  },
];

/** How a tester marks a Part B test. */
export const SCENARIO_RESULTS = { pass: 'Worked', fail: 'Didn’t work', skip: 'Didn’t try' };

/** One id per tester name ("Priya S" → "priya-s"), as the importer files readings. */
export const testerKey = (name) => String(name || 'anon').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'anon';

/**
 * Each tester's latest Part B mark per test, across every results block they sent (a tester may send
 * after Part A and again after Part B). A note typed without a mark is kept, with result null.
 */
export function latestScenarios(sessions) {
  const best = new Map();
  for (const s of sessions) {
    for (const [tc, m] of Object.entries(s?.scenarios || {})) {
      if (!m || !(m.result in SCENARIO_RESULTS || m.note)) continue;
      const key = `${testerKey(s.tester)}|${tc}`;
      const prev = best.get(key);
      if (prev && String(m.at || '') < String(prev.at || '')) continue;
      best.set(key, { tester: testerKey(s.tester), mic: s.mic || '', tc, result: m.result in SCENARIO_RESULTS ? m.result : null, note: String(m.note || '').trim(), at: m.at || '' });
    }
  }
  const order = new Map(TEST_CASES.map((t, i) => [t.id, i]));
  return [...best.values()].sort((a, b) => a.tester.localeCompare(b.tester) || (order.get(a.tc) ?? 99) - (order.get(b.tc) ?? 99));
}

/**
 * Rows as CSV text, columns in the given order. Quotes what needs quoting, and a cell that starts like a
 * formula (= + @) gets a leading apostrophe, so a tester's note is never run as a spreadsheet formula.
 */
export function toCsv(rows, columns) {
  const cell = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+@]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `${[columns.map(cell).join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\n')}\n`;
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
