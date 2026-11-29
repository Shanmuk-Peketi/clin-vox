// ClinVox server: serves the web app and, only if an AI key is configured, proxies AI extraction.
// Zero dependencies. Starts and works without any API key: the browser app falls back to its
// on-device parser and shows "AI key not set".
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeRecord, applyRecordPatch, FREQUENCIES } from './public/js/clinical.js';

const ROOT = resolve(fileURLToPath(new URL('./public', import.meta.url)));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const LLM_API_KEY = (process.env.LLM_API_KEY || process.env.OPENAI_API_KEY || '').trim();
const LLM_BASE_URL = (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
const LLM_MODEL = (process.env.LLM_MODEL || 'gpt-4o-mini').trim();
const VERSION = '0.1.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'microphone=(self)',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
};

const SYSTEM_PROMPT = `You turn an Indian outpatient doctor's spoken consultation summary into a structured record.
The speech may mix English with Hindi or Telugu (for example "do din se pet dard", "sugar levels ekkuva ga unnayi", "continue cheyyandi").
Return ONLY a JSON object with exactly these keys:
{
  "patient": {"name": string, "age": number|null, "sex": "Male"|"Female"|""},
  "complaints": [{"symptom": string, "durationDays": number|null}],
  "findings": [string],
  "diagnosis": string,
  "medications": [{"drug": string, "strength": number|null, "unit": "mg"|"mcg"|"g"|"ml"|"IU"|"sachet"|"", "frequency": one of ${JSON.stringify([...FREQUENCIES, ''])}, "asNeeded": boolean, "durationDays": number|null, "ongoing": boolean, "instructions": string}],
  "advice": [string],
  "followUpDays": number|null,
  "missingOrUnclear": [string]
}
Rules:
- Write symptoms and findings as short English clinical terms (e.g. "pet dard" -> "Abdominal pain", "ulti" -> "Vomiting").
- Use generic drug names, capitalised (e.g. "Dolo" -> "Paracetamol", "Pan" -> "Pantoprazole").
- Shorthand: OD once daily, BD twice daily, TDS three times daily, QID four times daily, HS at bedtime, SOS as needed, AC before food, PC after food, 1-0-1 = twice daily.
- Self-corrections: "500, no, make it 650" means 650.
- "continue" means an ongoing medicine: ongoing=true and durationDays=null.
- Convert weeks to days (x7) and months to days (x30).
- NEVER invent values. If the doctor did not say a strength, unit, frequency or duration, use null or "".
- "missingOrUnclear" lists the fields that were not said or that you are unsure about, as paths such as
  "patient.name", "patient.age", "diagnosis", "followUpDays", "complaints.0.durationDays",
  "medications.0.strength", "medications.0.unit", "medications.0.frequency", "medications.0.durationDays" (0-based index).`;

const COMMAND_PROMPT = `You edit a structured outpatient record using a doctor's spoken voice command.
The command may mix English with Hindi or Telugu. You receive the current record as JSON and the command.
Return ONLY a JSON object: {"ops": [...], "reply": string}
- "ops" is a JSON Patch (RFC 6902 subset). Each op is {"op": "add"|"replace"|"remove", "path": string, "value": any}.
- Allowed paths: /patient/name, /patient/age, /patient/sex, /diagnosis, /followUpDays, /findings/-, /advice/-,
  /complaints/-, /complaints/<i>, /complaints/<i>/symptom, /complaints/<i>/durationDays,
  /medications/-, /medications/<i>, and /medications/<i>/<field> where field is one of
  drug, strength, unit, frequency, asNeeded, durationDays, ongoing, instructions. <i> is the 0-based index in the record you were given.
- A new medication (add to /medications/-) is an object with the same fields as the existing medications.
- frequency must be one of ${JSON.stringify(FREQUENCIES)}. Units: mg, mcg, g, ml, IU, sachet. Durations are in days (weeks x7, months x30).
- "reply" is a very short confirmation to read aloud, e.g. "Paracetamol set to 500 mg".
- Never confirm, save or discard the record: only edit fields. NEVER invent values the doctor did not say.
- If the command is not an edit you understand, return {"ops": [], "reply": ""}.`;

function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolvePromise, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('Request too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolvePromise(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function extractJson(content) {
  const text = String(content || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('AI reply was not JSON');
  return JSON.parse(text.slice(start, end + 1));
}

// One call to any OpenAI-compatible chat API (OpenAI, Gemini's OpenAI endpoint, Groq, OpenRouter, a local server...).
// Tries JSON mode first, then retries once without it. Returns the parsed JSON object.
async function chatJson(system, user) {
  let lastError;
  for (const jsonMode of [true, false]) {
    try {
      const res = await fetch(`${LLM_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${LLM_API_KEY}` },
        body: JSON.stringify({
          model: LLM_MODEL,
          temperature: 0,
          ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (!res.ok) throw new Error(`AI provider returned HTTP ${res.status}`);
      const data = await res.json();
      return extractJson(data?.choices?.[0]?.message?.content);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

async function extractWithAI(transcript, today) {
  return sanitizeRecord(await chatJson(SYSTEM_PROMPT, `Today's date: ${today}\nTranscript:\n"""${transcript}"""`));
}

// Voice edit: the model returns a JSON patch; only whitelisted, valid ops are passed back to the browser.
async function commandWithAI(command, record) {
  const reply = await chatJson(COMMAND_PROMPT, `Current record:\n${JSON.stringify(record)}\nVoice command:\n"""${command}"""`);
  const { applied } = applyRecordPatch(record, reply?.ops);
  return { ops: applied, reply: typeof reply?.reply === 'string' ? reply.reply.trim().slice(0, 200) : '' };
}

async function serveStatic(pathname, res) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = resolve(ROOT, `.${rel}`);
  if (file !== ROOT && !file.startsWith(ROOT + sep)) return send(res, 403, 'Forbidden', 'text/plain; charset=utf-8');
  try {
    const body = await readFile(file);
    send(res, 200, body, MIME[extname(file).toLowerCase()] || 'application/octet-stream', { 'Cache-Control': 'no-cache' });
  } catch {
    send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/healthz') return send(res, 200, 'ok', 'text/plain; charset=utf-8');

    if (req.method === 'GET' && url.pathname === '/api/config') {
      return send(res, 200, {
        version: VERSION,
        llmEnabled: Boolean(LLM_API_KEY),
        model: LLM_API_KEY ? LLM_MODEL : null,
        provider: LLM_API_KEY ? new URL(LLM_BASE_URL).host : null,
        message: LLM_API_KEY ? `AI extraction on (${LLM_MODEL})` : 'AI key not set: using the on-device parser',
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/extract') {
      if (!LLM_API_KEY) return send(res, 501, { error: 'key_not_set', message: 'AI key not set. The app uses its on-device parser instead.' });
      let payload;
      try { payload = JSON.parse((await readBody(req)) || '{}'); } catch { return send(res, 400, { error: 'bad_json' }); }
      const transcript = typeof payload.transcript === 'string' ? payload.transcript.trim() : '';
      if (!transcript || transcript.length > 5000) return send(res, 400, { error: 'transcript_required', message: 'Send a transcript of 1 to 5000 characters.' });
      const today = /^\d{4}-\d{2}-\d{2}$/.test(payload.today || '') ? payload.today : new Date().toISOString().slice(0, 10);
      try {
        const record = await extractWithAI(transcript, today);
        return send(res, 200, { source: 'ai', model: LLM_MODEL, record });
      } catch (err) {
        console.error(`[extract] AI unavailable: ${err.message}`); // never log the transcript
        return send(res, 502, { error: 'ai_unavailable', message: err.message });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/command') {
      if (!LLM_API_KEY) return send(res, 501, { error: 'key_not_set', message: 'AI key not set. Voice commands use the on-device parser.' });
      let payload;
      try { payload = JSON.parse((await readBody(req)) || '{}'); } catch { return send(res, 400, { error: 'bad_json' }); }
      const command = typeof payload.command === 'string' ? payload.command.trim() : '';
      if (!command || command.length > 500) return send(res, 400, { error: 'command_required', message: 'Send a command of 1 to 500 characters.' });
      try {
        const result = await commandWithAI(command, sanitizeRecord(payload.record));
        return send(res, 200, { source: 'ai', model: LLM_MODEL, ...result });
      } catch (err) {
        console.error(`[command] AI unavailable: ${err.message}`); // never log the command or record
        return send(res, 502, { error: 'ai_unavailable', message: err.message });
      }
    }

    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(url.pathname, res);
    return send(res, 405, { error: 'method_not_allowed' });
  } catch (err) {
    return send(res, err.status || 500, { error: 'server_error', message: err.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`ClinVox ${VERSION} running at http://localhost:${PORT}`);
  console.log(LLM_API_KEY ? `AI extraction: on (${LLM_MODEL} via ${new URL(LLM_BASE_URL).host})` : 'AI extraction: key not set, using the on-device parser (this is fine).');
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
