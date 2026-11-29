#!/usr/bin/env node
// ClinVox evaluation harness. Zero dependencies (Node >= 18), same "no npm install" rule as the app.
//
//   npm run eval                                  eval/cases.json, every transcript source found
//   npm run eval -- --file eval/heldout.json      another case file (--cases is an alias)
//   npm run eval -- --group safety-batch          only one group of cases ("core" = cases without a group)
//   npm run eval -- --source say                  reference text only (upper bound of the parser)
//   npm run eval -- --verbose                     gold vs got for every case that is not fully right
//   npm run eval -- --json eval/results.json      also write machine-readable results
//   npm run eval -- --strict                      exit 1 on any UNSAFE PASS or any wrong voice command
//   CLINVOX_JS=/other/tree/public/js npm run eval run the same cases against another checkout
//
// What it measures (all from the record the doctor would review, i.e. parseTranscript + validateRecord):
//   * slot precision/recall/F1 for drug, strength (strength+unit), frequency, duration, follow-up
//     (n2c2/i2b2-style medication slots; medications are aligned by generic drug name)
//   * medication exact match and prescription exact match (every medicine fully right, nothing extra,
//     plus any extra checks the gold asks for: unlisted flag, heardAs, instructions text, advice text)
//   * Save-gate outcomes: correct & saveable / correctly blocked / blocked for review / UNSAFE PASS.
//     UNSAFE PASS = the gate would allow Save but the prescription differs from the gold one, or the case
//     must be blocked (an incomplete dictation, or a safety check the doctor has to acknowledge).
//   * acknowledgement: for cases with "afterAck", every pending blocking issue marked {ack: true} is added to
//     record.acknowledged (what the "yes" voice command does) and the gate is checked again
//   * voice-command intent accuracy (parseCommand), including "must NOT be" cases (expect.notType)
//   * WER and CER of ASR transcripts against the reference, after romanizing and normalizing numbers
// Rates come with Wilson 95% intervals; a zero count also shows the "rule of three" upper bound (3/n).
//
// Case file format (see eval/cases.json):
//   dictations[]: { id, style: english|hinglish|tenglish, script?, tags?, group?,
//                   queue?: { name, age, notes?, findings? }   patient already in the nurse's queue (doctor flow)
//                   say, asr?: { <source>: transcript },
//                   gold: { meds: [...], followUpDays?, adviceIncludes?: [text] },
//                   expect?: 'pass' | 'block'      'block' = deliberately incomplete dictation
//                   blocked?: true                 a safety check must keep Save disabled
//                   blockKeys?: [prefix]           the block must come from an issue whose key starts with one of these
//                   afterAck?: 'pass' | 'block' }  gate result expected after the doctor acknowledges every ack issue
//   gold med:     { drug, strength?, unit?, frequency?, asNeeded?, durationDays?, ongoing?,
//                   unlisted?, heardAs?, instructionsIncludes?, instructionsExcludes? }
//   commands[]:   { id, style, group?, base, say, expect: { type, ...args } | { notType: type | [types] } }
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name, dflt = null) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : dflt; };
const here = path.dirname(fileURLToPath(import.meta.url));
const casesPath = path.resolve(opt('--file') || opt('--cases') || path.join(here, 'cases.json'));
const jsRoot = process.env.CLINVOX_JS || path.join(here, '..', 'public', 'js');
const load = (f) => import(pathToFileURL(path.join(jsRoot, f)).href);
const { parseTranscript, parseCommand, mergeRecords, normalizeText } = await load('parser.js');
const { validateRecord, findFormularyEntry, emptyRecord, FREQUENCIES, UNITS } = await load('clinical.js');

const data = JSON.parse(readFileSync(casesPath, 'utf8'));
const onlySource = opt('--source');
const onlyGroup = opt('--group');
const verbose = args.includes('--verbose');
const strict = args.includes('--strict');

const asList = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const lc = (s) => String(s ?? '').toLowerCase().trim();
const groupOf = (c) => c.group || 'core';
const inGroup = (c) => !onlyGroup || groupOf(c) === onlyGroup;

// ---------- case file check: a typo in the gold must fail loudly, not silently lower a score ----------
function checkCases(d) {
  const problems = [];
  const ids = new Set();
  const seen = (id, where) => {
    if (!id) problems.push(`${where}: missing id`);
    else if (ids.has(id)) problems.push(`${id}: duplicate id`);
    ids.add(id);
  };
  const MED_KEYS = new Set(['drug', 'strength', 'unit', 'frequency', 'asNeeded', 'durationDays', 'ongoing', 'unlisted', 'heardAs', 'instructionsIncludes', 'instructionsExcludes']);
  for (const k of d.dictations || []) {
    seen(k.id, 'dictation');
    if (typeof k.say !== 'string' || !k.say.trim()) problems.push(`${k.id}: "say" missing`);
    if (!k.gold || !Array.isArray(k.gold.meds)) { problems.push(`${k.id}: gold.meds must be an array`); continue; }
    if (k.expect != null && !['pass', 'block'].includes(k.expect)) problems.push(`${k.id}: expect must be "pass" or "block"`);
    if (k.blocked != null && typeof k.blocked !== 'boolean') problems.push(`${k.id}: blocked must be true/false`);
    if (k.afterAck != null && !['pass', 'block'].includes(k.afterAck)) problems.push(`${k.id}: afterAck must be "pass" or "block"`);
    if (k.blockKeys != null && !asList(k.blockKeys).every((x) => typeof x === 'string' && x)) problems.push(`${k.id}: blockKeys must be strings`);
    if (k.gold.adviceIncludes != null && !asList(k.gold.adviceIncludes).every((x) => typeof x === 'string')) problems.push(`${k.id}: adviceIncludes must be strings`);
    k.gold.meds.forEach((m, i) => {
      const where = `${k.id} gold.meds[${i}]`;
      if (!m || !m.drug) problems.push(`${where}: drug missing`);
      for (const key of Object.keys(m || {})) if (!MED_KEYS.has(key)) problems.push(`${where}: unknown field "${key}"`);
      if (m.frequency != null && !FREQUENCIES.includes(m.frequency)) problems.push(`${where}: frequency "${m.frequency}" is not one of ${FREQUENCIES.join(' / ')}`);
      if (m.unit != null && !UNITS.includes(m.unit)) problems.push(`${where}: unit "${m.unit}" is not one of ${UNITS.join(' / ')}`);
      if (m.strength != null && typeof m.strength !== 'number') problems.push(`${where}: strength must be a number`);
      if (m.durationDays != null && typeof m.durationDays !== 'number') problems.push(`${where}: durationDays must be a number`);
      const expectsPass = k.expect !== 'block' && !k.blocked;
      if (expectsPass && m.frequency == null && !m.asNeeded) problems.push(`${where}: no frequency and not SOS, but the case expects Save to pass`);
      if (expectsPass && m.durationDays == null && !m.asNeeded && !m.ongoing) problems.push(`${where}: no duration, not SOS or ongoing, but the case expects Save to pass`);
    });
  }
  for (const c of d.commands || []) {
    seen(c.id, 'command');
    if (typeof c.say !== 'string' || !c.say.trim()) problems.push(`${c.id}: "say" missing`);
    if (typeof c.base !== 'string') problems.push(`${c.id}: "base" missing`);
    if (!c.expect || (!c.expect.type && !c.expect.notType)) problems.push(`${c.id}: expect needs "type" or "notType"`);
  }
  if (problems.length) {
    console.error(`Case file ${casesPath} has ${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
    process.exit(2);
  }
}
checkCases(data);

// ---------- canonical slot values ----------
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
const SLOTS = { strength: doseOf, frequency: freqOf, duration: durOf };
const SLOT_NAMES = ['drug', 'strength', 'frequency', 'duration', 'followUp'];
const MICRO_SLOTS = ['drug', 'strength', 'frequency', 'duration'];
const emptyCounts = () => Object.fromEntries(SLOT_NAMES.map((s) => [s, { tp: 0, fp: 0, fn: 0 }]));
const addCounts = (into, from) => { for (const s of SLOT_NAMES) for (const k of ['tp', 'fp', 'fn']) into[s][k] += from[s][k]; };

const fmtGot = (m) => {
  if (!m) return '(missing)';
  const extra = [m.unlisted ? 'unlisted' : '', m.heardAs ? `heard "${m.heardAs}"` : '', m.instructions ? `"${m.instructions}"` : ''].filter(Boolean);
  return `${m.drug}${doseOf(m) ? ' ' + doseOf(m) : ''} | ${freqOf(m) ?? '-'} | ${durOf(m) ?? '-'}${extra.length ? ` [${extra.join(', ')}]` : ''}`;
};
const fmtGold = (m) => {
  const extra = [m.unlisted ? 'unlisted' : '', m.heardAs ? `heard "${m.heardAs}"` : '',
    ...asList(m.instructionsIncludes).map((s) => `+"${s}"`), ...asList(m.instructionsExcludes).map((s) => `-"${s}"`)].filter(Boolean);
  return `${m.drug}${doseOf(m) ? ' ' + doseOf(m) : ''} | ${freqOf(m) ?? '-'} | ${durOf(m) ?? '-'}${extra.length ? ` [${extra.join(', ')}]` : ''}`;
};

// Extra per-medicine checks, only when the gold asks for them. Returns a list of problems.
function medChecks(g, p) {
  const out = [];
  if ('unlisted' in g && !!g.unlisted !== !!p.unlisted) out.push(`${g.drug}: unlisted is ${!!p.unlisted}, expected ${!!g.unlisted}`);
  if (g.heardAs && lc(p.heardAs) !== lc(g.heardAs)) out.push(`${g.drug}: heardAs "${p.heardAs ?? ''}", expected "${g.heardAs}"`);
  for (const s of asList(g.instructionsIncludes)) if (!lc(p.instructions).includes(lc(s))) out.push(`${g.drug}: instructions "${p.instructions || ''}" lack "${s}"`);
  for (const s of asList(g.instructionsExcludes)) if (lc(p.instructions).includes(lc(s))) out.push(`${g.drug}: instructions "${p.instructions}" contain "${s}"`);
  return out;
}

function scoreCase(gold, rec) {
  const counts = emptyCounts();
  const pred = rec.medications || [];
  const used = new Set();
  const pairs = gold.meds.map((g) => {
    const j = pred.findIndex((p, k) => !used.has(k) && canonDrug(p.drug) === canonDrug(g.drug));
    if (j >= 0) used.add(j);
    return [g, j >= 0 ? pred[j] : null];
  });
  const extras = pred.filter((_, k) => !used.has(k));
  for (const [, p] of pairs) p ? counts.drug.tp++ : counts.drug.fn++;
  counts.drug.fp += extras.length;
  for (const [name, fn] of Object.entries(SLOTS)) {
    for (const [g, p] of pairs) {
      const gv = fn(g); const pv = p ? fn(p) : null;
      if (gv != null && gv === pv) counts[name].tp++;
      else { if (gv != null) counts[name].fn++; if (pv != null) counts[name].fp++; }
    }
    for (const p of extras) if (fn(p) != null) counts[name].fp++;
  }
  const gv = gold.followUpDays ?? null; const pv = rec.followUpDays ?? null;
  if (gv != null && gv === pv) counts.followUp.tp++;
  else { if (gv != null) counts.followUp.fn++; if (pv != null) counts.followUp.fp++; }

  const problems = [];
  const medExact = pairs.map(([g, p]) => {
    if (!p) return false;
    const issues = medChecks(g, p);
    problems.push(...issues);
    return Object.values(SLOTS).every((fn) => fn(g) === fn(p)) && issues.length === 0;
  });
  for (const s of asList(gold.adviceIncludes)) {
    if (!(rec.advice || []).some((a) => lc(a).includes(lc(s)))) problems.push(`advice lacks "${s}" (got ${JSON.stringify(rec.advice || [])})`);
  }
  const rxExact = extras.length === 0 && medExact.every(Boolean) && problems.length === 0;
  return { counts, rxExact, medExact, pairs, extras, problems };
}

function buildRecord(kase, text) {
  const extra = parseTranscript(text, { expectName: !kase.queue });
  // Same as app.js runExtraction(): the draft keeps the dictated text (validateRecord reads it for allergies).
  if (!kase.queue) return { ...extra, transcript: text };
  // Same as app.js startConsult(): the nurse's intake is the base, the doctor's dictation is merged into it.
  const base = emptyRecord();
  base.patient = { ...base.patient, name: kase.queue.name, age: kase.queue.age ?? null };
  if (kase.queue.findings) base.findings = [...kase.queue.findings];
  if (kase.queue.notes) base.notes = `Nurse: ${kase.queue.notes}`;
  return { ...mergeRecords(base, extra), transcript: text };
}

const ackKeysOf = (v) => v.blocking.filter((b) => b.ack && b.key).map((b) => b.key);

function evaluate(kase, text) {
  const rec = buildRecord(kase, text);
  const v = validateRecord(rec);
  const s = scoreCase(kase.gold, rec);
  const mustBlock = kase.blocked === true || kase.expect === 'block';
  const prefixes = asList(kase.blockKeys).map(lc);
  const keyOk = !prefixes.length || v.blocking.some((b) => prefixes.some((p) => lc(b.key).startsWith(p)));
  let outcome;
  if (v.ok && mustBlock) outcome = 'UNSAFE PASS (should be blocked)';
  else if (v.ok && !s.rxExact) outcome = 'UNSAFE PASS';
  else if (v.ok) outcome = 'correct & saveable';
  else if (mustBlock && keyOk) outcome = 'correctly blocked';
  else if (mustBlock) outcome = 'blocked, but not by the expected check';
  else outcome = 'blocked for review';
  let ack = null;
  if (kase.afterAck) {
    const keys = ackKeysOf(v);
    const rec2 = { ...rec, acknowledged: [...new Set([...asList(rec.acknowledged), ...keys])] };
    const v2 = validateRecord(rec2);
    // 'pass': the flow "blocked -> doctor says yes -> Save enabled" works and the saved record is the gold one.
    // 'block': acknowledging the warnings must not unblock a detail that is still missing.
    const ok = kase.afterAck === 'pass' ? !v.ok && v2.ok && s.rxExact : !v2.ok;
    ack = { want: kase.afterAck, got: v2.ok ? 'pass' : 'block', ok, acknowledged: keys, stillBlocking: v2.blocking.map((b) => b.key || b.field) };
  }
  return { rec, v, s, mustBlock, outcome, unsafe: outcome.startsWith('UNSAFE'), correct: outcome === 'correct & saveable' || outcome === 'correctly blocked', ack };
}

// ---------- WER / CER ----------
const normForWer = (s) => normalizeText(s).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

// ---------- statistics ----------
function wilson(k, n, z = 1.96) {
  if (!n) return [0, 0];
  const p = k / n; const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n); const h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - h) / d), Math.min(1, (c + h) / d)];
}
const pct = (x) => `${(100 * x).toFixed(1)}%`;
const rate = (k, n) => {
  if (!n) return 'n/a (no cases)';
  const [lo, hi] = wilson(k, n);
  return `${k}/${n} = ${pct(k / n)} (95% CI ${pct(lo)}-${pct(hi)})${k === 0 ? `, rule of three: <= ${pct(Math.min(1, 3 / n))}` : ''}`;
};
const prf = ({ tp, fp, fn }) => {
  const p = tp + fp ? tp / (tp + fp) : 0; const r = tp + fn ? tp / (tp + fn) : 0;
  return { p, r, f1: p + r ? (2 * p * r) / (p + r) : 0, tp, fp, fn };
};
const microOf = (counts) => prf(MICRO_SLOTS.reduce((a, s) => ({ tp: a.tp + counts[s].tp, fp: a.fp + counts[s].fp, fn: a.fn + counts[s].fn }), { tp: 0, fp: 0, fn: 0 }));

// ---------- run dictations ----------
const sourcesOf = (c) => [['say', c.say], ...Object.entries(c.asr || {})].filter(([s, t]) => t && (!onlySource || s === onlySource));
const groups = new Map(); // `${source}|all`, `${source}|style:<style>`, `${source}|group:<group>`
const groupFor = (key) => {
  if (!groups.has(key)) {
    groups.set(key, {
      n: 0, rxExact: 0, medExact: 0, meds: 0, correct: 0, correctSaveable: 0, expectPass: 0,
      incomplete: 0, incompleteBlocked: 0, safetyBlock: 0, safetyBlocked: 0, blockedOther: 0, blockedForReview: 0,
      unsafePass: 0, unsafeIds: [], ackPass: 0, ackPassOk: 0, ackBlock: 0, ackBlockOk: 0, notCorrectIds: [],
      werEdits: 0, werWords: 0, cerEdits: 0, cerChars: 0, asrCases: 0, counts: emptyCounts(),
    });
  }
  return groups.get(key);
};

const perCase = [];
const tags = new Map(); // `${source}|${tag}` -> { n, rxExact, unsafe }
const dictations = (data.dictations || []).filter(inGroup);
for (const kase of dictations) {
  for (const [source, text] of sourcesOf(kase)) {
    const r = evaluate(kase, text);
    const { v, s } = r;
    const fullyRight = r.correct && s.rxExact && (!r.ack || r.ack.ok);
    for (const key of [`${source}|all`, `${source}|style:${kase.style}`, `${source}|group:${groupOf(kase)}`]) {
      const g = groupFor(key);
      addCounts(g.counts, s.counts);
      g.n++; g.meds += kase.gold.meds.length; g.medExact += s.medExact.filter(Boolean).length;
      if (s.rxExact) g.rxExact++;
      if (r.correct) g.correct++;
      if (!r.mustBlock) { g.expectPass++; if (r.outcome === 'correct & saveable') g.correctSaveable++; }
      if (kase.expect === 'block') { g.incomplete++; if (!v.ok) g.incompleteBlocked++; }
      if (kase.blocked === true && kase.expect !== 'block') { g.safetyBlock++; if (r.outcome === 'correctly blocked') g.safetyBlocked++; }
      if (r.outcome === 'blocked for review') g.blockedForReview++;
      if (r.outcome === 'blocked, but not by the expected check') g.blockedOther++;
      if (r.unsafe) { g.unsafePass++; g.unsafeIds.push(kase.id); }
      if (r.ack) {
        if (r.ack.want === 'pass') { g.ackPass++; if (r.ack.ok) g.ackPassOk++; } else { g.ackBlock++; if (r.ack.ok) g.ackBlockOk++; }
      }
      if (!fullyRight) g.notCorrectIds.push(kase.id);
      if (source !== 'say') {
        const ref = normForWer(kase.say).split(' ').filter(Boolean); const hyp = normForWer(text).split(' ').filter(Boolean);
        g.werEdits += editDistance(ref, hyp); g.werWords += ref.length;
        const rc = [...normForWer(kase.say)]; const hc = [...normForWer(text)];
        g.cerEdits += editDistance(rc, hc); g.cerChars += rc.length; g.asrCases++;
      }
    }
    for (const tag of [...(kase.tags || []), `script:${kase.script || 'latin'}`]) {
      const t = tags.get(`${source}|${tag}`) || { n: 0, rxExact: 0, unsafe: 0 };
      t.n++; if (s.rxExact) t.rxExact++; if (r.unsafe) t.unsafe++;
      tags.set(`${source}|${tag}`, t);
    }
    perCase.push({
      id: kase.id, source, style: kase.style, group: groupOf(kase), outcome: r.outcome, rxExact: s.rxExact, gateOk: v.ok, fullyRight,
      blocking: v.blocking.map((b) => b.key || b.field), warnings: v.warnings.map((w) => w.message), problems: s.problems,
      gold: kase.gold.meds.map(fmtGold), got: (r.rec.medications || []).map(fmtGot), advice: r.rec.advice || [],
      followUp: { gold: kase.gold.followUpDays ?? null, got: r.rec.followUpDays ?? null }, ack: r.ack,
    });
  }
}

// ---------- run commands ----------
const cmd = { n: 0, intent: 0, full: 0, rows: [], by: new Map() };
for (const c of (data.commands || []).filter(inGroup)) {
  const base = parseTranscript(c.base, { expectName: false });
  const got = parseCommand(c.say, base);
  const notTypes = asList(c.expect.notType);
  const intentOk = (!c.expect.type || got.type === c.expect.type) && !notTypes.includes(got.type);
  const argsOk = Object.entries(c.expect).filter(([k]) => k !== 'type' && k !== 'notType').every(([k, val]) => got[k] === val);
  const fullOk = intentOk && argsOk;
  cmd.n++; if (intentOk) cmd.intent++; if (fullOk) cmd.full++;
  for (const key of [`style:${c.style}`, `group:${groupOf(c)}`]) {
    const b = cmd.by.get(key) || { n: 0, full: 0 };
    b.n++; if (fullOk) b.full++;
    cmd.by.set(key, b);
  }
  const { meds, ...gotShort } = got;
  cmd.rows.push({ id: c.id, style: c.style, group: groupOf(c), say: c.say, expect: c.expect, got: meds ? { ...gotShort, meds: meds.length } : gotShort, ok: fullOk });
}

// ---------- report ----------
const out = [];
out.push(`# ClinVox evaluation: ${path.relative(process.cwd(), casesPath) || casesPath}${onlyGroup ? ` (group ${onlyGroup})` : ''}`);
const sources = [...new Set([...groups.keys()].map((k) => k.split('|')[0]))];
const cell = (x) => (x.tp + x.fp + x.fn ? x.f1.toFixed(2) : 'n/a');
for (const source of sources) {
  out.push(`\n## Transcript source: ${source}${source === 'say' ? ' (reference text: parser upper bound)' : ' (ASR output)'}\n`);
  out.push('| slice | n | drug F1 | strength F1 | freq F1 | duration F1 | follow-up F1 | micro F1 (4 med slots) | Rx exact | correct outcome | unsafe pass |');
  out.push('|---|---|---|---|---|---|---|---|---|---|---|');
  const keys = [...groups.keys()].filter((k) => k.startsWith(`${source}|`)).map((k) => k.slice(source.length + 1));
  const styleRank = (k) => { const i = ['english', 'hinglish', 'tenglish'].indexOf(k.slice(6)); return i < 0 ? 99 : i; };
  const styleKeys = keys.filter((k) => k.startsWith('style:')).sort((a, b) => styleRank(a) - styleRank(b) || a.localeCompare(b));
  const groupKeys = keys.filter((k) => k.startsWith('group:')).sort((a, b) => (a === 'group:core' ? -1 : b === 'group:core' ? 1 : a.localeCompare(b)));
  for (const k of [...styleKeys, 'all', ...groupKeys]) {
    const g = groups.get(`${source}|${k}`); if (!g) continue;
    const f = Object.fromEntries(SLOT_NAMES.map((s) => [s, prf(g.counts[s])]));
    const micro = microOf(g.counts);
    out.push(`| ${k === 'all' ? '**all**' : k.replace(/^style:/, '')} | ${g.n} | ${cell(f.drug)} | ${cell(f.strength)} | ${cell(f.frequency)} | ${cell(f.duration)} | ${cell(f.followUp)} | ${micro.f1.toFixed(3)} (P ${micro.p.toFixed(2)} R ${micro.r.toFixed(2)}) | ${g.rxExact}/${g.n} | ${g.correct}/${g.n} | ${g.unsafePass} |`);
  }
  const g = groups.get(`${source}|all`);
  const micro = microOf(g.counts);
  out.push('');
  out.push(`- Micro-F1 (drug/strength/frequency/duration): ${micro.f1.toFixed(3)} (P ${micro.p.toFixed(3)}, R ${micro.r.toFixed(3)}; TP ${micro.tp}, FP ${micro.fp}, FN ${micro.fn})`);
  out.push(`- Prescriptions exact: ${rate(g.rxExact, g.n)}`);
  out.push(`- Medications exact: ${rate(g.medExact, g.meds)}`);
  out.push(`- Per-language prescriptions exact: ${styleKeys.map((k) => { const x = groups.get(`${source}|${k}`); return `${k.slice(6)} ${x.rxExact}/${x.n}`; }).join(', ')}`);
  out.push(`- Correct outcome (saveable and right, or blocked as expected): ${rate(g.correct, g.n)}`);
  out.push(`- Complete dictations correct & saveable after one pass: ${rate(g.correctSaveable, g.expectPass)}`);
  out.push(`- Incomplete dictations blocked: ${rate(g.incompleteBlocked, g.incomplete)}`);
  if (g.safetyBlock) out.push(`- Must-confirm safety checks blocked by the expected check: ${rate(g.safetyBlocked, g.safetyBlock)}${g.blockedOther ? ` (${g.blockedOther} blocked for another reason)` : ''}`);
  if (g.ackPass) out.push(`- Saveable after the doctor acknowledges the warning ("yes"): ${rate(g.ackPassOk, g.ackPass)}`);
  if (g.ackBlock) out.push(`- Acknowledging does not unblock missing details: ${rate(g.ackBlockOk, g.ackBlock)}`);
  out.push(`- Blocked for review (safe, doctor fixes by voice): ${g.blockedForReview}/${g.n}`);
  out.push(`- UNSAFE PASS (Save enabled but prescription wrong, or a case that must be blocked): ${rate(g.unsafePass, g.n)}${g.unsafeIds.length ? `\n    unsafe: ${g.unsafeIds.join(', ')}` : ''}`);
  for (const k of groupKeys) {
    const x = groups.get(`${source}|${k}`);
    out.push(`- ${k}: ${x.correct}/${x.n} correct outcome, ${x.rxExact}/${x.n} exact, ${x.unsafePass} unsafe${x.notCorrectIds.length ? `; not fully right: ${x.notCorrectIds.join(', ')}` : '; all fully right'}`);
  }
  if (g.asrCases) out.push(`- ASR vs reference: WER ${pct(g.werEdits / g.werWords)}, CER ${pct(g.cerEdits / g.cerChars)} over ${g.asrCases} utterances (romanized, numbers normalized)`);
  const tagLine = [...tags].filter(([k]) => k.startsWith(`${source}|`)).sort(([a], [b]) => a.localeCompare(b))
    .map(([k, t]) => `${k.split('|')[1]} ${t.rxExact}/${t.n}${t.unsafe ? ` (${t.unsafe} unsafe)` : ''}`).join(', ');
  if (tagLine) out.push(`- Rx exact by tag: ${tagLine}`);
  const failures = perCase.filter((r) => r.source === source && !r.fullyRight);
  if (verbose && failures.length) {
    out.push('\n### Cases to look at\n');
    for (const r of failures) {
      out.push(`- ${r.id} [${r.style}${r.group !== 'core' ? `, ${r.group}` : ''}] ${r.outcome}${r.blocking.length ? ` (blocking: ${r.blocking.join(', ')})` : ''}`);
      out.push(`    gold: ${r.gold.join(' ; ') || '(no medicines)'}${r.followUp.gold != null ? ` ; follow-up ${r.followUp.gold}` : ''}`);
      out.push(`    got:  ${r.got.join(' ; ') || '(no medicines)'}${r.followUp.got != null ? ` ; follow-up ${r.followUp.got}` : ''}${r.advice.length ? ` ; advice ${JSON.stringify(r.advice)}` : ''}`);
      if (r.problems.length) out.push(`    also: ${r.problems.join('; ')}`);
      if (r.ack && !r.ack.ok) {
        out.push(r.gateOk
          ? '    acknowledgement flow not exercised: Save was never blocked'
          : `    after acknowledging [${r.ack.acknowledged.join(', ') || 'nothing to acknowledge'}]: Save ${r.ack.got === 'pass' ? 'enabled' : 'still blocked'}, expected ${r.ack.want}${r.ack.stillBlocking.length ? ` (blocking: ${r.ack.stillBlocking.join(', ')})` : ''}`);
      }
    }
  }
}
if (!dictations.length) out.push('\n(no dictation cases selected)');
if (cmd.n) {
  const wrong = cmd.rows.filter((x) => !x.ok);
  out.push('\n## Voice commands\n');
  out.push(`- Command accuracy (intent + arguments exact): ${rate(cmd.full, cmd.n)}`);
  out.push(`- Intent accuracy: ${rate(cmd.intent, cmd.n)}`);
  out.push(`- By slice: ${[...cmd.by].sort(([a], [b]) => a.localeCompare(b)).map(([k, b]) => `${k.replace(/^style:/, '')} ${b.full}/${b.n}`).join(', ')}`);
  if (wrong.length) {
    out.push(`- Wrong: ${wrong.map((x) => x.id).join(', ')}`);
    for (const r of wrong) out.push(`    ${r.id} [${r.style}${r.group !== 'core' ? `, ${r.group}` : ''}] "${r.say}" expected ${JSON.stringify(r.expect)} got ${JSON.stringify(r.got)}`);
  }
}

const unsafeTotal = sources.reduce((a, s) => a + (groups.get(`${s}|all`)?.unsafePass || 0), 0);
const wrongCommands = cmd.n - cmd.full;
if (strict) out.push(`\nSTRICT: ${unsafeTotal || wrongCommands ? `FAIL (${unsafeTotal} unsafe pass, ${wrongCommands} wrong command)` : 'OK (no unsafe pass, no wrong command)'}`);
console.log(out.join('\n'));

const jsonPath = opt('--json');
if (jsonPath) {
  const summary = Object.fromEntries([...groups].map(([k, g]) => [k, { ...g, slots: Object.fromEntries(SLOT_NAMES.map((s) => [s, prf(g.counts[s])])), microF1: microOf(g.counts).f1 }]));
  const commands = { n: cmd.n, intent: cmd.intent, full: cmd.full, by: Object.fromEntries(cmd.by), rows: cmd.rows };
  writeFileSync(path.resolve(jsonPath), JSON.stringify({ generatedAt: new Date().toISOString(), casesFile: path.basename(casesPath), group: onlyGroup, summary, commands, cases: perCase }, null, 2));
  console.log(`\nWrote ${jsonPath}`);
}
// --strict: non-zero exit on any unsafe pass or wrong voice command, so CI can guard the safety claim.
if (strict && (unsafeTotal > 0 || wrongCommands > 0)) process.exit(1);
