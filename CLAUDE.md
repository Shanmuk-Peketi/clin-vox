# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

ClinVox is a hackathon prototype built for the Scaler × Wispr Flow hackathon "India Runs on Voice", in the Healthcare access theme. A doctor dictates an outpatient consultation in English, Hindi or Telugu, or a mix of them. The app turns the dictation into a structured visit record and a printable A5 prescription, reads it back aloud, and saves it only after an explicit "Confirm". The parent directory (`../`) holds the hackathon brief, pitch deck and demo-video scripts as PDFs.

## Commands

```bash
node server.js                         # run locally on :3000 (Node 18+, no npm install; there are no dependencies)
docker compose up --build              # same, containerised
npm test                               # node --test: runs test/*.test.js (18 tests)
node --test --test-name-pattern="Telugu"   # run a single test by name
```

There is no build step, bundler, linter or framework, and the project uses no npm dependencies. Keep it that way: the pitch is that `docker compose up` works first time, with no API keys. Live microphone input needs Chrome or Edge. Other browsers fall back to the textarea.

AI extraction is optional and is turned on by setting `LLM_API_KEY`, `LLM_BASE_URL` and `LLM_MODEL` (see `.env.example`). It works with any OpenAI-compatible `/chat/completions` endpoint.

## Architecture

- **The modules are shared between browser and Node.** The files in `public/js/` are plain ES modules. `server.js` imports `sanitizeRecord` and `FREQUENCIES` from `public/js/clinical.js`, and the tests import `parser.js`, `clinical.js`, `fhir.js` and `report.js` directly. So those four must not touch `window` or the DOM. Only `app.js`, `speech.js` and `store.js` are browser-only.
- **The record shape is the core contract.** `emptyRecord()` and `sanitizeRecord()` in `clinical.js` define it: patient, complaints (each with `durationDays`), findings, diagnosis, medications, advice, `followUpDays` and `missingOrUnclear` (form-style field paths such as `medications.0.durationDays` that the AI model was unsure about; the rule parser leaves it empty). Each medication has `drug`, `strength`, `unit`, `unitAssumed`, `frequency`, `asNeeded`, `durationDays`, `ongoing` and `instructions`. The on-device parser, the AI path and the voice-command editor all produce or mutate this shape. If you change it, update `sanitizeRecord`, the `SYSTEM_PROMPT` and `COMMAND_PROMPT` schemas in `server.js`, `applyRecordPatch`'s path whitelist, `fhir.js`, `report.js` and the tests together.
- **Extraction pipeline (`app.js` `extract()`):** the parser in `parser.js` always runs locally. If `/api/config` reports `llmEnabled`, the app also POSTs the transcript to `/api/extract`. The AI result goes through `sanitizeRecord`, then `applyUnitAssumptions`. On any AI failure the app silently falls back to the local result and shows a toast. The server returns 501 `key_not_set` when no key is configured. It never logs transcripts and sends only text, never audio.
- **Parser (`parser.js`):** a rule-based parser. `normalizeText` first maps Hindi/Telugu words, number words and shorthand (OD/BD/TDS/`1-0-1`, SOS) to canonical English. Medications are found by matching against `FORMULARY` in `clinical.js`, a demo formulary of about 30 drugs, with brand→generic aliases such as Dolo→Paracetamol. Adding a drug means adding a formulary entry. `parseCommand(text, record)` handles review-screen voice commands: confirm, set duration, change strength, add, remove, follow-up, read back and discard. Only when it returns `unknown` and AI is enabled does `app.js` POST to `/api/command`; the model returns a JSON patch, which `applyRecordPatch` (`clinical.js`) filters through a path whitelist on both server and client. AI commands can only edit fields, never confirm or discard.
- **Safety gate (`clinical.js` `validateRecord`):** returns `{ok, missing, warnings}`. The record is blocked (`ok=false`) unless every medication has a strength, unit, frequency, and either a duration or SOS/ongoing. Warnings cover assumed units, unusual strengths and sound-alike drugs (`SOUND_ALIKE`). The Confirm button and the "Confirm" voice command both depend on `ok`, and `buildReadBack` turns the missing fields into spoken questions.
- **UI (`app.js`):** a single-page app with no framework. `show(view)` toggles the four `<section>`s in `index.html`: home → capture → review → rx. Each view has its own `renderX()` function that rebuilds its innerHTML from the module-level `state`. Records persist only in `localStorage` (`store.js`); there is no server database and no login. The home screen's OPD summary and CSV export come from `report.js`. The header badges read "Processing: Cloud (demo)" (browser speech recognition) and "Extraction: Local · AI key not set" or "Extraction: AI · <model>"; the pitch deck quotes this wording.
- **Server (`server.js`):** built on raw `node:http`. It exposes `/healthz` (used by the Docker HEALTHCHECK), `/api/config`, `/api/extract` and `/api/command` (both AI routes return 501 `key_not_set` without a key), and serves static files from `public/` with path-traversal protection. It also sets a strict CSP (`script-src 'self'`, `connect-src 'self'`), so you cannot add inline scripts or call external services from the browser. Route any new external call through the server.

## Tests

`test/features.test.js` covers `missingOrUnclear`, voice-edit patches, the OPD summary and CSV. `test/parser.test.js` holds the acceptance tests: the three language samples (Rajesh in English, Sunita in Hindi+English, Lakshmi in Telugu+English), the missing-duration block, self-correction, voice commands and FHIR export. The same samples also appear as sample chips in the UI and in the demo script. If parser behavior changes, keep those samples passing.
