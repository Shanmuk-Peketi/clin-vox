// ClinVox: export a confirmed visit as a FHIR R4 Bundle.
// Plain FHIR R4 resources, so the record can later be mapped to ABDM (NRCeS) profiles and linked to a patient's ABHA.
import { addDays, formatDose, formatFrequency, formatDuration } from './clinical.js';

function uuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  // Fallback for non-secure contexts (plain http on a LAN address).
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const TIMING = {
  'once daily': { frequency: 1, period: 1, periodUnit: 'd' },
  'twice daily': { frequency: 2, period: 1, periodUnit: 'd' },
  'three times daily': { frequency: 3, period: 1, periodUnit: 'd' },
  'four times daily': { frequency: 4, period: 1, periodUnit: 'd' },
  'at bedtime': { frequency: 1, period: 1, periodUnit: 'd', when: ['HS'] },
  'once weekly': { frequency: 1, period: 1, periodUnit: 'wk' },
  'once (stat)': { count: 1 },
};

const GENDER = { Male: 'male', Female: 'female', Other: 'other' };
// UCUM codes for dose units, so receiving systems can read the quantity.
const UCUM = { mg: 'mg', mcg: 'ug', g: 'g', ml: 'mL', IU: '[iU]' };
// Calendar date in local time (toISOString() gives the UTC date: a day early in India before 05:30).
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function toFhirBundle(record, settings = {}) {
  const when = new Date(record.confirmedAt || Date.now());
  const ref = () => `urn:uuid:${uuid()}`;
  const patientUrl = ref();
  const encounterUrl = ref();
  const p = record.patient || {};
  const entries = [];

  entries.push({
    fullUrl: patientUrl,
    resource: {
      resourceType: 'Patient',
      name: [{ text: p.name || 'Unknown' }],
      ...(GENDER[p.sex] ? { gender: GENDER[p.sex] } : {}),
      ...(p.age != null ? { extension: [{ url: 'https://clinvox.example/fhir/age-at-visit', valueAge: { value: Number(p.age), unit: 'years', system: 'http://unitsofmeasure.org', code: 'a' } }] } : {}),
    },
  });

  entries.push({
    fullUrl: encounterUrl,
    resource: {
      resourceType: 'Encounter',
      status: 'finished',
      class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB', display: 'ambulatory' },
      subject: { reference: patientUrl },
      period: { start: when.toISOString() },
      ...(settings.doctorName ? { participant: [{ individual: { display: settings.doctorName } }] } : {}),
      ...(settings.clinicName ? { serviceProvider: { display: settings.clinicName } } : {}),
    },
  });

  for (const c of record.complaints || []) {
    entries.push({
      fullUrl: ref(),
      resource: {
        resourceType: 'Condition',
        clinicalStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: 'active' }] },
        category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-category', code: 'problem-list-item' }], text: 'Presenting complaint' }],
        code: { text: c.symptom },
        subject: { reference: patientUrl },
        encounter: { reference: encounterUrl },
        ...(c.durationDays ? { onsetDateTime: localDay(addDays(when, -Number(c.durationDays))) } : {}),
      },
    });
  }

  if (record.diagnosis) {
    entries.push({
      fullUrl: ref(),
      resource: {
        resourceType: 'Condition',
        clinicalStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: 'active' }] },
        category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-category', code: 'encounter-diagnosis' }] }],
        code: { text: record.diagnosis },
        subject: { reference: patientUrl },
        encounter: { reference: encounterUrl },
      },
    });
  }

  for (const f of record.findings || []) {
    entries.push({
      fullUrl: ref(),
      resource: { resourceType: 'Observation', status: 'final', code: { text: f }, subject: { reference: patientUrl }, encounter: { reference: encounterUrl }, effectiveDateTime: when.toISOString() },
    });
  }

  for (const m of record.medications || []) {
    const repeat = { ...(TIMING[m.frequency] || {}) };
    if (Number(m.durationDays) > 0) repeat.boundsDuration = { value: Number(m.durationDays), unit: 'd', system: 'http://unitsofmeasure.org', code: 'd' };
    const dosage = {
      text: [formatDose(m), formatFrequency(m), formatDuration(m), m.instructions].filter((x) => x && x !== '—').join(', '),
      ...(Object.keys(repeat).length ? { timing: { repeat } } : {}),
      ...(m.asNeeded ? { asNeededBoolean: true } : {}),
      ...(m.strength != null ? { doseAndRate: [{ doseQuantity: { value: Number(m.strength), ...(m.unit ? { unit: m.unit } : {}), ...(UCUM[m.unit] ? { system: 'http://unitsofmeasure.org', code: UCUM[m.unit] } : {}) } }] } : {}),
      ...(m.instructions ? { additionalInstruction: [{ text: m.instructions }] } : {}),
    };
    entries.push({
      fullUrl: ref(),
      resource: {
        resourceType: 'MedicationRequest',
        status: 'active',
        intent: 'order',
        medicationCodeableConcept: { text: m.drug },
        subject: { reference: patientUrl },
        encounter: { reference: encounterUrl },
        authoredOn: when.toISOString(),
        ...(settings.doctorName ? { requester: { display: settings.doctorName } } : {}),
        dosageInstruction: [dosage],
      },
    });
  }

  if (record.followUpDays) {
    entries.push({
      fullUrl: ref(),
      resource: {
        resourceType: 'Appointment',
        status: 'proposed',
        description: 'Follow-up visit',
        start: addDays(when, Number(record.followUpDays)).toISOString(),
        participant: [{ actor: { reference: patientUrl }, status: 'needs-action' }],
      },
    });
  }

  return {
    resourceType: 'Bundle',
    type: 'collection',
    timestamp: when.toISOString(),
    meta: { tag: [{ system: 'https://clinvox.example/extraction', code: record.source || 'rules' }] },
    entry: entries,
  };
}
