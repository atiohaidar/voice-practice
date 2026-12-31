/* Cuts a part out of a file and slows it down without making it lower, ready to repeat without a click. */
(function (root) {
  'use strict';

  const RATE = 24000;                // samples a second: enough for a voice, and half the memory
  const WIN = 960, HALF = WIN / 2;   // 40 ms pieces that overlap by half
  const LOOK = 240;                  // a piece may move by 10 ms to fit the one before
  const FADE = 120;                  // 5 ms

  // The whole file in one channel.
  async function read(file) {
    const Offline = root.OfflineAudioContext || root.webkitOfflineAudioContext;
    const buffer = await new Offline(1, 1, RATE).decodeAudioData(await file.arrayBuffer());
    const out = new Float32Array(buffer.length);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const x = buffer.getChannelData(c);
      for (let i = 0; i < out.length; i++) out[i] += x[i] / buffer.numberOfChannels;
    }
    return out;
  }

  // Lays short pieces of x closer or wider apart. Each piece is moved a little to where it fits best.
  function slow(x, rate) {
    if (rate === 1) return x.slice();
    const count = Math.round(x.length / rate), out = new Float32Array(count + WIN);
    const get = i => (i >= 0 && i < x.length ? x[i] : 0);
    let before = 0;
    for (let n = 0; n * HALF < count; n++) {
      const want = Math.round(n * HALF * rate);
      let at = want;
      if (n) {
        let best = -Infinity;
        for (let d = -LOOK; d <= LOOK; d += 2) {
          let sum = 0, all = 1e-9;
          for (let i = 0; i < HALF; i += 4) { const a = get(before + HALF + i), b = get(want + d + i); sum += a * b; all += b * b; }
          const fit = sum / Math.sqrt(all);
          if (fit > best) { best = fit; at = want + d; }
        }
      }
      for (let i = 0; i < WIN; i++) {
        const w = !n && i < HALF ? 1 : 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / WIN);
        out[n * HALF + i] += get(at + i) * w;
      }
      before = at;
    }
    return out.slice(0, count);
  }

  // From and to in seconds. The ends fade, so the jump back makes no click.
  function cut(sound, from, to, rate) {
    const out = slow(sound.subarray(Math.max(0, Math.round(from * RATE)), Math.round(to * RATE)), rate);
    for (let i = 0; i < FADE && i < out.length / 2; i++) { const k = i / FADE; out[i] *= k; out[out.length - 1 - i] *= k; }
    return out;
  }

  const api = { RATE, read, slow, cut };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Stretch = api;
})(typeof self !== 'undefined' ? self : this);
