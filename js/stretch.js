/* Reads the sound of a file and slows it down without making it lower. */
(function (root) {
  'use strict';

  const RATE = 32000;                // samples a second: all of a voice, with less memory than 48,000
  const HALF = 640;                  // 40 ms pieces that overlap by half
  const LOOK = 320;                  // a piece may move by 10 ms to fit the one before
  const FADE = 160;                  // 5 ms

  // The file in one channel, at most `longest` seconds.
  async function read(file, longest) {
    const Offline = root.OfflineAudioContext || root.webkitOfflineAudioContext;
    const buffer = await new Offline(1, 1, RATE).decodeAudioData(await file.arrayBuffer());
    const out = new Float32Array(Math.min(buffer.length, longest * RATE));
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const x = buffer.getChannelData(c);
      for (let i = 0; i < out.length; i++) out[i] += x[i] / buffer.numberOfChannels;
    }
    return out;
  }

  /*
    Gives the sound from sample `from` to `to` piece by piece, slowed down. next(n) returns the next n
    samples, or fewer at the end. Short pieces of the sound are laid further apart, and each is moved a
    little to where it fits best. It is never more than 10 ms away from where it should be.
  */
  function stream(x, from, to, rate) {
    const count = Math.max(0, Math.round((to - from) / rate));
    const get = i => (i >= from && i < to ? x[i] : 0);
    let given = 0, before = 0, n = 0, tail = new Float32Array(HALF);
    let ready = new Float32Array(0);
    function half() {                              // the next 20 ms
      const want = n ? from + Math.round((n + 1) * HALF * rate) - HALF : from;      // the middle of the piece is on time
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
      const out = new Float32Array(HALF), next = new Float32Array(HALF);
      for (let i = 0; i < HALF; i++) {
        const w = n ? 0.5 - 0.5 * Math.cos(Math.PI * (i + 0.5) / HALF) : 1;
        out[i] = tail[i] + get(at + i) * w;
        next[i] = get(at + HALF + i) * (0.5 + 0.5 * Math.cos(Math.PI * (i + 0.5) / HALF));
      }
      tail = next;
      before = at;
      n++;
      return out;
    }
    return {
      count,
      next(many) {
        many = Math.min(many, count - given);
        if (rate === 1) { given += many; return x.slice(from + given - many, from + given); }
        const out = new Float32Array(many);
        let k = 0;
        while (k < many) {
          if (!ready.length) ready = half();
          const take = Math.min(ready.length, many - k);
          out.set(ready.subarray(0, take), k);
          ready = ready.subarray(take);
          k += take;
        }
        given += many;
        return out;
      },
    };
  }

  // From and to in seconds. The ends fade, so the jump back makes no click.
  function cut(sound, from, to, rate) {
    const s = stream(sound, Math.max(0, Math.round(from * RATE)), Math.min(sound.length, Math.round(to * RATE)), rate), out = s.next(s.count);
    for (let i = 0; i < FADE && i < out.length / 2; i++) { const k = i / FADE; out[i] *= k; out[out.length - 1 - i] *= k; }
    return out;
  }

  const api = { RATE, read, stream, cut };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Stretch = api;
})(typeof self !== 'undefined' ? self : this);
