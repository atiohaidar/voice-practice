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

  /*
    What the voice does, in words: a list of { from, to, word } in frames, with the word 'hold', 'up',
    'down' or 'wavy'.
    Up, down and hold: the line is cut into as few straight pieces as still follow it. A piece that
    changes by less than 1.5 semitones is a hold.
    Wavy: up and down at least 5 times in a row on one long sound. Speech also moves with every syllable,
    but between syllables it gets softer, so a clear dip in the loudness ends the sound.
  */
  const EVERY = 2;                   // frames in a step
  const BEND = 1.2;                  // how much closer a piece must follow the line to be worth it
  function moves(semis, db) {
    const out = [];
    const waves = wavy(semis, db);
    for (const [from, to] of voiced(semis, frames(0.2))) {
      let at = from;
      for (let [a, b] of waves.filter(w => w[0] >= from && w[1] <= to)) {
        if (a - at < frames(0.16)) a = at;         // too little left for a word of its own
        if (to - b < frames(0.16)) b = to;
        straight(semis, at, a, out);
        out.push({ from: a, to: b, word: 'wavy' });
        at = b;
      }
      straight(semis, at, to, out);
    }
    // A hold too short to notice between two moves belongs to them.
    for (let i = out.length - 2; i > 0; i--) {
      const [a, b, c] = [out[i - 1], out[i], out[i + 1]], moving = v => v.word === 'up' || v.word === 'down';
      if (b.word !== 'hold' || b.to - b.from > frames(0.25) || !moving(a) || !moving(c) || b.from - a.to > 1 || c.from - b.to > 1) continue;
      if (a.word === c.word) { a.to = c.to; out.splice(i, 2); }
      else { a.to = c.from = Math.round((b.from + b.to) / 2); out.splice(i, 1); }
    }
    return out;
  }

  // Stretches of voice. Gaps up to `gap` frames do not end one.
  function voiced(semis, gap) {
    const out = [];
    let begin = -1, last = -1;
    for (let i = 0; i <= semis.length; i++) {
      const on = i < semis.length && semis[i] === semis[i];
      if (on) { if (begin < 0) begin = i; last = i; }
      else if (begin >= 0 && (i === semis.length || i - last > gap)) { out.push([begin, last + 1]); begin = -1; }
    }
    return out;
  }

  function straight(semis, from, to, out) {
    if (to - from < frames(0.16)) return;
    const t = [], y = [];
    for (let i = from; i + EVERY <= to; i += EVERY) {
      const v = semis.slice(i, i + EVERY).filter(s => s === s);
      if (v.length) { t.push(i + EVERY / 2); y.push(v.reduce((a, b) => a + b, 0) / v.length); }
    }
    const n = y.length, longest = Math.round(frames(4) / EVERY), least = Math.round(frames(0.16) / EVERY);
    if (n < least) return;
    // Sums, so the best straight line through any piece takes one step to find.
    const S = [0, 1, 2, 3, 4].map(() => new Float64Array(n + 1));
    for (let i = 0; i < n; i++) [t[i] - from, y[i], (t[i] - from) ** 2, (t[i] - from) * y[i], y[i] ** 2].forEach((v, k) => { S[k][i + 1] = S[k][i] + v; });
    const fit = (a, b) => {
      const m = b - a, [st, sy, tt, ty, yy] = S.map(s => s[b] - s[a]);
      const sxx = tt - st * st / m, sxy = ty - st * sy / m, slope = sxx > 0 ? sxy / sxx : 0;
      return { slope, level: sy / m, miss: Math.max(0, yy - sy * sy / m - slope * sxy) };
    };
    const cost = new Float64Array(n + 1).fill(Infinity), back = new Int32Array(n + 1);
    cost[0] = 0;
    for (let b = least; b <= n; b++) for (let a = Math.max(0, b - longest); a <= b - least; a++) {
      if (cost[a] === Infinity) continue;
      const c = cost[a] + Math.min(fit(a, b).miss, 40) + BEND;
      if (c < cost[b]) { cost[b] = c; back[b] = a; }
    }
    const pieces = [];
    for (let b = n; b > 0; b = back[b]) pieces.unshift([back[b], b]);
    for (const [a, b] of pieces) {
      const { slope, level } = fit(a, b), change = slope * (t[b - 1] - t[a]), seconds = (t[b - 1] - t[a]) * Pitch.FRAME_SEC;
      const word = Math.abs(change) < 1.5 || Math.abs(change) / seconds < 0.8 ? 'hold' : change > 0 ? 'up' : 'down';
      let last = out[out.length - 1];
      const near = last && last.to >= (a ? Math.round(t[a] - EVERY / 2) : from) - 1, step = near && last.word === 'hold' && word === 'hold' ? level - last.level : 0;
      const begin = a ? Math.round(t[a] - EVERY / 2) : from, end = b < n ? Math.round(t[b] - EVERY / 2) : to;
      if (Math.abs(step) >= 1.5) {                 // from one hold straight to another height
        const side = Math.min(frames(0.12), Math.floor((last.to - last.from) / 3), Math.floor((end - begin) / 3));
        last.to -= side;
        out.push({ from: last.to, to: begin + side, word: step > 0 ? 'up' : 'down' });
        out.push({ from: begin + side, to: end, word, level });
      } else if (near && last.word === word) { last.to = end; last.level = level; }
      else out.push({ from: begin, to: end, word, level });
    }
  }

  function wavy(semis, db) {
    const out = [];
    for (const [from, to] of voiced(semis, 6)) {
      if (to - from < frames(0.5)) continue;
      const get = (list, i, r) => { let s = 0, n = 0; for (let k = Math.max(from, i - r); k <= Math.min(to - 1, i + r); k++) if (list[k] === list[k]) { s += list[k]; n++; } return s / n; };
      const line = Array.from({ length: to - from }, (_, i) => get(semis, from + i, 1) - get(semis, from + i, 14));
      // The tops and bottoms: every turn of at least 0.8 semitone.
      const turns = [];
      let hi = 0, lo = 0, way = 0;
      for (let i = 0; i < line.length; i++) {
        if (line[i] > line[hi]) hi = i;
        if (line[i] < line[lo]) lo = i;
        if (way >= 0 && line[hi] - line[i] >= 0.8) { turns.push(hi); way = -1; lo = i; }
        else if (way <= 0 && line[i] - line[lo] >= 0.8) { turns.push(lo); way = 1; hi = i; }
      }
      const softer = (a, b) => { let low = Infinity; for (let i = a; i <= b; i++) low = Math.min(low, db[from + i]); return Math.min(Math.max(db[from + a], get(db, from + a, 3)), Math.max(db[from + b], get(db, from + b, 3))) - low; };
      let begin = 0;
      for (let k = 1; k <= turns.length; k++) {
        const gap = k < turns.length ? (turns[k] - turns[k - 1]) * Pitch.FRAME_SEC : 9;
        if (gap >= 0.05 && gap <= 0.45 && softer(turns[k - 1], turns[k]) < 5) continue;
        if (k - begin >= 5) {
          // A rise or fall next to the waves is not one of them: it takes clearly longer.
          let a = begin, b = k - 1;
          const steps = turns.slice(a + 1, k).map((t, n) => t - turns[a + n]), usual = Pitch.median(steps);
          while (b - a > 3 && turns[a + 1] - turns[a] > 1.6 * usual) a++;
          while (b - a > 3 && turns[b] - turns[b - 1] > 1.6 * usual) b--;
          const swings = turns.slice(a + 1, b + 1).map((t, n) => Math.abs(line[t] - line[turns[a + n]]));
          if (Pitch.median(swings) >= 1.2) out.push([from + turns[a], from + turns[b] + 1]);
        }
        begin = k;
      }
    }
    return out;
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
    const mine = phrases(yours), theirs = phrases(original), late = [], length = [];
    let next = 0;
    for (const [n, [from, to]] of theirs.entries()) {
      let best = -1;
      for (let k = next; k < mine.length; k++) {
        const gap = Math.abs(mine[k][0] - from - about);
        if (gap <= frames(0.8) && (best < 0 || gap < Math.abs(mine[best][0] - from - about))) best = k;
      }
      if (best < 0) continue;
      next = best + 1;
      late.push((mine[best][0] - from) * FRAME);
      // Two phrases heard as one, in a room that echoes, say nothing about how long you held them.
      const joined = theirs[n + 1] && mine[best][1] > theirs[n + 1][0] + about + frames(0.1);
      const split = mine[best + 1] && mine[best + 1][0] < to + about - frames(0.1);
      if (!joined && !split) length.push((mine[best][1] - mine[best][0]) / (to - from));
    }
    return late.length ? { late: Pitch.median(late), length: length.length ? Pitch.median(length) : null, count: late.length } : null;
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
      if (tone.length > 1) list.push({ at: h.at >> 1, louder: h.top, longer: Math.log(r - l + 4), higher: Pitch.percentile(tone, 0.9), points: 0, why: [] });
    }
    if (list.length < 4) return [];
    for (const what of ['louder', 'longer', 'higher']) {
      const extra = list.map(b => {
        const near = list.filter(c => c !== b && Math.abs(c.at - b.at) < frames(3)).map(c => c[what]);
        return near.length > 1 ? b[what] - Pitch.median(near) : 0;
      });
      // In a flat recording nothing stands out, so small differences don't count as big ones.
      const usual = Math.max({ louder: 3, longer: 0.25, higher: 1 }[what], Math.sqrt(mean(extra.map(v => v * v))));
      list.forEach((b, i) => { b.points += Math.max(-2, Math.min(3, extra[i] / usual)); if (extra[i] >= 0.6 * usual) b.why.push([what, extra[i] / usual]); });
    }
    return list;
  }

  // The clearest ones: at least 0.8 s apart and not more than one in 2 seconds. `at` is in frames, `why` has
  // what makes it strong, the most important first: louder, longer or higher than the parts around it.
  function standOut(a) {
    const out = [];
    for (const b of bumps(a).sort((p, q) => q.points - p.points)) {
      if (b.points < 2.5 || out.length >= Math.max(1, a.count * FRAME / 2)) break;
      if (out.every(o => Math.abs(o.at - b.at) >= frames(0.8))) out.push({ at: b.at, why: b.why.sort((p, q) => q[1] - p[1]).map(w => w[0]) });
    }
    return out.sort((p, q) => p.at - q.at);
  }

  // For every part that stands out in the original: does it stand out in yours too? null when you were silent there.
  function sameStress(marks, yours, pairs) {
    const mine = bumps(yours);
    return marks.map(({ at: m }) => {
      const there = pairs.filter(([i]) => Math.abs(i - m) <= 2).map(p => p[1]);
      if (!mine.length || !there.some(j => yours.semis[j] === yours.semis[j])) return null;
      const at = Pitch.median(there), near = mine.filter(b => Math.abs(b.at - at) <= frames(0.16));
      return near.some(b => b.points > 1.5);
    });
  }

  /*
    Cuts a recording into pieces to learn one by one, as [from, to] in frames. A cut goes where the voice
    is silent or softest, so mostly at a breath. Pieces of 2 to 6 seconds are best to remember.
  */
  function pieces(semis, db) {
    const n = semis.length, soft = evened(db), top = Pitch.percentile(Array.from(db).filter((_, i) => semis[i] === semis[i]), 0.95);
    const near = frames(0.2), cuts = [0];
    for (let i = near; i < n - near; i++) {
      let least = true;
      for (let k = i - near; k <= i + near && least; k++) if (soft[k] < soft[i] || (soft[k] === soft[i] && k < i)) least = false;
      if (least) cuts.push(i);
    }
    cuts.push(n);
    // How bad a cut is: nothing in real silence, a lot in the middle of a loud sound.
    const bad = cuts.map((c, k) => (k === 0 || k === cuts.length - 1 ? 0 : Math.max(0, 1 - Math.max(0, top - soft[c]) / 25) * 6));
    const wrong = seconds => (seconds < 2 ? (2 - seconds) * 2.5 : seconds > 6 ? (seconds - 6) * 0.8 : Math.abs(seconds - 4) * 0.1);
    const cost = new Float64Array(cuts.length).fill(Infinity), back = new Int32Array(cuts.length);
    cost[0] = 0;
    for (let b = 1; b < cuts.length; b++) for (let a = b - 1; a >= 0; a--) {
      const seconds = (cuts[b] - cuts[a]) * FRAME;
      if (seconds > 15 && a < b - 1) break;
      const c = cost[a] + bad[b] + wrong(seconds) + 0.3;
      if (c < cost[b]) { cost[b] = c; back[b] = a; }
    }
    const out = [];
    for (let b = cuts.length - 1; b > 0; b = back[b]) out.unshift([cuts[back[b]], cuts[b]]);
    // The silence around a piece is not part of it. A piece without a voice is nothing to learn.
    return out.map(([a, b]) => {
      let from = a, to = b;
      while (from < b && semis[from] !== semis[from]) from++;
      while (to > from && semis[to - 1] !== semis[to - 1]) to--;
      return to - from < frames(0.4) ? null : [Math.max(a, from - frames(0.15)), Math.min(b, to + frames(0.15))];
    }).filter(Boolean);
  }

  /*
    Lines the two up in time like the score does, but here a sound may be held up to 3 seconds longer or
    shorter. Returns pairs of frames [original, yours].
  */
  function pairUp(original, yours, shift, late) {
    const EVERY = 2, n = Math.ceil(original.length / EVERY), m = Math.ceil(yours.length / EVERY), band = Math.round(frames(3) / EVERY), w = 2 * band + 1;
    const move = new Uint8Array(n * w), off = Math.round(late / EVERY);
    let prev = new Float64Array(w).fill(Infinity);
    for (let i = 0; i < n; i++) {
      const cur = new Float64Array(w).fill(Infinity), a = original[i * EVERY];
      for (let k = 0; k < w; k++) {
        const j = i + off - band + k;
        if (j < 0 || j >= m) continue;
        const b = yours[j * EVERY] - shift, hasA = a === a, hasB = b === b;
        const cost = hasA && hasB ? Math.min(Math.abs(a - b), 6) / 6 : hasA || hasB ? 0.7 : 0;
        let best = i === 0 ? 0.02 * j : Infinity, dir = 3;
        if (i && prev[k] < best) { best = prev[k]; dir = 0; }
        if (i && k + 1 < w && prev[k + 1] + 0.05 < best) { best = prev[k + 1] + 0.05; dir = 1; }
        if (k && cur[k - 1] + 0.05 < best) { best = cur[k - 1] + 0.05; dir = 2; }
        cur[k] = best + cost;
        move[i * w + k] = dir;
      }
      prev = cur;
    }
    let k = -1;                        // what you do after the end costs nothing
    for (let q = 0; q < w; q++) if (prev[q] < Infinity && (k < 0 || prev[q] < prev[k])) k = q;
    const pairs = [];
    for (let i = n - 1; i >= 0 && k >= 0;) {
      pairs.push([i * EVERY, (i + off - band + k) * EVERY]);
      const dir = move[i * w + k];
      if (dir === 3) break;
      if (dir === 0) i--; else if (dir === 1) { i--; k++; } else k--;
    }
    return pairs.reverse();
  }

  /*
    Held sounds that you hold clearly shorter or longer: [{ from, to, theirs, yours }], the times in seconds,
    the biggest difference first. Only where you are at the right height, otherwise it can't be known
    which sound of yours belongs to it.
  */
  function lengths(original, yours, shift, late, words) {
    const pairs = pairUp(original, yours, shift, late), out = [];
    // A voice that goes another way says nothing about lengths, that is wrong first.
    const near = pairs.filter(([i, j]) => original[i] === original[i] && yours[j] === yours[j]).map(([i, j]) => Math.abs(yours[j] - shift - original[i]));
    if (near.filter(d => d < 1.5).length < 0.6 * near.length) return out;
    const at = i => { const p = pairs.find(q => q[0] >= i) || pairs[pairs.length - 1]; return p ? p[1] : 0; };
    const voice = (list, a, b) => { let n = 0; for (let i = Math.max(0, a); i < b && i < list.length; i++) if (list[i] === list[i]) n++; return n * FRAME; };
    let end = original.length;
    while (end > 0 && original[end - 1] !== original[end - 1]) end--;
    for (const { from, to, word } of words) {
      if (word === 'up' || word === 'down' || to - from < frames(0.4)) continue;
      const there = pairs.filter(([i]) => i >= from && i < to);
      const both = there.filter(([i, j]) => original[i] === original[i] && yours[j] === yours[j]);
      if (both.length < 5 || Pitch.median(both.map(([i, j]) => Math.abs(yours[j] - shift - original[i]))) > 1) continue;
      let last = both[both.length - 1][1] + 2;
      if (to >= end - frames(0.1)) {               // the last sound: yours may go on after the original has ended
        for (let j = last; j < yours.length && j - last <= frames(0.1); j++) if (Math.abs(yours[j] - shift - original[both[both.length - 1][0]]) < 1.5) last = j + 1;
      }
      const mine = (last - both[0][1]) * FRAME, theirs = (to - from) * FRAME, more = mine - theirs;
      // There must really be less or more voice around here. Otherwise you held it, but at another height.
      const a = Math.max(0, from - frames(0.6)), b = Math.min(end, to + frames(0.6));
      const change = voice(yours, at(a), to >= end - frames(0.1) ? last : at(b)) - voice(original, a, b);
      if (change * Math.sign(more) < 0.6 * Math.abs(more)) continue;
      const clear = Math.abs(more) >= 0.6 ? 1.2 : 1.33;
      if (Math.abs(more) >= 0.3 && mine > theirs * 0.2 && (mine < theirs / clear || mine > theirs * clear)) out.push({ from, to, theirs, yours: mine });
    }
    return out.sort((a, b) => Math.abs(b.yours - b.theirs) - Math.abs(a.yours - a.theirs));
  }

  /*
    The one thing to change first: { text, from, to } with the place in frames of the original, or null when
    nothing is clearly different. `words` is what the original does, see moves. Every moment of the original
    is compared with the moment of yours that belongs to it (`pairs`, from the score), at the same height.
  */
  function advice(original, yours, shift, late, words, pairs) {
    const held = lengths(original, yours, shift, late, words);
    // The pairs of the score only bend 0.4 s, too little when all of yours is slower or quicker.
    const voice = list => list.reduce((n, v) => n + (v === v), 0);
    if (held.length || Math.abs(voice(yours) / voice(original) - 1) > 0.06) pairs = pairUp(original, yours, shift, late);
    const n = original.length, sum = new Float64Array(n), many = new Uint16Array(n);
    for (const [i, j] of pairs) if (original[i] === original[i] && yours[j] === yours[j]) { sum[i] += yours[j] - shift; many[i]++; }
    const mine = Float32Array.from(sum, (v, i) => (many[i] ? v / many[i] : NaN));
    const found = [], add = (weight, text, from, to) => found.push({ weight, text, from, to });
    // `pairs` skips frames, so a neighbour also counts as heard.
    const heard = i => { for (let k = Math.max(0, i - 6); k <= i + 6 && k < n; k++) if (many[k]) return true; return false; };
    let begin = -1, last = -1;
    for (let i = 0; i <= n; i++) {
      if (i < n && original[i] === original[i] && !heard(i)) { if (begin < 0) begin = i; last = i; }
      else if (begin >= 0 && (i === n || heard(i) || i - last > frames(0.3))) {
        const long = (last + 1 - begin) * FRAME;
        if (long >= 0.35) add(long * 4, 'your voice was not heard. Keep it going.', begin, last + 1);
        begin = -1;
      }
    }
    const some = (list, a, b) => Array.from(list.slice(a, b)).filter(v => v === v);
    for (const { from, to, word } of words) {
      const o = [], m = [];
      for (let i = from; i < to; i++) if (many[i]) { o.push(original[i]); m.push(mine[i]); }
      if (o.length < 3 || o.length < 0.3 * some(original, from, to).length / 4) continue;
      const seconds = (to - from) * FRAME, end = Math.max(1, Math.round(o.length / 4));
      const change = list => Pitch.median(list.slice(-end)) - Pitch.median(list.slice(0, end));
      const width = list => Pitch.percentile(list, 0.95) - Pitch.percentile(list, 0.05);
      if (word === 'up' || word === 'down') {
        const way = word === 'up' ? 1 : -1, theirs = change(o) * way, you = change(m) * way, less = theirs - you;
        if (less >= 1.2 && you < 0.65 * theirs) add(less, 'go ' + word + (you < 0.25 * theirs ? '. Yours stayed about the same.' : ' more.'), from, to);
        else if (less <= -1.8 && you > 1.5 * theirs) add(-less * 0.7, 'go ' + word + ' less.', from, to);
      } else if (word === 'wavy') {
        if (width(m) < 0.5 * width(o)) add((width(o) - width(m)) * 0.8, 'let your voice wave more.', from, to);
      } else if (seconds >= 0.4) {
        const off = Pitch.median(m.map((v, k) => v - o[k]));
        if (Math.abs(off) >= 1.2) add(Math.abs(off) * Math.min(1.3, 0.6 + seconds / 2), off > 0 ? 'you are too high. Go lower.' : 'you are too low. Go higher.', from, to);
        else if (width(m) > width(o) + 1.8) add((width(m) - width(o)) * 0.6, 'keep your voice steady.', from, to);
      }
    }
    for (const v of held) {
      const more = v.yours - v.theirs, times = 'Yours was ' + v.yours.toFixed(1) + ' s, the original is ' + v.theirs.toFixed(1) + ' s.';
      add(1 + Math.abs(more) * 2.5, (more < 0 ? 'too short. Hold it longer. ' : 'too long. Hold it shorter. ') + times, v.from, v.to);
    }
    if (!found.length) return null;
    const best = found.reduce((a, b) => (b.weight > a.weight ? b : a)), at = (best.from + best.to) / 2 / n;
    return { text: (at < 0.33 ? 'At the start, ' : at < 0.67 ? 'In the middle, ' : 'Near the end, ') + best.text, from: best.from, to: best.to };
  }

  // Range: between which heights the voice is 96% of the time, so stray points do not count.
  function range(semis) {
    const v = Array.from(semis).filter(s => s === s);
    return v.length < frames(1) ? null : { low: Pitch.percentile(v, 0.02), high: Pitch.percentile(v, 0.98) };
  }

  const api = { phrases, tune, timing, longNotes, breath, range, offPath, standOut, sameStress, levels, evened, gain, shape, moves, pieces, advice, lengths, pairUp };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Measure = api;
})(typeof self !== 'undefined' ? self : this);
