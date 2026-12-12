// Dose safety across the formulary: a tenfold slip on any formulary medicine, the same medicine inside two
// products ("Dolo 650" and "Combiflam"), its total a day across them, and two NSAIDs together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript } from '../public/js/parser.js';
import { validateRecord, ingredientsOf, ackKey } from '../public/js/clinical.js';

const check = (said) => {
  const r = parseTranscript(`Ravi 40 years male. ${said}`);
  r.transcript = said;
  return { r, v: validateRecord(r) };
};
const asks = (v) => v.blocking.map((b) => b.ask || b.message).join(' || ');

test('a tenfold dose of any formulary medicine needs the doctor\'s yes', () => {
  for (const said of [
    'Amoxicillin 5000 mg three times a day for 5 days',
    'Azithromycin 5000 mg once daily for 3 days',
    'Doxycycline 1000 mg twice daily for 7 days',
    'Metronidazole 4000 mg three times a day for 5 days',
    'Salbutamol 40 mg three times a day for 5 days',
    'Clonidine 2 mg twice daily for 30 days',
    'Hydroxyzine 250 mg at bedtime for 5 days',
  ]) {
    const { v } = check(said);
    assert.equal(v.ok, false, said);
    assert.match(asks(v), /a day\. Say yes to keep it, or change the dose\./, said);
  }
});

test('usual adult doses of those medicines still save', () => {
  for (const said of [
    'Amoxicillin 500 mg three times a day for 5 days',
    'Azithromycin 500 mg once daily for 3 days',
    'Azithromycin 500 mg twice daily for 7 days', // enteric fever: 1 g a day
    'Doxycycline 100 mg twice daily for 7 days',
    'Metronidazole 400 mg three times a day for 5 days',
    'Salbutamol 4 mg three times a day for 5 days',
    'Hydroxyzine 25 mg at bedtime for 5 days',
    'Augmentin 625 three times a day for 5 days',
    'Augmentin 1000 twice daily for 5 days',
  ]) {
    const { v } = check(said);
    assert.equal(v.ok, true, `${said}: ${asks(v)}`);
  }
});

test('what a product holds: combination brands by their strength', () => {
  assert.deepEqual(ingredientsOf({ drug: 'Paracetamol', strength: 650, unit: 'mg' }), { Paracetamol: 650 });
  assert.deepEqual(ingredientsOf({ drug: 'Paracetamol', strength: 1, unit: 'g' }), { Paracetamol: 1000 });
  assert.deepEqual(ingredientsOf({ drug: 'Ibuprofen + Paracetamol', strength: 400, unit: 'mg' }), { Ibuprofen: 400, Paracetamol: 325 });
  assert.deepEqual(ingredientsOf({ drug: 'Montelukast + Levocetirizine', strength: 4, unit: 'mg' }), { Montelukast: 4, Levocetirizine: 2.5 });
  assert.deepEqual(ingredientsOf({ drug: 'Amoxicillin + Clavulanic acid', strength: 625, unit: 'mg' }), { Amoxicillin: 500, 'Clavulanic acid': 125 });
  // a strength not on the strip: the medicines, without amounts
  assert.deepEqual(ingredientsOf({ drug: 'Pantoprazole + Domperidone SR', strength: 20, unit: 'mg' }), { Pantoprazole: null, Domperidone: null });
  assert.deepEqual(ingredientsOf({ drug: 'ORS', unit: 'sachet' }), { ORS: null });
  assert.deepEqual(ingredientsOf({ drug: '' }), {});
});

test('the same medicine inside two products is confirmed, with its total a day', () => {
  let { v } = check('Dolo 650 three times a day for 3 days. Combiflam 400 three times a day for 3 days');
  assert.match(asks(v), /Paracetamol is in both Dolo and Combiflam\. Say yes to keep both, or remove one\./);
  assert.doesNotMatch(asks(v), /Together/); // 650 x 3 + 325 x 3 = 2.9 g, under 4 g
  ({ v } = check('Paracetamol 1000 mg four times a day for 3 days. Combiflam 400 three times a day for 3 days'));
  assert.match(asks(v), /Together, Paracetamol and Combiflam give 4\.98 grams of paracetamol a day/);
  for (const said of [
    'Pan D 40 once daily before breakfast for 10 days. Pantoprazole 40 mg once daily for 10 days',
    'Montair LC 10 at night for 10 days. Levocetirizine 5 mg at night for 10 days',
    'Telma H 40 once daily for 30 days. Telmisartan 40 mg once daily for 30 days',
    'Ibuprofen 400 mg three times a day for 3 days. Combiflam 400 three times a day for 3 days',
  ]) assert.match(asks(check(said).v), /is in both .+\. Say yes to keep both, or remove one\./, said);
});

test('two different NSAIDs are confirmed; one NSAID with paracetamol is not', () => {
  assert.match(asks(check('Ibuprofen 400 mg three times a day for 3 days. Diclofenac 50 mg twice daily for 3 days').v), /Ibuprofen and Diclofenac are both NSAID pain medicines/);
  assert.match(asks(check('Combiflam 400 three times a day for 3 days. Diclofenac 50 mg twice daily for 3 days').v), /Ibuprofen and Diclofenac are both NSAID/);
  const { v } = check('Ibuprofen 400 mg three times a day for 3 days. Paracetamol 650 mg three times a day for 3 days');
  assert.equal(v.ok, true, asks(v));
});

test('a confirmed duplicate saves; the same product twice keeps its own message', () => {
  const { r } = check('Dolo 650 three times a day for 3 days. Combiflam 400 three times a day for 3 days');
  r.acknowledged = [ackKey('samedrug', 1, r.medications[1].drug)];
  assert.equal(validateRecord(r).ok, true);
  const { v } = check('Paracetamol 650 mg three times a day for 3 days. Dolo 650 SOS');
  assert.match(asks(v), /Paracetamol is on the prescription twice/);
  assert.doesNotMatch(asks(v), /is in both/);
});
