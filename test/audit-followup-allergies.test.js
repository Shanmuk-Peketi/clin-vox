// The allergy line on the review screen and the printout showed the words next to the allergen: Chrome writes the
// dictation without commas, so "Sita 40 female allergic to sulfa" printed "Allergies: female sulfa" and "fever 3 days
// patient is allergic to penicillin" printed "days penicillin". The allergy check itself was right and still is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript } from '../public/js/parser.js';
import { recordAllergies, validateRecord, buildRxText } from '../public/js/clinical.js';

const rec = (s) => { const r = parseTranscript(s); r.transcript = s; return r; };

test('only the allergen is shown, whatever was said around it', () => {
  for (const [s, shown] of [
    ['Sita 40 female allergic to sulfa fever 2 days Paracetamol 650 mg three times a day for 3 days', ['sulfa']],
    ['Ravi 45 male allergic to penicillin', ['penicillin']], ['Ravi 45 years old allergic to penicillin', ['penicillin']],
    ['Ravi 45 yrs M allergic to penicillin', ['penicillin']], ['Sita 40 female penicillin allergy', ['penicillin']],
    ['she is allergic to sulfa', ['sulfa']], ['Lakshmi 30 mahila penicillin se allergy', ['penicillin']],
    ['fever 3 days patient is allergic to penicillin', ['penicillin']], ['Ravi 45 male headache allergic to penicillin.', ['penicillin']],
    ['known case of hypertension allergic to penicillin', ['penicillin']], ['Baby of Lakshmi 10 days old allergic to penicillin', ['penicillin']],
    ['Sita 40 female allergic to sulfa and penicillin', ['sulfa, penicillin']], ['Allergies: sulfa, penicillin', ['sulfa, penicillin']],
    ['Sita, 40, female, allergic to sulfa', ['sulfa']], ['dust allergy', ['dust']], ['sulfa drugs allergy', ['sulfa']],
    ['Ravi 45 male no known drug allergies', []],
  ]) assert.deepEqual(recordAllergies(rec(s)), shown, s);
});

test('the allergy check and the printout are unchanged', () => {
  const r = rec('Ravi 45 male allergic to penicillin Amoxicillin 500 mg three times a day for 5 days');
  assert.match(validateRecord(r).blocking.map((b) => b.ask).join(' '), /allergic to penicillin/i);
  const ok = rec('Sita 40 female allergic to sulfa fever 2 days Paracetamol 650 mg three times a day for 3 days');
  assert.match(buildRxText(ok), /Allergies[^\n]*sulfa/);
  assert.doesNotMatch(buildRxText(ok), /female sulfa/);
});
