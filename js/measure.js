/*
  What a voice teacher would also listen for. It works on the pitch line from pitch.js.
  Every list has one value per 20 ms frame, and NaN means there is no clear tone.
*/
(function (root) {
  'use strict';

  const Pitch = root.Pitch || require('./pitch.js');
  const FRAME = Pitch.FRAME_SEC;
  const frames = seconds => Math.round(seconds / FRAME);
  const mean = list => list.reduce((a, b) => a + b, 0) / list.length;

  // Stretches with a voice, as [from, to]. Gaps of up to 0.2 s belong to the same stretch.
  function phrases(semis) {
    const out = [];
    for (let i = 0; i < semis.length; i++) {
      if (semis[i] !== semis[i]) continue;
      const last = out[out.length - 1];
      if (last && i - last[1] <= frames(0.2)) last[1] = i + 1;
      else out.push([i, i + 1]);
    }
    return out.filter(([a, b]) => b - a >= frames(0.16));
  }

  /*
    The ups and downs of a short part in words: every turn of at least 2 semitones counts, smaller ones
    are left out. `semis` is the smooth line that is drawn. null when there is too little voice.
  */
  function shape(semis) {
    const v = Array.from(semis).filter(s => s === s);
    if (v.length < frames(0.2)) return null;
    const moves = [];
    let low = v[0], high = v[0], way = 0;
    for (const s of v) {
      if (way >= 0 && s > high) { high = s; if (way) low = s; }
      if (way <= 0 && s < low) { low = s; if (way) high = s; }
      if (way !== 1 && s - low >= 2) { moves.push('up'); way = 1; high = low = s; }
      else if (way !== -1 && high - s >= 2) { moves.push('down'); way = -1; high = low = s; }
    }
    if (!moves.length) return 'Stays at about the same height.';
    return moves.length > 3 ? 'Goes up and down several times.' : 'Goes ' + moves.join(', then ') + '.';
  }

  // The loudness evened out over about 0.2 s, for the hills under the line. `from` works out only the newest part.
  function evened(db, out = [], from = 0) {
    for (let i = Math.max(0, from); i < db.length; i++) {
      let sum = 0, all = 0;
      for (let k = Math.max(0, i - 8); k <= i + 8 && k < db.length; k++) { const w = Math.exp(-((k - i) ** 2) / 18); sum += w * db[k]; all += w; }
      out[i] = sum / all;
    }
    return out;
  }

  /*
    How much louder your microphone is than the original, in decibels: the middle of all moments where both
    have a voice. So being closer to the microphone does not count, only which parts are stronger or weaker.
  */
  function gain(original, yours, pairs) {
    const d = [];
    for (const [i, j] of pairs) if (original.semis[i] === original.semis[i] && yours.semis[j] === yours.semis[j]) d.push(yours.db[j] - original.db[i]);
    return d.length < 20 ? NaN : Pitch.median(d);
  }

  /*
    How loud every moment is, from 0 to 1, for the colour of the path. The scale is the recording itself:
    0 for its soft parts and 1 for its loud ones, the same from start to end. Evened out over about 0.2 s,
    so it follows syllables and does not flicker. An even voice (less than 10 dB apart) stays mostly grey.
  */
  function levels(semis, db) {
    const out = new Float32Array(semis.length), smooth = new Float32Array(semis.length);
    for (let i = 0; i < out.length; i++) {
      let sum = 0, all = 0;
      for (let k = Math.max(0, i - 8); k <= i + 8 && k < out.length; k++) {
        const w = Math.exp(-((k - i) ** 2) / 18) * (semis[k] === semis[k] ? 1 : 0.05);
        sum += w * db[k]; all += w;
      }
      smooth[i] = sum / all;
    }
    const voiced = Array.from(smooth).filter((_, i) => semis[i] === semis[i]);
    if (!voiced.length) return out;
    const top = Pitch.percentile(voiced, 0.95), range = Math.max(10, Math.min(24, top - Pitch.percentile(voiced, 0.15)));
    for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(1, (smooth[i] - top) / range + 1)) ** 2;
    return out;
  }

  /*
    Tune: the part of the original where you were less than one semitone off.
    A higher or lower voice is fine, because `shift` moves your line onto the original first.
    `pairs` says which moment of yours belongs to which moment of the original.
  */
  function tune(original, yours, shift, pairs) {
    const off = new Map();
    for (const [i, j] of pairs) {
      if (original[i] !== original[i] || yours[j] !== yours[j]) continue;
      if (!off.has(i)) off.set(i, []);
      off.get(i).push(Math.abs(yours[j] - shift - original[i]));
    }
    if (!off.size) return null;
    let good = 0;
    for (const list of off.values()) if (mean(list) < 1) good++;
    return good / off.size;
  }

  // For the colour of your line in the result: 1 where you were a semitone or more off the original.
  // Where the original is silent there is no path, so the colour stays as it was.
  function offPath(original, yours, shift, pairs) {
    const off = new Uint8Array(yours.length);
    const best = new Float32Array(yours.length).fill(Infinity);
    for (const [i, j] of pairs) {
      if (original[i] !== original[i] || yours[j] !== yours[j]) continue;
      const d = Math.abs(yours[j] - shift - original[i]);
      for (let k = Math.max(0, j - 2); k <= j + 2 && k < off.length; k++) best[k] = Math.min(best[k], d);
    }
    for (let k = 0; k < off.length; k++) off[k] = best[k] < 1 ? 0 : best[k] < Infinity ? 1 : off[k - 1] || 0;
    return off;
  }

  // Timing: how late each phrase starts, in seconds, and how long it lasts next to the original.
  // `about` is how late the whole take is, in frames, so each phrase is looked for in the right place.
  function timing(original, yours, about = 0) {
    const mine = phrases(yours), late = [], length = [];
    let next = 0;
    for (const [from, to] of phrases(original)) {
      let best = -1;
      for (let k = next; k < mine.length; k++) {
        const gap = Math.abs(mine[k][0] - from - about);
        if (gap <= frames(0.8) && (best < 0 || gap < Math.abs(mine[best][0] - from - about))) best = k;
      }
      if (best < 0) continue;
      next = best + 1;
      late.push((mine[best][0] - from) * FRAME);
      length.push((mine[best][1] - mine[best][0]) / (to - from));
    }
    return late.length ? { late: Pitch.median(late), length: Pitch.median(length), count: late.length } : null;
  }

  // Moments where one note is held for at least `least` seconds, as [from, to, height].
  function held(semis, least) {
    const out = [], half = 7;                    // looks at the average of 0.3 s, so vibrato is no problem
    const slow = Array.from(semis, (s, i) => {
      if (s !== s) return NaN;
      const near = [];
      for (let j = Math.max(0, i - half); j <= i + half && j < semis.length; j++) if (semis[j] === semis[j]) near.push(semis[j]);
      return mean(near);
    });
    let from = 0;
    while (from < slow.length) {
      if (slow[from] !== slow[from]) { from++; continue; }
      let to = from, lo = slow[from], hi = slow[from];
      while (to < slow.length && slow[to] === slow[to]) {
        const a = Math.min(lo, slow[to]), b = Math.max(hi, slow[to]);
        if (b - a > 1) break;
        lo = a; hi = b; to++;
      }
      if ((to - from) * FRAME >= least) { out.push([from, to, mean(slow.slice(from, to))]); from = to; }
      else from++;
    }
    return { notes: out, slow };
  }

  /*
    Long notes: `wobble` is how far the held notes drift, in cents (100 cents is one semitone).
    `vibrato` is the even, fast swing of 4 to 8 times a second, wide enough to hear. It does not count as wobble.
  */
  function longNotes(raw) {
    const { notes, slow } = held(raw, 0.7);
    if (!notes.length) return null;
    const drift = [], swings = [];
    let time = 0;
    for (const [a, b, height] of notes) {
      time += (b - a) * FRAME;
      const from = a + 5, to = b - 5;            // the start and the end of a note always move a little
      const d = [];
      for (let i = from; i < to; i++) d.push((slow[i] - height) ** 2);
      drift.push(100 * Math.sqrt(mean(d)));
      const swing = [];
      for (let i = from; i < to; i++) swing.push(raw[i] - slow[i]);
      const power = mean(swing.map(v => v * v)), size = 100 * Math.sqrt(2 * power);
      let best = 0, lag = 0;
      for (let k = 6; k <= 13; k++) {            // 0.12 to 0.26 s for one swing
        let s = 0;
        for (let i = k; i < swing.length; i++) s += swing[i] * swing[i - k];
        s /= (swing.length - k) * power || 1;
        if (s > best) { best = s; lag = k; }
      }
      if (best > 0.45 && size > 50) swings.push({ rate: 1 / (lag * FRAME), size });
    }
    return {
      count: notes.length, seconds: time, wobble: Pitch.median(drift),
      vibrato: swings.length * 2 >= notes.length
        ? { rate: Pitch.median(swings.map(s => s.rate)), size: Pitch.median(swings.map(s => s.size)) } : null,
    };
  }

  /*
    Breath, a rough estimate: how much softer the last part of a phrase is than its beginning,
    and the longest phrase without a pause. Nobody can hear the breath itself from this.
  */
  function breath(semis, db) {
    const drops = [];
    let longest = 0;
    for (const [a, b] of phrases(semis)) {
      longest = Math.max(longest, (b - a) * FRAME);
      if ((b - a) * FRAME < 1.2) continue;
      const loud = (from, to) => {
        const v = [];
        for (let i = Math.round(from); i < to; i++) if (semis[i] === semis[i]) v.push(db[i]);
        return Pitch.median(v);
      };
      const d = loud(a, a + (b - a) * 0.6) - loud(b - (b - a) * 0.2, b);
      if (d === d) drops.push(d);
    }
    return drops.length ? { drop: Pitch.median(drops), longest, count: drops.length } : null;
  }

  /*
    Parts that stand out, a rough estimate of what is stressed. The sound is cut into bumps of loudness,
    close to syllables. Each bump gets points for being louder, longer and higher than the bumps up to
    3 seconds around it. Only one recording is compared with itself, so the microphone does not matter.
  */
  function bumps(a) {
    const n = a.count * 2, half = 5, DIP = 3, loud = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0, c = 0;
      for (let k = Math.max(0, i - half); k <= i + half && k < n; k++) { s += a.fine[k]; c++; }
      loud[i] = s / c;
    }
    const hills = [];
    let top = -Infinity, at = 0, low = 0, lowAt = 0, up = true;
    for (let i = 0; i < n; i++) {
      const v = loud[i];
      if (up) {
        if (v > top) { top = v; at = i; }
        else if (v < top - DIP) { hills.push({ at, top, from: lowAt, to: n }); up = false; low = v; lowAt = i; }
      } else if (v < low) { low = v; lowAt = i; }
      else if (v > low + DIP) { hills[hills.length - 1].to = lowAt; up = true; top = v; at = i; }
    }
    if (up) hills.push({ at, top, from: lowAt, to: n });
    const list = [];
    for (const h of hills) {
      let l = h.at, r = h.at;
      while (l > h.from && loud[l - 1] > h.top - 8) l--;
      while (r < h.to - 1 && loud[r + 1] > h.top - 8) r++;
      const tone = Array.from(a.semis.slice(l >> 1, (r >> 1) + 1)).filter(s => s === s);
      if (tone.length > 1) list.push({ at: h.at >> 1, louder: h.top, longer: Math.log(r - l + 4), higher: Pitch.percentile(tone, 0.9), points: 0 });
    }
    if (list.length < 4) return [];
    for (const what of ['louder', 'longer', 'higher']) {
      const extra = list.map(b => {
        const near = list.filter(c => c !== b && Math.abs(c.at - b.at) < frames(3)).map(c => c[what]);
        return near.length > 1 ? b[what] - Pitch.median(near) : 0;
      });
      // In a flat recording nothing stands out, so small differences don't count as big ones.
      const usual = Math.max({ louder: 3, longer: 0.25, higher: 1 }[what], Math.sqrt(mean(extra.map(v => v * v))));
      list.forEach((b, i) => { b.points += Math.max(-2, Math.min(3, extra[i] / usual)); });
    }
    return list;
  }

  // The clearest ones: at least 0.8 s apart and not more than one in 2 seconds. In frames.
  function standOut(a) {
    const out = [];
    for (const b of bumps(a).sort((p, q) => q.points - p.points)) {
      if (b.points < 2.5 || out.length >= Math.max(1, a.count * FRAME / 2)) break;
      if (out.every(o => Math.abs(o - b.at) >= frames(0.8))) out.push(b.at);
    }
    return out.sort((p, q) => p - q);
  }

  // For every part that stands out in the original: does it stand out in yours too? null when you were silent there.
  function sameStress(marks, yours, pairs) {
    const mine = bumps(yours);
    return marks.map(m => {
      const there = pairs.filter(([i]) => Math.abs(i - m) <= 2).map(p => p[1]);
      if (!mine.length || !there.some(j => yours.semis[j] === yours.semis[j])) return null;
      const at = Pitch.median(there), near = mine.filter(b => Math.abs(b.at - at) <= frames(0.16));
      return near.some(b => b.points > 1.5);
    });
  }

  // Range: between which heights the voice is 96% of the time, so stray points do not count.
  function range(semis) {
    const v = Array.from(semis).filter(s => s === s);
    return v.length < frames(1) ? null : { low: Pitch.percentile(v, 0.02), high: Pitch.percentile(v, 0.98) };
  }

  const api = { phrases, tune, timing, longNotes, breath, range, offPath, standOut, sameStress, levels, evened, gain, shape };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Measure = api;
})(typeof self !== 'undefined' ? self : this);
