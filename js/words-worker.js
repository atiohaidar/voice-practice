/* Runs the speech model away from the page, so the page stays smooth. Everything comes from this website. */
import { pipeline, env } from '../vendor/whisper/transformers.js';

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = new URL('../vendor/whisper/', import.meta.url).pathname;   // it wants a path, not a full address
env.backends.onnx.wasm.wasmPaths = new URL('../vendor/whisper/', import.meta.url).href;
env.backends.onnx.wasm.numThreads = 1;

let model = null;

function load() {
  if (!model) {
    const files = {};
    model = pipeline('automatic-speech-recognition', 'model', {
      dtype: 'q8', device: 'wasm',
      progress_callback: p => {
        if (p.status !== 'progress' || !/onnx$/.test(p.file)) return;
        files[p.file] = p;
        const all = Object.values(files);
        if (all.length < 2) return;
        postMessage({ step: Math.min(0.99, all.reduce((a, f) => a + f.loaded, 0) / all.reduce((a, f) => a + f.total, 0)) });
      },
    });
  }
  return model;
}

onmessage = async ({ data }) => {
  try {
    const listen = await load();
    postMessage({ step: 1 });
    const out = await listen(data.sound, { language: 'indonesian', task: 'transcribe', chunk_length_s: 30, stride_length_s: 5 });
    postMessage({ text: out.text });
  } catch (error) { postMessage({ error: String(error && error.message || error) }); }
};
