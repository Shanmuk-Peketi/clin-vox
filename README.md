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
- To run the tests: `npm test` (54 tests, using Node's built-in test runner).

## Try it in 60 seconds

1. Click **New consultation**.
2. Tap the mic (or hold **Space**) and speak, for example:
   > *"Patient Rajesh, 42, fever and dry cough for three days; prescribe Azithromycin 500 mg once daily for five days, Paracetamol 650 mg SOS, review in four days."*

   If you have no mic, click a **sample** chip: English, Hindi + English, Telugu + English, Missing duration, or Self-correction.
3. Stop the mic, or click **Structure it**. The app fills in the record and reads it back aloud.
4. Say **"Confirm"** (or tap **Confirm & save**). You get a printable prescription, a copy-as-text version, and a **FHIR R4** export.

On the review screen, try the **"Missing duration"** sample. The **Confirm** button stays disabled and the app asks *"Duration for Amoxicillin?"*. Saying *"Amoxicillin for five days"* fixes it, and saying *"Confirm"* saves it, all by voice.

## Clinic workflow: nurse → queue → doctor → print

Each device chooses a role once (**Nurse** or **Doctor**, switch any time from the top bar).

| Who | What they do |
|---|---|
| **Nurse** | Taps **New patient intake** and says the name, age, sex, mobile number, complaints and vitals (BP, temperature, pulse, sugar, SpO2, weight) in English, Hindi, Telugu or a mix. Checks the result and the patient's **history** (earlier prescriptions shown like small prescriptions; if there are none, earlier visits and vitals), adds a note if needed, then says **"Send"**. The patient joins today's queue with a **token number** and an estimated wait. |
| **Doctor** | Sees the **waiting queue** on their own device within a few seconds, with each patient's waiting time. **Call next patient** opens the consultation with the nurse's intake already filled in, the patient's history, and one-tap suggestions from the last prescription (or say **"same as last time"**). Dictates the prescription, adds notes (**"note: recheck BP next visit"**), then says **"save"**. The prescription goes back to the nurse; the doctor moves on to the next patient. |
| **Nurse (after the doctor)** | The prescription appears under **"From the doctor: ready to print"** with a notification. The nurse taps **Print**, gives it to the patient and taps **Handed over**. If the doctor edits it later, it comes back to the print list. |

The queue and saved prescriptions live on the clinic's own ClinVox server (a Docker volume), never in a cloud, so a nurse's tablet and the doctor's computer share them. Opened without the server, one device still works on its own.

**Printing** is done at the nurse desk: **Print** opens the computer's print dialog with an A5 prescription. To print straight to the default printer with no dialog, start Chrome with `--kiosk-printing`.

**Other devices on the clinic network.** Set `CLINIC_PIN` so patient records need a PIN. Browsers only allow the microphone on another device over **HTTPS**: put `cert.pem` and `key.pem` in `./certs` (for example made with `mkcert`) and enable `TLS_CERT` / `TLS_KEY` in `docker-compose.yml`. On the server computer itself, `http://localhost:3000` works without this.

## What it does

| Step | What happens |
|---|---|
| **Speak** | Live dictation with the browser's Web Speech API (`en-IN`, `hi-IN`, `te-IN`), push-to-talk with Space, or dictate into the text box with **Wispr Flow** or any other dictation tool. |
| **Structure** | An **on-device parser** extracts the patient, complaints with their durations, findings (BP, sugar…), diagnosis, medicines (strength, unit, frequency, duration, SOS, instructions), advice and follow-up. It understands mixed speech ("do din se pet dard", "sugar levels ekkuva ga unnayi", "continue cheyyandi"), Indian prescription shorthand (OD/BD/TDS/QID/HS/SOS/AC/PC, `1-0-1`), common brand names (Dolo → Paracetamol, Pan → Pantoprazole) and self-corrections ("500, no, make it 650"). |
| **Check** | Safety rules block saving an empty prescription (no medicines and no advice) and block saving until every medicine has a strength, unit, frequency and duration (or SOS/continue). Warnings flag units that weren't spoken, **unusual strengths** (e.g. "fifteen" heard as "fifty") and **sound-alike drugs** (Metformin ↔ Metronidazole). |
| **Read back** | Speech synthesis reads a short summary and asks for anything missing ("Duration for Amoxicillin?"). Then it listens for a command. |
| **Voice commands** | In English, Hindi or Telugu: "Save" / "Confirm", "Send" (nurse), "Same as last time", "BP 120 by 80", "temperature 101", "diagnosis viral fever", "advice …", "stop Amoxicillin", "give/start/add <any medicine>" (spelling mistakes from speech are matched to the drug list), "Amoxicillin for 5 days", "Change Paracetamol to 500 mg", "Add Cetirizine 10 mg at night for 5 days", "Remove Cetirizine", "Note: …", "Review in 1 week", "Read back", "Discard" (asks twice). "Don't confirm" never saves. With an AI key set, commands the on-device parser doesn't understand are sent (as text) to the AI model, which returns a checked JSON patch of the record. The AI can only edit fields: it can never confirm, save or discard. |
| **Unsure fields** | With an AI key set, the model also lists fields it was unsure about (`missingOrUnclear`). They are highlighted in amber on the review screen until the doctor checks or edits them. |
| **Output** | An A5 printable prescription, copy as text (for WhatsApp or a hospital system), and a **FHIR R4 Bundle** (Patient, Encounter, Condition, Observation, MedicationRequest, Appointment) ready for ABDM/ABHA integration. |
| **OPD data** | The doctor's desk shows today's **OPD summary** (visits confirmed, confirmed by voice, medicines prescribed, follow-ups, top complaints and medicines) and exports all confirmed visits as **CSV** for the clinic or health department. The CSV is created in the browser. |

## Optional: AI extraction

The app is complete without AI. To compare against an AI model, create `.env` next to `docker-compose.yml`:

```bash
cp .env.example .env   # then set LLM_API_KEY (and LLM_BASE_URL / LLM_MODEL if needed)
docker compose up --build
```

Any **OpenAI-compatible** chat API works: OpenAI, Google Gemini's OpenAI endpoint, OpenRouter, Groq, or a model on your own machine such as Ollama. Only **text** is sent (the transcript, or a voice command plus the current record), never audio. If the AI call fails or times out, the app switches back to the on-device parser automatically.

## Privacy and safety by design

- **Speech on the device where the browser supports it.** ClinVox uses Chrome's on-device speech recognition when the language pack is available (a download button appears when it can be installed). Otherwise it can use the browser's cloud speech service; the header says which one is in use (*"Processing: Local"* or *"Processing: Cloud (demo)"*), and **Settings → cloud speech off** guarantees audio never leaves the computer. ClinVox never stores audio.
- **Records stay in the clinic**, in one JSON file on the ClinVox server (`/app/data`, a Docker volume). Optional `CLINIC_PIN` protects them on the network. Unsent drafts are kept in the browser, so a reload never loses a consultation.
- The AI proxy only accepts JSON from the app itself (other websites are refused) and is rate limited, so nobody else can spend the clinic's API key.
- **Nothing is saved without an explicit Confirm**, and Confirm is disabled while required fields are missing.
- The server never logs transcripts.
- All speech and extraction calls sit behind small modules (`speech.js`, `/api/extract`, `/api/command`), so an on-device or on-premise model can replace cloud services later.

## How it's built

```
server.js              zero-dependency Node server: static files, clinic store (queue + prescriptions), optional /api/extract and /api/command (AI proxy), optional HTTPS
public/index.html      app shell
public/css/styles.css  responsive UI with large touch targets and an A5 print layout
public/js/app.js       views: home → dictate → review (voice commands) → prescription
public/js/parser.js    on-device extraction for English / Hindi / Telugu mixed speech, plus the voice-command parser
public/js/clinical.js  demo formulary, safety checks, read-back and prescription text
public/js/speech.js    Web Speech API wrappers (recognition + synthesis)
public/js/fhir.js      FHIR R4 export
public/js/translit.js  Hindi (Devanagari) and Telugu script → romanized text, number words, drug names spoken in script
public/js/clinicApi.js clinic store client (queue, prescriptions), with a single-device fallback
public/js/store.js     browser storage for settings and the unsent draft
public/js/report.js    OPD summary and CSV export (no DOM, tested in Node)
test/parser.test.js    parser, commands, history and FHIR tests in English, Hindi and Telugu
test/server.test.js    server tests: AI proxy safety, clinic store, PIN, restart persistence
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
