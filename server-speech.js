// Server-side speech: the clinic's server turns recorded audio (16 kHz WAV) into text with
//   - the Wispr Flow API (WISPR_FLOW_API_KEY; Flow gives API access to approved organisations only), or
//   - the clinic's own open-source model behind ASR_URL (e.g. EkaCare's Parrotlet-A, AI4Bharat
//     IndicConformer or Whisper on a GPU box in the clinic; see tools/asr-server.md for the contract).
// Off by default: with neither set, /api/transcribe answers 501 and the app uses Chrome or Flow dictation.
// Both get the demo formulary's drug and brand names as vocabulary hints, so "Olvance" is not heard as "all of us".
import http from 'node:http';
import https from 'node:https';
import { FORMULARY } from './public/js/clinical.js';

const FLOW_URL = 'https://platform-api.wisprflow.ai/api/v1/dash/api';
const TIMEOUT_MS = 30000;
export const MAX_AUDIO_BYTES = 12 * 1024 * 1024; // about 6 minutes of 16 kHz mono WAV, Flow's own limit

/** Which server speech engine is configured: 'wispr-flow' | 'open-model' | null. */
export function speechProvider(env = process.env) {
  if (env.WISPR_FLOW_API_KEY) return 'wispr-flow';
  if (env.ASR_URL) return 'open-model';
  return null;
}

/** Drug and brand names to bias recognition towards (generic names capitalised, brands as written). */
export function vocabulary() {
  const words = new Set();
  for (const f of FORMULARY) {
    words.add(f.name);
    for (const a of f.aliases || []) if (a.length > 3 && /^[a-z][a-z0-9 -]+$/.test(a)) words.add(a.charAt(0).toUpperCase() + a.slice(1));
  }
  return [...words].slice(0, 300);
}

const LANG2 = (lang) => (/^te/.test(lang || '') ? 'te' : /^hi/.test(lang || '') ? 'hi' : 'en');

/** The request each engine gets: { url, headers, body } (exported for the tests). */
export function buildRequest(provider, { audio, lang }, env = process.env) {
  const language = LANG2(lang);
  if (provider === 'wispr-flow') {
    return {
      url: env.WISPR_FLOW_API_URL || FLOW_URL,
      headers: { Authorization: `Bearer ${env.WISPR_FLOW_API_KEY}`, 'Content-Type': 'application/json' },
      body: {
        audio,
        language: [language],
        context: { app: { type: 'other' }, dictionary_context: vocabulary() },
        // Older form of the same hints; Flow ignores it when `context` is present.
        properties: { language, app_type: 'other', dictionary: vocabulary() },
      },
    };
  }
  if (provider === 'open-model') {
    return {
      url: env.ASR_URL,
      headers: { 'Content-Type': 'application/json', ...(env.ASR_TOKEN ? { Authorization: `Bearer ${env.ASR_TOKEN}` } : {}) },
      body: { audio, language, vocabulary: vocabulary() },
    };
  }
  throw Object.assign(new Error('Server speech is off.'), { status: 501, code: 'speech_not_configured' });
}

function postJson(url, headers, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const data = Buffer.from(JSON.stringify(body));
    const req = (u.protocol === 'http:' ? http : https).request(u, { method: 'POST', headers: { ...headers, 'Content-Length': data.length }, timeout: TIMEOUT_MS }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(raw); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, json, raw });
      });
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('Speech engine timed out'), { code: 'timeout' })));
    req.on('error', reject);
    req.end(data);
  });
}

/** Audio (base64 16 kHz WAV) to text with the configured engine. Returns { text, provider, ms }. */
export async function transcribe({ audio, lang }, env = process.env) {
  const provider = speechProvider(env);
  if (!provider) throw Object.assign(new Error('Server speech is off: set WISPR_FLOW_API_KEY or ASR_URL.'), { status: 501, code: 'speech_not_configured' });
  if (typeof audio !== 'string' || !audio || audio.length > Math.ceil(MAX_AUDIO_BYTES * 4 / 3)) {
    throw Object.assign(new Error('Send base64 16 kHz WAV audio, up to about 6 minutes.'), { status: 400, code: 'audio_required' });
  }
  const { url, headers, body } = buildRequest(provider, { audio, lang }, env);
  const t0 = Date.now();
  const r = await postJson(url, headers, body).catch((err) => {
    throw Object.assign(new Error(`The speech engine could not be reached (${err.code || err.message}).`), { status: 502, code: 'speech_unreachable' });
  });
  if (r.status !== 200 || typeof r.json?.text !== 'string') {
    throw Object.assign(new Error(`The speech engine answered ${r.status}.`), { status: 502, code: 'speech_failed' });
  }
  return { text: r.json.text.trim(), provider, ms: Date.now() - t0 };
}
