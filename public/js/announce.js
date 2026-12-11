// ClinVox: calling tokens aloud in the waiting room ("Token 5, Ravi, please go to the doctor's room")
// in the patient's own language first, then the clinic's other languages.
// Pure functions only (no DOM): app.js (nurse desk) speaks the result.

export const VOICE_LANGS = { en: 'en-IN', hi: 'hi-IN', te: 'te-IN' };
export const LANG_NAMES = { en: 'English', hi: 'हिंदी', te: 'తెలుగు' };

/** 'hi-IN' / 'hi' / 'Hindi + English' -> 'hi'; anything else -> 'en'. */
export function shortLang(code) {
  const c = String(code || '').toLowerCase();
  if (c.startsWith('hi')) return 'hi';
  if (c.startsWith('te')) return 'te';
  return 'en';
}

/** Only the first name is called out in a waiting room. */
export const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';

const TEXTS = {
  call: {
    en: (t, n) => `Token number ${t}${n ? `, ${n}` : ''}. Please go to the doctor's room.`,
    hi: (t, n) => `टोकन नंबर ${t}${n ? `, ${n}` : ''}। कृपया डॉक्टर के कमरे में जाइए।`,
    te: (t, n) => `టోకెన్ నంబర్ ${t}${n ? `, ${n}` : ''}. దయచేసి డాక్టర్ గదికి వెళ్ళండి.`,
  },
  ready: {
    en: (t, n) => `Token number ${t}${n ? `, ${n}` : ''}. Your prescription is ready at the nurse's desk.`,
    hi: (t, n) => `टोकन नंबर ${t}${n ? `, ${n}` : ''}। आपकी दवा की पर्ची नर्स डेस्क पर तैयार है।`,
    te: (t, n) => `టోకెన్ నంబర్ ${t}${n ? `, ${n}` : ''}. మీ మందుల చీటీ నర్స్ డెస్క్ దగ్గర సిద్ధంగా ఉంది.`,
  },
};

/** One announcement as text, in one language: kind 'call' (go to the doctor) or 'ready' (collect the prescription). */
export function announcementText(kind, appt, lang = 'en') {
  const t = TEXTS[kind] || TEXTS.call;
  return (t[lang] || t.en)(appt?.token ?? '', firstName(appt?.patient?.name));
}

/**
 * What to say, in order: the patient's language (from the nurse's intake) first, then the clinic's
 * other languages, each once. Returns [{text, lang: 'hi-IN'...}].
 */
export function announcementQueue(kind, appt, langs = ['en']) {
  const order = [...new Set([shortLang(appt?.language), ...langs.map(shortLang)])].filter((l) => VOICE_LANGS[l]);
  return order.map((l) => ({ text: announcementText(kind, appt, l), lang: VOICE_LANGS[l] }));
}

const readyStatus = (s) => s === 'ready' || s === 'done';

/**
 * Compare the queue with the last one seen and return what to announce:
 * [{kind: 'call', appt}] when a patient was called in (or called again), [{kind: 'ready', appt}] when
 * a prescription became ready. `prev` is the snapshot returned last time (null on the first look,
 * which announces nothing). Returns {events, snapshot}.
 */
export function queueEvents(prev, appointments = []) {
  const snapshot = {};
  const events = [];
  for (const a of appointments) {
    if (!a?.id) continue;
    snapshot[a.id] = { status: a.status, recalledAt: a.recalledAt || 0 };
    const was = prev && prev[a.id];
    if (!was) continue;
    if (a.status === 'with-doctor' && (was.status !== 'with-doctor' || (a.recalledAt || 0) > was.recalledAt)) events.push({ kind: 'call', appt: a });
    else if (readyStatus(a.status) && !readyStatus(was.status)) events.push({ kind: 'ready', appt: a });
  }
  return { events, snapshot };
}
