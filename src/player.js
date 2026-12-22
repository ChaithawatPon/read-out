// Queue player. tts is injected: speak(text, {item, voice, rate, onEnd, onError}), prefetch(item, {voice, rate})
// (optional), stop(), pause(), resume().
// Every utterance callback carries its run id; anything from an older run is ignored.
export function createPlayer(tts, onState) {
  let runId = 0;
  let chunks = [];
  let index = 0;
  let status = "idle";
  let voice;
  let rate = 1;
  let busy = false;
  let again = false;

  function emit(extra = {}) {
    onState({ status, index, total: chunks.length, ...extra });
  }

  // Trampoline: a synchronous onEnd only sets `again`, so long pages do not recurse.
  function pump(id) {
    if (busy) { again = true; return; }
    busy = true;
    do {
      again = false;
      if (id !== runId || status !== "speaking") break;
      if (index >= chunks.length) { status = "done"; emit(); break; }
      const chunk = chunks[index];
      const current = index;
      emit();
      try {
        tts.speak(chunk.text, {
          item: chunk,
          voice,
          rate,
          onEnd: () => {
            if (id !== runId || current !== index) return;
            index++;
            pump(id);
          },
          onError: (error) => {
            if (id !== runId) return;
            status = "error";
            emit({ error: String(error) });
          },
        });
        // Kokoro runs on this device, so it buffers two sentences ahead.
        if (tts.prefetch) for (const next of chunks.slice(index + 1, index + 3)) tts.prefetch(next, { voice, rate });
      } catch (error) {
        if (id === runId) { status = "error"; emit({ error: error.message }); }
        break;
      }
    } while (again);
    busy = false;
  }

  return {
    play(list, options = {}) {
      runId++;
      tts.stop();
      chunks = list;
      index = 0;
      voice = options.voice;
      rate = options.rate || 1;
      status = "speaking";
      pump(runId);
    },
    pause() {
      if (status !== "speaking") return;
      tts.pause();
      status = "paused";
      emit();
    },
    resume() {
      if (status !== "paused") return;
      tts.resume();
      status = "speaking";
      emit();
    },
    // Speed for the next sentences; the one already speaking keeps its speed.
    setRate(r) { rate = r || 1; },
    stop() {
      runId++;
      tts.stop();
      chunks = [];
      index = 0;
      status = "idle";
      onState({ status, index, total: 0 });
    },
  };
}
