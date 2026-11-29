// ClinVox: structured OPD data from confirmed visits (daily summary and CSV export).
// DOM-free, so it runs in the browser and in Node tests.
import { formatDose, formatFrequency, formatDuration, formatDays } from './clinical.js';

const sameDay = (a, b) => {
  const x = new Date(a);
  const y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
};

function countBy(items) {
  const counts = new Map();
  for (const raw of items) {
    const name = String(raw || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const cur = counts.get(key) || { name, count: 0 };
    cur.count += 1;
    counts.set(key, cur);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// Summary of the confirmed visits on one day (default: today, in local time).
export function summarizeDay(visits, day = Date.now()) {
  const todays = (visits || []).filter((v) => v && v.confirmedAt && sameDay(v.confirmedAt, day));
  return {
    visits: todays.length,
    confirmedByVoice: todays.filter((v) => v.confirmedBy === 'voice').length,
    medicines: todays.reduce((n, v) => n + (v.medications || []).length, 0),
    followUps: todays.filter((v) => Number(v.followUpDays) > 0).length,
    topComplaints: countBy(todays.flatMap((v) => (v.complaints || []).map((c) => c.symptom))),
    topMedicines: countBy(todays.flatMap((v) => (v.medications || []).map((m) => m.drug))),
  };
}

export const CSV_COLUMNS = [
  'visit_id', 'confirmed_at', 'confirmed_by', 'patient_name', 'age', 'sex',
  'complaints', 'findings', 'diagnosis', 'medicines', 'advice', 'follow_up_days',
];

// Quote a CSV cell. Cells that a spreadsheet would run as a formula are prefixed with '.
export function csvCell(value) {
  let s = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// One row per confirmed visit, oldest first.
export function visitsToCsv(visits) {
  const rows = [...(visits || [])]
    .filter((v) => v && v.confirmedAt)
    .sort((a, b) => a.confirmedAt - b.confirmedAt)
    .map((v) => {
      const p = v.patient || {};
      return [
        v.id,
        new Date(v.confirmedAt).toISOString(),
        v.confirmedBy || '',
        p.name,
        p.age,
        p.sex,
        (v.complaints || []).map((c) => c.symptom + (c.durationDays ? ` (${formatDays(c.durationDays)})` : '')).join('; '),
        (v.findings || []).join('; '),
        v.diagnosis,
        (v.medications || []).map((m) => [m.drug, formatDose(m), formatFrequency(m), formatDuration(m)].filter((x) => x && x !== '—').join(' ')).join('; '),
        (v.advice || []).join('; '),
        v.followUpDays ?? '',
      ];
    });
  return [CSV_COLUMNS, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
