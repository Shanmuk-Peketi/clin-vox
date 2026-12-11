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
const TABLETS_RE = /(?:^|[^\w.])(one and a half|one and half|1 and a half|1\.5|half|1\/2|½|\d+(?:\.\d+)?|one|two|three|four)\s*(?:a\s+)?(?:tablets?|tabs?|capsules?|caps?)\b/gi;
// Caps and daily totals ("max 4 tablets a day", "not more than 4 tablets", "3 tablets a day") are not a dose.
const COUNT_WORD = '(?:one and a half|one and half|1 and a half|half|\\d+(?:\\.\\d+)?|one|two|three|four|five|six)';
const CAP_OR_TOTAL_RE = new RegExp(`(?:\\b(?:max(?:imum)?(?:\\s+of)?|not more than|no more than|up ?to|at most)\\s+${COUNT_WORD}\\s*(?:tablets?|tabs?|capsules?|caps?)\\b(?:\\s*(?:a|per|in a)\\s*day|\\s*daily)?|${COUNT_WORD}\\s*(?:tablets?|tabs?|capsules?|caps?)\\s*(?:(?:a|per|in a)\\s*day|daily)\\b)`, 'gi');
const tabletWord = (w) => {
  w = w.toLowerCase();
  const n = /half/.test(w) && w !== 'half' ? 1.5 : w === 'half' || w === '1/2' || w === '½' ? 0.5 : COUNT_WORDS[w] || Number(w);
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
      if (phrase.length) out.push({ tokens: phrase, text: phrase.join(' ') });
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
