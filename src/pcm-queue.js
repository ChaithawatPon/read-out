// Schedules streamed PCM (headerless 16-bit LE mono, 24 kHz) on a Web Audio context, back to back.
// Pieces of one sentence play in arrival order; onStart(delaySeconds) fires once per sentence,
// onEnded() once when the sentence's last piece has finished. Pause/resume is the context's suspend/resume.
export const PCM_RATE = 24000;

export function createPcmQueue(ctx, { onStart, onEnded }) {
  let nextTime = 0;
  let rate = 1;
  let carry = null; // a lone byte left over at a piece boundary
  let sources = [];
  let sentence = null; // {started, ended, last, lastDone, startAt, samples, rate}

  function push(bytes) {
    let b = bytes;
    if (carry) { b = new Uint8Array(carry.length + bytes.length); b.set(carry); b.set(bytes, carry.length); carry = null; }
    if (b.length % 2) { carry = b.subarray(b.length - 1); b = b.subarray(0, b.length - 1); }
    const n = b.length / 2;
    if (!n) return;
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const buffer = ctx.createBuffer(1, n, PCM_RATE);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < n; i++) data[i] = view.getInt16(i * 2, true) / 32768;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    src.connect(ctx.destination);
    const start = Math.max(ctx.currentTime, nextTime);
    src.start(start);
    nextTime = start + buffer.duration / rate;
    sources.push(src);
    sentence.samples += n;
    if (!sentence.started) { sentence.started = true; sentence.startAt = start; onStart(start - ctx.currentTime); }
    sentence.last = src;
    src.onended = () => {
      sources = sources.filter((s) => s !== src);
      if (src === sentence?.last) sentence.lastDone = true;
      if (src === sentence?.last && sentence.ended) { sentence = null; onEnded(); }
    };
  }

  return {
    begin({ rate: r = 1, play = true }) {
      rate = r;
      sentence = { started: false, ended: false, last: null, lastDone: false, startAt: 0, samples: 0, rate };
      if (play && ctx.state === "suspended") ctx.resume();
    },
    push,
    end() {
      if (!sentence) return;
      sentence.ended = true;
      if (!sentence.last || sentence.lastDone) { sentence = null; onEnded(); }
    },
    // Audio clock for the word highlight: seconds of this sentence played so far (the context stops
    // counting while suspended, so pause holds it). duration is null until the sentence's end has arrived.
    progress() {
      if (!sentence) return { t: 0, duration: null };
      const t = sentence.started ? Math.max(0, ctx.currentTime - sentence.startAt) : 0;
      const duration = sentence.ended ? sentence.samples / PCM_RATE / sentence.rate : null;
      return { t, duration };
    },
    cancel() {
      for (const s of sources) { s.onended = null; try { s.stop(); } catch { /* already stopped */ } }
      sources = [];
      sentence = null;
      carry = null;
      nextTime = 0;
    },
  };
}

// runtime.sendMessage JSON-serialises its payload, so PCM pieces cross as base64 text, not Uint8Array.
export function toBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function fromBase64(text) {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}
