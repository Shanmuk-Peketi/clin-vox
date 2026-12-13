// ClinVox: pharmacist check. Before handing over, the pharmacist says (or types) the medicine they picked
// ("Olvance 20"). ClinVox compares it with the saved prescription by generic medicine and strength, so a
// look-alike / sound-alike brand ("Oleanz" picked for "Olvance") or a brand shared by two medicines
// ("Linamac": linagliptin or lenalidomide) is stopped at the counter. The Lancet LASA authors ask pharmacies
// to "double-check dispensed drugs against prescriptions" and to confirm the drug suits the indication.
// Pure functions, no DOM: shared by the browser and the tests.
import { normalizeText, findMedicationMentions } from './parser.js';
import { findFormularyEntry, soundAlikeFor, brandOf, useOf, SHARED_BRANDS, normalizeUnit } from './clinical.js';

const STRENGTH_AFTER = /^\s*(\d+(?:\.\d+)?)\s*(mg|mcg|gm|g|ml|iu)?\b/i;
const lower = (s) => String(s || '').toLowerCase();
const label = (m) => {
  const brand = brandOf(m);
  return brand ? `${brand} (${m.drug})` : m.drug;
};
const spokenLabel = (m) => brandOf(m) || m.drug;
// How to show a name the pharmacist said: the brand as printed ("Oleanz"), else the word in title case.
const shown = (word, drug) => brandOf({ drug, spoken: word }) || String(word).replace(/(^|[\s-])([a-z])/g, (x, p, c) => p + c.toUpperCase());
const strengthText = (m) => (m.strength != null && m.strength !== '' ? `${m.strength} ${m.unit || ''}`.trim() : '');

/**
 * Compare what the pharmacist is handing over with the prescription.
 * Returns { verdict: 'ok' | 'check' | 'stop' | 'empty', items: [{ level, status, said, message, say }],
 *           pending: [labels of prescribed medicines not yet handed over], speech }.
 */
export function checkDispense(record, said) {
  const meds = Array.isArray(record?.medications) ? record.medications : [];
  const text = ` ${lower(normalizeText(String(said || '')))} `;
  const items = [];
  const matched = new Set(); // handed over correctly (or to check): no longer pending
  const stopped = new Set(); // a wrong box was stopped for this medicine: still pending

  // The other medicine sold under a shared brand, named by the pharmacist ("Linamac ... lenalidomide").
  for (const [brand, info] of Object.entries(SHARED_BRANDS)) {
    if (!info.alsoDrug || !new RegExp(`\\b${info.alsoDrug}\\b`).test(text)) continue;
    const i = meds.findIndex((m) => lower(m.spoken) === brand);
    if (i < 0) continue;
    items.push({
      level: 'stop', status: 'shared-brand-other', said: info.alsoDrug, medIndex: i,
      message: `STOP: this box is ${info.also}. The prescription is ${meds[i].drug} (${useOf(meds[i].drug) || 'see the prescription'}).`,
      say: `Stop. This box is ${info.also}. The prescription is ${meds[i].drug}.`,
    });
    stopped.add(i);
  }

  for (const hit of findMedicationMentions(text)) {
    const saidName = shown(hit.spoken.trim(), hit.entry?.name);
    const after = text.slice(hit.end).match(STRENGTH_AFTER);
    const strength = after ? Number(after[1]) : null;
    const unit = after && after[2] ? normalizeUnit(after[2]) : '';
    if (!hit.entry) {
      items.push({
        level: 'check', status: 'unknown', said: saidName,
        message: `${saidName} is not in the ClinVox drug list: check its generic name against the prescription.`,
        say: `${saidName} is not in my drug list. Check the generic name on the box.`,
      });
      continue;
    }
    const name = hit.entry.name;
    const i = meds.findIndex((m) => findFormularyEntry(m.drug)?.name === name);
    if (i >= 0 && (matched.has(i) || stopped.has(i))) continue; // already checked (said twice, or the shared-brand check above)
    if (i < 0) {
      // Not prescribed. Is it the sound-alike of something that is? That is the classic LASA error.
      const alike = soundAlikeFor(name);
      const j = alike ? meds.findIndex((m) => findFormularyEntry(m.drug)?.name === alike) : -1;
      if (j >= 0) {
        const use = useOf(name);
        items.push({
          level: 'stop', status: 'sound-alike', said: saidName, medIndex: j,
          message: `STOP: ${saidName} is ${name}${use ? `, for ${use}` : ''}. The prescription says ${label(meds[j])}${useOf(meds[j].drug) ? `, for ${useOf(meds[j].drug)}` : ''}. They only sound alike.`,
          say: `Stop. ${saidName} is ${name}${use ? `, for ${use.replace(/\s*\(([^)]*)\)/, ', $1')}` : ''}. The prescription says ${spokenLabel(meds[j])}${useOf(meds[j].drug) ? `, for ${useOf(meds[j].drug)}` : ''}.`,
        });
        stopped.add(j);
      } else {
        items.push({
          level: 'stop', status: 'not-prescribed', said: saidName,
          message: `STOP: ${saidName} (${name}) is not on this prescription.`,
          say: `Stop. ${saidName} is not on this prescription.`,
        });
      }
      continue;
    }
    const m = meds[i];
    const prescribed = Number(m.strength);
    const sameUnit = !unit || !m.unit || unit === m.unit;
    if (strength != null && sameUnit && prescribed > 0 && strength !== prescribed) {
      items.push({
        level: 'stop', status: 'wrong-strength', said: `${saidName} ${strength}${unit ? ` ${unit}` : ''}`, medIndex: i,
        message: `STOP: wrong strength. The prescription is ${label(m)} ${strengthText(m)}, not ${strength}${unit ? ` ${unit}` : ''}.`,
        say: `Stop. Wrong strength. The prescription is ${spokenLabel(m)} ${strengthText(m)}.`,
      });
      stopped.add(i);
      continue;
    }
    matched.add(i);
    const shared = SHARED_BRANDS[lower(hit.spoken.trim())];
    if (shared) {
      items.push({
        level: 'check', status: 'shared-brand', said: saidName, medIndex: i,
        message: `Check the box: ${saidName} is also the brand name of ${shared.also}. The prescription is ${m.drug}.`,
        say: `Check the box. ${saidName} is also ${shared.also}. The prescription is ${m.drug}.`,
      });
      continue;
    }
    const brandSaid = brandOf({ drug: name, spoken: hit.spoken.trim() });
    const brandRx = brandOf(m);
    const other = brandSaid && brandRx && brandSaid !== brandRx;
    items.push({
      level: 'ok', status: other ? 'substitute' : 'match', said: saidName, medIndex: i,
      message: other ? `OK: ${brandSaid} is ${name}, the same medicine as ${brandRx}${strength == null ? ' (strength not said: check it)' : ''}.`
        : `OK: ${label(m)} ${strengthText(m)} matches${strength == null ? ' (strength not said: check it)' : ''}.`,
      say: other ? `${brandSaid} is the same medicine as ${brandRx}. OK.` : `${spokenLabel(m)} matches.`,
    });
  }

  // A box ClinVox does not know, said with its strength ("Ecosprin 75", "Shelcal 500"): it is not this
  // prescription's, so the pharmacist is stopped, not told "I did not hear a medicine name".
  if (!items.length) {
    const box = text.match(/\b([a-z][a-z-]{2,}(?:\s+[a-z][a-z-]{1,})?)\s+(\d+(?:\.\d+)?)\s*(?:mg|mcg|ml|g|iu)?\b/);
    const name = box && box[1].split(/\s+/).filter((w) => !/^(?:tab|tablet|tablets|cap|capsule|syrup|strip|strips|box|of|the|and|two|one|three)$/.test(w)).join(' ');
    if (name && name.length >= 3) {
      const said = `${name.replace(/\b[a-z]/g, (c) => c.toUpperCase())} ${box[2]}`;
      // A medicine outside the drug list that the doctor prescribed and confirmed ("Shelcal 500"): check it by name.
      const k = meds.findIndex((m) => lower(m.drug) === name || lower(m.spoken) === name);
      if (k >= 0) {
        const m = meds[k];
        const same = !(Number(m.strength) > 0) || Number(m.strength) === Number(box[2]);
        items.push(same
          ? { level: 'check', status: 'unlisted-match', said, medIndex: k, message: `Check the box: ${said} is on the prescription as ${label(m)} ${strengthText(m)} (not in the ClinVox drug list).`, say: `${said} is on the prescription. Check the box against it.` }
          : { level: 'stop', status: 'wrong-strength', said, medIndex: k, message: `STOP: wrong strength. The prescription is ${label(m)} ${strengthText(m)}, not ${box[2]}.`, say: `Stop. Wrong strength. The prescription is ${spokenLabel(m)} ${strengthText(m)}.` });
        if (same) matched.add(k); else stopped.add(k);
      } else {
        items.push({
          level: 'stop', status: 'not-prescribed', said,
          message: `STOP: ${said} is not on this prescription (and not in the ClinVox drug list): check the generic name on the box.`,
          say: `Stop. ${said} is not on this prescription. Check the generic name on the box.`,
        });
      }
    }
  }

  const pending = meds.filter((m, k) => !matched.has(k)).map((m) => `${label(m)} ${strengthText(m)}`.trim());
  const verdict = !items.length ? 'empty' : items.some((x) => x.level === 'stop') ? 'stop' : items.some((x) => x.level === 'check') ? 'check' : 'ok';
  const speech = !items.length
    ? 'I did not hear a medicine name. Say the name on the box and its strength.'
    : items.map((x) => x.say).join(' ') + (verdict === 'ok' && pending.length ? ` Still to hand over: ${pending.length}.` : '');
  return { verdict, items, pending, speech };
}
