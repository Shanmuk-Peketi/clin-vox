// ClinVox: app shell. Views: home → capture (speak) → review (check, voice commands) → prescription.
import { parseTranscript, parseCommand } from './parser.js';
import {
  validateRecord, buildReadBack, buildRxText, sanitizeRecord, applyUnitAssumptions, applyRecordPatch, shiftFieldPaths,
  FREQUENCIES, UNITS, formatDose, formatFrequency, formatDuration, formatDays, formatDate, addDays,
} from './clinical.js';
import { Listener, speak, stopSpeaking, recognitionSupported, synthesisSupported, speechErrorMessage } from './speech.js';
import { toFhirBundle } from './fhir.js';
import { loadVisits, saveVisits, loadSettings, saveSettings } from './store.js';
import { summarizeDay, visitsToCsv } from './report.js';

const LANGS = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'hi-IN', label: 'Hindi + English' },
  { code: 'te-IN', label: 'Telugu + English' },
];

const SAMPLES = [
  { label: 'English', lang: 'en-IN', text: 'Patient Rajesh, 42, fever and dry cough for three days; prescribe Azithromycin 500 mg once daily for five days, Paracetamol 650 mg SOS, review in four days.' },
  { label: 'Hindi + English', lang: 'hi-IN', text: 'Sunita, 35 saal, do din se pet dard aur ulti; Ondansetron 4 mg BD for two days, ORS after every episode, follow up in two days.' },
  { label: 'Telugu + English', lang: 'te-IN', text: 'Lakshmi garu, 58, sugar levels ekkuva ga unnayi, BP normal; Metformin 500 mg twice daily after food continue cheyyandi, review in two weeks.' },
  { label: 'Missing duration', lang: 'en-IN', text: 'Patient Kiran, 27, sore throat for two days; Amoxicillin 500 three times a day, warm salt water gargles.' },
  { label: 'Self-correction', lang: 'en-IN', text: 'Patient Ravi, 30, headache since yesterday; Paracetamol 500, no, make it 650 mg SOS, review in three days.' },
];

const MIC_ICON = '<svg viewBox="0 0 24 24" width="52" height="52" aria-hidden="true"><path fill="currentColor" d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z"/></svg>';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const timeOf = (d) => new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

const state = {
  view: 'home',
  settings: loadSettings(),
  visits: loadVisits(),
  config: { llmEnabled: false, model: null, provider: null, message: 'AI key not set: using the on-device parser' },
  language: 'en-IN',
  transcript: '',
  draft: null,
  rxId: null,
  listener: null,
  listening: false,
  stopRequested: false,
  spaceHeld: false,
  command: { listener: null, active: false, heard: '' },
};
state.language = state.settings.language;

// ---------- shell ----------
function show(view) {
  if (state.view === 'capture' && view !== 'capture') stopListening(true);
  if (view !== 'review') stopCommandListening();
  state.view = view;
  for (const v of ['home', 'capture', 'review', 'rx']) {
    const el = $(`#view-${v}`);
    el.hidden = v !== view;
    if (v !== view) el.innerHTML = ''; // no stale screens left in the page
  }
  ({ home: renderHome, capture: renderCapture, review: renderReview, rx: renderRx })[view]();
  window.scrollTo({ top: 0 });
}

let toastTimer;
function toast(message, kind = 'info') {
  if (!message) return;
  const t = $('#toast');
  t.textContent = message;
  t.className = `toast show toast-${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, 4000);
}

function renderBadges() {
  const sr = recognitionSupported();
  const ai = state.config.llmEnabled;
  $('#badges').innerHTML = `
    <span class="badge ${sr ? '' : 'badge-warn'}" title="${sr ? 'Live dictation uses the browser speech service, which may process audio in the cloud. ClinVox never stores audio.' : 'Use Chrome or Edge for the live mic, or dictate into the text box with Wispr Flow.'}">🎙 ${sr ? 'Processing: Cloud (demo)' : 'Speech: type or Wispr Flow'}</span>
    <span class="badge ${ai ? 'badge-ai' : 'badge-local'}" title="${esc(state.config.message)}">🧠 Extraction: ${ai ? `AI · ${esc(state.config.model)}` : 'Local · AI key not set'}</span>
    <span class="badge badge-local" title="Visits are stored only in this browser">🔒 Records stay on this device</span>`;
}

// ---------- home ----------
function visitRow(v) {
  const meds = (v.medications || []).map((m) => m.drug).join(', ') || 'No medicines';
  const isToday = new Date(v.confirmedAt).toDateString() === new Date().toDateString();
  const sub = [v.patient?.age != null ? `${v.patient.age} yrs` : '', v.patient?.sex].filter(Boolean).join(' · ');
  return `<button class="visit" type="button" data-visit="${esc(v.id)}">
      <span class="visit-time">${timeOf(v.confirmedAt)}<small>${isToday ? 'today' : formatDate(v.confirmedAt)}</small></span>
      <span class="visit-name">${esc(v.patient?.name || 'Unnamed')}<small>${esc(sub)}</small></span>
      <span class="visit-meds">${esc(meds)}</span>
      <span class="chip chip-ok">Confirmed${v.confirmedBy === 'voice' ? ' by voice' : ''}</span>
    </button>`;
}

function opdSummary() {
  if (!state.visits.length) return '';
  const s = summarizeDay(state.visits);
  const list = (items) => (items.length
    ? items.slice(0, 5).map((x) => `<span class="chip">${esc(x.name)}<strong class="chip-count">${x.count}</strong></span>`).join(' ')
    : '<span class="muted">None yet today</span>');
  return `<div class="card opd-summary">
      <div class="card-head"><h2>OPD summary · today</h2><button class="btn btn-ghost btn-sm" id="btn-csv" type="button">Export CSV (all visits)</button></div>
      <div class="opd-stats">
        <div class="stat"><strong>${s.visits}</strong><span>visits confirmed</span></div>
        <div class="stat"><strong>${s.confirmedByVoice}</strong><span>confirmed by voice</span></div>
        <div class="stat"><strong>${s.medicines}</strong><span>medicines prescribed</span></div>
        <div class="stat"><strong>${s.followUps}</strong><span>follow-ups booked</span></div>
      </div>
      <div class="opd-lists">
        <p><span class="rx-label">Top complaints</span>${list(s.topComplaints)}</p>
        <p><span class="rx-label">Medicines</span>${list(s.topMedicines)}</p>
      </div>
      <p class="muted small">Structured OPD data for the clinic or health department. The CSV is created on this device and is not uploaded.</p>
    </div>`;
}

function renderHome() {
  const visits = [...state.visits].sort((a, b) => (b.confirmedAt || 0) - (a.confirmedAt || 0));
  const todayCount = visits.filter((v) => new Date(v.confirmedAt).toDateString() === new Date().toDateString()).length;
  $('#view-home').innerHTML = `
    <div class="hero card">
      <div class="hero-text">
        <h1>Speak the consultation.<br>Get the prescription.</h1>
        <p>Dictate in English, Hindi or Telugu, or a mix. ClinVox structures what you say, reads it back, and saves only when you say <strong>“Confirm”</strong>.</p>
        <ul class="hero-points">
          <li>Works without any API key: extraction runs on this device</li>
          <li>Flags missing doses and durations, unusual strengths and sound-alike drugs before saving</li>
          <li>Printable prescription, copy as text, and FHIR R4 export</li>
        </ul>
      </div>
      <button class="btn btn-primary btn-xl" id="btn-new" type="button"><span aria-hidden="true">🎙</span> New consultation</button>
    </div>
    ${opdSummary()}
    <div class="card">
      <div class="card-head"><h2>Today's visits</h2><span class="muted">${todayCount} confirmed today</span></div>
      ${state.draft ? `<button class="visit draft" type="button" id="btn-resume"><span class="chip chip-warn">Draft · not saved</span><span class="visit-name">${esc(state.draft.patient?.name || 'Unnamed patient')}</span><span class="muted">Continue reviewing →</span></button>` : ''}
      ${visits.length ? `<div class="visit-list">${visits.map(visitRow).join('')}</div>` : '<p class="empty">No visits yet. Start a new consultation. You can also try a sample consultation on the next screen.</p>'}
      ${visits.length ? '<div class="card-foot"><button class="btn btn-ghost btn-sm" id="btn-clear" type="button">Clear all visits on this device</button></div>' : ''}
    </div>`;
  $('#btn-new').onclick = startNew;
  $('#btn-csv')?.addEventListener('click', () => {
    download(`clinvox-opd-visits-${new Date().toISOString().slice(0, 10)}.csv`, visitsToCsv(state.visits), 'text/csv;charset=utf-8');
    toast('CSV of confirmed visits downloaded.', 'ok');
  });
  $('#btn-resume')?.addEventListener('click', () => show('review'));
  const clear = $('#btn-clear');
  if (clear) {
    clear.onclick = () => {
      if (clear.dataset.armed) {
        state.visits = [];
        saveVisits(state.visits);
        toast('All visits cleared from this device.', 'ok');
        renderHome();
      } else {
        clear.dataset.armed = '1';
        clear.textContent = `Click again to delete ${state.visits.length} visit(s)`;
      }
    };
  }
  $$('[data-visit]').forEach((b) => { b.onclick = () => { state.rxId = b.dataset.visit; show('rx'); }; });
}

function startNew() {
  state.transcript = '';
  state.draft = null;
  show('capture');
}

// ---------- capture ----------
function renderCapture() {
  const sr = recognitionSupported();
  $('#view-capture').innerHTML = `
    <div class="capture-grid">
      <div class="card mic-card">
        <label class="field-inline" for="lang">Language
          <select id="lang">${LANGS.map((l) => `<option value="${l.code}" ${l.code === state.language ? 'selected' : ''}>${l.label}</option>`).join('')}</select>
        </label>
        <button id="btn-mic" class="mic" type="button" aria-pressed="false" aria-label="Start dictation" ${sr ? '' : 'disabled'}>${MIC_ICON}</button>
        <p id="mic-status" class="mic-status">${sr ? 'Tap the mic, or hold <kbd>Space</kbd>, and speak the consultation.' : 'The live mic needs Chrome or Edge. You can still dictate into the box with Wispr Flow, or type.'}</p>
        <p id="interim" class="interim" aria-live="polite"></p>
      </div>
      <div class="card">
        <label for="transcript" class="label">Consultation <span class="muted">(or dictate here with Wispr Flow, or type)</span></label>
        <textarea id="transcript" rows="7" spellcheck="false" placeholder="e.g. Patient Rajesh, 42, fever and dry cough for three days; prescribe Azithromycin 500 mg once daily for five days, Paracetamol 650 mg SOS, review in four days.">${esc(state.transcript)}</textarea>
        <div class="samples"><span class="muted">Try a sample:</span>${SAMPLES.map((s, i) => `<button class="chip chip-btn" type="button" data-sample="${i}">${esc(s.label)}</button>`).join('')}</div>
        <div class="actions">
          <button class="btn btn-ghost" id="btn-cancel" type="button">Cancel</button>
          <button class="btn btn-primary" id="btn-extract" type="button">Structure it →</button>
        </div>
        <p class="hint muted">Tip: say the patient's name and age, then the complaints, then each medicine with its dose, how often and for how long, then when to review.</p>
      </div>
    </div>`;
  $('#lang').onchange = (e) => { state.language = e.target.value; };
  $('#btn-mic').onclick = () => (state.listening ? stopListening() : startListening());
  $('#transcript').oninput = (e) => { state.transcript = e.target.value; };
  $('#btn-cancel').onclick = () => show('home');
  $('#btn-extract').onclick = runExtraction;
  $$('[data-sample]').forEach((b) => {
    b.onclick = () => {
      const s = SAMPLES[Number(b.dataset.sample)];
      state.transcript = s.text;
      state.language = s.lang;
      $('#transcript').value = s.text;
      $('#lang').value = s.lang;
    };
  });
  updateMicUI();
}

function updateMicUI() {
  const btn = $('#btn-mic');
  if (!btn) return;
  btn.classList.toggle('is-on', state.listening);
  btn.setAttribute('aria-pressed', String(state.listening));
  btn.setAttribute('aria-label', state.listening ? 'Stop dictation' : 'Start dictation');
  const status = $('#mic-status');
  if (status && recognitionSupported()) {
    status.innerHTML = state.listening
      ? '<strong>Listening…</strong> Tap again (or release <kbd>Space</kbd>) when you are done.'
      : 'Tap the mic, or hold <kbd>Space</kbd>, and speak the consultation.';
  }
}

function startListening() {
  if (state.listening || !recognitionSupported()) return;
  stopSpeaking();
  state.stopRequested = false;
  state.listener = new Listener({
    lang: state.language,
    continuous: true,
    onStart: () => { state.listening = true; updateMicUI(); },
    onInterim: (t) => { const el = $('#interim'); if (el) el.textContent = t; },
    onFinal: (t) => {
      const ta = $('#transcript');
      const next = `${(ta ? ta.value : state.transcript).trim()} ${t.trim()}`.trim();
      state.transcript = next;
      if (ta) ta.value = next;
      const el = $('#interim');
      if (el) el.textContent = '';
    },
    onEnd: () => {
      const manual = state.stopRequested;
      state.listening = false;
      state.stopRequested = false;
      updateMicUI();
      if (manual && state.view === 'capture' && state.transcript.trim()) runExtraction();
    },
    onError: (code) => toast(speechErrorMessage(code), 'warn'),
  });
  if (!state.listener.start()) toast('Could not start the microphone.', 'warn');
}

function stopListening(silent = false) {
  if (!state.listening) return;
  state.stopRequested = !silent;
  state.listener?.stop();
}

async function extract(text) {
  const local = parseTranscript(text);
  if (!state.config.llmEnabled) return { record: local, source: 'rules' };
  try {
    const res = await fetch('/api/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript: text, today: new Date().toISOString().slice(0, 10) }),
    });
    if (res.ok) {
      const data = await res.json();
      return { record: applyUnitAssumptions(sanitizeRecord(data.record)), source: 'ai' };
    }
    const err = await res.json().catch(() => ({}));
    const note = err.error === 'key_not_set' ? 'AI key not set: used the on-device parser.' : 'AI extraction unavailable: used the on-device parser.';
    return { record: local, source: 'rules', note };
  } catch {
    return { record: local, source: 'rules', note: 'AI extraction unavailable: used the on-device parser.' };
  }
}

async function runExtraction() {
  const ta = $('#transcript');
  const text = (ta ? ta.value : state.transcript).trim();
  if (!text) { toast('Say or type the consultation first.', 'warn'); return; }
  state.transcript = text;
  const btn = $('#btn-extract');
  if (btn) { btn.disabled = true; btn.textContent = 'Structuring…'; }
  const { record, source, note } = await extract(text);
  state.draft = { ...record, id: newId(), transcript: text, language: state.language, source, createdAt: Date.now(), status: 'draft' };
  if (note) toast(note, 'info');
  show('review');
  if (state.settings.autoReadBack && synthesisSupported()) readBack();
}

// ---------- review ----------
function blankMedication() {
  return { drug: '', spoken: '', strength: null, unit: '', unitAssumed: false, frequency: '', asNeeded: false, durationDays: null, ongoing: false, instructions: '' };
}

function followUpLabel(d) {
  return Number(d.followUpDays) > 0 ? `on ${formatDate(addDays(Date.now(), d.followUpDays))}` : 'no review date';
}

function complaintRow(c, i) {
  return `<div class="complaint-row">
      <input data-path="complaints.${i}.symptom" value="${esc(c.symptom)}" placeholder="Symptom" aria-label="Complaint ${i + 1}">
      <input data-path="complaints.${i}.durationDays" type="number" min="0" value="${c.durationDays ?? ''}" placeholder="days" aria-label="Days">
      <span class="muted">days</span>
      <button type="button" class="icon-btn" data-remove-complaint="${i}" aria-label="Remove complaint">✕</button>
    </div>`;
}

function medRow(m, i) {
  const freqs = ['', ...FREQUENCIES];
  if (m.frequency && !freqs.includes(m.frequency)) freqs.push(m.frequency);
  const units = ['', ...UNITS];
  if (m.unit && !units.includes(m.unit)) units.push(m.unit);
  const spoken = m.spoken && m.spoken.toLowerCase() !== String(m.drug).toLowerCase() ? `<small class="said-as">said “${esc(m.spoken)}”</small>` : '';
  return `<div class="med-card">
      <span class="med-num" aria-hidden="true">${i + 1}</span>
      <div class="med-grid">
        <label class="f">Medicine<input class="w-drug" data-path="medications.${i}.drug" value="${esc(m.drug)}" placeholder="Medicine name">${spoken}</label>
        <div class="f"><span>Strength</span><div class="inline nowrap">
          <input class="w-num" type="number" step="any" min="0" data-path="medications.${i}.strength" value="${m.strength ?? ''}" aria-label="Strength of medicine ${i + 1}">
          <select data-path="medications.${i}.unit" aria-label="Unit">${units.map((u) => `<option value="${esc(u)}" ${u === m.unit ? 'selected' : ''}>${u || 'unit'}</option>`).join('')}</select>
        </div></div>
        <label class="f">How often<select data-path="medications.${i}.frequency">${freqs.map((f) => `<option value="${esc(f)}" ${f === m.frequency ? 'selected' : ''}>${f || 'choose…'}</option>`).join('')}</select></label>
        <div class="f"><span>Duration</span><div class="inline">
          <input class="w-num" type="number" min="0" data-path="medications.${i}.durationDays" value="${m.durationDays ?? ''}" aria-label="Duration of medicine ${i + 1} in days" ${m.ongoing ? 'disabled' : ''}><span class="muted">days</span>
          <label class="tick"><input type="checkbox" data-path="medications.${i}.ongoing" ${m.ongoing ? 'checked' : ''}> continue</label>
          <label class="tick"><input type="checkbox" data-path="medications.${i}.asNeeded" ${m.asNeeded ? 'checked' : ''}> SOS</label>
        </div></div>
        <label class="f f-wide">Instructions<input data-path="medications.${i}.instructions" value="${esc(m.instructions)}" placeholder="e.g. after food"></label>
      </div>
      <button type="button" class="icon-btn med-remove" data-remove-med="${i}" aria-label="Remove ${esc(m.drug || 'medicine')}">✕</button>
    </div>`;
}

function renderReview() {
  const d = state.draft;
  if (!d) { show('home'); return; }
  const sr = recognitionSupported();
  $('#view-review').innerHTML = `
    <div class="review-head">
      <div><h1>Review before saving</h1><p class="muted">Check anything highlighted. Nothing is saved until you confirm.</p></div>
      <span class="badge ${d.source === 'ai' ? 'badge-ai' : 'badge-local'}">${d.source === 'ai' ? '🧠 Extracted by AI model' : '🧠 Extracted on this device'}</span>
    </div>
    <div class="review-grid">
      <aside class="card transcript-card">
        <h2>What you said</h2>
        <blockquote class="said">${esc(d.transcript)}</blockquote>
        <button class="btn btn-ghost btn-sm" id="btn-back" type="button">← Edit transcript</button>
        <div class="voice-help">
          <h3>Voice commands</h3>
          <ul>
            <li>“Confirm”</li>
            <li>“Amoxicillin for 5 days”</li>
            <li>“Change Paracetamol to 500 mg”</li>
            <li>“Add Cetirizine 10 mg at night for 5 days”</li>
            <li>“Remove Cetirizine”</li>
            <li>“Review in 1 week”</li>
            <li>“Read back” · “Discard”</li>
          </ul>
        </div>
      </aside>
      <form class="card record" id="record-form" autocomplete="off" novalidate>
        <div id="issues" class="issues" aria-live="polite"></div>
        <fieldset>
          <legend>Patient</legend>
          <div class="row">
            <label class="f f-grow">Name<input data-path="patient.name" value="${esc(d.patient.name)}" placeholder="Patient name"></label>
            <label class="f f-age">Age<input data-path="patient.age" type="number" min="0" max="120" value="${d.patient.age ?? ''}"></label>
            <label class="f f-sex">Sex<select data-path="patient.sex">${['', 'Male', 'Female', 'Other'].map((s) => `<option value="${s}" ${s === d.patient.sex ? 'selected' : ''}>${s || '—'}</option>`).join('')}</select></label>
          </div>
        </fieldset>
        <fieldset>
          <legend>Complaints</legend>
          ${d.complaints.map(complaintRow).join('')}
          <button type="button" class="btn btn-ghost btn-sm" data-add="complaint">+ Add complaint</button>
        </fieldset>
        <fieldset>
          <legend>Findings and diagnosis</legend>
          <div class="row">
            <label class="f f-grow">Findings<input data-path="findingsText" value="${esc(d.findings.join(', '))}" placeholder="e.g. BP 130/80 mmHg, Temperature 101°F"></label>
            <label class="f f-grow">Diagnosis<input data-path="diagnosis" value="${esc(d.diagnosis)}" placeholder="Optional"></label>
          </div>
        </fieldset>
        <fieldset>
          <legend>Medicines</legend>
          <div class="meds">${d.medications.map(medRow).join('') || '<p class="empty">No medicines yet. Add one, or say “Add Paracetamol 650 mg SOS”.</p>'}</div>
          <button type="button" class="btn btn-ghost btn-sm" data-add="med">+ Add medicine</button>
        </fieldset>
        <fieldset>
          <legend>Advice and follow-up</legend>
          <div class="row">
            <label class="f f-grow">Advice<textarea data-path="adviceText" rows="2" placeholder="One item per line">${esc(d.advice.join('\n'))}</textarea></label>
            <label class="f f-follow">Review in (days)<input data-path="followUpDays" type="number" min="0" value="${d.followUpDays ?? ''}"><small id="followup-date" class="muted">${followUpLabel(d)}</small></label>
          </div>
        </fieldset>
      </form>
    </div>
    <div class="review-actions">
      <span id="cmd-status" class="cmd-status" aria-live="polite"></span>
      <button class="btn" id="btn-readback" type="button" ${synthesisSupported() ? '' : 'disabled'}>🔊 Read back</button>
      <button class="btn" id="btn-voicecmd" type="button" ${sr ? '' : 'disabled title="Needs Chrome or Edge"'}>🎙 Voice command</button>
      <button class="btn btn-danger-ghost" id="btn-discard" type="button">Discard</button>
      <button class="btn btn-success" id="btn-confirm" type="button">✓ Confirm &amp; save</button>
    </div>`;
  bindReview();
  updateIssues();
  updateCommandButton();
}

function setPath(obj, path, value) {
  const keys = path.split('.');
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) cur = cur[/^\d+$/.test(keys[i]) ? Number(keys[i]) : keys[i]];
  cur[keys[keys.length - 1]] = value;
}

function onFieldInput(e) {
  const el = e.target;
  const path = el.dataset?.path;
  if (!path || !state.draft) return;
  const d = state.draft;
  let value;
  if (el.type === 'checkbox') value = el.checked;
  else if (el.type === 'number') value = el.value === '' ? null : Number(el.value);
  else value = el.value;

  if (path === 'findingsText') d.findings = value.split(',').map((s) => s.trim()).filter(Boolean);
  else if (path === 'adviceText') d.advice = value.split('\n').map((s) => s.trim()).filter(Boolean);
  else setPath(d, path, value);
  clearUnclear(path === 'findingsText' ? 'findings' : path === 'adviceText' ? 'advice' : path);

  const m = path.match(/^medications\.(\d+)\.(\w+)$/);
  if (m) {
    const med = d.medications[Number(m[1])];
    if (m[2] === 'unit') med.unitAssumed = false;
    if (m[2] === 'ongoing') {
      const dur = $(`[data-path="medications.${m[1]}.durationDays"]`);
      if (dur) dur.disabled = Boolean(value);
    }
    if (m[2] === 'asNeeded' && value && !med.frequency) {
      med.frequency = 'as needed (SOS)';
      const sel = $(`[data-path="medications.${m[1]}.frequency"]`);
      if (sel) sel.value = med.frequency;
    }
  }
  if (path === 'followUpDays') $('#followup-date').textContent = followUpLabel(d);
  updateIssues();
}

function bindReview() {
  const form = $('#record-form');
  form.addEventListener('input', onFieldInput);
  form.addEventListener('change', onFieldInput);
  form.addEventListener('submit', (e) => e.preventDefault());
  form.addEventListener('click', (e) => {
    const add = e.target.closest('[data-add]');
    if (add) {
      if (add.dataset.add === 'med') state.draft.medications.push(blankMedication());
      else state.draft.complaints.push({ symptom: '', durationDays: null });
      renderReview();
      const sel = add.dataset.add === 'med' ? '.w-drug' : '.complaint-row input';
      const inputs = $$(sel);
      inputs[inputs.length - 1]?.focus();
      return;
    }
    const rm = e.target.closest('[data-remove-med]');
    if (rm) { removeItem('medications', Number(rm.dataset.removeMed)); renderReview(); return; }
    const rc = e.target.closest('[data-remove-complaint]');
    if (rc) { removeItem('complaints', Number(rc.dataset.removeComplaint)); renderReview(); }
  });
  $('#btn-back').onclick = () => { state.transcript = state.draft.transcript; show('capture'); };
  $('#btn-readback').onclick = readBack;
  $('#btn-voicecmd').onclick = () => (state.command.active ? stopCommandListening() : listenForCommand());
  $('#btn-discard').onclick = discardDraft;
  $('#btn-confirm').onclick = () => confirmDraft(false);
}

function fieldToPath(field) {
  if (field === 'patient.name' || field === 'patient.age') return field;
  const m = field.match(/^med\.(\d+)\.(\w+)$/);
  if (!m) return null;
  const key = { drug: 'drug', strength: 'strength', unit: 'unit', frequency: 'frequency', duration: 'durationDays' }[m[2]];
  return key ? `medications.${m[1]}.${key}` : null;
}

// Fields the AI model marked as missing or unclear, e.g. "medications.0.durationDays".
function clearUnclear(path) {
  const d = state.draft;
  if (d?.missingOrUnclear?.length) d.missingOrUnclear = d.missingOrUnclear.filter((p) => p !== path);
}

function removeItem(collection, index) {
  const d = state.draft;
  const [removed] = d[collection].splice(index, 1);
  d.missingOrUnclear = shiftFieldPaths(d.missingOrUnclear, collection, index);
  return removed;
}

const UNCLEAR_LABELS = { durationDays: 'duration', followUpDays: 'follow-up', frequency: 'how often' };
function unclearLabel(d, path) {
  const parts = path.split('.');
  const field = UNCLEAR_LABELS[parts[parts.length - 1]] || parts[parts.length - 1];
  if (parts[0] === 'medications') return `${d.medications[Number(parts[1])]?.drug || `Medicine ${Number(parts[1]) + 1}`} ${field}`;
  if (parts[0] === 'complaints') return `${d.complaints[Number(parts[1])]?.symptom || 'Complaint'} ${field}`;
  return parts[0] === 'patient' ? `patient ${field}` : field;
}

function updateIssues() {
  const d = state.draft;
  if (!d) return null;
  const v = validateRecord(d);
  $$('#record-form [data-path]').forEach((el) => el.classList.remove('is-missing', 'is-warn'));
  const mark = (field, cls) => {
    const path = fieldToPath(field);
    if (path) $(`#record-form [data-path="${path}"]`)?.classList.add(cls);
  };
  const unclear = (d.missingOrUnclear || []).filter((p) => {
    const m = p.match(/^(medications|complaints)\.(\d+)\./);
    return !m || Number(m[2]) < d[m[1]].length; // ignore paths to items that no longer exist
  });
  unclear.forEach((p) => {
    const formPath = p === 'findings' ? 'findingsText' : p === 'advice' ? 'adviceText' : p;
    $(`#record-form [data-path="${formPath}"]`)?.classList.add('is-warn');
  });
  v.warnings.forEach((w) => mark(w.field, 'is-warn'));
  v.blocking.forEach((b) => mark(b.field, 'is-missing'));
  const box = $('#issues');
  if (box) {
    const ok = v.ok
      ? `<div class="issue issue-ok">✔ Ready to save. ${v.warnings.length ? 'Check the warnings below, then say “Confirm”.' : 'Say “Confirm” or tap Confirm &amp; save.'}</div>`
      : '';
    box.innerHTML = ok
      + v.blocking.map((b) => `<div class="issue issue-block">✖ ${esc(b.message)}</div>`).join('')
      + v.warnings.map((w) => `<div class="issue issue-warn">⚠ ${esc(w.message)}</div>`).join('')
      + (unclear.length ? `<div class="issue issue-warn">⚠ The AI model was unsure about: ${esc(unclear.map((p) => unclearLabel(d, p)).join(', '))}. Please check.</div>` : '');
  }
  const btn = $('#btn-confirm');
  if (btn) {
    btn.disabled = !v.ok;
    btn.title = v.ok ? 'Save this visit' : 'Fill in the highlighted fields first';
  }
  return v;
}

function setCommandStatus(text) {
  const el = $('#cmd-status');
  if (el) el.textContent = text;
}

function updateCommandButton() {
  const b = $('#btn-voicecmd');
  if (b && recognitionSupported()) b.textContent = state.command.active ? '■ Stop listening' : '🎙 Voice command';
}

function readBack() {
  const d = state.draft;
  if (!d || !synthesisSupported()) return;
  stopCommandListening();
  const text = buildReadBack(d, validateRecord(d));
  setCommandStatus('🔊 Reading back…');
  speak(text, {
    lang: 'en-IN',
    onEnd: () => {
      setCommandStatus('');
      maybeListenAgain();
    },
  });
}

function maybeListenAgain() {
  if (state.view === 'review' && state.draft && state.settings.listenAfterReadBack && recognitionSupported()) listenForCommand();
}

function listenForCommand() {
  if (!state.draft || state.command.active || !recognitionSupported()) return;
  stopSpeaking();
  state.command.heard = '';
  const listener = new Listener({
    lang: 'en-IN',
    continuous: false,
    onStart: () => { state.command.active = true; setCommandStatus('🎙 Listening for a command…'); updateCommandButton(); },
    onInterim: (t) => { if (t) setCommandStatus(`🎙 “${t}”`); },
    onFinal: (t) => { state.command.heard = `${state.command.heard} ${t}`.trim(); },
    onEnd: () => {
      state.command.active = false;
      state.command.listener = null;
      updateCommandButton();
      const heard = state.command.heard;
      state.command.heard = '';
      if (heard) handleCommand(heard);
      else setCommandStatus('');
    },
    onError: (code) => { if (code !== 'no-speech' && code !== 'aborted') toast(speechErrorMessage(code), 'warn'); },
  });
  state.command.listener = listener;
  if (!listener.start()) { state.command.active = false; updateCommandButton(); }
}

function stopCommandListening() {
  if (state.command.listener) {
    state.command.heard = '';
    state.command.listener.abort();
    state.command.listener = null;
  }
  state.command.active = false;
  updateCommandButton();
}

function handleCommand(text) {
  const d = state.draft;
  if (!d) return;
  const cmd = parseCommand(text, d);
  setCommandStatus(`Heard: “${text}”`);
  let reply = '';
  switch (cmd.type) {
    case 'confirm': confirmDraft(true); return;
    case 'discard': discardDraft(); return;
    case 'readback': readBack(); return;
    case 'setStrength': {
      const m = d.medications[cmd.index];
      clearUnclear(`medications.${cmd.index}.strength`);
      if (cmd.unit) clearUnclear(`medications.${cmd.index}.unit`);
      m.strength = cmd.value;
      if (cmd.unit) { m.unit = cmd.unit; m.unitAssumed = false; } else applyUnitAssumptions(d);
      reply = `${m.drug} set to ${m.strength} ${m.unit}`.trim();
      break;
    }
    case 'setDuration': {
      const m = d.medications[cmd.index];
      clearUnclear(`medications.${cmd.index}.durationDays`);
      m.durationDays = cmd.days;
      m.ongoing = false;
      reply = `${m.drug} for ${formatDays(cmd.days)}`;
      break;
    }
    case 'setFrequency': {
      const m = d.medications[cmd.index];
      clearUnclear(`medications.${cmd.index}.frequency`);
      if (cmd.asNeeded) m.asNeeded = true;
      if (cmd.frequency) m.frequency = cmd.frequency;
      reply = `${m.drug}, ${m.frequency}`;
      break;
    }
    case 'setOngoing': {
      const m = d.medications[cmd.index];
      clearUnclear(`medications.${cmd.index}.durationDays`);
      m.ongoing = true;
      m.durationDays = null;
      reply = `${m.drug}, continue`;
      break;
    }
    case 'followUp': clearUnclear('followUpDays'); d.followUpDays = cmd.days; reply = `Review in ${formatDays(cmd.days)}`; break;
    case 'addMeds': d.medications.push(...cmd.meds); reply = `Added ${cmd.meds.map((m) => m.drug).join(' and ')}`; break;
    case 'removeMed': { const m = removeItem('medications', cmd.index); reply = `Removed ${m.drug}`; break; }
    default:
      if (state.config.llmEnabled) commandWithAI(text, d);
      else commandNotUnderstood(text);
      return;
  }
  afterCommand(reply);
}

function afterCommand(reply) {
  renderReview();
  setCommandStatus(`✓ ${reply}`);
  const v = validateRecord(state.draft);
  speak(`${reply}. ${v.ok ? 'Say Confirm to save.' : v.blocking[0].ask}`, { onEnd: maybeListenAgain });
}

function commandNotUnderstood(text) {
  toast(`No command recognised in “${text}”.`, 'warn');
  speak("Sorry, I didn't catch that. Please say it again.", { onEnd: maybeListenAgain });
}

// The on-device command parser did not understand: ask the AI model for a JSON patch.
// Only edits are accepted (never Confirm or Discard), and the patch is re-checked here.
async function commandWithAI(text, d) {
  setCommandStatus(`🧠 Interpreting “${text}”…`);
  let ops = [];
  let reply = '';
  try {
    const res = await fetch('/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: text, record: sanitizeRecord(d) }),
    });
    if (res.ok) ({ ops = [], reply = '' } = await res.json());
  } catch { /* fall through to "not understood" */ }
  if (state.draft !== d || state.view !== 'review') return; // the draft changed while waiting
  const { record, applied } = applyRecordPatch(d, ops);
  if (!applied.length) { commandNotUnderstood(text); return; }
  state.draft = { ...d, ...record };
  afterCommand(String(reply || 'Record updated').trim());
}

function confirmDraft(byVoice) {
  const d = state.draft;
  if (!d) return;
  const v = validateRecord(d);
  if (!v.ok) {
    updateIssues();
    toast(`Can't save yet: ${v.blocking[0].message}.`, 'error');
    speak(`Cannot save yet. ${v.blocking[0].ask}`, { onEnd: byVoice ? maybeListenAgain : undefined });
    return;
  }
  stopCommandListening();
  const record = JSON.parse(JSON.stringify({ ...d, status: 'confirmed', confirmedAt: Date.now(), confirmedBy: byVoice ? 'voice' : 'tap' }));
  state.visits.push(record);
  if (!saveVisits(state.visits)) toast('Saved for this session, but this browser blocked local storage.', 'warn');
  state.draft = null;
  state.transcript = '';
  state.rxId = record.id;
  speak(`Saved. The prescription for ${record.patient.name} is ready.`);
  show('rx');
  toast('Visit saved on this device.', 'ok');
}

function discardDraft() {
  stopCommandListening();
  state.draft = null;
  state.transcript = '';
  speak('Discarded.');
  toast('Draft discarded. Nothing was saved.');
  show('home');
}

// ---------- prescription ----------
function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

function renderRx() {
  const rec = state.visits.find((v) => v.id === state.rxId);
  if (!rec) { show('home'); return; }
  const s = state.settings;
  const p = rec.patient || {};
  const when = new Date(rec.confirmedAt);
  const line = (label, value) => (value ? `<p><span class="rx-label">${label}</span>${esc(value)}</p>` : '');
  $('#view-rx').innerHTML = `
    <div class="rx-toolbar no-print">
      <button class="btn btn-primary" id="btn-next" type="button">🎙 Next patient</button>
      <button class="btn" id="btn-print" type="button">🖨 Print / save PDF</button>
      <button class="btn" id="btn-copy" type="button">Copy as text</button>
      <button class="btn" id="btn-fhir" type="button">Export FHIR R4 JSON</button>
      <button class="btn btn-ghost" id="btn-all" type="button">All visits</button>
    </div>
    <article class="rx" id="rx-sheet">
      <header class="rx-head">
        <div><h2>${esc(s.clinicName)}</h2><p>${esc(s.clinicAddress)}</p></div>
        <div class="rx-doc"><strong>${esc(s.doctorName)}</strong><span>Reg. No. ${esc(s.registrationNo)}</span></div>
      </header>
      <div class="rx-patient">
        <div><strong>${esc(p.name || '—')}</strong>${p.age != null ? ` · ${esc(p.age)} yrs` : ''}${p.sex ? ` · ${esc(p.sex)}` : ''}</div>
        <div>${formatDate(when)} · ${timeOf(when)}</div>
      </div>
      ${line('Complaints', (rec.complaints || []).map((c) => c.symptom + (c.durationDays ? ` (${formatDays(c.durationDays)})` : '')).join(', '))}
      ${line('Findings', (rec.findings || []).join(', '))}
      ${line('Diagnosis', rec.diagnosis)}
      <div class="rx-symbol" aria-hidden="true">℞</div>
      <table class="rx-table">
        <thead><tr><th>#</th><th>Medicine</th><th>Dose</th><th>How often</th><th>Duration</th><th>Instructions</th></tr></thead>
        <tbody>${(rec.medications || []).map((m, i) => `<tr><td>${i + 1}</td><td><strong>${esc(m.drug)}</strong></td><td>${esc(formatDose(m))}</td><td>${esc(formatFrequency(m))}</td><td>${esc(formatDuration(m))}</td><td>${esc(m.instructions || '—')}</td></tr>`).join('') || '<tr><td colspan="6">No medicines</td></tr>'}</tbody>
      </table>
      ${line('Advice', (rec.advice || []).join('; '))}
      ${rec.followUpDays ? line('Follow-up', `${formatDate(addDays(when, rec.followUpDays))} (in ${formatDays(rec.followUpDays)})`) : ''}
      <footer class="rx-foot">
        <span>Confirmed ${rec.confirmedBy === 'voice' ? 'by voice ' : ''}at ${timeOf(when)} · dictated with ClinVox</span>
        <span class="rx-sign">Signature</span>
      </footer>
    </article>`;
  $('#btn-next').onclick = startNew;
  $('#btn-all').onclick = () => show('home');
  $('#btn-print').onclick = () => window.print();
  $('#btn-copy').onclick = async () => toast((await copyText(buildRxText(rec, s))) ? 'Prescription copied as text.' : 'Copy failed: select and copy manually.', 'ok');
  $('#btn-fhir').onclick = () => {
    const slug = (p.name || 'patient').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    download(`clinvox-${slug}-${when.toISOString().slice(0, 10)}.fhir.json`, JSON.stringify(toFhirBundle(rec, s), null, 2), 'application/fhir+json');
    toast('FHIR R4 bundle downloaded.', 'ok');
  };
}

// ---------- settings ----------
function openSettings() {
  const s = state.settings;
  const c = state.config;
  const dlg = $('#dlg-settings');
  dlg.innerHTML = `
    <form method="dialog" class="settings" id="settings-form">
      <h2>Settings</h2>
      <div class="grid2">
        <label class="f">Clinic name<input name="clinicName" value="${esc(s.clinicName)}"></label>
        <label class="f">Clinic address<input name="clinicAddress" value="${esc(s.clinicAddress)}"></label>
        <label class="f">Doctor name<input name="doctorName" value="${esc(s.doctorName)}"></label>
        <label class="f">Registration no.<input name="registrationNo" value="${esc(s.registrationNo)}"></label>
        <label class="f">Default language<select name="language">${LANGS.map((l) => `<option value="${l.code}" ${l.code === s.language ? 'selected' : ''}>${l.label}</option>`).join('')}</select></label>
      </div>
      <label class="tick"><input type="checkbox" name="autoReadBack" ${s.autoReadBack ? 'checked' : ''}> Read the record back automatically</label>
      <label class="tick"><input type="checkbox" name="listenAfterReadBack" ${s.listenAfterReadBack ? 'checked' : ''}> Listen for “Confirm” after the read-back</label>
      <div class="ai-box ${c.llmEnabled ? 'on' : ''}">
        <strong>AI extraction: ${c.llmEnabled ? `on (${esc(c.model)} via ${esc(c.provider)})` : 'key not set'}</strong>
        <p>${c.llmEnabled
          ? 'Transcripts (never audio) are sent to the AI model. If it fails, the on-device parser takes over.'
          : 'Everything works without a key: extraction runs on this device. To try an AI model, put <code>LLM_API_KEY</code> (plus <code>LLM_BASE_URL</code> and <code>LLM_MODEL</code> if needed) in a <code>.env</code> file and run <code>docker compose up</code> again.'}</p>
      </div>
      <div class="actions">
        <button class="btn btn-ghost" value="cancel" type="submit">Cancel</button>
        <button class="btn btn-primary" value="save" type="submit">Save</button>
      </div>
    </form>`;
  dlg.onclose = () => {
    if (dlg.returnValue !== 'save') return;
    const fd = new FormData($('#settings-form'));
    state.settings = {
      ...state.settings,
      clinicName: String(fd.get('clinicName') || '').trim() || 'Clinic',
      clinicAddress: String(fd.get('clinicAddress') || '').trim(),
      doctorName: String(fd.get('doctorName') || '').trim(),
      registrationNo: String(fd.get('registrationNo') || '').trim(),
      language: String(fd.get('language') || 'en-IN'),
      autoReadBack: fd.get('autoReadBack') === 'on',
      listenAfterReadBack: fd.get('listenAfterReadBack') === 'on',
    };
    state.language = state.settings.language;
    saveSettings(state.settings);
    toast('Settings saved.', 'ok');
    if (state.view === 'rx') renderRx();
  };
  dlg.returnValue = '';
  dlg.showModal();
}

// ---------- global events ----------
function bindGlobal() {
  $('#brand').onclick = (e) => { e.preventDefault(); show('home'); };
  $('#btn-settings').onclick = openSettings;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { stopSpeaking(); stopListening(true); stopCommandListening(); }
    if (e.code !== 'Space' || e.repeat || state.view !== 'capture') return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (['textarea', 'input', 'select'].includes(tag) || e.target.isContentEditable || $('#dlg-settings').open) return;
    e.preventDefault();
    state.spaceHeld = true;
    startListening();
  });
  document.addEventListener('keyup', (e) => {
    if (e.code !== 'Space' || !state.spaceHeld) return;
    e.preventDefault();
    state.spaceHeld = false;
    stopListening();
  });
  if (synthesisSupported()) window.speechSynthesis.getVoices(); // warm up the voice list
}

async function init() {
  try {
    const res = await fetch('/api/config', { cache: 'no-store' });
    if (res.ok) state.config = { ...state.config, ...(await res.json()) };
  } catch { /* served as static files: no AI, on-device parser only */ }
  renderBadges();
  bindGlobal();
  show('home');
}

init();
