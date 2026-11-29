# ClinVox

**Voice-first prescriptions for India's busy outpatient clinics.**
The doctor speaks the consultation in English, Hindi or Telugu (or a mix). ClinVox turns it into a structured visit note and a printable prescription, reads it back, and saves it only when the doctor says **"Confirm"**.

Built for the Scaler × Wispr Flow hackathon *India Runs on Voice*, in the Healthcare access theme.

| Dictate | Review: blocked until complete | Review: Telugu + English | Prescription |
|---|---|---|---|
| ![Dictate](docs/1-dictate.png) | ![Missing duration](docs/2-review-missing.png) | ![Telugu sample](docs/3-review-telugu.png) | ![Prescription](docs/4-prescription.png) |

---

## Run it (one command, no keys)

```bash
docker compose up --build
```

Then open **http://localhost:3000** in **Chrome or Edge**. Those browsers support the live microphone. In any other browser, type or dictate into the text box.

- **No API key is needed.** Extraction runs on the device, and the header shows *"Extraction: Local · AI key not set"*.
- If you don't have Docker, run `node server.js` instead (Node 18+, no `npm install` needed).
- To run the tests: `npm test` (18 tests, using Node's built-in test runner).

## Try it in 60 seconds

1. Click **New consultation**.
2. Tap the mic (or hold **Space**) and speak, for example:
   > *"Patient Rajesh, 42, fever and dry cough for three days; prescribe Azithromycin 500 mg once daily for five days, Paracetamol 650 mg SOS, review in four days."*

   If you have no mic, click a **sample** chip: English, Hindi + English, Telugu + English, Missing duration, or Self-correction.
3. Stop the mic, or click **Structure it**. The app fills in the record and reads it back aloud.
4. Say **"Confirm"** (or tap **Confirm & save**). You get a printable prescription, a copy-as-text version, and a **FHIR R4** export.

On the review screen, try the **"Missing duration"** sample. The **Confirm** button stays disabled and the app asks *"Duration for Amoxicillin?"*. Saying *"Amoxicillin for five days"* fixes it, and saying *"Confirm"* saves it, all by voice.

## What it does

| Step | What happens |
|---|---|
| **Speak** | Live dictation with the browser's Web Speech API (`en-IN`, `hi-IN`, `te-IN`), push-to-talk with Space, or dictate into the text box with **Wispr Flow** or any other dictation tool. |
| **Structure** | An **on-device parser** extracts the patient, complaints with their durations, findings (BP, sugar…), diagnosis, medicines (strength, unit, frequency, duration, SOS, instructions), advice and follow-up. It understands mixed speech ("do din se pet dard", "sugar levels ekkuva ga unnayi", "continue cheyyandi"), Indian prescription shorthand (OD/BD/TDS/QID/HS/SOS/AC/PC, `1-0-1`), common brand names (Dolo → Paracetamol, Pan → Pantoprazole) and self-corrections ("500, no, make it 650"). |
| **Check** | Safety rules block saving until every medicine has a strength, unit, frequency and duration (or SOS/continue). Warnings flag units that weren't spoken, **unusual strengths** (e.g. "fifteen" heard as "fifty") and **sound-alike drugs** (Metformin ↔ Metronidazole). |
| **Read back** | Speech synthesis reads a short summary and asks for anything missing ("Duration for Amoxicillin?"). Then it listens for a command. |
| **Voice commands** | "Confirm", "Amoxicillin for 5 days", "Change Paracetamol to 500 mg", "Add Cetirizine 10 mg at night for 5 days", "Remove Cetirizine", "Review in 1 week", "Read back", "Discard". With an AI key set, commands the on-device parser doesn't understand are sent (as text) to the AI model, which returns a checked JSON patch of the record. The AI can only edit fields: it can never confirm, save or discard. |
| **Unsure fields** | With an AI key set, the model also lists fields it was unsure about (`missingOrUnclear`). They are highlighted in amber on the review screen until the doctor checks or edits them. |
| **Output** | An A5 printable prescription, copy as text (for WhatsApp or a hospital system), and a **FHIR R4 Bundle** (Patient, Encounter, Condition, Observation, MedicationRequest, Appointment) ready for ABDM/ABHA integration. |
| **OPD data** | The home screen shows today's **OPD summary** (visits confirmed, confirmed by voice, medicines prescribed, follow-ups, top complaints and medicines) and exports all confirmed visits as **CSV** for the clinic or health department. The CSV is created on the device. |

## Optional: AI extraction

The app is complete without AI. To compare against an AI model, create `.env` next to `docker-compose.yml`:

```bash
cp .env.example .env   # then set LLM_API_KEY (and LLM_BASE_URL / LLM_MODEL if needed)
docker compose up --build
```

Any **OpenAI-compatible** chat API works: OpenAI, Google Gemini's OpenAI endpoint, OpenRouter, Groq, or a model on your own machine such as Ollama. Only **text** is sent (the transcript, or a voice command plus the current record), never audio. If the AI call fails or times out, the app switches back to the on-device parser automatically.

## Privacy and safety by design

- **Audio is never stored or uploaded by ClinVox.** Live dictation uses the browser's speech service, which may process audio in the cloud. The header labels this honestly as *"Processing: Cloud (demo)"*.
- **Records stay on the device** (browser storage). There is no login and no server database.
- **Nothing is saved without an explicit Confirm**, and Confirm is disabled while required fields are missing.
- The server never logs transcripts.
- All speech and extraction calls sit behind small modules (`speech.js`, `/api/extract`, `/api/command`), so an on-device or on-premise model can replace cloud services later.

## How it's built

```
server.js              zero-dependency Node server: static files, /api/config, optional /api/extract and /api/command (AI proxy)
public/index.html      app shell
public/css/styles.css  responsive UI with large touch targets and an A5 print layout
public/js/app.js       views: home → dictate → review (voice commands) → prescription
public/js/parser.js    on-device extraction for English / Hindi / Telugu mixed speech, plus the voice-command parser
public/js/clinical.js  demo formulary, safety checks, read-back and prescription text
public/js/speech.js    Web Speech API wrappers (recognition + synthesis)
public/js/fhir.js      FHIR R4 export
public/js/store.js     on-device storage
public/js/report.js    OPD summary and CSV export (no DOM, tested in Node)
test/parser.test.js    acceptance tests (3 language samples, edge cases, commands, FHIR)
test/features.test.js  unsure fields, voice-edit patches, OPD summary and CSV
```

There's no framework, build step or npm dependency, so `docker compose up` works first time.

## Limitations (prototype)

- The on-device parser uses rules and a ~30-drug demo formulary. It covers common OPD phrasing, not every way a doctor might speak. The optional AI mode handles more variety.
- Live speech recognition quality depends on the browser engine, especially for mixed Telugu and Hindi with English. Dictating into the text box with Wispr Flow is the fallback.
- This is a documentation aid, not a clinical decision system. The doctor reviews and confirms every record.

## Roadmap

On-device speech models for Indian languages, a fuller drug database with dose ranges, ABDM sandbox integration (HPR/HFR registration, ABHA linking), Android tablet mode for OPD counters, and pilots in clinics in Andhra Pradesh and Telangana.

## License

MIT
