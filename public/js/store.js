// VaaniScribe: on-device storage. Visits never leave this browser.
const VISITS_KEY = 'vaaniscribe.visits.v1';
const SETTINGS_KEY = 'vaaniscribe.settings.v1';

export const DEFAULT_SETTINGS = {
  clinicName: 'Demo Clinic',
  clinicAddress: 'Set your clinic address in Settings',
  doctorName: 'Dr. Demo',
  registrationNo: 'DEMO-0000',
  language: 'en-IN',
  autoReadBack: true,
  listenAfterReadBack: true,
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
