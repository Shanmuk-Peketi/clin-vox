// ClinVox: the prescription in the patient's own words and language ("talking prescription").
// The nurse plays it aloud at hand-over, the printout shows the same timetable (morning / afternoon /
// evening / night, before or after food), and a QR code on the printout opens it on any phone
// (listen.html), where the family can play it again. Templates, not machine translation: every
// sentence is built from the structured record, so it says exactly what the doctor confirmed.
// Pure functions only (no DOM).
import { FREQUENCIES, findFormularyEntry } from './clinical.js';
import { tabletsPerDose } from './limits.js';

export const PATIENT_LANGS = ['hi', 'te', 'en'];
export const SPEECH_LANG = { en: 'en-IN', hi: 'hi-IN', te: 'te-IN' };

// Taken at night unless the doctor says otherwise (sedating antihistamines, montelukast, statins).
const NIGHT_DRUGS = /^(?:cetirizine|levocetirizine|montelukast|montelukast \+ levocetirizine|hydroxyzine|atorvastatin|clonazepam)$/i;
const NIGHT_WORDS = /\b(?:night|bedtime|bed time|hs|raat|rat|ratri|రాత్రి|रात|sone se pehle|nidra)\b/i;
const MORNING_WORDS = /\b(?:morning|subah|subha|udayam|ఉదయం|सुबह|breakfast)\b/i;
const EMPTY_WORDS = /\b(?:empty stomach|khali pet|bhookhe pet|ఖాళీ కడుపు|kaali kadupu|khaali kadupu)\b/i;
const BEFORE_WORDS = /\b(?:before (?:food|meals?|breakfast|lunch|dinner|eating)|khane se pehle|khana khane se pehle|bhojananiki mundu|tinadaniki mundu|ac)\b/i;
const AFTER_WORDS = /\b(?:after (?:food|meals?|breakfast|lunch|dinner|eating)|with (?:food|meals?)|khane ke baad|khana khane ke baad|bhojanam tarvata|tinna tarvata|pc)\b/i;

const SLOT_SETS = {
  'once daily': [1, 0, 0, 0],
  'twice daily': [1, 0, 0, 1],
  'three times daily': [1, 1, 0, 1],
  'four times daily': [1, 1, 1, 1],
  'at bedtime': [0, 0, 0, 1],
};

/**
 * When and how much: {mode, slots: [morning, afternoon, evening, night] (doses at each), amount,
 * food: 'before' | 'after' | 'empty' | '', hours, maxTimes, days, ongoing}.
 * mode: 'slots' | 'sos' | 'episode' | 'stat' | 'weekly'.
 */
export function doseSchedule(m) {
  const f = String(m?.frequency || '').trim();
  const ins = String(m?.instructions || '');
  const entry = findFormularyEntry(m?.drug);
  const name = entry ? entry.name : String(m?.drug || '');
  let mode = 'slots';
  let slots = [0, 0, 0, 0];
  let hours = null;
  const hx = f.match(/\b(?:every|q)\s*(\d+)\s*(?:hours?|hrs?|h)\b/i) || f.match(/\b(\d+)\s*hourly\b/i);
  if (SLOT_SETS[f]) slots = [...SLOT_SETS[f]];
  else if (hx) { hours = Number(hx[1]); slots = hours >= 24 ? [1, 0, 0, 0] : hours >= 12 ? [1, 0, 0, 1] : hours >= 8 ? [1, 1, 0, 1] : [1, 1, 1, 1]; }
  else if (f === 'once weekly') mode = 'weekly';
  else if (f === 'after every episode') mode = 'episode';
  else if (f === 'once (stat)') mode = 'stat';
  else if (/needed|sos/i.test(f) || (!f && m?.asNeeded)) mode = 'sos';
  else if (/twice/i.test(f)) slots = [1, 0, 0, 1];
  else if (/thrice|three/i.test(f)) slots = [1, 1, 0, 1];
  else slots = [1, 0, 0, 0];
  // Once a day: at night when the instructions (or the drug) say so.
  if (mode === 'slots' && slots.join('') === '1000' && !hours && (NIGHT_WORDS.test(ins) || (NIGHT_DRUGS.test(name) && !MORNING_WORDS.test(ins)))) slots = [0, 0, 0, 1];
  const n = tabletsPerDose(ins);
  let amount;
  const site = /\beye drops\b/i.test(ins) ? 'eye' : /\bear drops\b/i.test(ins) ? 'ear' : /\bin the nose\b/i.test(ins) ? 'nose' : '';
  if (m?.unit === 'drops') amount = { n: Number(m.strength) || 1, kind: 'drop', site };
  else if (/\bapply locally\b/i.test(ins)) amount = { n: 1, kind: 'apply' };
  else if (/\binjection\b/i.test(ins)) amount = { n: 1, kind: 'injection' };
  else if (m?.unit === 'ml') amount = { n: Number(m.strength) || 5, kind: 'ml' };
  else if (m?.unit === 'sachet' || (entry && entry.unit === 'sachet')) amount = { n, kind: 'sachet' };
  else if (m?.unit === 'puffs') amount = { n: Number(m.strength) || 2, kind: 'puff' };
  else if (m?.unit === 'IU') amount = { n, kind: 'dose' };
  else amount = { n, kind: 'tablet' };
  if (mode === 'slots') slots = slots.map((s) => (s ? amount.n : 0));
  const food = EMPTY_WORDS.test(ins) ? 'empty' : BEFORE_WORDS.test(ins) ? 'before' : AFTER_WORDS.test(ins) ? 'after' : '';
  const cap = ins.match(/\b(?:max(?:imum)?|not more than|up ?to)\s+(\d+)\s*(?:times|doses|tablets?)?\s*(?:a|per|in a)?\s*day\b/i);
  return {
    mode, slots, amount, food, hours,
    asNeeded: Boolean(m?.asNeeded) && mode === 'slots',
    maxTimes: cap ? Number(cap[1]) : null,
    days: Number(m?.durationDays) > 0 ? Number(m.durationDays) : null,
    ongoing: Boolean(m?.ongoing),
  };
}

// ---------- words, per language ----------
const W = {
  en: {
    slots: ['morning', 'afternoon', 'evening', 'night'],
    and: 'and',
    amount: ({ n, kind, site }) => {
      if (kind === 'drop') return `${n} drop${n === 1 ? '' : 's'}${site ? ` in the ${site}` : ''}`;
      if (kind === 'apply') return 'apply on the skin';
      if (kind === 'injection') return 'injection';
      if (kind === 'ml') return `${n} ml`;
      if (kind === 'sachet') return n === 1 ? '1 sachet' : `${n} sachets`;
      if (kind === 'puff') return `${n} puffs`;
      if (kind === 'dose') return n === 1 ? '1 dose' : `${n} doses`;
      if (n === 0.25) return 'a quarter of a tablet';
      if (n === 0.5) return 'half a tablet';
      if (n === 1.5) return 'one and a half tablets';
      return n === 1 ? '1 tablet' : `${n} tablets`;
    },
    food: { after: 'after food', before: 'before food', empty: 'on an empty stomach' },
    days: (d) => (d % 30 === 0 ? `for ${d / 30} month${d === 30 ? '' : 's'}` : d % 7 === 0 ? `for ${d / 7} week${d === 7 ? '' : 's'}` : `for ${d} day${d === 1 ? '' : 's'}`),
    ongoing: 'every day; do not stop on your own',
    taper: 'then reduce slowly, as the doctor told you',
    ongoingShort: 'every day, do not stop',
    sos: 'only when needed',
    ifNeeded: 'only if needed',
    episode: 'after every loose motion or vomit',
    stat: 'just once, today',
    weekly: (day) => `once a week, every ${day}`,
    hours: (h) => `every ${h} hours`,
    maxTimes: (k) => `not more than ${k} times a day`,
    hello: (n) => `Hello${n ? ` ${n}` : ''}. Here is how to take your medicines.`,
    review: (date) => `Come back to see the doctor on ${date}.`,
    worse: 'If you feel worse, come back to the clinic at once.',
    advice: 'Advice',
    weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    date: (d, mo) => `${d} ${mo}`,
    stop: (x) => `Stop ${x}`,
  },
  hi: {
    slots: ['सुबह', 'दोपहर', 'शाम', 'रात'],
    and: 'और',
    amount: ({ n, kind, site }) => {
      if (kind === 'drop') return `${{ eye: 'आँख में ', ear: 'कान में ', nose: 'नाक में ' }[site] || ''}${n} बूंद`;
      if (kind === 'apply') return 'त्वचा पर लगाएँ';
      if (kind === 'injection') return 'इंजेक्शन';
      if (kind === 'ml') return `${n} ml`;
      if (kind === 'sachet') return `${n} पैकेट`;
      if (kind === 'puff') return `${n} पफ़`;
      if (kind === 'dose') return `${n} ख़ुराक`;
      if (n === 0.25) return 'चौथाई गोली';
      if (n === 0.5) return 'आधी गोली';
      if (n === 1.5) return 'डेढ़ गोली';
      if (n === 2.5) return 'ढाई गोली';
      return `${n} गोली`;
    },
    food: { after: 'खाना खाने के बाद', before: 'खाना खाने से पहले', empty: 'खाली पेट' },
    days: (d) => (d % 30 === 0 ? `${d / 30} महीने तक` : d % 7 === 0 ? `${d / 7} हफ़्ते तक` : `${d} दिन तक`),
    ongoing: 'रोज़ लेते रहें, अपने आप बंद न करें',
    taper: 'फिर डॉक्टर के बताए अनुसार धीरे-धीरे कम करें',
    ongoingShort: 'रोज़, बंद न करें',
    sos: 'सिर्फ़ ज़रूरत होने पर',
    ifNeeded: 'सिर्फ़ ज़रूरत होने पर',
    episode: 'हर बार दस्त या उल्टी होने के बाद',
    stat: 'सिर्फ़ एक बार, आज',
    weekly: (day) => `हफ़्ते में एक बार, हर ${day}`,
    hours: (h) => `हर ${h} घंटे में`,
    maxTimes: (k) => `दिन में ${k} बार से ज़्यादा नहीं`,
    hello: (n) => `नमस्ते${n ? ` ${n} जी` : ''}। आपकी दवाइयाँ ऐसे लेनी हैं।`,
    review: (date) => `${date} को डॉक्टर को दोबारा दिखाने आइए।`,
    worse: 'तबीयत ज़्यादा ख़राब हो तो तुरंत क्लिनिक आइए।',
    advice: 'सलाह',
    weekdays: ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'],
    months: ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'],
    date: (d, mo) => `${d} ${mo}`,
    stop: (x) => `${x} बंद कर दें`,
  },
  te: {
    slots: ['ఉదయం', 'మధ్యాహ్నం', 'సాయంత్రం', 'రాత్రి'],
    and: 'మరియు',
    amount: ({ n, kind, site }) => {
      if (kind === 'drop') return `${{ eye: 'కంటిలో ', ear: 'చెవిలో ', nose: 'ముక్కులో ' }[site] || ''}${n} ${n === 1 ? 'చుక్క' : 'చుక్కలు'}`;
      if (kind === 'apply') return 'చర్మంపై రాయండి';
      if (kind === 'injection') return 'ఇంజెక్షన్';
      if (kind === 'ml') return `${n} ml`;
      if (kind === 'sachet') return `${n} ప్యాకెట్`;
      if (kind === 'puff') return `${n} పఫ్‌లు`;
      if (kind === 'dose') return `${n} డోస్`;
      if (n === 0.25) return 'పావు మాత్ర';
      if (n === 0.5) return 'సగం మాత్ర';
      if (n === 1.5) return 'ఒకటిన్నర మాత్ర';
      return n === 1 ? '1 మాత్ర' : `${n} మాత్రలు`;
    },
    food: { after: 'భోజనం తర్వాత', before: 'భోజనానికి ముందు', empty: 'ఖాళీ కడుపుతో' },
    days: (d) => (d % 30 === 0 ? `${d / 30} నెల${d === 30 ? '' : 'లు'}` : d % 7 === 0 ? `${d / 7} వార${d === 7 ? 'ం' : 'ాలు'}` : `${d} రోజు${d === 1 ? '' : 'లు'}`),
    ongoing: 'రోజూ వేసుకోండి, మీ అంతట మీరు ఆపకండి',
    taper: 'తర్వాత డాక్టర్ చెప్పినట్లు నెమ్మదిగా తగ్గించండి',
    ongoingShort: 'రోజూ, ఆపకండి',
    sos: 'అవసరమైనప్పుడు మాత్రమే',
    ifNeeded: 'అవసరమైతే మాత్రమే',
    episode: 'ప్రతిసారి విరేచనం లేదా వాంతి అయిన తర్వాత',
    stat: 'ఒక్కసారి మాత్రమే, ఈ రోజు',
    weekly: (day) => `వారానికి ఒకసారి, ప్రతి ${day}`,
    hours: (h) => `ప్రతి ${h} గంటలకు`,
    maxTimes: (k) => `రోజుకి ${k} సార్ల కంటే ఎక్కువ వద్దు`,
    hello: (n) => `నమస్కారం${n ? ` ${n} గారు` : ''}. మీ మందులు ఇలా వేసుకోండి.`,
    review: (date) => `${date} న మళ్ళీ డాక్టర్‌కి చూపించుకోవడానికి రండి.`,
    worse: 'ఆరోగ్యం ఇంకా బాగోలేకపోతే వెంటనే క్లినిక్‌కి రండి.',
    advice: 'సలహా',
    weekdays: ['ఆదివారం', 'సోమవారం', 'మంగళవారం', 'బుధవారం', 'గురువారం', 'శుక్రవారం', 'శనివారం'],
    months: ['జనవరి', 'ఫిబ్రవరి', 'మార్చి', 'ఏప్రిల్', 'మే', 'జూన్', 'జూలై', 'ఆగస్టు', 'సెప్టెంబర్', 'అక్టోబర్', 'నవంబర్', 'డిసెంబర్'],
    date: (d, mo) => `${mo} ${d}`,
    stop: (x) => `${x} ఆపేయండి`,
  },
};

// Common advice, said the way a nurse would say it. Anything else is kept as the doctor said it.
const ADVICE = [
  { re: /\b(?:plenty of|more|lots of|enough)\s+(?:water|fluids|liquids)\b|\bdrink (?:more )?(?:water|fluids)\b|\bhydrat/i, en: 'Drink plenty of water.', hi: 'खूब पानी पिएँ।', te: 'నీళ్ళు ఎక్కువగా తాగండి.' },
  { re: /\b(?:bed ?rest|take rest|rest)\b|\baaram\b/i, en: 'Take rest.', hi: 'आराम करें।', te: 'విశ్రాంతి తీసుకోండి.' },
  { re: /\bgargl/i, en: 'Gargle with warm salt water.', hi: 'गुनगुने नमक वाले पानी से गरारे करें।', te: 'గోరువెచ్చని ఉప్పు నీటితో పుక్కిలించండి.' },
  { re: /\bsteam\b/i, en: 'Take steam.', hi: 'भाप लें।', te: 'ఆవిరి పట్టండి.' },
  { re: /\b(?:avoid|no)\s+(?:oily|spicy|fried|outside|junk)\b/i, en: 'Do not eat oily, spicy or outside food.', hi: 'तला, मसालेदार और बाहर का खाना न खाएँ।', te: 'నూనె, కారం, బయటి ఆహారం తినకండి.' },
  { re: /\b(?:light|soft|bland)\s+(?:diet|food)\b/i, en: 'Eat light food.', hi: 'हल्का खाना खाएँ।', te: 'తేలికపాటి ఆహారం తినండి.' },
  { re: /\b(?:no|avoid|stop)\s+(?:alcohol|drinking|smoking)\b/i, en: 'No alcohol or smoking.', hi: 'शराब और सिगरेट न पिएँ।', te: 'మద్యం, సిగరెట్ వద్దు.' },
  { re: /\b(?:low|less|reduce|avoid)\s+salt\b/i, en: 'Eat less salt.', hi: 'नमक कम खाएँ।', te: 'ఉప్పు తక్కువగా తినండి.' },
  { re: /\b(?:avoid|no|less|reduce)\s+(?:sugar|sweets?)\b/i, en: 'Avoid sugar and sweets.', hi: 'चीनी और मीठा न खाएँ।', te: 'చక్కెర, తీపి తినకండి.' },
  { re: /\b(?:walk|exercise)\b/i, en: 'Walk or exercise every day.', hi: 'रोज़ टहलें या व्यायाम करें।', te: 'రోజూ నడవండి లేదా వ్యాయామం చేయండి.' },
  { re: /\bORS\b/, en: 'Drink ORS after every loose motion.', hi: 'हर दस्त के बाद ORS पिएँ।', te: 'ప్రతి విరేచనం తర్వాత ORS తాగండి.' },
];

export function adviceLine(text, lang = 'en') {
  const t = String(text || '').trim();
  if (!t) return '';
  const stop = t.match(/^stop\s+(.+?)[.\s]*$/i);
  if (stop) return W[lang].stop(stop[1]) + (lang === 'hi' ? '।' : '.');
  const hit = ADVICE.find((a) => a.re.test(t));
  return hit ? hit[lang] : t.replace(/[.\s]*$/, lang === 'hi' ? '।' : '.');
}

function joinList(items, lang) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${W[lang].and} ${items.at(-1)}`;
}

/** "Paracetamol 650" (the name and number on the strip), or just the name for syrups and sachets. */
export function drugLabel(m) {
  const show = m?.strength != null && m.strength !== '' && !['ml', 'sachet', 'puffs', 'drops'].includes(m.unit);
  return `${m?.drug || ''}${show ? ` ${m.strength}${m.unit && m.unit !== 'mg' ? ` ${m.unit}` : ''}` : ''}`.trim();
}

/** One medicine in parts, in the patient's language: {label, amount, when, food, duration}. */
export function medicineParts(m, lang = 'en', { start = new Date() } = {}) {
  const w = W[lang] || W.en;
  const s = doseSchedule(m);
  const taper = /\bthen taper as advised\b/i.test(String(m?.instructions || ''));
  const when = [];
  if (s.mode === 'slots') {
    when.push(s.hours ? w.hours(s.hours) : joinList(w.slots.filter((_, i) => s.slots[i]), lang));
    if (s.asNeeded) when.push(w.ifNeeded);
  } else if (s.mode === 'sos') when.push(w.sos);
  else if (s.mode === 'episode') when.push(w.episode);
  else if (s.mode === 'stat') when.push(w.stat);
  else if (s.mode === 'weekly') when.push(w.weekly(w.weekdays[new Date(start).getDay()]));
  if (s.maxTimes) when.push(w.maxTimes(s.maxTimes));
  return {
    label: drugLabel(m),
    amount: w.amount(s.amount),
    when: when.join(', '),
    food: s.food ? w.food[s.food] : '',
    // "for 5 days, then reduce slowly": a steroid taper is part of how long, never dropped.
    duration: [s.ongoing ? w.ongoing : s.days && s.mode !== 'stat' ? w.days(s.days) : '', taper ? w.taper : ''].filter(Boolean).join(', '),
    durationShort: [s.ongoing ? w.ongoingShort : s.days && s.mode !== 'stat' ? w.days(s.days) : '', taper ? w.taper : ''].filter(Boolean).join(', '),
    schedule: s,
  };
}

/** One medicine as one sentence in the patient's language. */
export function medicineLine(m, lang = 'en', opts = {}) {
  const x = medicineParts(m, lang, opts);
  return `${x.label}: ${[x.amount, x.when, x.food, x.duration].filter(Boolean).join(', ')}${lang === 'hi' ? '।' : '.'}`;
}

function sayDate(date, lang) {
  const d = new Date(date);
  const w = W[lang] || W.en;
  return `${w.weekdays[d.getDay()]}, ${w.date(d.getDate(), w.months[d.getMonth()])}`;
}

/**
 * The whole talking prescription: {lang, hello, medicines: [{drug, text, schedule}], advice: [...],
 * review, worse}. `rx` is a saved visit (or the unpacked QR payload).
 */
export function patientInstructions(rx, lang = 'en') {
  const l = W[lang] ? lang : 'en';
  const w = W[l];
  const start = rx?.confirmedAt ? new Date(rx.confirmedAt) : new Date();
  const name = String(rx?.patient?.name || '').trim().split(/\s+/)[0] || '';
  const medicines = (rx?.medications || []).filter((m) => m && m.drug).map((m) => {
    const parts = medicineParts(m, l, { start });
    return { drug: parts.label, text: medicineLine(m, l, { start }), schedule: parts.schedule, parts };
  });
  const advice = (rx?.advice || []).map((a) => adviceLine(a, l)).filter(Boolean);
  const followUp = Number(rx?.followUpDays) > 0 ? new Date(start.getTime() + Number(rx.followUpDays) * 86400000) : null;
  return {
    lang: l,
    hello: w.hello(name),
    medicines,
    advice,
    adviceLabel: w.advice,
    review: followUp ? w.review(sayDate(followUp, l)) : '',
    worse: w.worse,
    slotNames: w.slots,
  };
}

/** Everything to say, in order, as one string. */
export function patientSpeech(rx, lang = 'en') {
  const p = patientInstructions(rx, lang);
  return [p.hello, ...p.medicines.map((m) => m.text), ...p.advice, p.review, p.worse].filter(Boolean).join(' ');
}

// ---------- the QR payload ----------
// Only what the patient needs to take the medicines: first name, medicines, advice, follow-up, clinic.
// No phone number, no diagnosis, no complaints, no doctor. It travels in the link's #fragment, which the browser
// never sends to any server: listen.html reads it on the phone.
const clip = (v, n) => String(v ?? '').trim().slice(0, n);
// Compact text, not JSON, so the QR code stays small: fields split by "~", list items by "!", medicines by
// "*", spaces written as "_". Those characters are never left inside a value.
const enc = (v, n) => encodeURIComponent(clip(v, n).replace(/[~!*_]/g, ' ').replace(/\s+/g, ' ').trim().replace(/ /g, '_'));
const dec = (v) => { try { return decodeURIComponent(String(v || '')).replace(/_/g, ' ').trim(); } catch { return ''; } };
const numStr = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? '' : String(Number(v)));

export function packRx(rx, { clinicName = '', lang = 'hi' } = {}) {
  const day = rx?.confirmedAt ? new Date(rx.confirmedAt) : new Date();
  const date = `${day.getFullYear()}${String(day.getMonth() + 1).padStart(2, '0')}${String(day.getDate()).padStart(2, '0')}`;
  const meds = (rx?.medications || []).slice(0, 10).map((m) => {
    const fi = FREQUENCIES.indexOf(m.frequency);
    return [enc(m.drug, 48), numStr(m.strength), enc(m.unit, 8), fi >= 0 ? String(fi) : enc(`f ${m.frequency || ''}`, 30),
      `${m.asNeeded ? 'a' : ''}${m.ongoing ? 'o' : ''}`, numStr(m.durationDays), enc(m.instructions, 60)].join('!').replace(/!+$/, '');
  }).join('*');
  return ['2', PATIENT_LANGS.includes(lang) ? lang : 'en', enc(clinicName, 40), enc(String(rx?.patient?.name || '').split(/\s+/)[0], 24),
    date, numStr(Number(rx?.followUpDays) > 0 ? rx.followUpDays : ''), (rx?.advice || []).slice(0, 5).map((a) => enc(a, 60)).filter(Boolean).join('!'), meds].join('~');
}

/** The QR payload back as a prescription-like object, or null if it is not one. */
export function unpackRx(s) {
  const f = String(s || '').replace(/^#/, '').split('~');
  if (f[0] !== '2' || f.length < 8) return null;
  const numOrNull = (v) => (v !== '' && v != null && Number.isFinite(Number(v)) ? Number(v) : null);
  const d = f[4] || '';
  const when = /^\d{8}$/.test(d) ? new Date(Number(d.slice(0, 4)), Number(d.slice(4, 6)) - 1, Number(d.slice(6, 8)), 10).getTime() : Date.now();
  const medications = f.slice(7).join('~').split('*').filter(Boolean).slice(0, 10).map((x) => {
    const [drug, strength, unit, freq, flags = '', days, instructions] = x.split('!');
    const fq = /^\d+$/.test(freq || '') ? FREQUENCIES[Number(freq)] || '' : dec(freq).replace(/^f\s*/, '');
    return {
      drug: clip(dec(drug), 48), strength: numOrNull(strength), unit: clip(dec(unit), 8), frequency: clip(fq, 30),
      asNeeded: flags.includes('a'), ongoing: flags.includes('o'), durationDays: numOrNull(days), instructions: clip(dec(instructions), 60),
    };
  }).filter((m) => m.drug);
  if (!medications.length && !f[6]) return null;
  return {
    lang: PATIENT_LANGS.includes(f[1]) ? f[1] : 'en',
    clinicName: clip(dec(f[2]), 40),
    patient: { name: clip(dec(f[3]), 24) },
    confirmedAt: when,
    followUpDays: numOrNull(f[5]),
    advice: (f[6] || '').split('!').map(dec).filter(Boolean).slice(0, 5),
    medications,
  };
}

/** The link in the QR code: <base>/listen.html#<payload>. */
export function listenUrl(base, rx, opts) {
  return `${String(base || '').replace(/\/+$/, '')}/listen.html#${packRx(rx, opts)}`;
}
