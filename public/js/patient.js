// Explaining a saved prescription to the patient by voice, in Telugu, Hindi or English, then checking that
// they understood (teach-back: "How many times a day will you take Metformin?"). Pure functions, no DOM.
// The sentences come from fixed templates filled from the checked prescription, never from AI translation:
// what the patient hears is exactly what the doctor confirmed. Drug names stay as printed on the strip.
import { romanizeIndic } from './translit.js';
import { USES, brandOf } from './clinical.js';
import { tabletsPerDose } from './limits.js';

export const PATIENT_LANGS = {
  te: { label: 'Telugu', speech: 'te-IN' },
  hi: { label: 'Hindi', speech: 'hi-IN' },
  en: { label: 'English', speech: 'en-IN' },
};

/** The patient language that goes with a dictation language ('te-IN' → 'te'); English otherwise. */
export const patientLangFor = (speechLang) => (/^te/.test(speechLang || '') ? 'te' : /^hi/.test(speechLang || '') ? 'hi' : 'en');

const T = {
  intro: { en: 'Here are your medicines.', hi: 'ये आपकी दवाइयाँ हैं।', te: 'ఇవి మీ మందులు.' },
  freq: {
    'once daily': { en: 'once a day', hi: 'दिन में एक बार', te: 'రోజుకు ఒకసారి' },
    'twice daily': { en: 'twice a day, morning and night', hi: 'दिन में दो बार, सुबह और रात', te: 'రోజుకు రెండు సార్లు, ఉదయం మరియు రాత్రి' },
    'three times daily': { en: 'three times a day, morning, afternoon and night', hi: 'दिन में तीन बार, सुबह, दोपहर और रात', te: 'రోజుకు మూడు సార్లు, ఉదయం, మధ్యాహ్నం, రాత్రి' },
    'four times daily': { en: 'four times a day', hi: 'दिन में चार बार', te: 'రోజుకు నాలుగు సార్లు' },
    'at bedtime': { en: 'once at night, before sleeping', hi: 'रात को सोने से पहले, एक बार', te: 'రాత్రి పడుకునే ముందు, ఒకసారి' },
    'once weekly': { en: 'once a week', hi: 'हफ़्ते में एक बार', te: 'వారానికి ఒకసారి' },
    'as needed (SOS)': { en: 'only when needed', hi: 'सिर्फ़ ज़रूरत होने पर', te: 'అవసరమైనప్పుడు మాత్రమే' },
    'after every episode': { en: 'after every episode', hi: 'हर बार तकलीफ़ होने के बाद', te: 'ప్రతిసారి ఇబ్బంది అయిన తర్వాత' },
    'once (stat)': { en: 'one dose, now', hi: 'अभी एक खुराक', te: 'ఇప్పుడు ఒక డోసు' },
  },
  // How it is given, when it is not swallowed, and a taper: said in the patient's language.
  forms: [
    { re: /\beye drops\b/i, en: 'in the eye', hi: 'आँख में डालें', te: 'కంటిలో వేయండి' },
    { re: /\bear drops\b/i, en: 'in the ear', hi: 'कान में डालें', te: 'చెవిలో వేయండి' },
    { re: /\bin the nose\b/i, en: 'in the nose', hi: 'नाक में डालें', te: 'ముక్కులో వేయండి' },
    { re: /\bapply locally\b/i, en: 'apply on the skin', hi: 'त्वचा पर लगाएँ', te: 'చర్మంపై రాయండి' },
    { re: /\binhaler\b/i, en: 'with the inhaler', hi: 'इनहेलर से', te: 'ఇన్హేలర్‌తో' },
    { re: /\bnebulisation\b/i, en: 'by nebuliser', hi: 'नेबुलाइज़र से', te: 'నెబ్యులైజర్‌తో' },
    { re: /\bunder the tongue\b/i, en: 'under the tongue', hi: 'जीभ के नीचे रखें', te: 'నాలుక కింద ఉంచండి' },
    { re: /\binjection\b/i, en: 'injection', hi: 'इंजेक्शन', te: 'ఇంజెక్షన్' },
    { after: true, re: /\bthen taper as advised\b/i, en: 'then reduce slowly, as the doctor told you', hi: 'फिर डॉक्टर के बताए अनुसार धीरे-धीरे कम करें', te: 'తర్వాత డాక్టర్ చెప్పినట్లు నెమ్మదిగా తగ్గించండి' },
  ],
  timing: [
    { re: /after (?:food|meals?)|khane ke baad|bhojanam tarvata/i, en: 'after food', hi: 'खाने के बाद', te: 'భోజనం తర్వాత' },
    { re: /before (?:food|meals?)|khane se pehle|bhojananiki mundu/i, en: 'before food', hi: 'खाने से पहले', te: 'భోజనానికి ముందు' },
    { re: /empty stomach|khali pet|khali kadupu/i, en: 'on an empty stomach', hi: 'खाली पेट', te: 'ఖాళీ కడుపుతో' },
  ],
  // How much each time, when it is not one tablet ("half tablet per dose" in the record).
  perDose: {
    en: (n) => (n === 0.25 ? 'a quarter of a tablet each time' : n === 0.5 ? 'half a tablet each time' : n === 1.5 ? 'one and a half tablets each time' : `${n} tablets each time`),
    hi: (n) => (n === 0.25 ? 'हर बार चौथाई गोली' : n === 0.5 ? 'हर बार आधी गोली' : n === 1.5 ? 'हर बार डेढ़ गोली' : n === 2.5 ? 'हर बार ढाई गोली' : `हर बार ${n} गोली`),
    te: (n) => (n === 0.25 ? 'ప్రతిసారి పావు మాత్ర' : n === 0.5 ? 'ప్రతిసారి సగం మాత్ర' : n === 1.5 ? 'ప్రతిసారి ఒకటిన్నర మాత్ర' : `ప్రతిసారి ${n} మాత్రలు`),
  },
  days: { en: (n) => `for ${n} day${n === 1 ? '' : 's'}`, hi: (n) => `${n} दिन तक`, te: (n) => `${n} రోజులు` },
  ongoing: { en: 'every day; do not stop without asking the doctor', hi: 'रोज़ लेते रहें, डॉक्टर से पूछे बिना बंद न करें', te: 'ప్రతి రోజు వేసుకోండి, డాక్టర్‌ను అడగకుండా ఆపకండి' },
  followUp: { en: (n) => `Come back after ${n} day${n === 1 ? '' : 's'}.`, hi: (n) => `${n} दिन बाद फिर दिखाइए।`, te: (n) => `${n} రోజుల తర్వాత మళ్ళీ రండి.` },
  askTimes: { en: (d) => `How many times a day will you take ${d}?`, hi: (d) => `${d} दिन में कितनी बार लेनी है?`, te: (d) => `${d} రోజుకు ఎన్ని సార్లు వేసుకోవాలి?` },
  askDays: { en: (d) => `For how many days will you take ${d}?`, hi: (d) => `${d} कितने दिन लेनी है?`, te: (d) => `${d} ఎన్ని రోజులు వేసుకోవాలి?` },
  right: { en: 'Correct.', hi: 'बिल्कुल सही।', te: 'సరిగ్గా చెప్పారు.' },
  wrongTimes: { en: (d, n) => `Not quite. ${d}: ${n} times a day. Listen once more.`, hi: (d, n) => `नहीं, ${d} दिन में ${n} बार लेनी है। फिर से सुनिए।`, te: (d, n) => `కాదు, ${d} రోజుకు ${n} సార్లు వేసుకోవాలి. మళ్ళీ వినండి.` },
  wrongDays: { en: (d, n) => `Not quite. ${d}: for ${n} days. Listen once more.`, hi: (d, n) => `नहीं, ${d} ${n} दिन तक लेनी है। फिर से सुनिए।`, te: (d, n) => `కాదు, ${d} ${n} రోజులు వేసుకోవాలి. మళ్ళీ వినండి.` },
  notHeard: { en: 'Sorry, I did not catch that. Please say it again.', hi: 'माफ़ कीजिए, सुनाई नहीं दिया। फिर से बोलिए।', te: 'క్షమించండి, వినిపించలేదు. మళ్ళీ చెప్పండి.' },
  done: { en: 'Thank you. Get well soon.', hi: 'धन्यवाद। जल्दी ठीक हो जाइए।', te: 'ధన్యవాదాలు. త్వరగా కోలుకోండి.' },
  askDoctor: { en: 'Please ask the doctor or nurse to explain once more.', hi: 'कृपया डॉक्टर या नर्स से एक बार फिर समझ लीजिए।', te: 'దయచేసి డాక్టర్ లేదా నర్సును మళ్ళీ ఒకసారి అడిగి తెలుసుకోండి.' },
};

// What each medicine is for, in the patient's language (the English comes from clinical.js USES).
const USE_TEXT = {
  'fever or pain': { hi: 'बुखार या दर्द के लिए', te: 'జ్వరం లేదా నొప్పికి' },
  'pain or fever': { hi: 'दर्द या बुखार के लिए', te: 'నొప్పి లేదా జ్వరానికి' },
  infection: { hi: 'इन्फेक्शन के लिए', te: 'ఇన్ఫెక్షన్ కోసం' },
  'infection or loose motions': { hi: 'इन्फेक्शन या दस्त के लिए', te: 'ఇన్ఫెక్షన్ లేదా విరేచనాలకు' },
  vomiting: { hi: 'उल्टी के लिए', te: 'వాంతులకు' },
  'vomiting or bloating': { hi: 'उल्टी या पेट फूलने के लिए', te: 'వాంతులు లేదా కడుపు ఉబ్బరానికి' },
  acidity: { hi: 'एसिडिटी के लिए', te: 'గ్యాస్, ఎసిడిటీకి' },
  'allergy or cold': { hi: 'एलर्जी या ज़ुकाम के लिए', te: 'అలర్జీ లేదా జలుబుకు' },
  'allergy or asthma': { hi: 'एलर्जी या दमा के लिए', te: 'అలర్జీ లేదా ఆస్తమాకు' },
  'breathing (asthma)': { hi: 'साँस के लिए', te: 'శ్వాస కోసం' },
  pain: { hi: 'दर्द के लिए', te: 'నొప్పికి' },
  'swelling or allergy (steroid)': { hi: 'सूजन या एलर्जी के लिए', te: 'వాపు లేదా అలర్జీకి' },
  'blood sugar': { hi: 'शुगर के लिए', te: 'షుగర్ కోసం' },
  'blood pressure': { hi: 'बीपी के लिए', te: 'బీపీ కోసం' },
  cholesterol: { hi: 'कोलेस्ट्रॉल के लिए', te: 'కొలెస్ట్రాల్ కోసం' },
  'itching or anxiety': { hi: 'खुजली या घबराहट के लिए', te: 'దురద లేదా ఆందోళనకు' },
  'anxiety or fits': { hi: 'घबराहट या दौरे के लिए', te: 'ఆందోళన లేదా ఫిట్స్ కోసం' },
  'vitamin D': { hi: 'विटामिन डी के लिए', te: 'విటమిన్ డి కోసం' },
  'mental illness (antipsychotic)': { hi: 'मानसिक इलाज के लिए', te: 'మానసిక చికిత్స కోసం' },
  'loose motions or dehydration': { hi: 'दस्त और पानी की कमी के लिए', te: 'విరేచనాలు, నీరసానికి' },
};

const TIMES_PER_DAY = { 'once daily': 1, 'twice daily': 2, 'three times daily': 3, 'four times daily': 4, 'at bedtime': 1 };

/** The name the patient sees on the strip: "Olvance (Olmesartan)", or the generic name alone. */
export function patientDrugName(m) {
  const brand = brandOf(m);
  return brand && brand.toLowerCase() !== String(m.drug || '').toLowerCase() ? `${brand} (${m.drug})` : String(m.drug || '');
}

function purpose(drug, lang) {
  const use = USES[drug];
  if (!use) return '';
  return lang === 'en' ? `for ${use}` : USE_TEXT[use]?.[lang] || '';
}

/** One sentence for one medicine, e.g. "Metformin 500 mg, షుగర్ కోసం: రోజుకు రెండు సార్లు, …, 30 రోజులు." */
// Units that are counted in tablets (a syrup in ml, a sachet or puffs are said with their own amount).
const TABLET_UNITS = new Set(['', 'mg', 'g', 'mcg', 'tablet']);
// The amount per dose as the parser writes it into the instructions: "half tablet per dose", "2 tablets per dose".
const PER_DOSE_TEXT_RE = /\b(?:quarter|half|one and a half|\d+(?:\.\d+)?)\s+(?:tablet|capsule)s?\s+per\s+dose\b/gi;

export function medicineSentence(m, lang) {
  const name = patientDrugName(m);
  const dose = m.strength ? ` ${m.strength}${m.unit ? ` ${m.unit === 'drops' && Number(m.strength) === 1 ? 'drop' : m.unit}` : ''}` : '';
  const why = purpose(m.drug, lang);
  const parts = [];
  const f = T.freq[m.frequency]?.[lang];
  if (f) parts.push(f);
  const ins = String(m.instructions || '');
  // Half a tablet, two tablets: said in the patient's language, or "three times a day" means a whole tablet.
  const each = TABLET_UNITS.has(m.unit || '') ? tabletsPerDose(ins) : 1;
  if (each !== 1) parts.push(T.perDose[lang](each));
  const forms = T.forms.filter((x) => x.re.test(ins));
  for (const x of forms) if (!x.after) parts.push(x[lang]);
  const timing = T.timing.find((t) => t.re.test(ins));
  if (timing) parts.push(timing[lang]);
  // Anything else the doctor said is kept as said, never machine-translated (and never dropped). IV / IM and
  // a dose per kg are for the nurse and the pharmacist (printed), not words for the patient.
  let rest = ins.replace(PER_DOSE_TEXT_RE, ' ').replace(/\b(?:IV|IM)\b|\b\d+(?:\.\d+)? mg\/kg per dose\b/g, ' ');
  for (const x of forms) rest = rest.replace(new RegExp(x.re.source, 'gi'), ' ');
  if (timing) rest = rest.replace(new RegExp(timing.re.source, 'gi'), ' ');
  rest = rest.split(/[,;]/).map((x) => x.trim()).filter(Boolean).join(', ');
  if (rest) parts.push(rest);
  if (m.durationDays) parts.push(T.days[lang](m.durationDays));
  else if (m.ongoing) parts.push(T.ongoing[lang]);
  for (const x of forms) if (x.after) parts.push(x[lang]); // the taper comes after how long
  const end = lang === 'hi' ? '।' : '.';
  return `${name}${dose}${why ? `, ${why}` : ''}${parts.length ? `: ${parts.join(', ')}` : ''}${end}`;
}

/** Everything to say, in order: [{ text, medIndex? }]. */
export function explainLines(record, lang = 'en') {
  const L = PATIENT_LANGS[lang] ? lang : 'en';
  const meds = record?.medications || [];
  const lines = [{ text: T.intro[L] }];
  meds.forEach((m, i) => { if (m?.drug) lines.push({ text: medicineSentence(m, L), medIndex: i }); });
  if (record?.followUpDays) lines.push({ text: T.followUp[L](record.followUpDays) });
  return lines;
}

/**
 * The teach-back question: how many times a day for the first medicine taken on a schedule; otherwise how many
 * days for the first medicine with a duration; null when there is nothing to ask (only SOS medicines).
 */
export function teachBackQuestion(record, lang = 'en') {
  const L = PATIENT_LANGS[lang] ? lang : 'en';
  const meds = record?.medications || [];
  const i = meds.findIndex((m) => TIMES_PER_DAY[m?.frequency]);
  if (i >= 0) {
    const name = patientDrugName(meds[i]);
    return { kind: 'timesPerDay', medIndex: i, medicine: meds[i].drug, expected: TIMES_PER_DAY[meds[i].frequency], text: T.askTimes[L](name) };
  }
  const j = meds.findIndex((m) => m?.durationDays);
  if (j >= 0) {
    const name = patientDrugName(meds[j]);
    return { kind: 'days', medIndex: j, medicine: meds[j].drug, expected: meds[j].durationDays, text: T.askDays[L](name) };
  }
  return null;
}

// ---------- reading the patient's answer ----------
const NUMBER_WORDS = [
  // English
  [/^(?:one|once|single)$/, 1], [/^(?:two|twice|double)$/, 2], [/^(?:three|thrice)$/, 3], [/^four$/, 4], [/^five$/, 5],
  [/^six$/, 6], [/^seven$/, 7], [/^eight$/, 8], [/^nine$/, 9], [/^ten$/, 10], [/^fourteen$/, 14], [/^fifteen$/, 15], [/^thirty$/, 30],
  // Hindi (as Chrome or the romanizer writes it)
  [/^(?:ek|ik|eka)(?:baar|bar)?$/, 1], [/^(?:do|dho|dono)(?:baar|bar)?$/, 2], [/^(?:teen|tin|tiin)(?:baar|bar)?$/, 3], [/^(?:char|chaar)(?:baar|bar)?$/, 4],
  [/^(?:paanch|panch|panc)$/, 5], [/^(?:saat|sat)$/, 7], [/^(?:das|dus)$/, 10], [/^(?:pandrah|pandra)$/, 15], [/^(?:tees|tis)$/, 30],
  // Telugu
  [/^(?:okati|oka|okka|okkati|okasari|okkasari|okasaari)$/, 1], [/^(?:rendu|rendusarlu|rendusaarlu)$/, 2], [/^(?:moodu|mudu|muudu|mudusarlu)$/, 3],
  [/^(?:naalugu|nalugu|nalugusarlu)$/, 4], [/^(?:aidu|aydu|ayidu)$/, 5], [/^(?:edu|eedu)$/, 7], [/^(?:padi)$/, 10], [/^(?:muppai|muppay)$/, 30],
];
const TIMES_WORD = /^(?:times?|baar|bar|baari|sarlu|saarlu|sarle|sari|saari|saarlu)$/;
const DAY_PARTS = [
  [/^(?:morning|subah|subha|savere|udayam|podduna|poddunne)$/, 'morning'],
  [/^(?:afternoon|noon|dopahar|dopehar|madhyahnam|madhyanam|madhyaahnam)$/, 'afternoon'],
  [/^(?:evening|shaam|sham|sayantram|saayantram)$/, 'evening'],
  [/^(?:night|raat|rat|raatri|ratri|rathri)$/, 'night'],
];

const numberOf = (tok) => {
  if (/^\d{1,3}$/.test(tok)) return Number(tok);
  const hit = NUMBER_WORDS.find(([re]) => re.test(tok));
  return hit ? hit[1] : null;
};

/**
 * The number in a spoken answer: "rendu sarlu", "రెండు సార్లు", "do baar", "दो बार", "twice", "3".
 * A number next to "times / baar / sarlu" wins over others ("oka tablet, rendu sarlu" is 2). With no number,
 * times of day are counted ("subah aur raat", "ఉదయం, రాత్రి" are 2). Null when nothing is understood.
 */
export function parseCount(text) {
  const tokens = romanizeIndic(String(text || '')).toLowerCase().replace(/[^a-z0-9\s]+/g, ' ').split(/\s+/).filter(Boolean);
  if (!tokens.length) return null;
  for (let i = 0; i < tokens.length; i += 1) {
    const n = numberOf(tokens[i]);
    if (n != null && (TIMES_WORD.test(tokens[i + 1] || '') || /(?:baar|bar|sarlu|saarlu)$/.test(tokens[i]))) return n;
  }
  const first = tokens.map(numberOf).find((n) => n != null);
  if (first != null) return first;
  const parts = new Set(tokens.map((t) => DAY_PARTS.find(([re]) => re.test(t))?.[1]).filter(Boolean));
  return parts.size ? parts.size : null;
}

/** Checks an answer against the question: { value, correct } (value null when nothing was understood). */
export function checkTeachBack(answer, question) {
  const value = parseCount(answer);
  return { value, correct: value != null && value === question?.expected };
}

/** What to say after an answer. */
export function teachBackReply(result, question, lang = 'en') {
  const L = PATIENT_LANGS[lang] ? lang : 'en';
  if (result.correct) return T.right[L];
  if (result.value == null) return T.notHeard[L];
  const name = question.medicine;
  return question.kind === 'days' ? T.wrongDays[L](name, question.expected) : T.wrongTimes[L](name, question.expected);
}

export const closingLine = (understood, lang = 'en') => (understood ? T.done : T.askDoctor)[PATIENT_LANGS[lang] ? lang : 'en'];

/** The result kept on the visit and printed on the prescription. */
export function teachBackRecord(question, lang, tries) {
  return {
    lang,
    kind: question?.kind || null,
    medicine: question?.medicine || null,
    expected: question?.expected ?? null,
    tries: tries.map((t) => ({ heard: String(t.heard || '').slice(0, 200), value: t.value ?? null, correct: Boolean(t.correct) })),
    understood: tries.some((t) => t.correct),
    at: new Date().toISOString(),
  };
}

/** One line for the printed prescription. */
export function teachBackSummary(tb) {
  if (!tb) return '';
  const lang = PATIENT_LANGS[tb.lang]?.label || tb.lang;
  if (!tb.kind) return `Explained to the patient by voice in ${lang}.`;
  const asked = tb.kind === 'days' ? `how many days of ${tb.medicine}` : `how many times a day for ${tb.medicine}`;
  return `Explained to the patient by voice in ${lang}. Teach-back (${asked}): ${tb.understood ? 'understood ✓' : 'not understood ✗, explain in person'}.`;
}

/** The teach-back result as stored on a visit (the server keeps it only in this shape). */
export function cleanTeachBack(tb) {
  if (!tb || typeof tb !== 'object') return undefined;
  const str = (v, n) => (v == null ? null : String(v).slice(0, n));
  const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    lang: ['te', 'hi', 'en'].includes(tb.lang) ? tb.lang : 'en',
    kind: ['timesPerDay', 'days'].includes(tb.kind) ? tb.kind : null,
    medicine: str(tb.medicine, 120),
    expected: num(tb.expected),
    tries: (Array.isArray(tb.tries) ? tb.tries : []).slice(0, 6).map((t) => ({ heard: str(t?.heard, 200) || '', value: num(t?.value), correct: Boolean(t?.correct) })),
    understood: Boolean(tb.understood),
    at: str(tb.at, 40),
  };
}
