// ClinVox: clinic data (appointment queue + saved prescriptions).
// Normally kept on the clinic's own ClinVox server, so a nurse's intake on one device reaches the
// doctor's screen on another. If the app is opened without that server (plain static files), the
// same calls fall back to this browser's storage, so a single device still works.
import { loadVisits, saveVisits } from './store.js';

const PIN_KEY = 'clinvox.pin';
const LOCAL_APPTS = 'clinvox.appointments.v1';
let mode = 'server'; // 'server' | 'local'

export const storeMode = () => mode;
export function useLocalStore() { mode = 'local'; }

function getPin() {
  try { return sessionStorage.getItem(PIN_KEY) || ''; } catch { return ''; }
}
export function setPin(pin) {
  try { sessionStorage.setItem(PIN_KEY, String(pin || '')); } catch { /* storage blocked */ }
}

export class PinRequired extends Error {}

async function call(method, path, body) {
  const res = await fetch(path, {
    method,
    cache: 'no-store',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), 'X-Clinic-Pin': getPin() },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (res.status === 401) throw new PinRequired('Clinic PIN required');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || data.error || `HTTP ${res.status}`);
  return data;
}

// ---------- local fallback ----------
const readLocal = (key) => { try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; } };
const writeLocal = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage blocked */ } };
const dayOf = (t) => new Date(t).toDateString();
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

const local = {
  clinic: () => ({ serverTime: Date.now(), appointments: readLocal(LOCAL_APPTS), visits: loadVisits() }),
  createAppointment(a) {
    const all = readLocal(LOCAL_APPTS);
    const appt = { ...a, id: uuid(), token: all.filter((x) => dayOf(x.createdAt) === dayOf(Date.now())).length + 1, status: 'waiting', createdAt: Date.now() };
    all.push(appt);
    writeLocal(LOCAL_APPTS, all);
    return appt;
  },
  updateAppointment(id, patch) {
    const all = readLocal(LOCAL_APPTS);
    const a = all.find((x) => x.id === id);
    if (!a) throw new Error('Appointment not found');
    if (patch.status) {
      a.status = patch.status;
      if (patch.status === 'with-doctor' && !a.calledAt) a.calledAt = Date.now();
      if (patch.status === 'ready' || patch.status === 'done') a.doneAt = Date.now();
      if (patch.status === 'completed') a.completedAt = Date.now();
    }
    if (patch.visitId) a.visitId = patch.visitId;
    if (patch.printed) a.printedAt = Date.now();
    if (patch.recall && a.status === 'with-doctor') a.recalledAt = Date.now();
    writeLocal(LOCAL_APPTS, all);
    return a;
  },
  saveVisit(v) {
    const all = loadVisits();
    const i = all.findIndex((x) => x.id === v.id);
    if (i >= 0) all[i] = v; else all.push(v);
    if (!saveVisits(all)) throw new Error('This browser blocked local storage');
    return v;
  },
  clearAll() { saveVisits([]); writeLocal(LOCAL_APPTS, []); return { ok: true }; },
};

// ---------- public API ----------
export async function fetchClinic() {
  return mode === 'local' ? local.clinic() : call('GET', '/api/clinic');
}
export async function createAppointment(intake) {
  return mode === 'local' ? local.createAppointment(intake) : call('POST', '/api/appointments', intake);
}
export async function updateAppointment(id, patch) {
  return mode === 'local' ? local.updateAppointment(id, patch) : call('PATCH', `/api/appointments/${encodeURIComponent(id)}`, patch);
}
export async function saveVisit(visit) {
  return mode === 'local' ? local.saveVisit(visit) : call('PUT', `/api/visits/${encodeURIComponent(visit.id)}`, visit);
}
/** Server speech (/api/transcribe): base64 16 kHz WAV to text with the Wispr Flow API or the clinic's own model. */
export async function transcribeAudio(audio, lang) {
  if (mode === 'local') throw new Error('Server speech needs the ClinVox server.');
  return call('POST', '/api/transcribe', { audio, lang });
}
export async function clearAll() {
  return mode === 'local' ? local.clearAll() : call('DELETE', '/api/visits', {});
}

/** Move visits saved in this browser by earlier versions into the clinic store (once). */
export async function migrateLocalVisits() {
  if (mode !== 'server') return 0;
  const visits = loadVisits();
  if (!visits.length) return 0;
  const { added } = await call('POST', '/api/import', { visits });
  saveVisits([]);
  return added;
}
