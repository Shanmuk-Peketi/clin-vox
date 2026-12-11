// Server speech (server-speech.js): the Wispr Flow API and the clinic's own open-source model behind ASR_URL,
// tried against a local stand-in server; and the 16 kHz WAV recorder's pure parts (public/js/recorder.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { speechProvider, vocabulary, buildRequest, transcribe } from '../server-speech.js';
import { encodeWav, resample, toBase64 } from '../public/js/recorder.js';

function standIn(handler) {
  return new Promise((resolve) => {
    const seen = [];
    const srv = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        seen.push({ url: req.url, headers: req.headers, body });
        const [status, json] = handler(body);
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(json));
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, seen, url: `http://127.0.0.1:${srv.address().port}` }));
  });
}

test('server speech is off unless a Flow API key or an ASR_URL is set', async () => {
  assert.equal(speechProvider({}), null);
  assert.equal(speechProvider({ ASR_URL: 'http://x' }), 'open-model');
  assert.equal(speechProvider({ WISPR_FLOW_API_KEY: 'k', ASR_URL: 'http://x' }), 'wispr-flow');
  await assert.rejects(transcribe({ audio: 'UklGRg==', lang: 'te-IN' }, {}), (e) => e.status === 501 && e.code === 'speech_not_configured');
});

test('the Wispr Flow request follows its REST API, with the drug names as vocabulary', () => {
  const words = vocabulary();
  for (const w of ['Olmesartan', 'Olvance', 'Olanzapine', 'Oleanz', 'Linamac', 'Metformin']) assert.ok(words.includes(w), w);
  const r = buildRequest('wispr-flow', { audio: 'UklGRg==', lang: 'te-IN' }, { WISPR_FLOW_API_KEY: 'secret' });
  assert.equal(r.url, 'https://platform-api.wisprflow.ai/api/v1/dash/api');
  assert.equal(r.headers.Authorization, 'Bearer secret');
  assert.deepEqual(r.body.language, ['te']);
  assert.equal(r.body.audio, 'UklGRg==');
  assert.ok(r.body.context.dictionary_context.includes('Olvance'));
});

test('transcribe posts to the engine and returns its text; engine failures are reported, not hidden', async () => {
  const flow = await standIn(() => [200, { id: 'x', text: ' Patient Anil, 40, Paracetamol 650 mg thrice daily for 3 days. ', detected_language: 'en' }]);
  try {
    const out = await transcribe({ audio: 'UklGRg==', lang: 'hi-IN' }, { WISPR_FLOW_API_KEY: 'k1', WISPR_FLOW_API_URL: `${flow.url}/api/v1/dash/api` });
    assert.equal(out.text, 'Patient Anil, 40, Paracetamol 650 mg thrice daily for 3 days.');
    assert.equal(out.provider, 'wispr-flow');
    assert.equal(flow.seen[0].headers.authorization, 'Bearer k1');
    assert.deepEqual(flow.seen[0].body.language, ['hi']);
  } finally { flow.srv.close(); }
  const own = await standIn((body) => [200, { text: `heard ${body.language}` }]);
  try {
    const out = await transcribe({ audio: 'UklGRg==', lang: 'te-IN' }, { ASR_URL: `${own.url}/transcribe`, ASR_TOKEN: 't' });
    assert.deepEqual([out.text, out.provider], ['heard te', 'open-model']);
    assert.equal(own.seen[0].headers.authorization, 'Bearer t');
    assert.ok(own.seen[0].body.vocabulary.includes('Linamac'));
  } finally { own.srv.close(); }
  const broken = await standIn(() => [500, { error: 'boom' }]);
  try {
    await assert.rejects(transcribe({ audio: 'UklGRg==', lang: 'en-IN' }, { ASR_URL: broken.url }), (e) => e.status === 502 && e.code === 'speech_failed');
  } finally { broken.srv.close(); }
  await assert.rejects(transcribe({ audio: '', lang: 'en-IN' }, { ASR_URL: 'http://127.0.0.1:9' }), (e) => e.status === 400);
});

test('the recorder writes 16 kHz mono 16-bit WAV', () => {
  const tone = new Float32Array(48000).map((_, i) => Math.sin(i / 10));
  const down = resample(tone, 48000, 16000);
  assert.equal(down.length, 16000);
  const wav = encodeWav(down, 16000);
  const v = new DataView(wav.buffer);
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wav.subarray(8, 12)), 'WAVE');
  assert.equal(v.getUint16(22, true), 1, 'mono');
  assert.equal(v.getUint32(24, true), 16000, '16 kHz');
  assert.equal(v.getUint16(34, true), 16, '16-bit');
  assert.equal(v.getUint32(40, true), 32000, 'one second of data');
  assert.equal(Buffer.from(toBase64(wav), 'base64').length, wav.length);
});
