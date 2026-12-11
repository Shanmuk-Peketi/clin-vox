// ClinVox: on-device storage. Visits never leave this browser.
const VISITS_KEY = 'clinvox.visits.v1';
const SETTINGS_KEY = 'clinvox.settings.v1';
const DRAFT_KEY = 'clinvox.draft.v1';

export const DEFAULT_SETTINGS = {
  clinicName: 'Demo Clinic',
  clinicAddress: 'Set your clinic address in Settings',
  doctorName: 'Dr. Demo',
  registrationNo: 'DEMO-0000',
  language: 'en-IN',
  autoReadBack: true,
  listenAfterReadBack: true,
  // Use the browser's cloud speech service when on-device recognition is not available.
  allowCloudSpeech: true,
  // Hands-free mode: "ClinVox, next patient" starts a dictation, "done" ends it (see app.js).
  handsFree: false,
  // Wispr Flow as the speech engine: Flow types into the boxes, "done" at the end structures the dictation.
  flowMode: false,
};

function read(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export const loadVisits = () => {
  const v = read(VISITS_KEY, []);
  return Array.isArray(v) ? v : [];
};
export const saveVisits = (visits) => write(VISITS_KEY, visits);
export const loadSettings = () => ({ ...DEFAULT_SETTINGS, ...read(SETTINGS_KEY, {}) });
export const saveSettings = (settings) => write(SETTINGS_KEY, settings);

// The unsaved draft survives a reload or a closed tab, so a consultation is never lost mid-review.
export const loadDraft = () => {
  const d = read(DRAFT_KEY, null);
  return d && typeof d === 'object' && d.patient ? d : null;
};
export const saveDraft = (draft) => (draft ? write(DRAFT_KEY, draft) : clearDraft());
export function clearDraft() {
  try { window.localStorage.removeItem(DRAFT_KEY); } catch { /* storage blocked */ }
  return true;
}
