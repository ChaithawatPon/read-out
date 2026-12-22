// Offline voice: Kokoro-82M (q8, WASM), run in the offscreen document. Pure helpers here; the library
// is injected as `load` so tests can use a fake.
export const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
export const SAMPLE_RATE = 24000; // Kokoro's output rate, the same rate the PCM queue plays
const HF_PREFIX = `https://huggingface.co/${MODEL_ID}/resolve/main/`;

// The library fetches the model and voices from Hugging Face. They ship in models/ instead, so any
// Hugging Face URL maps there and nothing goes over the network. Other URLs are returned as null.
export function localModelUrl(url, base) {
  return url.startsWith(HF_PREFIX) ? `${base}models/${MODEL_ID}/${url.slice(HF_PREFIX.length)}` : null;
}

// WebGPU fp32 when the browser has a GPU adapter (faster than real time); otherwise q8 on WASM.
export function pickBackend(hasGpu) {
  return hasGpu ? { device: "webgpu", dtype: "fp32" } : { device: "wasm", dtype: "q8" };
}

// Float samples in [-1, 1] to 16-bit little-endian PCM, the format pcm-queue plays.
export function floatToPcm16(samples) {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, Math.round(s < 0 ? s * 32768 : s * 32767), true);
  }
  return out;
}

// Synthesis for one page: loads the model once, runs one generate at a time, and keeps at most the
// prefetched sentences the player asks for. take() returns the sentence's PCM and its timings.
// shortcut: no cancel inside a running generate; stop() drops cached audio and the caller ignores late results.
export function createSynth({ load, onLoading = () => {}, now = () => Date.now() }) {
  let model = null;
  let loading = null;
  let chain = Promise.resolve();
  const cache = new Map(); // "voice\nspeed\ntext" -> Promise<{bytes, ms, seconds}>
  const keyOf = (text, voice, speed) => `${voice}\n${speed}\n${text}`;

  const getModel = () => {
    if (model) return Promise.resolve(model);
    loading ??= (onLoading(), load().then((m) => (model = m), (e) => { loading = null; throw e; }));
    return loading;
  };

  // One generate at a time: the model is not run in parallel.
  function generate(text, voice, speed) {
    const job = chain.then(async () => {
      const t0 = now();
      const m = await getModel();
      const out = await m.generate(text, { voice, speed });
      return { bytes: floatToPcm16(out.audio), ms: now() - t0, seconds: out.audio.length / SAMPLE_RATE };
    });
    chain = job.catch(() => {});
    return job;
  }

  return {
    take(text, voice, speed) {
      const key = keyOf(text, voice, speed);
      const p = cache.get(key) ?? generate(text, voice, speed);
      cache.delete(key);
      return p;
    },
    prefetch(text, voice, speed) {
      const key = keyOf(text, voice, speed);
      if (cache.has(key)) return;
      const p = generate(text, voice, speed);
      p.catch(() => {}); // a failed prefetch is reported when its sentence is spoken
      cache.set(key, p);
    },
    reset() { cache.clear(); },
  };
}
