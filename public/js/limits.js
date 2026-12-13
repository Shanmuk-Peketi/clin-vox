// ClinVox: dose limits, frequency rules and allergy classes used by the safety gate
// (validateRecord in clinical.js). Pure data and helpers, no DOM, no imports.
//
// The limits are the usual maximum ADULT ORAL daily doses, taken from the National Formulary of
// India (NFI, Indian Pharmacopoeia Commission) and standard adult dosing references (BNF and the
// product labels). Going above a limit is not forbidden: the doctor has to confirm it ("Say yes to
// keep it") before the prescription can be saved. This is a prototype list, not a drug database.

export const DOSE_LIMITS = {
  Paracetamol: { maxDaily: 4000, unit: 'mg' }, // NFI: 0.5-1 g every 4-6 h, max 4 g/day
  Ibuprofen: { maxDaily: 2400, unit: 'mg' }, // NFI/BNF: max 2.4 g/day in divided doses
  Diclofenac: { maxDaily: 150, unit: 'mg' }, // NFI: 75-150 mg/day in 2-3 divided doses
  Tramadol: { maxDaily: 400, unit: 'mg' }, // NFI: 50-100 mg every 4-6 h, max 400 mg/day
  Metformin: { maxDaily: 2550, unit: 'mg' }, // standard labelling: max 2550 mg/day (850 mg three times a day)
  Glimepiride: { maxDaily: 8, unit: 'mg' }, // label: 1-4 mg once daily, max 8 mg/day
  Amlodipine: { maxDaily: 10, unit: 'mg' }, // NFI: 5 mg once daily, max 10 mg/day
  Telmisartan: { maxDaily: 80, unit: 'mg' }, // NFI/label: 40 mg once daily, max 80 mg/day
  Atorvastatin: { maxDaily: 80, unit: 'mg' }, // NFI: 10-80 mg once daily
  Prednisolone: { maxDaily: 60, unit: 'mg' }, // NFI/BNF: usually up to 60 mg/day orally
  Clonazepam: { maxDaily: 4, unit: 'mg' }, // panic disorder/anxiety: max 4 mg/day
  Cetirizine: { maxDaily: 10, unit: 'mg' }, // NFI: 10 mg once daily
  Levocetirizine: { maxDaily: 5, unit: 'mg' }, // label: 5 mg once daily
  Montelukast: { maxDaily: 10, unit: 'mg' }, // NFI: 10 mg once daily in the evening
  Ondansetron: { maxDaily: 24, unit: 'mg' }, // oral: 8 mg up to three times a day
  Domperidone: { maxDaily: 30, unit: 'mg' }, // CDSCO/EMA 2014: 10 mg up to three times a day, max 30 mg/day
  Pantoprazole: { maxDaily: 80, unit: 'mg' }, // NFI: 40 mg once daily, up to 80 mg/day
  Omeprazole: { maxDaily: 40, unit: 'mg' }, // NFI: 20-40 mg once daily
  Cefixime: { maxDaily: 400, unit: 'mg' }, // NFI: 200-400 mg/day in 1-2 doses
  Ciprofloxacin: { maxDaily: 1500, unit: 'mg' }, // NFI: 250-750 mg twice daily
  Olmesartan: { maxDaily: 40, unit: 'mg' }, // label: 20 mg once daily, max 40 mg/day
  Olanzapine: { maxDaily: 20, unit: 'mg' }, // label: 5-20 mg once daily
  Linagliptin: { maxDaily: 5, unit: 'mg' }, // label: 5 mg once daily
  // The rest of the formulary, so a tenfold slip ("Amoxicillin 5000 mg") always needs the doctor's yes.
  Amoxicillin: { maxDaily: 3000, unit: 'mg' }, // NFI/BNF: 250-500 mg every 8 h, up to 1 g every 8 h in severe infection
  // The tablet strength (amoxicillin + clavulanic acid, "625"): 625 mg every 8 h or 1 g every 12 h.
  'Amoxicillin + Clavulanic acid': { maxDaily: 3000, unit: 'mg' },
  Azithromycin: { maxDaily: 1000, unit: 'mg' }, // NFI: 500 mg once daily for 3 days; enteric fever up to 1 g/day
  Doxycycline: { maxDaily: 200, unit: 'mg' }, // NFI/BNF: 200 mg on day 1, then 100-200 mg daily
  Metronidazole: { maxDaily: 2400, unit: 'mg' }, // NFI/BNF: 400 mg every 8 h; amoebic dysentery 800 mg every 8 h
  Salbutamol: { maxDaily: 32, unit: 'mg' }, // BNF (oral): 2-4 mg 3-4 times daily, max 8 mg four times daily
  Clonidine: { maxDaily: 2.4, unit: 'mg' }, // label (hypertension): 0.1-0.3 mg twice daily, max 2.4 mg/day
  Hydroxyzine: { maxDaily: 100, unit: 'mg' }, // BNF: 25 mg up to 3-4 times daily, max 100 mg/day
  Hydralazine: { maxDaily: 300, unit: 'mg' }, // label (hypertension): up to 300 mg/day in divided doses
  // Vitamin D3 60,000 IU is a weekly (or single loading) dose in Indian practice, never daily.
  'Vitamin D3': { unit: 'IU', frequencies: ['once weekly', 'once (stat)'] },
};

export function limitFor(name) {
  return Object.prototype.hasOwnProperty.call(DOSE_LIMITS, name) ? DOSE_LIMITS[name] : null;
}

// Doses per day for the frequencies the app uses. As-needed medicines count as one dose a day,
// the smallest they can be, so only a single dose that is already above the limit is flagged.
const PER_DAY = {
  'once daily': 1, 'twice daily': 2, 'three times daily': 3, 'four times daily': 4,
  'at bedtime': 1, 'once weekly': 1 / 7, 'as needed (sos)': 1, 'after every episode': 1, 'once (stat)': 1,
};
const COUNT_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

export function dosesPerDay(m) {
  const f = String(m?.frequency || '').toLowerCase().trim();
  if (Object.prototype.hasOwnProperty.call(PER_DAY, f)) return PER_DAY[f];
  let x = f.match(/\b(?:every|q)\s*(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b/);
  if (x && Number(x[1]) > 0) return 24 / Number(x[1]);
  x = f.match(/\b(\d+|one|two|three|four|five|six)\s*times\s*(?:a\s+day|per\s+day|daily)\b/);
  if (x) return COUNT_WORDS[x[1]] || Number(x[1]);
  if (/\bweekly\b|\bweek\b/.test(f)) return 1 / 7;
  if (/\bmonthly\b|\bmonth\b/.test(f)) return 1 / 30;
  if (/\bthrice\b/.test(f)) return 3;
  if (/\btwice\b/.test(f)) return 2;
  if (/\bonce\b|\bdaily\b|\bnight\b|\bbedtime\b/.test(f)) return 1;
  return m?.asNeeded ? 1 : null;
}

// Tablets per dose, read from the instructions ("2 tablets per dose", "half tablet per dose").
// A count above 4 is a total quantity, not a dose, and is ignored. Default: one.
const TABLETS_RE = /(?:^|[^\w.])(one and a half|one and half|1 and a half|1\.5|quarter|1\/4|¼|half|1\/2|½|\d+(?:\.\d+)?|one|two|three|four)\s*(?:a\s+)?(?:tablets?|tabs?|capsules?|caps?)\b/gi;
// Caps and daily totals ("max 4 tablets a day", "not more than 4 tablets", "3 tablets a day") are not a dose.
const COUNT_WORD = '(?:one and a half|one and half|1 and a half|half|\\d+(?:\\.\\d+)?|one|two|three|four|five|six)';
const CAP_OR_TOTAL_RE = new RegExp(`(?:\\b(?:max(?:imum)?(?:\\s+of)?|not more than|no more than|up ?to|at most)\\s+${COUNT_WORD}\\s*(?:tablets?|tabs?|capsules?|caps?)\\b(?:\\s*(?:a|per|in a)\\s*day|\\s*daily)?|${COUNT_WORD}\\s*(?:tablets?|tabs?|capsules?|caps?)\\s*(?:(?:a|per|in a)\\s*day|daily)\\b)`, 'gi');
const tabletWord = (w) => {
  w = w.toLowerCase();
  const n = /half/.test(w) && w !== 'half' ? 1.5 : w === 'half' || w === '1/2' || w === '½' ? 0.5
    : w === 'quarter' || w === '1/4' || w === '¼' ? 0.25 : COUNT_WORDS[w] || Number(w);
  return n > 0 && n <= 4 ? n : 1;
};
export function tabletsPerDose(instructions) {
  const text = String(instructions || '').replace(CAP_OR_TOTAL_RE, ' ');
  const counts = [...text.matchAll(TABLETS_RE)].map((x) => tabletWord(x[1]));
  if (!counts.length) return 1;
  // "1 tablet morning + 2 tablets night": one count per dose, so the mean x doses a day is the daily total.
  return counts.reduce((a, b) => a + b, 0) / counts.length;
}

function toLimitUnit(value, unit, limitUnit) {
  if (unit === limitUnit) return value;
  if (limitUnit === 'mg') {
    if (unit === 'g') return value * 1000;
    if (unit === 'mcg') return value / 1000;
  }
  return null;
}

const fmt = (n) => String(Math.round(Number(n) * 100) / 100);
const SAY_UNIT = { mg: 'milligrams', mcg: 'micrograms', g: 'grams', ml: 'ml', IU: 'units' };
const SAY_FREQ = {
  'once daily': 'once a day', 'twice daily': 'twice a day', 'three times daily': 'three times a day',
  'four times daily': 'four times a day', 'at bedtime': 'at bedtime', 'once weekly': 'once a week',
  'as needed (SOS)': 'as needed', 'after every episode': 'after every episode', 'once (stat)': 'as a single dose',
};
const sayFreq = (m) => SAY_FREQ[m.frequency] || String(m.frequency || (m.asNeeded ? 'as needed' : '')).trim();
const sayTablets = (n) => (n === 1 ? '' : n === 0.5 ? ', half a tablet,' : `, ${fmt(n)} tablets,`);

/**
 * Daily dose of a medicine in its limit's unit: strength x tablets per dose x doses per day.
 * Returns null when it cannot be worked out (no strength, unknown frequency, unit mismatch).
 */
export function dailyDose(m, limit) {
  if (!limit || !limit.maxDaily || m?.strength == null || m.strength === '') return null;
  const per = toLimitUnit(Number(m.strength), m.unit, limit.unit);
  const n = dosesPerDay(m);
  if (per == null || !Number.isFinite(per) || n == null) return null;
  return per * tabletsPerDose(m.instructions) * n;
}

/** {message, ask} when the daily dose is above the usual maximum, else null. */
export function maxDoseIssue(m, name) {
  const limit = limitFor(name);
  const daily = dailyDose(m, limit);
  if (daily == null || daily <= limit.maxDaily + 1e-9) return null;
  const u = limit.unit;
  const total = u === 'mg' && daily >= 1000 ? `${fmt(daily / 1000)} grams` : `${fmt(daily)} ${SAY_UNIT[u] || u}`;
  const dose = `${name} ${fmt(m.strength)} ${SAY_UNIT[m.unit] || m.unit}${sayTablets(tabletsPerDose(m.instructions))} ${sayFreq(m)}`.replace(/\s+/g, ' ').replace(/ ,/g, ',');
  return {
    message: `${name} ${fmt(daily)} ${u}/day is above the usual maximum of ${fmt(limit.maxDaily)} ${u}/day`,
    ask: `${dose} is ${total} a day. Say yes to keep it, or change the dose.`,
  };
}

/** {message, ask} when the frequency is not one this drug is usually given at, else null. */
export function frequencyIssue(m, name) {
  const limit = limitFor(name);
  if (!limit || !limit.frequencies || !String(m?.frequency || '').trim()) return null;
  if (limit.frequencies.includes(m.frequency)) return null;
  const strength = m.strength != null && m.strength !== '' ? ` ${fmt(m.strength)} ${m.unit || ''}`.trimEnd() : '';
  const sayStrength = m.strength != null && m.strength !== '' ? ` ${fmt(m.strength)} ${SAY_UNIT[m.unit] || m.unit || ''}`.trimEnd() : '';
  const usual = limit.frequencies[0];
  return {
    message: `${name}${strength} ${m.frequency} is unusual: usually ${usual}`,
    ask: `${name}${sayStrength} is usually given ${SAY_FREQ[usual] || usual}, not ${sayFreq(m)}. Say yes to keep it, or change how often.`,
  };
}

// ---------- allergies ----------
// Classes a recorded allergy can name, the words that name them (tokens, in English, romanized
// Hindi/Telugu or the script itself), and the medicines that belong to them.
export const ALLERGY_CLASSES = [
  {
    key: 'penicillin', label: 'penicillin', member: 'a penicillin',
    said: /^(?:penicil\w*|penisil\w*|pensil\w*|amoxy?cil\w*|amoxi\w*|ampicil\w*|cloxacil\w*|augmentin|amoxiclav|co-amoxiclav|lactams?|beta-lactams?|पेनिसिलिन|पेन्सिलिन|పెన్సిలిన్|పెనిసిలిన్)$/u,
    drug: /cillin|augmentin|amoxiclav|^amox$|^mox$/i,
    // About 1-2% of penicillin-allergic patients react to cephalosporins.
    cross: { drug: /^(?:cef|ceph)|zifi|taxim/i, member: 'a cephalosporin' },
  },
  {
    key: 'cephalosporin', label: 'cephalosporins', member: 'a cephalosporin',
    said: /^(?:cephalosporins?|cef\w+|ceph\w+|zifi|taxim-o)$/u,
    drug: /^(?:cef|ceph)|zifi|taxim/i,
  },
  {
    key: 'nsaid', label: 'NSAIDs', member: 'an NSAID',
    said: /^(?:nsaids?|ibuprofen|brufen|combiflam|diclofenac|voveran|aceclofenac|aspirin|naproxen|mefenamic|meftal|ketorolac|etoricoxib|piroxicam|nimesulide)$/u,
    drug: /ibuprofen|brufen|combiflam|diclofenac|voveran|aceclofenac|aspirin|naproxen|mefenamic|meftal|ketorolac|etoricoxib|piroxicam|nimesulide/i,
  },
  {
    key: 'sulfa', label: 'sulfa drugs', member: 'a sulfa drug',
    said: /^(?:sulfa|sulpha|sulfas|sulfonamides?|sulphonamides?|cotrimoxazole|co-trimoxazole|septran|bactrim|सल्फा|సల్ఫా)$/u,
    drug: /sulfa|sulpha|cotrimoxazole|co-trimoxazole|septran|bactrim/i,
  },
];

const ALLERGY_WORD = /^(?:allerg\w*|elarji|alarji|alerji|elerji|allarji|एलर्जी|अलर्जी|ఎలర్జీ|అలర్జీ)$/u;
const BREAK = /^[.;,!?\n।]$/;
const NEGATION = new Set(['no', 'nil', 'not', 'denies', 'denied', 'without', 'koi', 'कोई', 'never']);
// Words allowed between a negation and "allergy": "no known drug allergies", "denies any allergy".
const NEGATION_FILLER = new Set(['known', 'drug', 'drugs', 'medicine', 'medication', 'any', 'history', 'of', 'h/o', 'significant', 'other']);
const NEGATION_AFTER = new Set(['nahi', 'nahin', 'nai', 'ledu', 'leru', 'none', 'nil', 'no', 'absent', 'नहीं', 'లేదు']);
const CONNECTOR = new Set(['to', 'towards', 'from', 'with', 'against', ':', '-']);
// Words before "allergy" that end the allergen ("cetirizine FOR allergy" names a treatment).
const BACK_STOP = new Set(['for', 'with', 'and', 'or', 'if', 'give', 'given', 'giving', 'take', 'taking', 'start', 'started', 'prescribe', 'prescribed', 'add', 'also', 'then', 'stop', 'avoid', 'liye', 'kosam']);
const AFTER_STOP = new Set([
  'so', 'but', 'hence', 'therefore', 'give', 'given', 'giving', 'prescribe', 'prescribed', 'start', 'started', 'take', 'rx',
  'tab', 'tabs', 'tablet', 'tablets', 'cap', 'caps', 'capsule', 'capsules', 'syrup', 'syp', 'inj', 'injection', 'advice', 'review',
  'patient', 'bp', 'temperature', 'since', 'hai', 'undi', 'ho', 'thi', 'tha', 'has', 'is', 'was', 'for', 'ke', 'ki', 'se',
]);
const FILLER = new Set(['se', 'ki', 'ka', 'ke', 'ko', 'tho', 'ku', 'is', 'has', 'have', 'had', 'known', 'history', 'of', 'h/o', 'patient', 'pt', 'the', 'a', 'an', 'drug', 'drugs', 'medicine', 'medicines', 'and', 'or', '&', '/', 'से', 'की', 'का']);

const isClassWord = (w) => ALLERGY_CLASSES.some((c) => c.said.test(w));

// Words about the patient, not the allergen: "Sita 40 female allergic to sulfa", "45 years old, penicillin allergy".
const NOT_ALLERGEN = new Set(['male', 'female', 'm', 'f', 'man', 'woman', 'boy', 'girl', 'baby', 'child', 'mahila', 'purush', 'ladka', 'ladki',
  'he', 'she', 'they', 'years', 'year', 'yrs', 'yr', 'old', 'months', 'month', 'weeks', 'week', 'days', 'day', 'din', 'saal', 'varsham', 'case', 'k/c', 'c/o']);

// The allergen as the review screen and the printout show it: the words after "allergic to" when there are any (the
// words before belong to the sentence: "fever 3 days patient is allergic to penicillin"), otherwise the words before
// "allergy" after the last word about the patient. The allergy check still reads every word (tokens).
function shownAllergen(phrase, lead) {
  let words = phrase.slice(lead);
  if (!words.length) words = phrase.slice(phrase.reduce((at, w, i) => (NOT_ALLERGEN.has(w) ? i : at), -1) + 1);
  // Two allergen classes are two allergies: "sulfa, penicillin", not "sulfa penicillin".
  return words.join(words.length > 1 && words.every(isClassWord) ? ', ' : ' ');
}

function tokenize(text) {
  return String(text || '').toLowerCase().match(/[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}'/+-]*|[.;,!?\n:।-]/gu) || [];
}

/**
 * Allergies recorded in free text ("allergic to penicillin", "penicillin allergy", "NSAID allergy",
 * "penicillin se allergy", "Allergies: sulfa"). "No known drug allergies" and "allergy nahi" are
 * ignored. Returns [{tokens, text}], one per allergen phrase.
 */
export function findAllergies(texts) {
  const out = [];
  for (const text of [].concat(texts || [])) {
    const t = tokenize(text);
    t.forEach((tok, k) => {
      if (!ALLERGY_WORD.test(tok)) return;
      // Up to 4 words before, back to a full stop, comma or number.
      const before = [];
      for (let j = k - 1; j >= 0 && before.length < 4 && !BREAK.test(t[j]) && !/^\d/.test(t[j]); j--) before.unshift(t[j]);
      let j = k + 1;
      if (t[j] === 'reaction' || t[j] === 'reactions') j++;
      const connected = CONNECTOR.has(t[j]);
      if (connected) j++;
      let n = k - 1;
      while (n >= 0 && NEGATION_FILLER.has(t[n])) n--;
      if (NEGATION.has(t[n]) || NEGATION_AFTER.has(t[connected ? j : k + 1])) return;
      const stop = before.reduce((at, w, i) => (BACK_STOP.has(w) ? i : at), -1);
      const phrase = before.slice(stop + 1).filter((w) => !FILLER.has(w));
      const lead = phrase.length;
      // After the word only when it is connected ("allergic TO penicillin", "Allergies: sulfa"),
      // so "allergic rhinitis" or "allergy ke liye cetirizine" name no allergen.
      if (connected) {
        // A list after a colon ("Allergies: sulfa, penicillin") or a comma before another allergen
        // class ("allergic to penicillin, sulfa") continues the allergen phrase.
        const list = t[j - 1] === ':';
        let words = 0;
        for (; j < t.length && words < 6; j++) {
          const w = t[j];
          if (w === ',' && (list || isClassWord(t[j + 1] || ''))) continue;
          if (BREAK.test(w) || /^\d/.test(w) || AFTER_STOP.has(w)) break;
          // A word followed by a dose starts the prescription ("... sulfa, Azithromycin 500 mg").
          if (words && /^\d/.test(t[j + 1] || '')) break;
          if (!FILLER.has(w)) { phrase.push(w); words++; }
        }
      }
      if (phrase.length) out.push({ tokens: phrase, text: phrase.join(' '), shown: shownAllergen(phrase, lead) });
    });
  }
  return out;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Does a medicine clash with a recorded allergy? names: the medicine's name plus its formulary name
 * and brand aliases. Returns {kind: 'class'|'drug'|'cross', label, member, said} or null.
 */
export function allergyConflict(names, allergies) {
  const ns = [...new Set(names.map((n) => String(n || '').toLowerCase().trim()).filter((n) => n.length >= 3))];
  let cross = null;
  for (const a of allergies || []) {
    for (const c of ALLERGY_CLASSES) {
      const said = a.tokens.find((w) => c.said.test(w));
      if (!said) continue;
      if (ns.some((n) => c.drug.test(n))) return { kind: 'class', label: c.label, member: c.member, said };
      if (c.cross && !cross && ns.some((n) => c.cross.drug.test(n))) cross = { kind: 'cross', label: c.label, member: c.cross.member, said };
    }
    const hit = ns.find((n) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRe(n)}(?![\\p{L}\\p{N}])`, 'u').test(a.text));
    if (hit) return { kind: 'drug', label: hit, member: '', said: hit };
  }
  return cross;
}

// ---------- children: weight-based (mg/kg) and age-based limits ----------
// For a child the adult maximum is far too high. Usual paediatric oral limits (IAP drug formulary,
// BNF for Children, NFI): mg per kg per dose and per day, a few fixed doses by age band, and drugs
// that are not given below an age. As with adult limits, the doctor can confirm and keep the dose.
export const CHILD_LIMITS = {
  Paracetamol: { perDose: 15, perDay: 60 }, // 10-15 mg/kg every 4-6 h, max 60 mg/kg/day (outpatient)
  Ibuprofen: { perDose: 10, perDay: 30, minAge: 0.25, minAgeWhy: 'is not given to babies under 3 months' },
  Amoxicillin: { perDay: 90 }, // 25-45 mg/kg/day, high dose up to 90 mg/kg/day
  'Amoxicillin + Clavulanic acid': { perDay: 90 },
  Azithromycin: { perDay: 10 }, // 10 mg/kg once daily
  Cefixime: { perDay: 8 }, // 8 mg/kg/day in 1-2 doses
  Metronidazole: { perDay: 40 }, // 30 mg/kg/day; amoebiasis up to 35-50 (40 is a middle line)
  Ondansetron: { perDose: 0.2 }, // weight bands of about 0.15 mg/kg per dose (2 mg for 8-15 kg)
  Domperidone: { perDose: 0.25, perDay: 0.75 }, // EMA/CDSCO 2014
  Prednisolone: { perDay: 2 }, // 1-2 mg/kg/day, max 60 mg
  Diclofenac: { perDay: 3 }, // 1 mg/kg up to three times a day
  Cetirizine: { byAge: [[2, 2.5], [6, 5]] }, // 6-23 months 2.5 mg/day; 2-5 years 5 mg/day; 6+ 10 mg
  Levocetirizine: { byAge: [[6, 1.25], [12, 2.5]] }, // 6 months-5 years 1.25 mg/day; 6-11 years 2.5 mg/day
  Montelukast: { byAge: [[6, 4], [15, 5]] }, // 6 months-5 years 4 mg; 6-14 years 5 mg; 15+ 10 mg
  Ciprofloxacin: { minAge: 18, minAgeWhy: 'is a fluoroquinolone, not usually given to children' },
  Doxycycline: { minAge: 8, minAgeWhy: 'stains the teeth of children under 8' },
  Tramadol: { minAge: 12, minAgeWhy: 'can stop the breathing of children under 12' },
  Metformin: { minAge: 10, minAgeWhy: 'is not used in children under 10' },
};

// Children up to this age (years) and this weight get mg/kg checks; heavier children get adult doses.
const CHILD_AGE = 12;
const ADULT_WEIGHT = 40;

/**
 * Weight from the vitals ("Weight 12 kg"), or null.
 */
export function weightFromFindings(findings) {
  for (const f of Array.isArray(findings) ? findings : []) {
    const m = String(f || '').match(/\b(?:weight|wt|wgt)\b\D{0,6}?(\d{1,3}(?:\.\d{1,2})?)\s*(kg|kgs|kilos?|kilograms?|lbs?|pounds?)?\b/i);
    // A weight typed in pounds ("Wt 40 lb") is converted, so a child's dose is checked against kg.
    const kg = m && /^(?:lbs?|pounds?)$/i.test(m[2] || '') ? Math.round(Number(m[1]) * 0.45359237 * 10) / 10 : m ? Number(m[1]) : 0;
    if (kg > 0 && kg < 250) return kg;
  }
  return null;
}

/**
 * Usual weight for age (APLS): under 1 year (months/2)+4, 1-5 years 2*age+8, 6-12 years 3*age+7.
 */
export function estimatedWeight(ageYears) {
  const a = Number(ageYears);
  if (!(a >= 0) || a > CHILD_AGE) return null;
  if (a < 1) return Math.round((a * 12) / 2 + 4);
  if (a < 6) return Math.round(2 * a + 8);
  return Math.round(3 * a + 7);
}

/** The child the dose checks are for: {age, weight, estimated}, or null for an adult or unknown age. */
export function childContext(patient = {}, findings = []) {
  const age = patient?.age == null || patient.age === '' ? null : Number(patient.age);
  if (age == null || !Number.isFinite(age) || age < 0 || age >= 18) return null;
  const weighed = weightFromFindings(findings);
  const weight = weighed ?? estimatedWeight(age);
  return { age, weight, estimated: weighed == null && weight != null };
}

const sayAge = (a) => {
  const t = a < 2 && !Number.isInteger(a) ? `${Math.round(a * 12)} month old` : `${fmt(a)} year old`;
  return `${/^(?:8|11|18)\b/.test(t) ? 'an' : 'a'} ${t}`;
};
const shortAge = (a) => (a < 2 && !Number.isInteger(a) ? `${Math.round(a * 12)} months` : `${fmt(a)} yrs`);
// A per-dose figure a doctor would write: whole mg above 10, one decimal below.
const niceDose = (n) => (n >= 10 ? Math.floor(n) : Math.floor(n * 10) / 10);

/**
 * {message, ask, suggest} when a child's dose is above the usual child limit, or the drug is not
 * given at this age; null otherwise. `suggest` (when there is one) is the largest usual strength
 * per tablet/dose, so the doctor can accept it in one tap or by saying "use suggested dose".
 */
export function childDoseIssue(m, name, child) {
  const rule = Object.prototype.hasOwnProperty.call(CHILD_LIMITS, name) ? CHILD_LIMITS[name] : null;
  if (!rule || !child) return null;
  const { age, weight, estimated } = child;
  if (rule.minAge != null && age < rule.minAge) {
    return {
      message: `Child ${shortAge(age)}: ${name} ${rule.minAgeWhy}`,
      ask: `The patient is ${sayAge(age)} child, and ${name} ${rule.minAgeWhy}. Say yes to keep it, or remove it.`,
    };
  }
  if (m?.strength == null || m.strength === '') return null;
  const per = toLimitUnit(Number(m.strength), m.unit, 'mg');
  if (per == null || !(per > 0)) return null;
  const tablets = tabletsPerDose(m.instructions);
  const dose = per * tablets;
  const n = dosesPerDay(m);
  const kg = estimated ? `about ${fmt(weight)} kg (estimated for age, not weighed)` : `${fmt(weight)} kg`;
  const sayKg = estimated ? `about ${fmt(weight)} kilos for age` : `${fmt(weight)} kilos`;
  let maxDose = null;
  let why = '';
  if (rule.byAge) {
    const band = rule.byAge.find(([below]) => age < below);
    if (band && n != null && dose * n > band[1] + 1e-9) {
      maxDose = band[1] / n;
      why = `${fmt(band[1])} mg a day at ${shortAge(age)}`;
    }
  } else if (weight && age < CHILD_AGE && weight < ADULT_WEIGHT) {
    const caps = [];
    if (rule.perDose) caps.push({ max: rule.perDose * weight, why: `${fmt(rule.perDose)} mg/kg per dose` });
    if (rule.perDay && n != null) caps.push({ max: (rule.perDay * weight) / n, why: `${fmt(rule.perDay)} mg/kg a day` });
    const over = caps.filter((c) => dose > c.max * 1.1 + 1e-9).sort((a, b) => a.max - b.max)[0];
    if (over) { maxDose = over.max; why = `${over.why} for ${kg}`; }
  }
  if (maxDose == null) return null;
  const suggest = niceDose(maxDose / tablets);
  const perKg = weight ? ` (${fmt(Math.round((dose / weight) * 10) / 10)} mg/kg)` : '';
  return {
    message: `Child ${shortAge(age)}: ${name} ${fmt(dose)} mg per dose${rule.byAge ? '' : perKg} is above the usual child dose: max ${fmt(niceDose(maxDose))} mg per dose (${why})`,
    ask: `The patient is ${sayAge(age)} child${rule.byAge ? '' : ` of ${sayKg}`}. ${name} ${fmt(dose)} milligrams is above the usual child dose of ${fmt(niceDose(maxDose))} milligrams. Say use suggested dose, or yes to keep it.`,
    suggest: suggest > 0 ? { strength: suggest, unit: 'mg' } : null,
  };
}
