# Running your own speech model for ClinVox (`ASR_URL`)

ClinVox can send recorded audio to a speech model that runs on the clinic's own machine, instead of the
browser's speech service. Set `ASR_URL` (and optionally `ASR_TOKEN`) for the ClinVox server; a
**🎙 Record with the clinic's own model** button then appears on the dictation screen. With
`WISPR_FLOW_API_KEY` set instead, the same button uses the Wispr Flow API.

## The contract

`POST $ASR_URL` with `Content-Type: application/json` (and `Authorization: Bearer $ASR_TOKEN` if set):

```json
{ "audio": "<base64 16 kHz mono 16-bit WAV>", "language": "te", "vocabulary": ["Olmesartan", "Olvance", "Linamac", "..."] }
```

`language` is `en`, `hi` or `te`. `vocabulary` is the formulary's drug and brand names, to pass to the model as a
prompt or hotword list. Answer `200` with `{ "text": "..." }`. Anything else is shown to the doctor as a failure.

## Models worth trying

| Model | Languages | Size | Notes |
|---|---|---|---|
| EkaCare Parrotlet-A 2.5 Pro | Indian English, Hindi, Telugu, Marathi, Kannada, code-mixed | ~5B | Built for medical speech; needs a GPU; check its licence terms; cuts clips over 30 s |
| AI4Bharat IndicConformer | 22 Indian languages | ~600M | Open source; runs on a CPU, faster on a GPU |
| Whisper (faster-whisper) | Many, incl. Hindi and Telugu | 39M–1.5B | Easy to run; weak on code-mixed Telugu at small sizes |

## A minimal server (reference, not tested in this repo)

```python
# pip install fastapi uvicorn faster-whisper
import base64, io
from fastapi import FastAPI, Header, HTTPException
from faster_whisper import WhisperModel

model = WhisperModel("small", device="cpu", compute_type="int8")  # swap in another model here
app = FastAPI()

@app.post("/transcribe")
def transcribe(req: dict, authorization: str | None = Header(default=None)):
    audio = base64.b64decode(req["audio"])
    prompt = ", ".join(req.get("vocabulary", [])[:100])  # biases the model towards the drug names
    segments, _ = model.transcribe(io.BytesIO(audio), language=req.get("language", "en"), initial_prompt=prompt)
    return {"text": " ".join(s.text.strip() for s in segments)}

# Run: uvicorn asr_server:app --host 0.0.0.0 --port 9000   then   ASR_URL=http://<this machine>:9000/transcribe
```

Whatever the model hears still goes through ClinVox's safety gate: a look-alike brand, a missing duration or an
allergy is stopped the same way, whichever engine wrote the text.
