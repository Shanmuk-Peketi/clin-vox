// ClinVox: clinical vocabulary, demo formulary, safety checks and text builders.
// Pure functions only (no DOM), so the same code runs in the browser, the server and the tests.
// The formulary is a small prototype list of common Indian OPD medicines, not a drug database.

import {
  maxDoseIssue, frequencyIssue, findAllergies, allergyConflict, childContext, childDoseIssue,
  dosesPerDay, tabletsPerDose, DOSE_LIMITS, ALLERGY_CLASSES,
} from './limits.js';
import { romanizeIndic } from './translit.js';

export const FORMULARY = [
  { name: 'Paracetamol', aliases: ['paracetamol', 'acetaminophen', 'pcm', 'dolo', 'crocin', 'calpol'], strengths: [500, 650, 1000], unit: 'mg' },
  { name: 'Azithromycin', aliases: ['azithromycin', 'azithro', 'azee', 'azithral'], strengths: [250, 500], unit: 'mg' },
  { name: 'Amoxicillin', aliases: ['amoxicillin', 'amoxycillin', 'amox', 'mox'], strengths: [250, 500], unit: 'mg' },
  { name: 'Amoxicillin + Clavulanic acid', aliases: ['augmentin', 'amoxiclav', 'co-amoxiclav'], strengths: [375, 625, 1000], unit: 'mg' },
  { name: 'Cefixime', aliases: ['cefixime', 'zifi', 'taxim-o'], strengths: [100, 200, 400], unit: 'mg' },
  { name: 'Ciprofloxacin', aliases: ['ciprofloxacin', 'cipro', 'ciplox'], strengths: [250, 500, 750], unit: 'mg' },
  { name: 'Doxycycline', aliases: ['doxycycline', 'doxy'], strengths: [100], unit: 'mg' },
  { name: 'Metronidazole', aliases: ['metronidazole', 'metrogyl', 'flagyl'], strengths: [200, 400], unit: 'mg' },
  { name: 'Ondansetron', aliases: ['ondansetron', 'ondem', 'emeset'], strengths: [4, 8], unit: 'mg' },
  { name: 'Domperidone', aliases: ['domperidone', 'domstal'], strengths: [10], unit: 'mg' },
  { name: 'Pantoprazole', aliases: ['pantoprazole', 'pantop', 'pan', 'medzol'], strengths: [20, 40], unit: 'mg' },
  { name: 'Omeprazole', aliases: ['omeprazole', 'omez'], strengths: [20, 40], unit: 'mg' },
  { name: 'Cetirizine', aliases: ['cetirizine', 'cetzine', 'okacet'], strengths: [10], unit: 'mg' },
  { name: 'Levocetirizine', aliases: ['levocetirizine', 'levocet'], strengths: [5], unit: 'mg' },
  { name: 'Montelukast', aliases: ['montelukast', 'montair', 'montek'], strengths: [4, 5, 10], unit: 'mg' },
  { name: 'Salbutamol', aliases: ['salbutamol', 'asthalin'], strengths: [2, 4], unit: 'mg' },
  { name: 'Ibuprofen', aliases: ['ibuprofen', 'brufen'], strengths: [200, 400, 600], unit: 'mg' },
  { name: 'Diclofenac', aliases: ['diclofenac', 'voveran'], strengths: [50, 75, 100], unit: 'mg' },
  { name: 'Tramadol', aliases: ['tramadol'], strengths: [50, 100], unit: 'mg' },
  { name: 'Prednisolone', aliases: ['prednisolone', 'wysolone'], strengths: [5, 10, 20, 40], unit: 'mg' },
  { name: 'Metformin', aliases: ['metformin', 'glycomet'], strengths: [500, 850, 1000], unit: 'mg' },
  { name: 'Glimepiride', aliases: ['glimepiride', 'amaryl'], strengths: [1, 2, 4], unit: 'mg' },
  { name: 'Amlodipine', aliases: ['amlodipine', 'amlong', 'amlopres'], strengths: [2.5, 5, 10], unit: 'mg' },
  { name: 'Telmisartan', aliases: ['telmisartan', 'telma'], strengths: [20, 40, 80], unit: 'mg' },
  { name: 'Atorvastatin', aliases: ['atorvastatin', 'atorva'], strengths: [10, 20, 40, 80], unit: 'mg' },
  { name: 'Hydroxyzine', aliases: ['hydroxyzine', 'atarax'], strengths: [10, 25], unit: 'mg' },
  { name: 'Hydralazine', aliases: ['hydralazine'], strengths: [25, 50], unit: 'mg' },
  { name: 'Clonazepam', aliases: ['clonazepam'], strengths: [0.25, 0.5, 1, 2], unit: 'mg' },
  { name: 'Clonidine', aliases: ['clonidine'], strengths: [0.1, 0.2], unit: 'mg' },
  { name: 'Vitamin D3', aliases: ['vitamin d3', 'cholecalciferol'], strengths: [60000], unit: 'IU' },
  // Indian brand names that collide (The Lancet Regional Health - Southeast Asia, 2024, "Look-alike, sound-alike
  // (LASA) drugs in India"): Olvance (olmesartan, blood pressure) sounds like Oleanz (olanzapine, an antipsychotic),
  // and "Linamac" is sold for both linagliptin (diabetes) and lenalidomide (cancer). See SOUND_ALIKE and SHARED_BRANDS.
  { name: 'Olmesartan', aliases: ['olmesartan', 'olvance'], strengths: [10, 20, 40], unit: 'mg' },
  { name: 'Olanzapine', aliases: ['olanzapine', 'oleanz'], strengths: [2.5, 5, 7.5, 10, 15, 20], unit: 'mg' },
  { name: 'Linagliptin', aliases: ['linagliptin', 'linamac'], strengths: [5], unit: 'mg' },
  // Fixed-dose combinations: the brand names one product with two drugs, so it must never be saved as
  // just one of them ("Pan D" is not Pantoprazole). The strength is the first drug's, as doctors say it ("Pan D 40").
  { name: 'Pantoprazole + Domperidone', aliases: ['pan d', 'pan-d', 'pan di', 'pain di', 'paan di', 'pantop d', 'pantop-d', 'pantoprazole domperidone', 'pantoprazole with domperidone', 'pantoprazole plus domperidone'], strengths: [40], unit: 'mg' },
  { name: 'Pantoprazole + Domperidone SR', aliases: ['pan dsr', 'pan-dsr', 'pan d sr', 'pantop dsr', 'pantop-dsr'], strengths: [40], unit: 'mg' },
  { name: 'Montelukast + Levocetirizine', aliases: ['montair lc', 'montair-lc', 'montek lc', 'montek-lc', 'montelukast lc', 'levocet m', 'levocet-m', 'montelukast levocetirizine', 'montelukast with levocetirizine', 'montelukast plus levocetirizine'], strengths: [4, 10], unit: 'mg' },
  { name: 'Ibuprofen + Paracetamol', aliases: ['combiflam', 'ibuprofen paracetamol', 'ibuprofen with paracetamol', 'ibuprofen plus paracetamol'], strengths: [400], unit: 'mg' },
  { name: 'Telmisartan + Hydrochlorothiazide', aliases: ['telma h', 'telma-h', 'telmisartan hydrochlorothiazide', 'telmisartan with hydrochlorothiazide'], strengths: [40, 80], unit: 'mg' },
  { name: 'Telmisartan + Amlodipine', aliases: ['telma am', 'telma-am', 'telmisartan amlodipine', 'telmisartan with amlodipine'], strengths: [40, 80], unit: 'mg' },
  { name: 'ORS', aliases: ['ors', 'oral rehydration solution', 'electral'], strengths: [], unit: 'sachet', noStrength: true },
];

// What a combination brand holds, in mg per tablet, for each strength the doctor says (the first medicine's,
// as on the strip: "Combiflam 400" is ibuprofen 400 mg + paracetamol 325 mg). Used to catch the same medicine
// in two products ("Dolo 650" and "Combiflam") and its total a day across them.
export const COMBINATIONS = {
  'Ibuprofen + Paracetamol': { 400: { Ibuprofen: 400, Paracetamol: 325 } }, // Combiflam
  'Pantoprazole + Domperidone': { 40: { Pantoprazole: 40, Domperidone: 10 } }, // Pan D
  'Pantoprazole + Domperidone SR': { 40: { Pantoprazole: 40, Domperidone: 30 } }, // Pan DSR
  'Montelukast + Levocetirizine': { 10: { Montelukast: 10, Levocetirizine: 5 }, 4: { Montelukast: 4, Levocetirizine: 2.5 } }, // Montair LC, LC Kid
  'Telmisartan + Hydrochlorothiazide': { 40: { Telmisartan: 40, Hydrochlorothiazide: 12.5 }, 80: { Telmisartan: 80, Hydrochlorothiazide: 12.5 } }, // Telma H
  'Telmisartan + Amlodipine': { 40: { Telmisartan: 40, Amlodipine: 5 }, 80: { Telmisartan: 80, Amlodipine: 5 } }, // Telma AM
  'Amoxicillin + Clavulanic acid': { 375: { Amoxicillin: 250, 'Clavulanic acid': 125 }, 625: { Amoxicillin: 500, 'Clavulanic acid': 125 }, 1000: { Amoxicillin: 875, 'Clavulanic acid': 125 } }, // Augmentin
};

// Look-alike / sound-alike pairs that a busy doctor (or a speech engine) can confuse.
export const SOUND_ALIKE = [
  ['Metformin', 'Metronidazole'],
  ['Hydroxyzine', 'Hydralazine'],
  ['Clonazepam', 'Clonidine'],
  ['Tramadol', 'Trazodone'],
  ['Prednisolone', 'Prednisone'],
  ['Glimepiride', 'Glipizide'],
  ['Olmesartan', 'Olanzapine'], // Olvance vs Oleanz
];

// ---------- brand safety (look-alike / sound-alike names) ----------
// What each formulary medicine is for, in plain words. Printed on the prescription next to the medicine
// ("for blood pressure") so the pharmacist and the patient can tell sound-alike brands apart, as the
// Lancet LASA authors recommend (generic name plus indication on every prescription).
export const USES = {
  Paracetamol: 'fever or pain', Azithromycin: 'infection', Amoxicillin: 'infection',
  'Amoxicillin + Clavulanic acid': 'infection', Cefixime: 'infection', Ciprofloxacin: 'infection', Doxycycline: 'infection',
  Metronidazole: 'infection or loose motions', Ondansetron: 'vomiting', Domperidone: 'vomiting or bloating',
  Pantoprazole: 'acidity', Omeprazole: 'acidity', Cetirizine: 'allergy or cold', Levocetirizine: 'allergy or cold',
  Montelukast: 'allergy or asthma', Salbutamol: 'breathing (asthma)', Ibuprofen: 'pain or fever', Diclofenac: 'pain',
  Tramadol: 'pain', Prednisolone: 'swelling or allergy (steroid)', Metformin: 'blood sugar', Glimepiride: 'blood sugar',
  Amlodipine: 'blood pressure', Telmisartan: 'blood pressure', Atorvastatin: 'cholesterol', Hydroxyzine: 'itching or anxiety',
  Hydralazine: 'blood pressure', Clonazepam: 'anxiety or fits', Clonidine: 'blood pressure', 'Vitamin D3': 'vitamin D',
  Olmesartan: 'blood pressure', Olanzapine: 'mental illness (antipsychotic)', Linagliptin: 'blood sugar',
  'Pantoprazole + Domperidone': 'acidity', 'Pantoprazole + Domperidone SR': 'acidity',
  'Montelukast + Levocetirizine': 'allergy or cold', 'Ibuprofen + Paracetamol': 'pain or fever',
  'Telmisartan + Hydrochlorothiazide': 'blood pressure', 'Telmisartan + Amlodipine': 'blood pressure',
  ORS: 'loose motions or dehydration',
};

/** What a medicine is for ("blood pressure"), or '' when it is not in the list. */
export function useOf(drugName) {
  const entry = findFormularyEntry(drugName);
  return entry ? USES[entry.name] || '' : '';
}

// One brand name, different medicines from different companies (Lancet LASA examples). Saying the brand is
// ambiguous: the doctor confirms which medicine is meant, and the prescription prints the generic name.
export const SHARED_BRANDS = {
  linamac: { also: 'lenalidomide, a cancer medicine', alsoDrug: 'lenalidomide' },
  medzol: { also: 'midazolam, a sedative', alsoDrug: 'midazolam' },
};

// The sound-alike brand of a brand, for the question "Did you mean Olvance?".
const LASA_BRANDS = { olvance: 'Oleanz', oleanz: 'Olvance' };

// Brand names (not abbreviations like "pcm" or synonyms like "acetaminophen") shown on the prescription in
// brackets after the generic name, so the pharmacist can match the box the patient knows.
const BRAND_NAMES = new Set([
  'dolo', 'crocin', 'calpol', 'azee', 'azithral', 'augmentin', 'zifi', 'taxim-o', 'ciplox', 'metrogyl', 'flagyl',
  'ondem', 'emeset', 'domstal', 'pan', 'pantop', 'omez', 'cetzine', 'okacet', 'levocet', 'montair', 'montek',
  'asthalin', 'brufen', 'voveran', 'wysolone', 'glycomet', 'amaryl', 'amlong', 'amlopres', 'telma', 'atorva',
  'atarax', 'electral', 'combiflam', 'pan d', 'pan-d', 'pantop d', 'pantop-d', 'pan dsr', 'pan-dsr', 'pan d sr',
  'pantop dsr', 'pantop-dsr', 'montair lc', 'montair-lc', 'montek lc', 'montek-lc', 'levocet m', 'levocet-m',
  'telma h', 'telma-h', 'telma am', 'telma-am', 'olvance', 'oleanz', 'linamac', 'medzol',
]);

/** The brand the doctor said for this medicine ("Dolo" for Paracetamol), or '' if a generic name was said. */
export function brandOf(m) {
  const said = str(m?.spoken).toLowerCase().trim();
  const entry = findFormularyEntry(m?.drug);
  if (!said || !entry || !BRAND_NAMES.has(said) || !entry.aliases.includes(said)) return '';
  return said.replace(/(^|[\s-])([a-z])/g, (x, p, c) => p + c.toUpperCase()).replace(/\b(Lc|Am|Dsr|Sr)\b/g, (x) => x.toUpperCase());
}

// What the visit is about, read from the complaints, findings, diagnosis, notes and the dictation itself.
// A drug whose sound-alike fits the visit better than the drug itself is the classic LASA error
// ("Oleanz" heard for "Olvance" in a patient with high blood pressure): the doctor must confirm it.
const USE_CONTEXT = {
  bp: [
    /\b(?:hypertension|hypertensive|htn|raktapotu|raktchap)\b/,
    /\b(?:high|raised|elevated|uncontrolled)\s+(?:bp|blood pressure)\b/,
    /\b(?:bp|blood pressure|pressure)\s+(?:is\s+)?(?:high|ekkuva|ekkuvaga|ekkuva\s+ga|zyada|jyada|raised|elevated|uncontrolled|perigindi)\b/,
    (t) => [...t.matchAll(/\b(?:bp|blood pressure)\s*(?:is\s*)?(\d{2,3})\s*(?:\/|by|over)\s*\d{2,3}/g)].some((x) => Number(x[1]) >= 140),
  ],
  sugar: [/\b(?:diabetes|diabetic|dm|t2dm|glucose|hba1c|madhumeham|madhumeh)\b/, /\bsugars?\b(?!\s+(?:is\s+|levels?\s+)?(?:normal|ok|fine|controlled))/],
  psych: [/\b(?:schizophrenia|psychosis|psychotic|bipolar|mania|manic|hallucinations?|delusions?)\b/],
  infection: [/\b(?:infections?|diarrhoea|diarrhea|loose\s+(?:motions?|stools?)|dysentery|amoebic|amoebiasis|giardia|discharge|dast|virechanalu|virechanam)\b/],
  itch: [/\b(?:itching|itch|itchy|urticaria|pruritus|khujli|durada)\b/],
  anxiety: [/\b(?:anxiety|anxious|panic|seizures?|fits|epilepsy|convulsions?)\b/],
  pain: [/\b(?:pain|aches?|dard|noppi|noppulu)\b/],
  mood: [/\b(?:depression|depressed|insomnia|sleeplessness)\b/],
};
const USE_ABOUT = {
  bp: 'high blood pressure', sugar: 'diabetes', psych: 'a psychiatric illness', infection: 'an infection or loose motions',
  itch: 'itching', anxiety: 'anxiety or fits', pain: 'pain', mood: 'depression or sleep',
};
// Which of those a sound-alike drug is used for (both members of every SOUND_ALIKE pair with different uses).
const DRUG_USES = {
  Olmesartan: ['bp'], Hydralazine: ['bp'], Clonidine: ['bp'], Olanzapine: ['psych'],
  Metformin: ['sugar'], Glimepiride: ['sugar'], Glipizide: ['sugar'], Metronidazole: ['infection'],
  Hydroxyzine: ['itch', 'anxiety'], Clonazepam: ['anxiety'], Tramadol: ['pain'], Trazodone: ['mood'],
};

/** The uses ('bp', 'sugar'…) the visit mentions. */
export function visitUses(record) {
  const text = romanizeIndic([
    record?.notes, record?.diagnosis, record?.transcript, ...arr(record?.findings), ...arr(record?.advice),
    ...arr(record?.complaints).map((c) => (typeof c === 'string' ? c : c?.symptom)),
  ].filter((x) => typeof x === 'string' && x).join(' . ')).toLowerCase();
  const found = new Set();
  for (const [use, tests] of Object.entries(USE_CONTEXT)) {
    if (tests.some((t) => (typeof t === 'function' ? t(text) : t.test(text)))) found.add(use);
  }
  return found;
}

/**
 * The classic sound-alike error: the visit does not fit the medicine as said, but fits its sound-alike
 * ("Oleanz", an antipsychotic, for high blood pressure, where "Olvance" fits). Returns what the visit is
 * about ("high blood pressure"), or null when the medicine fits, or nothing points either way.
 */
export function soundAlikeMismatch(drugName, alikeName, uses) {
  const mine = DRUG_USES[drugName];
  const theirs = DRUG_USES[alikeName];
  if (!mine || !theirs || mine.some((u) => uses.has(u))) return null;
  const hit = theirs.find((u) => uses.has(u) && !mine.includes(u));
  return hit ? USE_ABOUT[hit] : null;
}

export const FREQUENCIES = [
  'once daily', 'twice daily', 'three times daily', 'four times daily',
  'at bedtime', 'once weekly', 'as needed (SOS)', 'after every episode', 'once (stat)',
];

export const UNITS = ['mg', 'mcg', 'g', 'ml', 'IU', 'sachet', 'tablet', 'puffs', 'drops'];

export function findFormularyEntry(name) {
  if (!name) return null;
  const n = String(name).toLowerCase().trim();
  return FORMULARY.find((f) => f.name.toLowerCase() === n || f.aliases.includes(n)) || null;
}

export function soundAlikeFor(drugName) {
  const n = String(drugName || '').toLowerCase().trim();
  for (const [a, b] of SOUND_ALIKE) {
    if (a.toLowerCase() === n) return b;
    if (b.toLowerCase() === n) return a;
  }
  return null;
}

export function normalizeUnit(u) {
  const s = String(u || '').toLowerCase().trim();
  if (!s) return '';
  if (/^(mg|milligrams?)$/.test(s)) return 'mg';
  if (/^(mcg|micrograms?|µg)$/.test(s)) return 'mcg';
  if (/^(g|gm|grams?)$/.test(s)) return 'g';
  if (/^(ml|millilit(re|er)s?)$/.test(s)) return 'ml';
  if (/^(iu|units?)$/.test(s)) return 'IU';
  if (/^sachets?$/.test(s)) return 'sachet';
  if (/^(tablets?|tabs?)$/.test(s)) return 'tablet';
  if (/^puffs?$/.test(s)) return 'puffs';
  if (/^drops?$/.test(s)) return 'drops';
  return s;
}

export function emptyRecord() {
  return {
    patient: { name: '', age: null, sex: '', phone: '' },
    complaints: [],
    findings: [],
    diagnosis: '',
    medications: [],
    advice: [],
    followUpDays: null,
    notes: '',
    missingOrUnclear: [], // field paths an AI model was unsure about, e.g. "medications.0.durationDays"
    acknowledged: [], // safety warnings the doctor confirmed, e.g. "maxdose:0:Paracetamol" (see validateRecord)
  };
}

// Field paths (as used by the review form) that an AI model may mark as missing or unclear.
const FIELD_PATH_RE = /^(?:patient\.(?:name|age|sex)|diagnosis|followUpDays|findings|advice|complaints\.\d{1,2}\.(?:symptom|durationDays)|medications\.\d{1,2}\.(?:drug|strength|unit|frequency|durationDays|instructions))$/;

const str = (v) => (v == null ? '' : String(v).trim());
const num = (v) => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
};
const arr = (v) => (Array.isArray(v) ? v : []);

/** "45 yrs", or "6 months" for a baby (age is stored in years, so 6 months = 0.5). */
export function formatAge(age) {
  if (age == null || age === '') return '';
  const n = Number(age);
  if (!Number.isFinite(n)) return String(age);
  // A newborn, under a month: in days ("10 days"), not "0 months".
  if (n > 0 && n < 1 / 12) { const d = Math.round(n * 365); return `${d} day${d === 1 ? '' : 's'}`; }
  if (n < 2 && !Number.isInteger(n)) { const m = Math.round(n * 12); return `${m} month${m === 1 ? '' : 's'}`; }
  return n === 1 ? '1 yr' : `${n} yrs`;
}

// Coerce anything (e.g. an AI model's JSON) into the record shape the app expects.
// Prescription shorthand sent by an AI model or another client ("QID", "b.d.") is stored as the full
// frequency, so the dose-limit checks and the printed prescription always see the same value.
const FREQ_SHORTHAND = { od: 'once daily', qd: 'once daily', bd: 'twice daily', bid: 'twice daily', tds: 'three times daily', tid: 'three times daily', qid: 'four times daily', qds: 'four times daily', hs: 'at bedtime' };
export function canonicalFrequency(v) {
  const s = str(v);
  return FREQ_SHORTHAND[s.toLowerCase().replace(/[.\s]/g, '')] || s;
}

export function sanitizeRecord(raw) {
  const r = emptyRecord();
  if (!raw || typeof raw !== 'object') return r;
  const p = raw.patient || {};
  r.patient.name = str(p.name);
  r.patient.age = num(p.age);
  const sex = str(p.sex).toLowerCase();
  r.patient.sex = sex.startsWith('m') ? 'Male' : sex.startsWith('f') ? 'Female' : sex.startsWith('o') ? 'Other' : '';
  r.patient.phone = normalizePhone(p.phone);
  r.complaints = arr(raw.complaints)
    .map((c) => (typeof c === 'string' ? { symptom: c, durationDays: null } : { symptom: str(c?.symptom), durationDays: num(c?.durationDays ?? c?.duration_days) }))
    .filter((c) => c.symptom);
  r.findings = arr(raw.findings).map(str).filter(Boolean);
  r.diagnosis = str(raw.diagnosis);
  r.medications = arr(raw.medications)
    .map((m) => ({
      drug: str(m?.drug),
      // heardAs: the name actually heard when it was matched to a formulary drug, or for an unlisted drug.
      // unlisted: the drug is not in the formulary (always recomputed, so an edited name stays honest).
      ...(str(m?.heardAs) ? { heardAs: str(m.heardAs) } : {}),
      ...(str(m?.drug) && !findFormularyEntry(m.drug) ? { unlisted: true } : {}),
      spoken: str(m?.spoken),
      strength: num(m?.strength),
      unit: normalizeUnit(m?.unit),
      unitAssumed: !!m?.unitAssumed,
      frequency: canonicalFrequency(m?.frequency),
      asNeeded: !!(m?.asNeeded ?? m?.as_needed),
      durationDays: num(m?.durationDays ?? m?.duration_days),
      ongoing: !!m?.ongoing,
      instructions: str(m?.instructions),
    }))
    .filter((m) => m.drug);
  r.advice = arr(raw.advice).map(str).filter(Boolean);
  r.followUpDays = num(raw.followUpDays ?? raw.follow_up_days);
  r.notes = str(raw.notes);
  r.missingOrUnclear = [...new Set(arr(raw.missingOrUnclear ?? raw.missing_or_unclear).map(str).filter((p) => FIELD_PATH_RE.test(p)))];
  r.acknowledged = [...new Set(arr(raw.acknowledged).map(str).filter((k) => k && k.length <= 120))].slice(0, 50);
  return applyUnitAssumptions(r);
}

// ---------- patients and history ----------
/** Indian mobile number as 10 digits ("+91 98765-43210" -> "9876543210"), or ''. */
export function normalizePhone(v) {
  const d = String(v ?? '').replace(/\D/g, '').replace(/^(?:91|0)(?=[6-9]\d{9}$)/, '');
  return /^[6-9]\d{9}$/.test(d) ? d : '';
}

const normName = (n) => str(n).toLowerCase().replace(/[^a-z\u0900-\u097f\u0c00-\u0c7f]+/g, ' ').trim();

/**
 * Is `item` (a visit or an appointment) the same patient as `patient`?
 * Same phone number, or the same name with an age within 2 years (ages are often approximate).
 */
export function samePatient(patient, item) {
  const a = patient || {};
  const b = item?.patient || {};
  const pa = normalizePhone(a.phone);
  const pb = normalizePhone(b.phone);
  if (pa && pb) return pa === pb;
  if (!normName(a.name) || normName(a.name) !== normName(b.name)) return false;
  if (a.age == null || b.age == null || a.age === '' || b.age === '') return true;
  return Math.abs(Number(a.age) - Number(b.age)) <= 2;
}

/**
 * The patient's history, newest first.
 * prescriptions: confirmed visits. intakes: earlier nurse intakes (vitals, complaints) for patients
 * who never got a prescription saved. suggestions: medicines from the latest prescription that the
 * current record does not have yet, so the doctor can continue them with one tap or "same as last time".
 */
export function patientHistory(patient, visits = [], appointments = [], { excludeVisitId, excludeAppointmentId, current } = {}) {
  const when = (x) => x.confirmedAt || x.createdAt || 0;
  const prescriptions = visits
    .filter((v) => v.id !== excludeVisitId && samePatient(patient, v))
    .sort((x, y) => when(y) - when(x));
  const intakes = appointments
    .filter((a) => a.id !== excludeAppointmentId && samePatient(patient, a) && !prescriptions.some((v) => v.appointmentId === a.id))
    .sort((x, y) => when(y) - when(x));
  const have = new Set((current?.medications || []).map((m) => str(m.drug).toLowerCase()));
  const suggestions = (prescriptions[0]?.medications || [])
    .filter((m) => m.drug && !have.has(m.drug.toLowerCase()))
    .map((m) => ({ ...m }));
  return { prescriptions, intakes, suggestions, isNew: !prescriptions.length && !intakes.length };
}

// After removing item `index` from a list (complaints or medications), keep the
// missingOrUnclear paths pointing at the right items.
export function shiftFieldPaths(paths, collection, index) {
  const re = new RegExp(`^${collection}\\.(\\d+)\\.(.+)$`);
  return arr(paths).flatMap((p) => {
    const m = p.match(re);
    if (!m) return [p];
    const i = Number(m[1]);
    if (i === index) return [];
    return [i > index ? `${collection}.${i - 1}.${m[2]}` : p];
  });
}

// Apply a small JSON patch (as returned by an AI model for a voice edit) to a record.
// Only whitelisted paths are accepted; the result is passed through sanitizeRecord, so a
// patch can never add unexpected fields or values. Returns { record, applied }.
const PATCH_PATH_RE = /^\/(?:patient\/(?:name|age|sex)|diagnosis|followUpDays|findings(?:\/(?:\d{1,2}|-))?|advice(?:\/(?:\d{1,2}|-))?|complaints\/(?:-|\d{1,2}(?:\/(?:symptom|durationDays))?)|medications\/(?:-|\d{1,2}(?:\/(?:drug|strength|unit|frequency|asNeeded|durationDays|ongoing|instructions))?))$/;

export function applyRecordPatch(record, ops) {
  const r = JSON.parse(JSON.stringify(sanitizeRecord(record)));
  const applied = [];
  const touched = [];
  for (const op of arr(ops).slice(0, 20)) {
    if (!op || typeof op !== 'object' || !['add', 'replace', 'remove'].includes(op.op)) continue;
    const path = str(op.path);
    if (!PATCH_PATH_RE.test(path)) continue;
    const keys = path.slice(1).split('/');
    const last = keys.pop();
    let parent = r;
    for (const k of keys) parent = parent?.[/^\d+$/.test(k) ? Number(k) : k];
    if (parent == null || typeof parent !== 'object') continue;
    const dotted = path.slice(1).replace(/\//g, '.');
    if (Array.isArray(parent)) {
      const isItemList = keys.length === 1 && (keys[0] === 'complaints' || keys[0] === 'medications');
      if (last === '-') {
        if (op.op !== 'add') continue;
        parent.push(op.value);
      } else {
        const i = Number(last);
        if (op.op === 'replace' && i < parent.length) {
          parent[i] = op.value;
          touched.push(dotted);
        } else if (op.op === 'remove' && i < parent.length) {
          parent.splice(i, 1);
          if (isItemList) r.missingOrUnclear = shiftFieldPaths(r.missingOrUnclear, keys[0], i);
        } else if (op.op === 'add' && !isItemList && i <= parent.length) {
          parent.splice(i, 0, op.value);
        } else continue;
      }
    } else {
      if (!(last in parent)) continue;
      parent[last] = op.op === 'remove' ? (Array.isArray(parent[last]) ? [] : null) : op.value;
      if (last === 'unit' && keys[0] === 'medications') parent.unitAssumed = false;
      touched.push(dotted);
    }
    applied.push({ op: op.op, path, ...(op.op === 'remove' ? {} : { value: op.value }) });
  }
  // A field the doctor just changed is no longer "unclear".
  const out = sanitizeRecord(r);
  out.missingOrUnclear = out.missingOrUnclear.filter((p) => !touched.some((t) => p === t || p.startsWith(`${t}.`)));
  return { record: out, applied };
}

// If a strength was spoken without a unit but matches a common strength of a known drug,
// assume the usual unit and flag it (as a warning) so the doctor checks it.
export function applyUnitAssumptions(record) {
  for (const m of record.medications || []) {
    if (m.strength != null && !m.unit) {
      const entry = findFormularyEntry(m.drug);
      if (entry && !entry.noStrength && entry.strengths.includes(Number(m.strength))) {
        m.unit = entry.unit;
        m.unitAssumed = true;
      }
    }
  }
  return record;
}

function toEntryUnit(value, unit, entryUnit) {
  if (unit === entryUnit) return value;
  if (unit === 'g' && entryUnit === 'mg') return value * 1000;
  if (unit === 'mcg' && entryUnit === 'mg') return value / 1000;
  return null;
}

// ---------- acknowledged safety warnings ----------
// Some warnings block saving until the doctor confirms them ("Say yes to keep it", or the
// "I've checked" button): a dose above the usual maximum, an unusual frequency, an allergy clash,
// a drug outside the formulary, or a name the speech engine only approximately matched.
// Each has a key "<kind>:<medicine index>:<drug>", stored in record.acknowledged once confirmed.
export const ackKey = (kind, i, drug) => `${kind}:${i}:${str(drug).slice(0, 100)}`;
const ackIndex = (key) => {
  const m = String(key).match(/^[a-z]+:(\d+):/);
  return m ? Number(m[1]) : null;
};

// What a confirmation is about: if any of these change, the doctor must confirm again.
function medSignature(m) {
  if (!m) return '';
  return JSON.stringify([str(m.drug).toLowerCase(), num(m.strength), str(m.unit), str(m.frequency), !!m.asNeeded, num(m.durationDays), !!m.ongoing, str(m.instructions)]);
}

/**
 * Drop the confirmations of every medicine that changed (drug, strength, unit, frequency, duration,
 * SOS/continue or instructions) or no longer exists between `before` and `after` (medication lists,
 * compared by position). Returns the acknowledged keys that still hold.
 */
export function pruneAcknowledgements(acknowledged, before = [], after = []) {
  return arr(acknowledged).filter((key) => {
    const i = ackIndex(key);
    if (i == null) return false;
    return i < arr(after).length && i < arr(before).length && medSignature(before[i]) === medSignature(after[i]);
  });
}

/** After removing medicine `index`, keep the other medicines' confirmations pointing at them. */
export function shiftAcknowledgements(acknowledged, index) {
  return arr(acknowledged).flatMap((key) => {
    const i = ackIndex(key);
    if (i == null || i === index) return [];
    return [i > index ? key.replace(/^([a-z]+):\d+:/, `$1:${i - 1}:`) : key];
  });
}

// A fixed course longer than this (in days) needs the doctor's confirmation; long-term medicines are "continue".
const MAX_PLAIN_DAYS = 180;

// Safety checks. "blocking" issues keep the Confirm button disabled; "warnings" are highlighted.
// Where a recorded allergy can be: the dictation (the nurse's intake too), the notes, findings, advice,
// complaints and diagnosis.
const allergyTexts = (record) => [
  record.notes, record.diagnosis, record.transcript,
  ...arr(record.findings), ...arr(record.advice), ...arr(record.complaints).map((c) => (typeof c === 'string' ? c : c?.symptom)),
].filter((x) => typeof x === 'string' && x);

/**
 * What the patient is allergic to, as said ("penicillin", "sulfa drugs"), for the review screen and the printout:
 * the same allergies the safety gate checks the medicines against.
 */
export function recordAllergies(record) {
  const seen = new Map();
  for (const a of findAllergies(allergyTexts(record || {}))) {
    const shown = a.shown ?? a.text;
    const k = shown.toLowerCase();
    if (shown && !seen.has(k)) seen.set(k, shown);
  }
  return [...seen.values()];
}

/**
 * Readings that cannot be right or are dangerous, most often a misheard number ("BP 80 by 130", "SpO2 980",
 * "temperature 30"): a warning to check it, never a block.
 */
export function vitalWarnings(findings) {
  const out = [];
  for (const f of arr(findings).map(String)) {
    let m;
    if ((m = f.match(/^BP (\d{2,3})\/(\d{2,3})\b/))) {
      const [s, d] = [Number(m[1]), Number(m[2])];
      if (s <= d) out.push(`BP ${s}/${d}: the first number is usually the higher one. Check it`);
      else if (s >= 180 || d >= 120) out.push(`BP ${s}/${d} is very high. Check it`);
      else if (s < 90) out.push(`BP ${s}/${d} is low. Check it`);
    } else if ((m = f.match(/^Pulse (\d+)\/min/)) && (Number(m[1]) < 40 || Number(m[1]) > 180)) {
      out.push(`Pulse ${m[1]}/min: check it`);
    } else if ((m = f.match(/^Temperature (\d+(?:\.\d+)?)°([CF])/))) {
      const t = Number(m[1]);
      if (m[2] === 'F' ? t < 95 || t > 105 : t < 35 || t > 40.5) out.push(`Temperature ${t}°${m[2]}: check it`);
    } else if ((m = f.match(/^SpO2 (\d+)%/))) {
      const s = Number(m[1]);
      if (s > 100) out.push(`SpO2 ${s}% is not possible. Check it`);
      else if (s < 90) out.push(`SpO2 ${s}% is low. Check it`);
    } else if ((m = f.match(/^Blood sugar (\d+) mg\/dL/)) && (Number(m[1]) < 54 || Number(m[1]) > 400)) {
      out.push(`Blood sugar ${m[1]} mg/dL: check it`);
    } else if ((m = f.match(/^Weight (\d+(?:\.\d+)?) kg/)) && Number(m[1]) > 200) {
      out.push(`Weight ${m[1]} kg: check it`);
    }
  }
  return out;
}

const MG_PER_UNIT = { mg: 1, g: 1000, mcg: 0.001 };

/**
 * The medicines one prescribed item holds, in mg per tablet: {Paracetamol: 650} for "Dolo 650",
 * {Ibuprofen: 400, Paracetamol: 325} for "Combiflam". An amount is null when it is not known
 * (no strength, a unit that is not a weight, or a combination strength not in COMBINATIONS).
 */
export function ingredientsOf(m) {
  const entry = findFormularyEntry(m?.drug);
  const name = entry ? entry.name : str(m?.drug);
  if (!name) return {};
  const strength = Number(m?.strength);
  const mg = strength > 0 && MG_PER_UNIT[m?.unit] ? strength * MG_PER_UNIT[m.unit] : null;
  const combo = COMBINATIONS[name];
  if (combo) return { ...(mg != null && combo[mg] ? combo[mg] : Object.fromEntries(name.split(' + ').map((x) => [x.replace(/ SR$/, ''), null]))) };
  return { [name]: mg };
}

const NSAID_RE = ALLERGY_CLASSES.find((c) => c.key === 'nsaid').drug;
const label = (m) => { const b = brandOf(m); return b && b.toLowerCase() !== str(m.drug).toLowerCase() ? `${b} (${m.drug})` : str(m.drug); };
const sayLabel = (m) => brandOf(m) || str(m.drug);

/**
 * Checks across the medicines, each to be confirmed by the doctor, on the later medicine:
 * the same medicine inside two products ("Dolo 650" and "Combiflam" both hold paracetamol), its total a day
 * across them above the usual maximum, and two different NSAIDs together (stomach bleeding, kidney injury).
 * The same product twice is the 'duplicate' check in validateRecord.
 */
function acrossMedicines(meds) {
  const issues = [];
  const holders = new Map(); // ingredient -> [{ i, mgPerDay }]
  meds.forEach((m, i) => {
    if (!str(m?.drug)) return;
    const perDay = (dosesPerDay(m) || 0) * tabletsPerDose(m.instructions);
    for (const [ing, mg] of Object.entries(ingredientsOf(m))) {
      if (!holders.has(ing)) holders.set(ing, []);
      holders.get(ing).push({ i, mgPerDay: mg != null && perDay > 0 ? mg * perDay : null });
    }
  });
  for (const [ing, list] of holders) {
    const products = new Set(list.map(({ i }) => str(meds[i].drug).toLowerCase()));
    if (list.length < 2 || products.size < 2) continue;
    const later = list[list.length - 1].i;
    const m = meds[later];
    const others = list.slice(0, -1).map(({ i }) => meds[i]);
    const field = `med.${later}.drug`;
    issues.push({
      field, medIndex: later, key: ackKey('samedrug', later, m.drug),
      message: `${ing} is in both ${others.map(label).join(' and ')} and ${label(m)}: check both orders`,
      ask: `${ing} is in both ${others.map(sayLabel).join(' and ')} and ${sayLabel(m)}. Say yes to keep both, or remove one.`,
    });
    const limit = DOSE_LIMITS[ing];
    if (limit?.maxDaily && limit.unit === 'mg' && list.every((x) => x.mgPerDay != null)) {
      const total = list.reduce((a, x) => a + x.mgPerDay, 0);
      if (total > limit.maxDaily + 1e-9 && list.every((x) => x.mgPerDay <= limit.maxDaily + 1e-9)) {
        const grams = total >= 1000 ? `${Math.round(total / 10) / 100} grams` : `${Math.round(total)} milligrams`;
        issues.push({
          field: `med.${later}.strength`, medIndex: later, key: ackKey('totaldose', later, m.drug),
          message: `${ing} from ${[...others, m].map(label).join(' and ')} is ${Math.round(total)} mg/day, above the usual maximum of ${limit.maxDaily} mg/day`,
          ask: `Together, ${[...others, m].map(sayLabel).join(' and ')} give ${grams} of ${ing.toLowerCase()} a day, above the usual maximum. Say yes to keep it, or change a dose.`,
        });
      }
    }
  }
  // Two different NSAIDs (the same one twice is the check above).
  const nsaids = [];
  meds.forEach((m, i) => { for (const ing of Object.keys(ingredientsOf(m))) if (NSAID_RE.test(ing) && !nsaids.some((x) => x.ing === ing)) nsaids.push({ ing, i }); });
  const pair = nsaids.find((x) => x.i !== nsaids[0]?.i);
  if (nsaids.length >= 2 && pair) {
    const first = nsaids[0];
    const m = meds[pair.i];
    issues.push({
      field: `med.${pair.i}.drug`, medIndex: pair.i, key: ackKey('nsaids', pair.i, m.drug),
      message: `Two NSAIDs: ${first.ing} (${label(meds[first.i])}) and ${pair.ing} (${label(m)}) together raise the risk of stomach bleeding and kidney injury`,
      ask: `${first.ing} and ${pair.ing} are both NSAID pain medicines. Together they raise the risk of stomach bleeding. Say yes to keep both, or remove one.`,
    });
  }
  return issues;
}

// Blocking issues that the doctor can confirm carry {ack: true, key} and come after the real gaps
// (missing strength, duration...), which no confirmation can clear.
export function validateRecord(record) {
  const blocking = [];
  const warnings = [];
  const toConfirm = [];
  const acknowledged = new Set(arr(record.acknowledged).map(str));
  const confirm = (issue) => {
    if (acknowledged.has(issue.key)) warnings.push({ field: issue.field, medIndex: issue.medIndex, key: issue.key, acknowledged: true, message: `${issue.message} (confirmed by doctor)` });
    else toConfirm.push({ ...issue, ack: true });
  };
  const allergies = findAllergies(allergyTexts(record));
  const uses = visitUses(record); // what the visit is about ('bp', 'sugar'…), for sound-alike drugs
  const p = record.patient || {};
  if (!str(p.name)) blocking.push({ field: 'patient.name', message: 'Patient name is missing', ask: 'What is the patient name?' });
  if (p.age == null || p.age === '') warnings.push({ field: 'patient.age', message: 'Age not given' });
  for (const message of vitalWarnings(record.findings)) warnings.push({ field: 'findings', message });
  const meds = record.medications || [];
  // A child gets weight-based dose checks (weight from the vitals, else the usual weight for age).
  const child = childContext(p, record.findings);
  if (child && child.estimated && child.age < 12 && meds.length) {
    warnings.push({ field: 'findings', message: `Child's weight not recorded: dose checks use about ${child.weight} kg (usual for age). Weigh the child.` });
  }
  // An empty prescription is never saved: it needs at least one medicine, or advice when the doctor
  // deliberately prescribes nothing (e.g. "rest and fluids, review in 2 days").
  if (!meds.length) {
    if ((record.advice || []).some((a) => str(a))) warnings.push({ field: 'medications', message: 'No medicines in this record (advice only)' });
    else blocking.push({ field: 'medications', message: 'No medicines or advice yet', ask: 'Which medicines should I add?' });
  }

  meds.forEach((m, i) => {
    const name = m.drug || `Medicine ${i + 1}`;
    const entry = findFormularyEntry(m.drug);
    // A gel or ointment ("apply locally") has no strength to say.
    const needsStrength = !(entry && entry.noStrength) && !/\bapply locally\b/.test(str(m.instructions));
    if (!str(m.drug)) blocking.push({ field: `med.${i}.drug`, medIndex: i, message: `Medicine ${i + 1}: name missing`, ask: `Which medicine is number ${i + 1}?` });
    if (needsStrength && (m.strength == null || m.strength === '')) {
      blocking.push({ field: `med.${i}.strength`, medIndex: i, message: `${name}: strength missing`, ask: `What strength for ${name}?` });
    } else if (needsStrength && !(Number(m.strength) > 0)) {
      blocking.push({ field: `med.${i}.strength`, medIndex: i, message: `${name}: strength must be more than 0`, ask: `What strength for ${name}?` });
    } else if (needsStrength && !m.unit) {
      blocking.push({ field: `med.${i}.unit`, medIndex: i, message: `${name}: unit missing (mg, ml…)`, ask: `${name} ${m.strength}, in milligrams or ml?` });
    } else if (needsStrength && !UNITS.includes(m.unit)) {
      blocking.push({ field: `med.${i}.unit`, medIndex: i, message: `${name}: unit '${m.unit}' is not a medicine unit (mg, ml…)`, ask: `${name} ${m.strength}, in milligrams or ml?` });
    }
    if (!str(m.frequency) && !m.asNeeded) blocking.push({ field: `med.${i}.frequency`, medIndex: i, message: `${name}: how often is missing`, ask: `How often should ${name} be taken?` });
    if (!m.asNeeded && !m.ongoing && !(Number(m.durationDays) > 0)) {
      blocking.push({ field: `med.${i}.duration`, medIndex: i, message: `${name}: duration missing`, ask: `Duration for ${name}?` });
    }
    if (str(m.frequency) && !FREQUENCIES.includes(str(m.frequency))) warnings.push({ field: `med.${i}.frequency`, medIndex: i, message: `${name}: '${str(m.frequency)}' is not a usual frequency: check it` });
    if (m.unitAssumed && m.unit) warnings.push({ field: `med.${i}.unit`, medIndex: i, message: `${name}: unit not spoken, assumed ${m.unit}` });
    // A child's dose is worked out per kg, so it is rarely one of the adult tablet strengths.
    if (entry && needsStrength && m.strength != null && m.unit && entry.strengths.length && !(child && child.age < 12)) {
      const v = toEntryUnit(Number(m.strength), m.unit, entry.unit);
      if (v != null && !entry.strengths.includes(v)) {
        warnings.push({ field: `med.${i}.strength`, medIndex: i, message: `${name} ${m.strength} ${m.unit} is unusual (common: ${entry.strengths.join(', ')} ${entry.unit})` });
      }
    }
    const alike = soundAlikeFor(entry ? entry.name : m.drug);
    // A sound-alike that fits the visit better than the drug as said must be confirmed (below); otherwise a reminder.
    const about = alike ? soundAlikeMismatch(entry ? entry.name : str(m.drug), alike, uses) : null;
    if (alike && !about) warnings.push({ field: `med.${i}.drug`, medIndex: i, message: `${name} sounds like ${alike}: check the drug name` });

    if (!str(m.drug)) return;
    const drugField = `med.${i}.drug`;
    if (!entry) {
      confirm({ field: drugField, medIndex: i, key: ackKey('unlisted', i, m.drug), message: `${name} is not in the ClinVox drug list: check the name and dose`, ask: `${name} is not in my drug list. Is that correct?` });
    } else {
      // The speech engine heard a different word and it was matched to this formulary name.
      const heard = str(m.heardAs) || str(m.spoken);
      const h = heard.toLowerCase();
      if (h && h !== entry.name.toLowerCase() && h !== str(m.drug).toLowerCase() && !entry.aliases.includes(h)) {
        confirm({ field: drugField, medIndex: i, key: ackKey('snapped', i, m.drug), message: `Heard '${heard}', matched ${name}`, ask: `I heard ${heard} and matched it to ${name}. Is that correct?` });
      }
    }
    // Look-alike / sound-alike error: the drug does not fit the visit but its sound-alike does
    // ("Oleanz", an antipsychotic, said for high blood pressure, where "Olvance" fits).
    if (about) {
      const brand = brandOf(m);
      const use = useOf(m.drug);
      const other = LASA_BRANDS[str(m.spoken).toLowerCase()];
      const otherName = other ? `${other} (${alike.toLowerCase()})` : alike;
      const said = brand ? `${brand} (${name})` : name;
      confirm({
        field: drugField, medIndex: i, key: ackKey('lasa', i, m.drug),
        message: `Sound-alike: ${said} is for ${use || 'another use'}, but this visit is about ${about}. Did you mean ${otherName}?`,
        ask: `You said ${brand || name}. That is ${name}${use ? `, for ${use.replace(/\s*\(([^)]*)\)/, ', $1')}` : ''}. This visit is about ${about}. Did you mean ${other || alike}? Say yes to keep ${brand || name}, or say: change it to ${other || alike}.`,
      });
    }
    // One brand name sold for two different medicines ("Linamac"): the doctor confirms which one is meant.
    const shared = entry ? SHARED_BRANDS[str(m.spoken).toLowerCase()] : null;
    if (shared) {
      const brand = brandOf(m) || str(m.spoken);
      const use = useOf(m.drug);
      confirm({
        field: drugField, medIndex: i, key: ackKey('brand', i, m.drug),
        message: `${brand} is the brand name of two medicines: ${name}${use ? ` (for ${use})` : ''} and ${shared.also}. Check it is ${name}`,
        ask: `${brand} is the brand name of two different medicines: ${name}${use ? `, for ${use}` : ''}, and ${shared.also}. Is ${name} correct?`,
      });
    }
    const clash = allergies.length ? allergyConflict([m.drug, ...(entry ? [entry.name, ...entry.aliases] : [])], allergies) : null;
    if (clash) {
      const what = clash.kind === 'drug'
        ? { message: `Allergy: patient is allergic to ${clash.said}, and ${name} is prescribed`, ask: `The record says the patient is allergic to ${clash.said}. Say yes to keep ${name}, or remove it.` }
        : clash.kind === 'cross'
          ? { message: `Allergy: patient is allergic to ${clash.label}; ${name} is ${clash.member} and can cross-react`, ask: `The patient is allergic to ${clash.label}, and ${name} can cross-react. Say yes to keep it, or remove it.` }
          : { message: `Allergy: patient is allergic to ${clash.label}, and ${name} is ${clash.member}`, ask: `The patient is allergic to ${clash.label}, and ${name} is ${clash.member}. Say yes to keep it, or remove it.` };
      confirm({ field: drugField, medIndex: i, key: ackKey('allergy', i, m.drug), ...what });
    }
    if (entry && m.strength != null && m.strength !== '' && m.unit) {
      const over = maxDoseIssue(m, entry.name);
      if (over) confirm({ field: `med.${i}.strength`, medIndex: i, key: ackKey('maxdose', i, m.drug), ...over });
    }
    const kid = entry && child ? childDoseIssue(m, entry.name, child) : null;
    if (kid) confirm({ field: kid.suggest ? `med.${i}.strength` : drugField, medIndex: i, key: ackKey('child', i, m.drug), ...kid });
    const freq = entry ? frequencyIssue(m, entry.name) : null;
    if (freq) confirm({ field: `med.${i}.frequency`, medIndex: i, key: ackKey('freq', i, m.drug), ...freq });
    // A duration that is implausibly long, or the same number as the strength ("Dolo 650 ... 650 days"),
    // is usually a misheard dose: the doctor confirms it.
    const days = Number(m.durationDays);
    if (!m.ongoing && days > 0 && (days > MAX_PLAIN_DAYS || (days >= 20 && days === Number(m.strength)))) {
      const why = days > MAX_PLAIN_DAYS ? 'is unusually long' : 'is the same number as the strength';
      confirm({ field: `med.${i}.duration`, medIndex: i, key: ackKey('duration', i, m.drug), message: `${name}: ${days} days ${why}: check the duration`, ask: `${name} for ${days} days. Is that duration correct?` });
    }
    // The same medicine twice (two strengths or frequencies) is easy to say by mistake: the doctor confirms both.
    const first = meds.findIndex((x) => str(x?.drug).toLowerCase() === str(m.drug).toLowerCase());
    if (first >= 0 && first < i) {
      confirm({ field: drugField, medIndex: i, key: ackKey('duplicate', i, m.drug), message: `${name} is on the prescription twice: check both orders`, ask: `${name} is on the prescription twice. Say yes to keep both, or remove one.` });
    }
  });
  for (const issue of acrossMedicines(meds)) confirm(issue);
  blocking.push(...toConfirm);
  return { ok: blocking.length === 0, blocking, warnings };
}

// ---------- formatting ----------
export function plural(n, word) {
  return `${n} ${word}${Number(n) === 1 ? '' : 's'}`;
}

export function formatDays(n) {
  const d = Number(n);
  if (!(d > 0)) return '';
  if (d % 30 === 0 && d >= 30) return plural(d / 30, 'month');
  if (d % 7 === 0 && d >= 7) return plural(d / 7, 'week');
  return plural(d, 'day');
}

export function formatDose(m) {
  if (m.strength == null || m.strength === '') return '—';
  return `${m.strength} ${m.unit || ''}`.trim();
}

export function formatFrequency(m) {
  if (m.frequency && m.asNeeded && !/needed|episode/.test(m.frequency)) return `${m.frequency}, if needed`;
  return m.frequency || (m.asNeeded ? 'as needed (SOS)' : '—');
}

export function formatDuration(m) {
  if (m.ongoing) return 'continue';
  if (Number(m.durationDays) > 0) return formatDays(m.durationDays);
  return m.asNeeded ? 'as needed' : '—';
}

const SPOKEN_UNITS = { mg: 'milligrams', mcg: 'micrograms', g: 'grams', ml: 'ml', IU: 'units', sachet: 'sachet', tablet: 'tablet' };

export function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + Number(days));
  return d;
}

export function formatDate(date) {
  return new Date(date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function sentenceCase(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

// The short summary read aloud before the doctor confirms.
export function buildReadBack(record, validation = validateRecord(record)) {
  const parts = [];
  const p = record.patient || {};
  parts.push([p.name || 'Patient name not given', formatAge(p.age).replace(/ yrs$/, '')].filter(Boolean).join(', '));

  const groups = new Map();
  for (const c of record.complaints || []) {
    const key = c.durationDays || 0;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c.symptom.toLowerCase());
  }
  for (const [days, symptoms] of groups) {
    parts.push(sentenceCase(symptoms.join(' and ')) + (days ? `, ${formatDays(days)}` : ''));
  }
  if (record.findings?.length) parts.push(record.findings.join(', '));
  if (record.diagnosis) parts.push(`Diagnosis: ${record.diagnosis}`);

  for (const m of record.medications || []) {
    const bits = [m.drug];
    if (m.strength != null) {
      const unitWord = SPOKEN_UNITS[m.unit] || m.unit || '';
      bits.push(`${m.strength} ${Number(m.strength) === 1 ? unitWord.replace(/(gram|unit)s$/, '$1') : unitWord}`.trim());
    }
    const freq = formatFrequency(m);
    if (freq !== '—') bits.push(freq.replace('(SOS)', '').trim());
    if (m.ongoing) bits.push('continue');
    else if (Number(m.durationDays) > 0) bits.push(`for ${formatDays(m.durationDays)}`);
    if (m.instructions && !freq.includes(m.instructions)) bits.push(m.instructions);
    parts.push(bits.join(', '));
  }
  const advice = (record.advice || []).map((a) => str(a).replace(/[.;,\s]+$/, '')).filter(Boolean);
  // Lower-case the first letter after "Advice:", but leave acronyms ("ORS ...") alone.
  if (advice.length) parts.push(`Advice: ${advice.map((a) => (/^[A-Z][a-z]/.test(a) ? a.charAt(0).toLowerCase() + a.slice(1) : a)).join('; ')}`);
  if (record.followUpDays) parts.push(`Review in ${formatDays(record.followUpDays)}`);
  if (validation.ok) parts.push('Say Save to send it to the nurse');
  else {
    // Ask for missing details first; warnings that only need the doctor's "yes" (ack: true) come after.
    const missing = validation.blocking.filter((b) => !b.ack);
    const n = missing.length;
    if (n) parts.push(`${n > 1 ? `${n} details are missing. ` : ''}${missing[0].ask}`);
    else {
      // "Yes" confirms one warning at a time (the first), so only that one is asked here.
      const k = validation.blocking.length;
      const t = str(validation.blocking[0].ask || validation.blocking[0].message);
      parts.push(`${k > 1 ? `${k} warnings need your confirmation. ` : ''}${/[.?!]$/.test(t) ? t : `${t}.`}`);
    }
  }
  return parts.filter(Boolean).join('. ').replace(/\.\./g, '.') + (validation.ok ? '.' : '');
}

// Plain-text prescription for "Copy as text" (e.g. to paste into WhatsApp or an HMIS).
export function buildRxText(record, settings = {}) {
  const p = record.patient || {};
  const when = new Date(record.confirmedAt || Date.now());
  const lines = [];
  lines.push(`${settings.clinicName || 'Clinic'}: ${settings.doctorName || ''}${settings.registrationNo ? ` (Reg. ${settings.registrationNo})` : ''}`.trim());
  lines.push(`Date: ${formatDate(when)}`);
  lines.push(`Patient: ${p.name || '—'}${p.age != null && p.age !== '' ? `, ${formatAge(p.age)}` : ''}${p.sex ? `, ${p.sex}` : ''}`);
  const allergies = recordAllergies(record);
  if (allergies.length) lines.push(`Allergies: ${allergies.join(', ')}`);
  if (record.complaints?.length) lines.push(`Complaints: ${record.complaints.map((c) => c.symptom + (c.durationDays ? ` (${formatDays(c.durationDays)})` : '')).join(', ')}`);
  if (record.findings?.length) lines.push(`Findings: ${record.findings.join(', ')}`);
  if (record.diagnosis) lines.push(`Diagnosis: ${record.diagnosis}`);
  lines.push('Rx:');
  (record.medications || []).forEach((m, i) => {
    // Generic name, the brand said in brackets, and what it is for: the pharmacist can tell sound-alike brands apart.
    const brand = brandOf(m);
    const use = useOf(m.drug);
    lines.push(`${i + 1}. ${m.drug}${brand ? ` (${brand})` : ''} ${formatDose(m) === '—' ? '' : formatDose(m)}: ${formatFrequency(m)}, ${formatDuration(m)}${m.instructions ? `, ${m.instructions}` : ''}${use ? ` [for ${use}]` : ''}`.replace(/\s+/g, ' '));
  });
  if (record.advice?.length) lines.push(`Advice: ${record.advice.join('; ')}`);
  if (record.followUpDays) lines.push(`Follow-up: ${formatDate(addDays(when, record.followUpDays))} (in ${formatDays(record.followUpDays)})`);
  return lines.join('\n');
}
