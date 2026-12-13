// ClinVox talking prescription, on the patient's phone. The QR code on the printout opens
// /listen.html#<prescription>: the browser never sends the #part to a server, so the page reads the
// medicines from the link itself and speaks them in Hindi, Telugu or English with the phone's own voice.
import { unpackRx, patientInstructions, PATIENT_LANGS, SPEECH_LANG } from './patient-voice.js';
import { speakSequence, stopSpeaking, synthesisSupported } from './speech.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LABEL = { hi: 'हिंदी', te: 'తెలుగు', en: 'English' };
const UI = {
  hi: { play: '▶ पूरी पर्ची सुनें', stop: '⏹ रोकें', one: '▶ सुनें', advice: 'सलाह', noVoice: 'इस फ़ोन में हिंदी आवाज़ नहीं है: नीचे पढ़ें।' },
  te: { play: '▶ మొత్తం వినండి', stop: '⏹ ఆపండి', one: '▶ వినండి', advice: 'సలహా', noVoice: 'ఈ ఫోన్‌లో తెలుగు వాయిస్ లేదు: కింద చదవండి.' },
  en: { play: '▶ Listen to all', stop: '⏹ Stop', one: '▶ Listen', advice: 'Advice', noVoice: 'This phone has no English voice: please read below.' },
};
const ICONS = ['☀️', '🌤️', '🌇', '🌙'];
const count = (n) => (n === 0.25 ? '¼' : n === 0.5 ? '½' : n === 1.5 ? '1½' : n === 2.5 ? '2½' : String(n));

const rx = unpackRx(location.hash.slice(1));
let lang = rx?.lang || 'hi';
let playing = false;

function hasVoice(l) {
  if (!synthesisSupported()) return false;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return true; // the list loads late: assume yes until it says otherwise
  return voices.some((v) => String(v.lang || '').toLowerCase().startsWith(l));
}

function items(p) {
  return [p.hello, ...p.medicines.map((m) => m.text), ...p.advice, p.review, p.worse].filter(Boolean).map((text) => ({ text, lang: SPEECH_LANG[p.lang] }));
}

function render() {
  if (!rx) {
    $('#l-main').innerHTML = '<p class="l-empty">This link has no prescription in it. Scan the QR code on the printed prescription again.</p>';
    return;
  }
  document.documentElement.lang = lang;
  const p = patientInstructions(rx, lang);
  const ui = UI[lang];
  $('#l-clinic').textContent = rx.clinicName || 'ClinVox';
  $('#l-date').textContent = ` · ${new Date(rx.confirmedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`;
  $('#l-main').innerHTML = `
    <nav class="l-langs" aria-label="Language">${PATIENT_LANGS.map((l) => `<button type="button" data-lang="${l}" class="${l === lang ? 'on' : ''}" aria-pressed="${l === lang}">${LABEL[l]}</button>`).join('')}</nav>
    <p class="l-hello">${esc(p.hello)}</p>
    <button type="button" class="l-play" id="l-play">${playing ? ui.stop : ui.play}</button>
    ${hasVoice(lang) ? '' : `<p class="l-warn">${esc(ui.noVoice)}</p>`}
    <ol class="l-meds">${p.medicines.map((m, i) => `
      <li class="l-med" data-i="${i}">
        <div class="l-med-head"><strong>${esc(m.drug)}</strong><button type="button" class="l-one" data-say="${i}">${ui.one}</button></div>
        ${m.schedule.mode === 'slots' ? `<div class="l-slots">${p.slotNames.map((s, k) => `<span class="l-slot ${m.schedule.slots[k] ? 'on' : ''}"><span aria-hidden="true">${ICONS[k]}</span>${esc(s)}<b>${m.schedule.slots[k] ? count(m.schedule.slots[k]) : '—'}</b></span>`).join('')}</div>` : ''}
        <p>${esc(m.text.replace(/^[^:]+:\s*/, ''))}</p>
      </li>`).join('')}</ol>
    ${p.advice.length ? `<h2>${esc(ui.advice)}</h2><ul class="l-advice">${p.advice.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
    ${p.review ? `<p class="l-review">📅 ${esc(p.review)}</p>` : ''}
    <p class="l-worse">⚠️ ${esc(p.worse)}</p>`;
}

document.addEventListener('click', (e) => {
  const l = e.target.closest('[data-lang]');
  if (l) { stopSpeaking(); playing = false; lang = l.dataset.lang; render(); return; }
  const p = patientInstructions(rx, lang);
  if (e.target.closest('#l-play')) {
    if (playing) { stopSpeaking(); playing = false; render(); return; }
    playing = true;
    render();
    speakSequence(items(p), {
      rate: 0.9,
      onItem: (i) => {
        document.querySelectorAll('.l-med').forEach((el) => el.classList.toggle('now', Number(el.dataset.i) === i - 1));
      },
      onEnd: () => { playing = false; render(); },
    });
    return;
  }
  const one = e.target.closest('[data-say]');
  if (one) {
    stopSpeaking();
    playing = false;
    const m = p.medicines[Number(one.dataset.say)];
    speakSequence([{ text: m.text, lang: SPEECH_LANG[lang] }], { rate: 0.9 });
  }
});

if (synthesisSupported()) window.speechSynthesis.onvoiceschanged = () => { if (!playing) render(); };
render();
