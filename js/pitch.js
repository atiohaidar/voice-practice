/*
  All the sound maths. No page code here.

  Sound is kept as 16,000 samples a second, one channel.
  Every 20 ms it is turned into one "frame" with:
    semis     how high the voice is, in semitones (NaN when there is no clear tone)
    raw       the same before smoothing, for looking at vibrato
    db        how loud it is
    sounding  1 when there is sound, 0 when it is a silence
*/
(function (root) {
  'use strict';

  const RATE = 16000;
  const HOP = 320;                 // 20 ms
  const FRAME_SEC = HOP / RATE;
  const HALF = RATE / 2;           // the first search runs at half rate, to be fast on a phone
  const MIN_HZ = 65;
  const MAX_HZ = 1100;
  const WIN = 220;                 // 27 ms at half rate, short enough for a pitch that moves
  const LAG_MIN = Math.floor(HALF / MAX_HZ);
  const LAG_MAX = Math.ceil(HALF / MIN_HZ);
  const SPAN = 2 * (WIN + LAG_MAX + 2);   // samples needed to read one pitch
  const VOICED_LIMIT = 0.5;       // higher means "not a clear tone"

  const toSemis = hz => 12 * Math.log2(hz / 55);

  function median(list) {
    if (!list.length) return NaN;
    const a = Float64Array.from(list).sort();
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  function percentile(list, p) {
    if (!list.length) return NaN;
    const a = Float64Array.from(list).sort();
    return a[Math.min(a.length - 1, Math.max(0, Math.round((a.length - 1) * p)))];
  }

  // ---- Reading the pitch of one moment (the YIN method) ----

  const half = new Float32Array(WIN + LAG_MAX + 2);
  const curve = new Float32Array(LAG_MAX + 2);

  // Finds the few most likely pitches at position `at`. Lower cost is better.
  function candidates(x, at) {
    for (let i = 0; i < half.length; i++) {
      const j = at + 2 * i;
      half[i] = ((x[j - 2] || 0) + 5 * (x[j - 1] || 0) + 10 * (x[j] || 0) + 10 * (x[j + 1] || 0) + 5 * (x[j + 2] || 0) + (x[j + 3] || 0)) / 32;
    }
    let sum = 0;
    curve[0] = 1;
    for (let lag = 1; lag <= LAG_MAX + 1; lag++) {
      let d = 0;
      for (let i = 0; i < WIN; i++) {
        const e = half[i] - half[i + lag];
        d += e * e;
      }
      sum += d;
      curve[lag] = sum > 0 ? d * lag / sum : 1;
    }
    const found = [];
    for (let lag = LAG_MIN; lag <= LAG_MAX; lag++) {
      const v = curve[lag];
      if (v < 0.5 && v <= curve[lag - 1] && v < curve[lag + 1]) {
        // The true low point lies between two steps, which matters for high notes.
        const l = curve[lag - 1], r = curve[lag + 1], bend = l - 2 * v + r;
        found.push({ lag, cost: bend > 0 ? Math.max(0, v - (l - r) ** 2 / (8 * bend)) : v });
      }
    }
    // A tone also repeats at 2x and 3x its length, so the shortest of the clear ones is preferred.
    const clear = Math.min(...found.map(c => c.cost)) + 0.1;
    const first = found.find(c => c.cost <= clear);     // undefined when nothing was found
    for (const c of found) if (c.lag > first.lag) c.cost += 0.1 * Math.log2(c.lag / first.lag);
    found.sort((a, b) => a.cost - b.cost);
    return found.slice(0, 4);
  }

  // Sharpens a rough pitch using the full rate sound.
  function refine(x, at, lag) {
    const n = 2 * WIN;
    const lo = 2 * lag - 3;
    const d = [];
    for (let k = 0; k < 7; k++) {
      let s = 0;
      for (let i = 0; i < n; i++) {
        const e = (x[at + i] || 0) - (x[at + i + lo + k] || 0);
        s += e * e;
      }
      d.push(s);
    }
    let b = 1;
    for (let k = 1; k < 6; k++) if (d[k] < d[b]) b = k;
    const bend = d[b - 1] - 2 * d[b] + d[b + 1];
    const shift = bend > 0 ? 0.5 * (d[b - 1] - d[b + 1]) / bend : 0;
    return RATE / (lo + b + Math.max(-1, Math.min(1, shift)));
  }

  // Takes out the low hum of fans, traffic and handling, which hides the voice from the
  // pitch reader. Two filters in a row, with these Q values, cut evenly below RUMBLE_HZ.
  const RUMBLE_HZ = 75;
  const RUMBLE_Q = [0.5412, 1.3066];

  // Lets through what is above (side 1) or below (side -1) hz, one sample at a time.
  function filter(side, hz, q) {
    const w = 2 * Math.PI * hz / RATE, c = Math.cos(w);
    const a = Math.sin(w) / (2 * q), all = 1 + a;
    const b0 = (1 + side * c) / 2 / all, a1 = -2 * c / all, a2 = (1 - a) / all;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    return x => {
      const y = b0 * (x - side * 2 * x1 + x2) - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x;
      y2 = y1; y1 = y;
      return y;
    };
  }

  function cutRumble(x) {
    for (const q of RUMBLE_Q) {
      const pass = filter(1, RUMBLE_HZ, q);
      for (let i = 0; i < x.length; i++) x[i] = pass(x[i]);
    }
    return x;
  }

  // Loudness every 10 ms of only the part of the voice where vowels stand out (500 to 3000 Hz).
  // Syllables rise and fall more clearly there than in the whole sound.
  class Vowels {
    constructor() {
      this.fine = [];
      this.high = filter(1, 500, Math.SQRT1_2);
      this.low = filter(-1, 3000, Math.SQRT1_2);
      this.blocks = [0];                    // energy of every 5 ms, after one empty block
      this.done = 0;
    }

    // x holds n samples so far.
    add(x, n) {
      const size = HOP / 4;
      for (; this.done + size <= n; this.done += size) {
        let s = 0;
        for (let i = this.done; i < this.done + size; i++) { const v = this.low(this.high(x[i])); s += v * v; }
        this.blocks.push(s);
      }
      const b = this.blocks;
      for (let k = 2 * this.fine.length; k + 3 < b.length; k += 2) {
        this.fine.push(10 * Math.log10((b[k] + b[k + 1] + b[k + 2] + b[k + 3]) / HOP + 1e-10));
      }
    }
  }

  function loudness(x, at, n) {
    let s = 0;
    for (let i = at; i < at + n; i++) { const v = x[i] || 0; s += v * v; }
    return 10 * Math.log10(s / n + 1e-10);
  }

  // What counts as silence depends on how loud this recording is.
  function notSilent(db) {
    const loud = percentile(db, 0.95);
    const quiet = percentile(db, 0.05);
    const gate = Math.max(-75, loud - 30, Math.min(quiet + 8, loud - 14));
    return Uint8Array.from(db, v => (v > gate ? 1 : 0));
  }

  // ---- A whole recording ----

  async function analyse(x, onProgress) {
    const count = Math.max(1, Math.floor(x.length / HOP));
    const db = new Float32Array(count);
    for (let f = 0; f < count; f++) db[f] = loudness(x, f * HOP - HOP / 2, 2 * HOP);
    const vowels = new Vowels();                   // for counting beats
    vowels.add(x, x.length);
    while (vowels.fine.length < count * 2) vowels.fine.push(-100);
    const fine = Float32Array.from(vowels.fine.slice(0, count * 2));
    const sounding = notSilent(db);

    const options = new Array(count);
    let last = Date.now();
    for (let f = 0; f < count; f++) {
      options[f] = sounding[f] ? candidates(x, startOf(f)) : [];
      if (f % 25 === 0 && Date.now() - last > 40) {
        if (onProgress) onProgress(f / count);
        await new Promise(r => setTimeout(r));
        last = Date.now();
      }
    }
    const raw = bestPath(x, options);
    const semis = raw.slice();
    tidy(semis);
    return { semis, raw, db, fine, sounding, count, seconds: count * FRAME_SEC };
  }

  // The reading window is centred on the frame.
  function startOf(f) { return Math.max(0, Math.round((f + 0.5) * HOP - SPAN / 2)); }

  // Picks one pitch per frame so that the line does not jump between octaves.
  // `prev` holds the choices of the frame before, each with its cost so far.
  const NOTHING = [{ lag: 0, total: 0 }];

  function weigh(prev, found) {
    const now = [{ lag: 0, own: VOICED_LIMIT }];
    for (const c of found) now.push({ lag: c.lag, own: c.cost });
    let least = Infinity;
    for (const c of now) {
      let best = Infinity;
      for (const q of prev) {
        let move = 0;
        if (q.lag && c.lag) move = 1.2 * Math.abs(Math.log2(c.lag / q.lag));
        else if (q.lag || c.lag) move = 0.12;
        if (q.total + move < best) { best = q.total + move; c.from = prev.indexOf(q); }
      }
      c.total = best + c.own;
      least = Math.min(least, c.total);
    }
    for (const c of now) c.total -= least;       // only the difference matters
    return now;
  }

  const cheapest = list => list.reduce((k, c, i) => (c.total < list[k].total ? i : k), 0);

  function bestPath(x, options) {
    const n = options.length;
    const semis = new Float32Array(n).fill(NaN);
    let prev = NOTHING;
    for (let f = 0; f < n; f++) prev = options[f] = weigh(prev, options[f]);
    let k = cheapest(prev);
    for (let f = n - 1; f >= 0; f--) {
      const c = options[f][k];
      if (c.lag) semis[f] = toSemis(refine(x, startOf(f), c.lag));
      k = c.from;
    }
    return semis;
  }

  // Drops specks shorter than 60 ms, and short ones far away from the voice around them, which
  // are usually other sounds in the room. Then smooths single odd frames.
  function tidy(s) {
    let from = -1;
    for (let i = 0; i <= s.length; i++) {
      const on = i < s.length && !Number.isNaN(s[i]);
      if (on && from < 0) from = i;
      if (!on && from >= 0) {
        if (i - from < 3 || (i - from < 8 && lonely(s, from, i))) s.fill(NaN, from, i);
        from = -1;
      }
    }
    const src = s.slice();
    for (let i = 0; i < s.length; i++) {
      if (Number.isNaN(src[i])) continue;
      const near = [];
      for (let j = i - 2; j <= i + 2; j++) if (src[j] === src[j] && src[j] !== undefined) near.push(src[j]);
      s[i] = median(near);
    }
  }

  // Is this piece more than 9 semitones away from the rest of the voice, one second around it?
  function lonely(s, from, to) {
    const around = [];
    for (let j = Math.max(0, from - 50); j < Math.min(s.length, to + 50); j++) {
      if ((j < from || j >= to) && s[j] === s[j]) around.push(s[j]);
    }
    return around.length > 10 && Math.abs(median(Array.from(s.slice(from, to))) - median(around)) > 9;
  }

  // ---- Live, one frame at a time ----

  /*
    Works like a whole recording: a frame is judged together with its neighbours. The
    newest frames are still a guess, so the last half second is corrected as you go on.
  */
  const LOOK_BACK = 25;

  class LiveReader {
    constructor() { this.room = []; this.recent = []; this.gate = -50; this.path = []; this.raw = []; }

    // Call with room sound before the start, so quiet noise is not drawn as a voice.
    learnRoom(db) {
      this.room.push(db);
      this.gate = Math.min(-32, Math.max(-62, median(this.room) + 9));
    }

    // Used when there is no countdown: learns the room from the quiet moments between words.
    learnWhileTalking(db) {
      this.recent.push(db);
      if (this.recent.length > 250) this.recent.shift();
      if (this.recent.length % 10 === 0 || this.recent.length === 250) {
        this.gate = Math.min(-42, Math.max(-62, percentile(this.recent, 0.1) + 9));
      }
    }

    // The first n samples of x were thrown away.
    forget(n) { for (const p of this.path) p.at -= n; }

    // Reads the newest frame of x, up to sample `end`, adds it to `semis` and corrects the ones before.
    read(x, end, semis) {
      const at = end - SPAN;
      const quiet = at < 0 || loudness(x, end - 2 * HOP, 2 * HOP) < this.gate;
      const path = this.path, last = path[path.length - 1];
      const now = weigh(last ? last.choices : NOTHING, quiet ? [] : candidates(x, at));
      path.push({ at, choices: now });
      if (path.length > LOOK_BACK) path.shift();
      this.raw.push(NaN);
      const n = this.raw.length;
      let k = cheapest(now);
      for (let i = path.length - 1; i >= 0; i--) {
        const c = path[i].choices[k];
        if (c.lag && c.semis === undefined) c.semis = toSemis(refine(x, path[i].at, c.lag));
        this.raw[n - path.length + i] = c.lag ? c.semis : NaN;
        k = c.from;
      }
      const from = Math.max(0, n - LOOK_BACK - 55), clean = this.raw.slice(from);
      tidy(clean);
      for (let i = from ? 50 : 0; i < clean.length; i++) semis[from + i] = clean[i];
    }
  }

  // ---- Comparing two recordings ----

  const STEP = 2;                          // compare every 40 ms
  const LATE = Math.round(1.6 / (STEP * FRAME_SEC));   // your whole take may start up to 1.6 seconds early or late
  const BAND = Math.round(0.4 / (STEP * FRAME_SEC));   // after that, each part may be 0.4 seconds off
  const BEND = 0.12;                       // small cost for stretching time, so a wrong tune can't be bent to fit
  const FAR = 6;                           // a miss of 6 semitones or more counts as 6

  function thin(semis, from, to) {
    const out = [];
    for (let i = from; i < to; i += STEP) out.push(i < semis.length ? semis[i] : NaN);
    return out;
  }

  // Lines the two up in time, allowing small delays. Returns pairs [original, yours].
  function lineUp(r, u, shift) {
    const n = r.length, m = u.length, w = 2 * BAND + 1;
    const move = new Uint8Array(n * w);
    let prev = new Float64Array(w).fill(Infinity);
    const slope = n > 1 ? (m - 1) / (n - 1) : 1;
    const centre = i => Math.round(i * slope);
    for (let i = 0; i < n; i++) {
      const cur = new Float64Array(w).fill(Infinity);
      const c = centre(i), step = i ? c - centre(i - 1) : 0;
      for (let k = 0; k < w; k++) {
        const j = c - BAND + k;
        if (j < 0 || j >= m) continue;
        const a = r[i], b = u[j] - shift;
        const hasA = a === a, hasB = b === b;
        const cost = hasA && hasB ? Math.min(Math.abs(a - b), FAR) / FAR : (hasA || hasB ? 1 : 0);      // a voice where the other is silent
        let best, dir = 0;
        if (i === 0 && j === 0) best = 0;
        else {
          best = Infinity;
          const up = k + step;             // same j in the row before
          if (i && up - 1 >= 0 && up - 1 < w && prev[up - 1] < best) { best = prev[up - 1]; dir = 0; }
          if (i && up >= 0 && up < w && prev[up] + BEND < best) { best = prev[up] + BEND; dir = 1; }
          if (k && cur[k - 1] + BEND < best) { best = cur[k - 1] + BEND; dir = 2; }
        }
        cur[k] = best + cost;
        move[i * w + k] = dir;
      }
      prev = cur;
    }
    const pairs = [];
    let i = n - 1, j = m - 1;
    while (i >= 0 && j >= 0) {
      pairs.push([i, j]);
      if (!i && !j) break;
      const k = j - centre(i) + BAND;
      const dir = k >= 0 && k < w ? move[i * w + k] : 1;
      if (dir === 0) { i--; j--; } else if (dir === 1) i--; else j--;
    }
    return pairs.reverse();
  }

  /*
    Match score, 0 to 100.
    1. Your whole line is moved up or down to sit on the original, so a high or low voice is fine.
    2. The two are lined up in time. Starting late does not cost points, Timing shows that.
    3. The score is how much of the original's up and down your line follows.
       A flat voice follows none of it, so it gets about 0.
    4. Staying silent where the original has a voice lowers the score.
  */
  function matchScore(r, u) {
    const late = lateness(r, u);
    // Moves your line by the time you were late, then compares.
    const moved = Array.from(r, (_, i) => (u[i + late] === undefined ? NaN : u[i + late]));
    const found = scoreAt(r, moved);
    if (!found) return null;
    found.late = late;
    found.pairs = found.pairs.map(([i, j]) => [i, j + late]).filter(p => p[1] >= 0 && p[1] < u.length);
    return found;
  }

  // The delay, in steps, at which the two lines agree best.
  function lateness(r, u) {
    const level = list => median(list.filter(v => v === v));
    const shift = level(u) - level(r);
    let best = 0, least = Infinity;
    for (let k = -LATE; k <= LATE; k++) {
      let cost = 0;
      for (let i = 0; i < r.length; i++) {
        const a = r[i], b = u[i + k];
        const hasA = a === a, hasB = b !== undefined && b === b;
        cost += hasA && hasB ? Math.min(Math.abs(b - shift - a), FAR) / FAR : (hasA || hasB ? 1 : 0);
      }
      cost *= 1 + 0.004 * Math.abs(k);     // when it makes no difference, stay close to zero
      if (cost < least) { least = cost; best = k; }
    }
    return best;
  }

  function scoreAt(r, u) {
    const rv = r.filter(v => v === v), uv = u.filter(v => v === v);
    if (rv.length < 8 || uv.length < 8) return null;
    let shift = median(uv) - median(rv), pairs;
    for (let pass = 0; pass < 4; pass++) {
      pairs = lineUp(r, u, shift);
      const gaps = [];
      for (const [i, j] of pairs) if (r[i] === r[i] && u[j] === u[j]) gaps.push(u[j] - r[i]);
      if (!gaps.length) return null;
      const next = median(gaps);
      if (Math.abs(next - shift) < 0.02) break;
      shift = next;
    }
    /*
      Every moment of the original gets a mark: 1 when you are within half a semitone, 0 from 3 semitones.
      So one big miss costs no more than its own moment. A flat voice also gets some marks by luck,
      so the score goes down when yours are not clearly better than those.
    */
    const mark = d => Math.max(0, Math.min(1, 1 - (d - 0.5) / 2.5));
    const middle = median(rv);
    const sum = new Float64Array(r.length), hits = new Uint16Array(r.length);
    for (const [i, j] of pairs) {
      if (!(r[i] === r[i] && u[j] === u[j])) continue;
      sum[i] += mark(Math.abs(u[j] - shift - r[i]));
      hits[i]++;
    }
    let good = 0, flat = 0, covered = 0;
    for (let i = 0; i < r.length; i++) if (hits[i]) { good += sum[i] / hits[i]; flat += mark(Math.abs(r[i] - middle)); covered++; }
    good /= covered;
    flat /= covered;
    const better = Math.max(0, (good - flat) / Math.max(1 - flat, 0.2));
    const cover = Math.min(1, covered / rv.length / 0.85);
    return { score: Math.round(100 * good * Math.min(1, better / 0.6) * cover), shift, pairs };
  }

  // Gaps of 0.35 s or more between the first and the last sound.
  function pauses(sounding, from, to) {
    let count = 0, seconds = 0, gap = 0, begun = false;
    for (let i = from; i < to; i++) {
      if (sounding[i]) {
        if (begun && gap * FRAME_SEC >= 0.35) { count++; seconds += gap * FRAME_SEC; }
        begun = true; gap = 0;
      } else gap++;
    }
    return { count, seconds };
  }

  /*
    Speed is an estimate. Words are not understood here, so it counts the
    beats you can hear (loudness rising and falling, close to syllables)
    for each second of sound, pauses left out.
  */
  function beats(a, from, to) {
    const DIP = 2;                         // a beat ends when the vowels drop by 2 dB
    const at = i => (a.fine[i - 1] + a.fine[i] + a.fine[i + 1]) / 3;
    const hasTone = i => {
      const f = i >> 1;
      if (!a.sounding[f]) return false;
      for (let j = Math.max(0, f - 1); j <= f + 1; j++) if (a.semis[j] === a.semis[j] && j < a.count) return true;
      return false;
    };
    let count = 0, low = 0, top = -Infinity, climbing = true, tone = false;
    for (let i = from * 2 + 1; i < to * 2 - 1; i++) {
      const v = at(i);
      if (climbing) {
        if (v > top) { top = v; tone = hasTone(i); }
        else if (v < top - DIP) { if (tone) count++; climbing = false; low = v; }
      } else if (v < low) low = v;
      else if (v > low + DIP) { climbing = true; top = v; tone = hasTone(i); }
    }
    if (climbing && tone) count++;
    let time = 0;
    for (let f = from; f < to; f++) time += a.sounding[f] * FRAME_SEC;
    return { count, perSecond: time > 0 ? count / time : 0 };
  }

  function level(a, from, to) {
    const v = [];
    for (let i = from; i < to; i++) if (a.semis[i] === a.semis[i]) v.push(a.db[i]);
    return median(v);
  }

  /*
    Loudness, speed and pauses of one recording. The live "More info" row and
    the result screen both use this, so they show the same numbers.
  */
  function describe(a, from = 0, to = a.count) {
    return { loudness: level(a, from, to), speed: beats(a, from, to), pauses: pauses(a.sounding, from, to) };
  }

  // Keeps those numbers ready while you speak.
  class LiveNumbers {
    constructor() { this.db = []; this.vowels = new Vowels(); this.gone = 0; }

    // The first n samples of x were thrown away.
    forget(n) { this.gone += n; this.vowels.done -= n; }

    // x holds n samples so far.
    add(x, n) {
      const at = () => this.db.length * HOP - this.gone;
      while (at() + 1.5 * HOP <= n) this.db.push(loudness(x, at() - HOP / 2, 2 * HOP));
      this.vowels.add(x, n);
    }

    now() { return this.db.length ? this.db[this.db.length - 1] : -100; }

    read(semis) {
      const count = Math.min(this.db.length, semis.length, this.vowels.fine.length >> 1);
      if (count < 10) return null;
      const db = this.db.slice(0, count);
      // A live pitch arrives one frame late, and is cleaned like a finished recording.
      semis = Float32Array.from({ length: count }, (_, i) => (i + 1 < semis.length ? semis[i + 1] : NaN));
      tidy(semis);
      return describe({ semis, db, fine: this.vowels.fine, sounding: notSilent(db), count });
    }
  }

  // Compares your recording with the same stretch of the original.
  function compare(original, yours, firstFrame, lastFrame) {
    const to = Math.min(lastFrame, firstFrame + yours.count);
    const match = matchScore(thin(original.semis, firstFrame, to), thin(yours.semis, 0, yours.count));
    if (!match) return null;
    return {
      score: match.score,
      shift: match.shift,
      late: match.late * STEP,             // in frames
      pairs: match.pairs.map(([i, j]) => [i * STEP + firstFrame, j * STEP]),
      original: describe(original, firstFrame, to),
      yours: describe(yours),
    };
  }

  const api = { RATE, HOP, FRAME_SEC, analyse, describe, compare, matchScore, LiveReader, LiveNumbers, RUMBLE_HZ, RUMBLE_Q, cutRumble, loudness, median, percentile };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Pitch = api;
})(typeof self !== 'undefined' ? self : this);
