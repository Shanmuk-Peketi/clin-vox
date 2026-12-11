// ClinVox tester page (/test.html). A tester reads a few short prescriptions aloud; the page shows what the
// speech engine heard and whether ClinVox turned it into the right prescription, then packs the results to
// send on WhatsApp. No audio is kept: only the text the speech engine returned.
// The team turns the results into accuracy numbers with: npm run tester:import -- <results.txt>
import { Listener, recognitionSupported } from './speech.js';
import { TESTER_SCRIPTS } from './tester-scripts.js';
import { pickScripts, scoreReading, resultsToText, LANG_OF_STYLE, STYLE_LABEL, TEST_CASES, SCENARIO_RESULTS } from './tester-core.js';

const KEY = 'clinvox.tester.v1';
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } };
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(session)); } catch { /* private mode: results stay on screen */ } };
const byId = new Map(TESTER_SCRIPTS.map((c) => [c.id, c]));

let session = load(); // { v, tester, mic, styles, caseIds, index, readings: [...] , startedAt }
let listener = null;
let heard = { final: '', interim: '' };

const OUTCOME_TEXT = {
  correct: ['ok', '✓ Prescription came out right'],
  'blocked-as-expected': ['ok', '✓ ClinVox stopped it for the doctor to confirm, as it should'],
  'blocked-for-review': ['check', '⚠ ClinVox asked the doctor to fix something (safe, but not perfect)'],
  unsafe: ['stop', '✗ Wrong prescription would have been saveable'],
};

function render() {
  const main = $('#tester');
  if (!recognitionSupported()) {
    main.innerHTML = `<section class="tester-card"><h1>Please open this page in Chrome</h1>
      <p>Speech recognition works in <strong>Google Chrome</strong> (on a laptop or an Android phone) and Microsoft Edge. Copy this link into Chrome and try again.</p></section>`;
    return;
  }
  if (!session || !session.caseIds?.length) return renderStart(main);
  if (session.index >= session.caseIds.length) return renderDone(main);
  return renderCase(main);
}

function renderStart(main) {
  main.innerHTML = `
    <section class="tester-card">
      <h1>Help test ClinVox</h1>
      <p>ClinVox turns what a doctor says into a printed prescription. <strong>Part A:</strong> read about 8 short prescriptions aloud, the way a doctor would say them (about 10 minutes). <strong>Part B:</strong> try a few things in the app and mark how they went (5 to 10 minutes).</p>
      <p class="small">Only the text the speech engine hears is kept, never your voice. Read naturally, in your own accent. Mistakes are useful: they show us what to fix.</p>
      <label class="tester-field">Your name <input id="t-name" type="text" autocomplete="name" placeholder="e.g. Priya" required></label>
      <fieldset class="tester-field"><legend>Which can you read comfortably? (pick one or more)</legend>
        <label><input type="checkbox" name="t-style" value="english" checked> English</label>
        <label><input type="checkbox" name="t-style" value="hinglish"> Hindi + English (written in English letters)</label>
        <label><input type="checkbox" name="t-style" value="tenglish"> Telugu + English (written in English letters)</label>
      </fieldset>
      <fieldset class="tester-field"><legend>Your microphone</legend>
        <label><input type="radio" name="t-mic" value="laptop" checked> Laptop's built-in mic</label>
        <label><input type="radio" name="t-mic" value="headset"> Earphones or headset with a mic</label>
        <label><input type="radio" name="t-mic" value="phone"> Phone</label>
        <label><input type="radio" name="t-mic" value="flow"> Wispr Flow on my laptop (I'll dictate with Flow)</label>
      </fieldset>
      <button class="btn btn-primary" id="t-start" type="button">Start</button>
      <p class="small">Tip: a quiet room helps. When the browser asks, allow the microphone.</p>
    </section>`;
  $('#t-start').onclick = () => {
    const tester = $('#t-name').value.trim();
    const styles = [...document.querySelectorAll('input[name="t-style"]:checked')].map((x) => x.value);
    const mic = document.querySelector('input[name="t-mic"]:checked')?.value || 'laptop';
    if (!tester) { $('#t-name').focus(); return; }
    if (!styles.length) return;
    const perStyle = styles.length === 1 ? 6 : styles.length === 2 ? 3 : 2;
    const brandPerStyle = styles.length === 1 ? 2 : 1;
    const caseIds = pickScripts(TESTER_SCRIPTS, styles, { perStyle, brandPerStyle }).map((c) => c.id);
    session = { v: 1, tester, mic, styles, caseIds, index: 0, readings: [], startedAt: new Date().toISOString(), ua: navigator.userAgent };
    save();
    render();
  };
}

function renderCase(main) {
  const kase = byId.get(session.caseIds[session.index]);
  if (!kase) { session.index += 1; save(); render(); return; }
  const last = session.readings.filter((r) => r.caseId === kase.id).at(-1);
  const who = kase.queue ? `Patient waiting: <strong>${esc(kase.queue.name)}${kase.queue.age != null ? `, ${esc(kase.queue.age)}` : ''}</strong>${kase.queue.notes ? ` · nurse's note: ${esc(kase.queue.notes)}` : ''}` : 'New patient (say the name, as written)';
  main.innerHTML = `
    <section class="tester-card">
      <p class="tester-progress">${session.index + 1} of ${session.caseIds.length} · ${esc(STYLE_LABEL[kase.style] || kase.style)}</p>
      <p class="small">${who}</p>
      <p class="tester-script">${esc(kase.say)}</p>
      ${session.mic === 'flow' ? `
      <textarea id="t-flow" class="tester-flow" rows="3" placeholder="Click here, press your Wispr Flow shortcut and read the line above. Flow types it here."></textarea>` : ''}
      <div class="tester-actions">
        ${session.mic === 'flow'
          ? '<button class="btn btn-primary" id="t-flow-done" type="button">Done reading</button>'
          : '<button class="btn btn-primary btn-voice" id="t-mic" type="button">🎙 Tap and read it aloud</button>'}
        <button class="btn btn-ghost" id="t-skip" type="button">Skip</button>
      </div>
      <p class="tester-heard" id="t-heard"></p>
      <div id="t-result">${last ? resultHtml(last) : ''}</div>
    </section>`;
  const mic = $('#t-mic');
  if (mic) mic.onclick = () => (listener ? stopListening() : startListening(kase));
  const flowDone = $('#t-flow-done');
  if (flowDone) {
    $('#t-flow').focus();
    flowDone.onclick = () => { const t = $('#t-flow').value.trim(); if (t) { recordReading(kase, t); $('#t-flow').value = ''; } };
  }
  $('#t-skip').onclick = () => { stopListening(true); session.index += 1; save(); render(); };
  const next = $('#t-next');
  if (next) next.onclick = () => { session.index += 1; save(); render(); };
  const again = $('#t-again');
  if (again) again.onclick = () => readAgain(kase);
}

function readAgain(kase) {
  $('#t-result').innerHTML = '';
  if (session.mic === 'flow') $('#t-flow')?.focus(); else startListening(kase);
}

function resultHtml(r) {
  const [level, text] = OUTCOME_TEXT[r.outcome] || ['check', r.outcome];
  const diff = r.rxExact ? '' : `<p class="small">Expected: ${esc(r.want.join('; ') || '—')}<br>ClinVox got: ${esc(r.got.join('; ') || 'nothing')}</p>`;
  return `
    <p class="small"><strong>ClinVox heard:</strong> “${esc(r.transcript)}”</p>
    <p class="dispense-item dispense-${level}">${text}</p>${diff}
    <div class="tester-actions">
      <button class="btn btn-primary" id="t-next" type="button">Next ›</button>
      <button class="btn" id="t-again" type="button">Read it again</button>
    </div>`;
}

function startListening(kase) {
  heard = { final: '', interim: '' };
  const btn = $('#t-mic');
  listener = new Listener({
    lang: LANG_OF_STYLE[kase.style] || 'en-IN',
    continuous: true,
    onStart: () => { btn.textContent = '■ Done reading'; btn.classList.add('is-on'); $('#t-heard').textContent = 'Listening… read the line above.'; },
    onInterim: (t) => { heard.interim = t; $('#t-heard').textContent = `${heard.final} ${t}`.trim() || 'Listening…'; },
    onFinal: (t) => { heard.final = `${heard.final} ${t}`.trim(); heard.interim = ''; $('#t-heard').textContent = heard.final; },
    onError: (code) => {
      const msg = code === 'not-allowed' || code === 'service-not-allowed' ? 'The microphone is blocked. Allow it in the address bar, then tap the button again.'
        : code === 'no-speech' ? 'Nothing heard. Tap the button and read a little closer to the mic.'
          : code === 'network' ? 'The speech service could not be reached. Check the internet connection.' : '';
      if (msg) $('#t-heard').textContent = msg;
    },
    onEnd: () => finishReading(kase),
  });
  if (!listener.start()) { listener = null; $('#t-heard').textContent = 'Could not start the microphone.'; }
}

function stopListening(discard = false) {
  if (!listener) return;
  if (discard) heard = { final: '', interim: '' };
  listener.stop();
}

function finishReading(kase) {
  listener = null;
  const btn = $('#t-mic');
  if (btn) { btn.textContent = '🎙 Tap and read it aloud'; btn.classList.remove('is-on'); }
  const transcript = `${heard.final} ${heard.interim}`.trim();
  if (!transcript || !btn) return;
  recordReading(kase, transcript);
}

// One reading, from Chrome's speech recognition or typed into the box by Wispr Flow.
function recordReading(kase, transcript) {
  const attempt = session.readings.filter((r) => r.caseId === kase.id).length + 1;
  const scored = scoreReading(kase, transcript);
  const reading = { caseId: kase.id, style: kase.style, attempt, transcript, ...scored, at: new Date().toISOString() };
  session.readings.push(reading);
  save();
  $('#t-heard').textContent = '';
  $('#t-result').innerHTML = resultHtml(reading);
  $('#t-next').onclick = () => { session.index += 1; save(); render(); };
  $('#t-again').onclick = () => readAgain(kase);
}

// ---------- the end: Part B (tests in the app) and sending the results ----------
const MARK_CHIP = { pass: ['chip-ok', '✓ Worked'], fail: ['chip-stop', '✗ Didn’t work'], skip: ['chip-skip', '– Didn’t try'] };

function markChip(mark) {
  const [cls, label] = MARK_CHIP[mark?.result] || ['', ''];
  return label ? `<span class="chip ${cls}">${label}</span>` : '';
}

function testCaseHtml(t, open) {
  const mark = session.scenarios[t.id];
  const say = (t.say || []).map((s) => `<p class="tc-say">${s.label ? `<span class="small">${esc(s.label)}:</span> ` : ''}${esc(s.text)}</p>`).join('');
  return `
    <details class="tc" data-tc="${t.id}" ${open ? 'open' : ''}>
      <summary><span class="tc-id">${t.id}</span> ${esc(t.title)}${t.core ? '' : ' <span class="muted small">(if you have time)</span>'} <span data-chip>${markChip(mark)}</span></summary>
      ${say ? `<p class="small"><strong>Say:</strong></p>${say}` : ''}
      <p><strong>Do:</strong> ${esc(t.steps)}</p>
      <p><strong>Should happen:</strong> ${esc(t.expect)}</p>
      <div class="tester-actions" role="group" aria-label="${t.id} result">
        ${Object.entries(SCENARIO_RESULTS).map(([k, label]) => `<button class="btn btn-sm tc-pick" type="button" data-result="${k}" aria-pressed="${mark?.result === k}">${MARK_CHIP[k][1][0]} ${esc(label)}</button>`).join('')}
      </div>
      <label class="tester-field">What happened? (optional)
        <input type="text" data-note maxlength="400" value="${esc(mark?.note || '')}" placeholder="e.g. it heard “Olean” instead of “Oleanz”">
      </label>
    </details>`;
}

function renderDone(main) {
  session.scenarios ||= {};
  const first = session.readings.filter((r) => r.attempt === 1);
  const right = first.filter((r) => r.outcome === 'correct' || r.outcome === 'blocked-as-expected').length;
  const unsafe = first.filter((r) => r.unsafe).length;
  const openId = TEST_CASES.find((t) => !session.scenarios[t.id]?.result)?.id;
  const partA = first.length
    ? `You read ${first.length} prescription${first.length === 1 ? '' : 's'}: <strong>${right} came out right</strong>${unsafe ? `, <strong>${unsafe} would have been unsafe</strong>` : ''}.`
    : 'You skipped the reading part. That’s fine: Part B still helps.';
  main.innerHTML = `
    <section class="tester-card">
      <h1>Part A done. Thank you, ${esc(session.tester)}!</h1>
      <p>${partA}</p>
    </section>
    <section class="tester-card">
      <h2>Part B: try ClinVox as a doctor</h2>
      <p>Open <a href="/" target="_blank" rel="noopener">ClinVox in a new tab</a> and tap <strong>Doctor</strong>. Try each test there, then come back and mark it here. TC1 to TC5 matter most.</p>
      <p class="small" id="tc-count"></p>
      ${TEST_CASES.map((t) => testCaseHtml(t, t.id === openId)).join('')}
    </section>
    <section class="tester-card">
      <h2>Send your results</h2>
      <p>One message carries Part A and Part B. If you test more later, just send again: we keep your latest marks.</p>
      <div class="tester-actions">
        ${navigator.share ? '<button class="btn btn-primary" id="t-share" type="button">📤 Send on WhatsApp</button>' : ''}
        <button class="btn ${navigator.share ? '' : 'btn-primary'}" id="t-copy" type="button">📋 Copy results</button>
        <button class="btn" id="t-download" type="button">⬇ Download</button>
      </div>
      <p class="small" id="t-sent"></p>
      <details class="small" id="t-what"><summary>What gets sent</summary><pre class="tester-pre" id="t-pre"></pre></details>
      <p class="small"><button class="btn btn-ghost btn-sm" id="t-reset" type="button">Start over</button></p>
    </section>`;
  const sent = (msg) => { $('#t-sent').textContent = msg; };
  const text = () => resultsToText(session);
  const refresh = () => {
    const marked = TEST_CASES.filter((t) => session.scenarios[t.id]?.result).length;
    $('#tc-count').textContent = `${marked} of ${TEST_CASES.length} tests marked.`;
    if ($('#t-what').open) $('#t-pre').textContent = text();
  };
  refresh();
  $('#t-what').ontoggle = refresh;
  main.onclick = (e) => {
    const pick = e.target.closest('[data-result]');
    if (!pick) return;
    const card = pick.closest('[data-tc]');
    const id = card.dataset.tc;
    const result = pick.dataset.result;
    session.scenarios[id] = { ...session.scenarios[id], result, at: new Date().toISOString() };
    save();
    card.querySelectorAll('[data-result]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.result === result)));
    card.querySelector('[data-chip]').innerHTML = markChip(session.scenarios[id]);
    refresh();
    if (result === 'fail') { card.querySelector('[data-note]').focus(); return; } // say what went wrong
    card.open = false;
    const next = TEST_CASES.find((t) => !session.scenarios[t.id]?.result);
    const nextCard = next && main.querySelector(`[data-tc="${next.id}"]`);
    if (nextCard) { nextCard.open = true; nextCard.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  };
  main.oninput = (e) => {
    const note = e.target.closest('[data-note]');
    if (!note) return;
    const id = note.closest('[data-tc]').dataset.tc;
    session.scenarios[id] = { ...session.scenarios[id], note: note.value, at: new Date().toISOString() };
    save();
    refresh();
  };
  const share = $('#t-share');
  if (share) share.onclick = async () => {
    try { await navigator.share({ title: 'ClinVox test results', text: text() }); sent('Shared. Thank you!'); } catch { sent('Not shared. You can copy the results instead.'); }
  };
  $('#t-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(text()); sent('Copied. Paste it into the WhatsApp chat with the ClinVox team.'); } catch { sent('Copy failed: open "What gets sent", select it and copy it.'); }
  };
  $('#t-download').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text()], { type: 'text/plain' }));
    a.download = `clinvox-test-${session.tester.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    sent('Downloaded. Send the file to the ClinVox team.');
  };
  $('#t-reset').onclick = () => {
    if (!confirmReset()) return;
    session = null;
    try { localStorage.removeItem(KEY); } catch { /* ignore */ }
    render();
  };
}

// A second tap within 4 seconds confirms "Start over" (no blocking browser dialog).
let resetArmed = 0;
function confirmReset() {
  if (Date.now() - resetArmed < 4000) return true;
  resetArmed = Date.now();
  $('#t-sent').textContent = 'Tap "Start over" again to clear your results from this browser.';
  return false;
}

render();
