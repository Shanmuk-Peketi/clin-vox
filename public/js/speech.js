// VaaniScribe: thin wrappers over the browser's Web Speech API.
// Speech recognition: Chrome and Edge (the browser's speech service may process audio in the cloud).
// Speech synthesis (read-back): runs locally in every modern browser.

export function recognitionSupported() {
  return typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function synthesisSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export class Listener {
  constructor({ lang = 'en-IN', continuous = true, onStart, onInterim, onFinal, onEnd, onError } = {}) {
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    this.rec = Ctor ? new Ctor() : null;
    this.active = false;
    if (!this.rec) return;
    this.rec.lang = lang;
    this.rec.continuous = continuous;
    this.rec.interimResults = true;
    this.rec.maxAlternatives = 1;
    this.rec.onstart = () => { this.active = true; onStart?.(); };
    this.rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) onFinal?.(r[0].transcript);
        else interim += r[0].transcript;
      }
      onInterim?.(interim);
    };
    this.rec.onerror = (e) => onError?.(e.error || 'unknown');
    this.rec.onend = () => { this.active = false; onEnd?.(); };
  }

  start() {
    if (!this.rec) return false;
    try { this.rec.start(); return true; } catch { return false; }
  }

  stop() {
    try { this.rec?.stop(); } catch { /* already stopped */ }
  }

  abort() {
    try { this.rec?.abort(); } catch { /* already stopped */ }
  }
}

export function speechErrorMessage(code) {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was blocked. Allow the mic in the address bar, or dictate into the box with Wispr Flow.';
    case 'no-speech':
      return 'No speech heard. Try again a little closer to the mic.';
    case 'audio-capture':
      return 'No microphone found.';
    case 'network':
      return 'The browser speech service is unreachable. Type, or dictate into the box with Wispr Flow.';
    case 'aborted':
      return '';
    default:
      return `Speech recognition stopped (${code}).`;
  }
}

function pickVoice(lang) {
  const voices = window.speechSynthesis.getVoices();
  return voices.find((v) => v.lang === lang) || voices.find((v) => v.lang?.startsWith(lang.split('-')[0])) || null;
}

export function speak(text, { lang = 'en-IN', rate = 1, onEnd } = {}) {
  if (!synthesisSupported() || !text) { onEnd?.(); return; }
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  u.rate = rate;
  const voice = pickVoice(lang);
  if (voice) u.voice = voice;
  let done = false;
  const finish = () => { if (!done) { done = true; onEnd?.(); } };
  u.onend = finish;
  u.onerror = finish;
  window.speechSynthesis.speak(u);
}

export function stopSpeaking() {
  if (synthesisSupported()) window.speechSynthesis.cancel();
}
