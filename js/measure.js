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
    Range: the lowest and highest note held for at least 0.3 s, so a stray point does not count.
    A single note far away from all the others is most likely a reading mistake, so it is left out.
  */
  function range(semis) {
    const list = held(semis, 0.3).notes.map(n => n[2]).sort((a, b) => a - b);
    if (list.length < 2) return null;
    while (list.length > 4 && list[1] - list[0] > 7) list.shift();
    while (list.length > 4 && list[list.length - 1] - list[list.length - 2] > 7) list.pop();
    return { low: list[0], high: list[list.length - 1] };
  }

  // ---- Voice type ----

  // The usual range of each choir voice, as piano key numbers (60 is middle C).
  const TYPES = [
    { name: 'Bass', low: 40, high: 64 }, { name: 'Tenor', low: 48, high: 72 },
    { name: 'Alto', low: 53, high: 77 }, { name: 'Soprano', low: 60, high: 84 },
  ];
  const key = semis => semis + 33;
  const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const note = semis => { const k = Math.round(key(semis)); return NAMES[k % 12] + (Math.floor(k / 12) - 1); };

  // The lowest and highest note you held, and the choir voice whose usual range is closest.
  function voiceType(raw) {
    const { notes } = held(raw, 0.4);
    if (!notes.length) return null;
    const low = Math.min(...notes.map(n => n[2])), high = Math.max(...notes.map(n => n[2]));
    if (high - low < 10) return { low, high, type: null };
    const order = TYPES.map(t => ({ name: t.name, far: Math.abs(key(low) - t.low) + Math.abs(key(high) - t.high) }))
      .sort((a, b) => a.far - b.far);
    return { low, high, type: order[0].name, near: order[1].far - order[0].far < 6 ? order[1].name : null };
  }

  const api = { phrases, tune, timing, longNotes, breath, range, voiceType, note };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Measure = api;
})(typeof self !== 'undefined' ? self : this);
