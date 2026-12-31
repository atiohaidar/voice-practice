/* Draws the voices. Higher on the graph means a higher voice. */
(function () {
  'use strict';

  const PER_SECOND = 40;     // width of one second when a long recording scrolls
  const TIGHT = 26;          // a recording that fits at this width is shown whole
  const NOW_AT = 0.38;       // where "now" sits when scrolling, so the next part is visible
  const FREE_AT = 0.82;      // the same without an original, because there is no next part
  const TOP = 20, FOOT = 34, LEFT = 82, SIDE = 14;
  const CLOSEST = 6;         // how far you can zoom in
  const WIDEST = 0.25;       // and out: further than this, speech is only a grey block
  const LEAST = 14;          // semitones from the bottom to the top, at least
  const START = 18;          // the same while you speak without an original
  const HILLS = 30;          // decibels from the bottom to the top of the loudness graph
  const STEPS = 8;           // shades between a soft and a loud part
  const WORD = { up: 'Up', down: 'Down', hold: 'Hold', wavy: 'Wavy' };
  const SIGN = { up: '↑', down: '↓', hold: '–', wavy: '~' };
  const WEIGHT = Array.from({ length: 17 }, (_, i) => Math.exp(-((i - 8) ** 2) / 18));

  class Graph {
    // `map` is the small picture of the whole recording under the graph.
    constructor(canvas, map) {
      this.canvas = canvas;
      this.map = map;
      this.ctx = canvas.getContext('2d');
      this.view = { at: 0 };
      this.zoom = 1;
      this.how = 'below';      // where the loudness is: 'below' the line, on the 'line', or 'off'
      this.size();
      if (window.ResizeObserver) new ResizeObserver(() => { this.size(); this.draw(); }).observe(canvas);
      const dark = window.matchMedia && matchMedia('(prefers-color-scheme: dark)');
      if (dark && dark.addEventListener) dark.addEventListener('change', () => { this.colours(); this.draw(); });
      this.colours();
    }

    colours() {
      const css = getComputedStyle(document.documentElement);
      const get = (name, other) => css.getPropertyValue(name).trim() || other;
      this.c = {
        original: get('--original', '#A9A9A0'), loud: get('--loud', '#7A6FE6'), yours: get('--yours', '#2E5A4C'), off: get('--off', '#96620A'),
        text: get('--text', '#292925'), muted: get('--muted', '#6B6B64'),
        border: get('--border', '#DADAD3'), surface: get('--surface', '#FCFCFA'), page: get('--bg', '#F4F4F0'),
      };
      // The line and its word have the same colour. A hold stays grey.
      this.move = {}; this.word = { hold: this.c.muted };
      for (const w of ['up', 'down', 'wavy']) { this.move[w] = get('--' + w, this.c.original); this.word[w] = get('--' + w + '-word', this.c.text); }
      // From soft to loud: grey turns purple. Green and yellow already mean on and off the path.
      const parts = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
      const soft = parts(this.c.original), loud = parts(this.c.loud);
      this.shades = Array.from({ length: STEPS + 1 }, (_, k) => 'rgb(' + soft.map((v, i) => Math.round(v + (loud[i] - v) * k / STEPS)).join(',') + ')');
      this.picture = null;
    }

    size() {
      const box = this.canvas.getBoundingClientRect();
      const scale = window.devicePixelRatio || 1;
      this.w = box.width || 340;
      this.h = box.height || 300;
      this.canvas.width = Math.round(this.w * scale);
      this.canvas.height = Math.round(this.h * scale);
      this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
      this.picture = null;
    }

    // `semis` is the original line, `seconds` its length, `frame` the seconds per point.
    // `heights` keeps the scale of the whole recording when only a part is loaded.
    load(semis, seconds, frame, heights) {
      this.semis = this.smooth(semis, 0, semis.length);
      this.tidy(this.semis);
      this.seconds = seconds;
      this.frame = frame;
      this.free = false;
      [this.lo, this.hi] = heights || this.range(this.semis);
      this.still = null;
      this.view = { at: 0 };
      this.picture = null;
    }

    // For speaking without an original: only your line, on an endless graph.
    loadFree(frame) {
      this.semis = [];
      this.still = null;
      this.frame = frame;
      this.free = true;
      this.lo = this.hi = null;
      this.view = { at: 0 };
    }

    // The free recording is over, so its length is known. The heights stay as they were while you spoke,
    // unless something would not fit.
    endFree(yours, seconds) {
      this.free = false;
      this.seconds = seconds;
      this.picture = null;
      const path = this.smooth(yours, 0, yours.length);
      this.tidy(path);
      const [lo, hi] = this.range(path.some(s => s === s) ? path : yours);
      this.lo = this.toLo = this.lo === null ? lo : Math.min(this.lo, lo);
      this.hi = this.toHi = this.lo === null || this.hi === null ? hi : Math.max(this.hi, hi);
    }

    /*
      The lowest and highest point to show, for the whole recording. This never changes while it plays or
      when you zoom, so the same height on the screen is always the same height of the voice.
      Everything fits, except stray points far from the rest. The least is LEAST semitones, so a flat voice
      also looks flat.
    */
    range(semis) {
      const v = Array.from(semis).filter(s => s === s);
      const lo = Math.max(Pitch.percentile(v, 0), Pitch.percentile(v, 0.02) - 5);
      const hi = Math.min(Pitch.percentile(v, 1), Pitch.percentile(v, 0.98) + 5);
      const room = Math.max(1, (LEAST - (hi - lo)) / 2);
      return [lo - room, hi + room];
    }

    // Leaves out bits of the path under 0.16 s. They look like loose dots and nobody can follow them.
    tidy(semis) {
      for (let i = 0; i < semis.length; i++) {
        if (semis[i] !== semis[i]) continue;
        let end = i;
        while (end < semis.length && semis[end] === semis[end]) end++;
        if (end - i < 8) semis.fill(NaN, i, end);
        i = end;
      }
    }

    /*
      The line that is drawn, only for the eye: small shakes are evened out and gaps of up to 0.2 s
      are filled. The score and the numbers use the real line.
    */
    smooth(semis, from, to) {
      const out = new Float32Array(to - from).fill(NaN);
      let before = -99, after = -1;
      for (let i = from - 1; i >= 0 && i > from - 12; i--) if (semis[i] === semis[i]) { before = i; break; }
      for (let i = from; i < to; i++) {
        if (semis[i] === semis[i]) before = i;
        else {
          if (after < i) { after = i + 1; while (after < semis.length && after < i + 12 && semis[after] !== semis[after]) after++; }
          if (after >= semis.length || semis[after] !== semis[after] || after - before > 11) continue;
        }
        let sum = 0, all = 0;
        for (let k = -8; k <= 8; k++) {
          const s = semis[i + k];
          if (s === s && s !== undefined) { sum += WEIGHT[k + 8] * s; all += WEIGHT[k + 8]; }
        }
        out[i - from] = sum / all;
      }
      return out;
    }

    // While you speak without an original, nobody knows yet how high and low you will go. It starts with
    // room for normal speech, and only gets wider when your voice stays outside for 0.3 s in all.
    follow(yours) {
      const v = yours.filter(s => s === s).sort((a, b) => a - b), some = 15;
      if (v.length < some) return;
      if (this.lo === null) {
        const middle = Pitch.median(v);
        this.lo = this.toLo = middle - START / 2;
        this.hi = this.toHi = middle + START / 2;
      }
      if (v[some - 1] < this.toLo) this.toLo = v[some - 1] - 4;
      if (v[v.length - some] > this.toHi) this.toHi = v[v.length - some] + 4;
    }

    // Slides to the wider heights in about half a second.
    widen() {
      if (!this.free || this.lo === null) return;
      for (const [now, to] of [['lo', 'toLo'], ['hi', 'toHi']]) {
        this[now] += (this[to] - this[now]) * 0.12;
        if (Math.abs(this[to] - this[now]) < 0.05) this[now] = this[to];
      }
    }

    // The loudness graph is as high as the screen allows. The line stays above it.
    get hill() { return this.how === 'below' ? Math.round(Math.min(76, (this.h - 60) * 0.22)) : 0; }
    get bottom() { return FOOT + (this.hill && this.hill + 16); }

    // Room for the words above the line.
    get top() { return this.view.words ? TOP + 26 : TOP; }

    get inner() { return this.w - LEFT - SIDE; }
    get whole() { return !this.free && this.visible >= this.seconds - 0.001; }
    // Seconds on the screen.
    get visible() {
      const normal = !this.free && this.seconds * TIGHT <= this.inner ? this.seconds : this.inner / PER_SECOND;
      return this.free ? normal / this.zoom : Math.min(this.seconds, normal / this.zoom);
    }

    // Zooms in (more than 1) or out, as far as it makes sense. Returns which ways are still open.
    zoomBy(times) {
      const now = this.visible * this.zoom;                       // seconds on the screen without zoom
      const least = this.free ? WIDEST : Math.max(WIDEST, Math.min(1, (this.whole ? this.inner / PER_SECOND : now) / this.seconds));
      const from = this.whole && times > 1 ? Math.max(this.zoom, least) : this.zoom;
      this.zoom = Math.max(least, Math.min(CLOSEST, from * times));
      return { closer: this.zoom < CLOSEST - 0.001, wider: !this.whole && this.zoom > least + 0.001 };
    }

    // Seconds at the left edge for the moment being looked at.
    left(at) {
      if (this.free) return Math.max(0, at - this.visible * FREE_AT);
      if (this.whole) return 0;
      if (this.still !== null) return Math.max(0, Math.min(this.seconds - this.visible, this.still));
      return Math.max(0, Math.min(this.seconds - this.visible, at - this.visible * NOW_AT));
    }

    // Holds the view on a part that fits on the screen, so it stands still while the part plays.
    hold(part) {
      this.still = part && part[1] - part[0] < this.visible * 0.96 ? (part[0] + part[1] - this.visible) / 2 : null;
    }

    time(x) { return this.start + (x - LEFT) / this.inner * this.visible; }
    x(t) { return LEFT + (t - this.start) / this.visible * this.inner; }
    y(s) {
      const k = (s - this.lo) / (this.hi - this.lo);
      return this.h - this.bottom - Math.max(-0.04, Math.min(1.04, k)) * (this.h - this.top - this.bottom);
    }

    /*
      `loud` makes the line thicker where the voice is louder, and the path also more purple. It is
      compared with the same voice, so a quiet phone does not make everything thin. For the path this is
      known for the whole recording (loud.level, 0 to 1), so the same colour is always equally loud.
      Sounds far below the voice get a thin line, so the room does not look like a person.
    */
    line(semis, shift, width, loud, off, path, late = 0, edge = false) {
      const g = this.ctx;
      const from = Math.max(0, Math.floor((this.start + late) / this.frame) - 1);
      const to = Math.min(semis.length, Math.ceil((this.start + late + this.visible) / this.frame) + 1);
      if (to <= from) return;
      const v = path ? semis.subarray(from, to) : this.smooth(semis, from, to);
      g.lineCap = g.lineJoin = 'round';
      width *= Math.max(0.4, Math.min(1, Math.sqrt(this.zoom)));
      const skip = Math.max(1, Math.floor(0.7 / (this.frame / this.visible * this.inner)));     // zoomed out, many points share a pixel
      const thick = i => {
        if (!loud) return width;
        const k = Math.max(0, Math.min(1, (loud.db[i] - loud.top + 24) / 24));
        return width * (0.5 + 1.1 * k * k);
      };
      // One stroke goes on while the colour and the thickness stay the same, which keeps slow phones quick.
      // The purple of the loudness and the colours of the words never show together.
      const told = path && this.view.words && this.how !== 'line' ? this.view.words.filter(w => w.to > from && w.from < to) : null;
      let last = -9, px = 0, py = 0, size = 0, pen = '';
      for (let i = from; i < to; i += skip) {
        const s = v[i - from];
        if (s !== s) continue;
        const x = this.x((i + 0.5) * this.frame - late), y = this.y(s - shift);
        const joined = i - last <= skip, shade = path ? this.shade(loud, i) : 0;
        if (path) size = width * (this.how === 'line' ? 0.6 + 0.85 * shade / STEPS : 0.85);
        else { const now = thick(i); size = joined ? size + (now - size) * 0.2 : now; }        // changes smoothly
        while (told && told[0] && told[0].to <= i) told.shift();
        const move = told && told[0] && told[0].from <= i ? this.move[told[0].word] : null;
        const colour = edge ? this.c.surface : path ? move || this.shades[shade] : off && off[i] ? this.c.off : this.c.yours;
        const wide = Math.round(size * 2) / 2 + (edge ? 3 : 0), next = colour + wide;
        if (next !== pen) {
          if (pen) g.stroke();
          g.beginPath();
          g.strokeStyle = colour;
          g.lineWidth = wide;
          if (joined) g.moveTo(px, py);
          pen = next;
        }
        if (joined) g.lineTo(x, y); else { g.moveTo(x, y); g.lineTo(x + 0.01, y); }
        px = x; py = y; last = i;
      }
      if (pen) g.stroke();
    }

    // 0 to STEPS: how loud this moment of the path is.
    shade(loud, i) { return this.how === 'line' && loud && loud.level ? Math.round(loud.level[i] * STEPS) || 0 : 0; }

    /*
      The loudness on its own, as hills under the line and at the same moments. `soft` is the loudness of
      every point, evened out, and `top` is what counts as loud, the same from start to end.
      The original is filled. Yours is a line over it, or filled when there is no original.
    */
    hills(soft, top, colour, filled, late = 0) {
      const g = this.ctx, ground = this.h - FOOT;
      if (!(top === top) || !soft) return;
      const from = Math.max(0, Math.floor((this.start + late) / this.frame) - 1);
      const to = Math.min(soft.length, Math.ceil((this.start + late + this.visible) / this.frame) + 1);
      const skip = Math.max(1, Math.floor(0.7 / (this.frame / this.visible * this.inner)));
      let first = null, x = 0;
      g.beginPath();
      for (let i = from; i < to; i += skip) {
        const k = Math.max(0, Math.min(1.08, (soft[i] - top) / HILLS + 1)) ** 1.5;
        x = this.x((i + 0.5) * this.frame - late);
        if (first === null) { first = x; g.moveTo(x, ground - k * this.hill); } else g.lineTo(x, ground - k * this.hill);
      }
      if (first === null) return;
      g.lineJoin = 'round';
      if (filled) {
        g.lineTo(x, ground);
        g.lineTo(first, ground);
        g.closePath();
        g.fillStyle = colour;
        g.fill();
      } else {
        g.strokeStyle = colour;
        g.lineWidth = 2.5;
        g.stroke();
      }
    }

    // A small arrow above the parts that stand out. Yellow and open where yours did not.
    marks(list, weak) {
      const g = this.ctx;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const taken = [], words = [];                 // where arrows and words already are, and the words to write
      list.forEach(({ at: m, why }, k) => {
        const x = this.x((m + 0.5) * this.frame);
        let s = NaN;
        for (let i = Math.max(0, m - 5); i <= m + 5 && i < this.semis.length; i++) if (!(this.semis[i] <= s)) s = this.semis[i] === this.semis[i] ? this.semis[i] : s;
        if (s !== s || x < LEFT || x > this.w - SIDE) return;
        const y = Math.max(12, this.y(s) - 14), missed = weak && weak[k];
        g.beginPath();
        g.moveTo(x - 6, y - 9);
        g.lineTo(x + 6, y - 9);
        g.lineTo(x, y);
        g.closePath();
        g.lineWidth = 2;
        g.lineJoin = 'round';
        g.fillStyle = missed ? this.c.surface : this.c.text;
        g.strokeStyle = missed ? this.c.off : this.c.text;
        g.fill();
        g.stroke();
        taken.push([x - 7, y - 10, x + 7, y]);
        words.push([x, y - 9, why, missed]);
      });
      for (const w of words) this.strong(...w, taken);
    }

    // The word above that arrow, and why it is strong. Next to another one it goes higher. Without room for
    // the reason there is only the word, and without room for that only the arrow.
    strong(x, top, why, missed, taken) {
      const g = this.ctx, big = '800 13px Nunito, system-ui, sans-serif', small = '12px Inter, system-ui, sans-serif', reason = why.slice(0, 2).join(', ');
      const wide = (text, font) => { g.font = font; return g.measureText(text).width; };
      const a = wide('Strong', big), b = wide(reason, small);
      for (const lines of reason ? [2, 1] : [1]) for (const up of [0, 16, 32, 46]) {
        const w = lines === 2 ? Math.max(a, b) : a, high = lines * 14 + 2, low = top - 1 - up;
        const at = Math.max(LEFT + w / 2, Math.min(this.w - SIDE - w / 2, x));
        const box = [at - w / 2, low - high, at + w / 2, low];
        if (box[1] < 30 || taken.some(o => box[0] < o[2] + 4 && box[2] > o[0] - 4 && box[1] < o[3] && box[3] > o[1])) continue;     // the row of Up and Down is above 30
        taken.push(box);
        const row = (text, font, y, colour) => {
          g.font = font;
          g.lineWidth = 4;
          g.strokeStyle = this.c.surface;
          g.fillStyle = colour;
          g.strokeText(text, at, y);
          g.fillText(text, at, y);
        };
        if (up) { g.fillStyle = missed ? this.c.off : this.c.text; g.fillRect(x - 0.5, low, 1, top - low); }
        row('Strong', big, low - (lines === 2 ? 21 : 7), missed ? this.c.off : this.c.text);
        if (lines === 2) row(reason, small, low - 7, this.c.muted);
        return;
      }
    }

    /*
      What the voice does, in words above the line. The word of this moment is strong and stays at the
      marker. The others stand where they begin, so you see what comes next: only the moves, because grey is
      a hold. Where there is no room for a word, there is only its sign.
    */
    says(words, now) {
      const g = this.ctx, y = 18, right = this.w - SIDE;
      g.textBaseline = 'middle';
      g.textAlign = 'left';
      let pill = null;
      const at = now === null ? null : words.find(v => v.from * this.frame <= now && v.to * this.frame > now);
      if (at) {
        g.font = '800 15px Nunito, system-ui, sans-serif';
        const text = SIGN[at.word] + ' ' + WORD[at.word], w = g.measureText(text).width + 20;
        pill = { text, w, x: Math.max(LEFT - 8, Math.min(right - w + 8, this.x(now) - w / 2)) };
      }
      g.font = '13px Inter, system-ui, sans-serif';
      let free = -Infinity;
      const moving = words.filter(v => v.word !== 'hold');
      for (const [k, v] of moving.entries()) {
        const next = moving[k + 1], b = Math.min(right, next ? this.x(next.from * this.frame) - 6 : right);
        if (this.x(v.to * this.frame) < LEFT) continue;
        let x = Math.max(LEFT, free, this.x(v.from * this.frame));
        if (x > right) break;
        if (v === at) continue;
        if (pill && x < pill.x + pill.w + 8 && b > pill.x - 8) {
          if (this.x(v.from * this.frame) < pill.x) { if (g.measureText(SIGN[v.word] + ' ' + WORD[v.word]).width > pill.x - 8 - x) continue; }
          else x = pill.x + pill.w + 8;
        }
        const text = [SIGN[v.word] + ' ' + WORD[v.word], SIGN[v.word]].find(q => g.measureText(q).width <= b - x);
        if (!text) continue;
        g.fillStyle = this.word[v.word];
        g.fillText(text, x, y);
        free = x + g.measureText(text).width + 8;
      }
      if (!pill) return;
      g.fillStyle = at.word === 'hold' ? this.c.text : this.word[at.word];
      g.beginPath();
      if (g.roundRect) g.roundRect(pill.x, y - 13, pill.w, 26, 8); else g.rect(pill.x, y - 13, pill.w, 26);
      g.fill();
      g.fillStyle = this.c.surface;
      g.font = '800 15px Nunito, system-ui, sans-serif';
      g.fillText(pill.text, pill.x + 10, y + 1);
    }

    // Tells you where to go, on the other side of your point, so it does not cover the path.
    hint({ up, much }, x, y) {
      const g = this.ctx, text = (up ? '↑ ' : '↓ ') + (much ? (up ? 'Higher' : 'Lower') : (up ? 'A little higher' : 'A little lower'));
      g.font = '800 15px Nunito, system-ui, sans-serif';
      const w = g.measureText(text).width + 20, h = 28;
      const left = Math.max(LEFT, Math.min(this.w - SIDE - w, x - w / 2));
      let top = up ? y + 16 : y - 16 - h;
      top = Math.max(this.top - 16, Math.min(this.h - this.bottom - h + 6, top));
      g.fillStyle = this.c.surface;
      g.strokeStyle = this.c.off;
      g.lineWidth = 1.5;
      g.beginPath();
      if (g.roundRect) g.roundRect(left, top, w, h, 8); else g.rect(left, top, w, h);
      g.fill();
      g.stroke();
      g.fillStyle = this.c.text;
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillText(text, left + 10, top + h / 2 + 1);
    }

    // A strip under the line: strong where you looked at the camera, faint where you did not.
    eyes(spans) {
      const g = this.ctx, y = this.h - this.bottom + 7;
      for (const [from, to, looking] of spans) {
        const a = Math.max(LEFT, this.x(from)), b = Math.min(this.w - SIDE, this.x(to));
        if (b <= a) continue;
        g.globalAlpha = looking ? 0.55 : 1;
        g.fillStyle = looking ? this.c.yours : this.c.border;
        g.fillRect(a, looking ? y - 2 : y, b - a, looking ? 5 : 1);
      }
      g.globalAlpha = 1;
    }

    places() {
      const top = this.top + 8, bottom = this.h - this.bottom - 8;
      return [['High', top], ['Middle', (top + bottom) / 2], ['Low', bottom]];
    }

    // Faint lines at the words High, Middle and Low.
    levels() {
      const g = this.ctx;
      g.strokeStyle = this.c.border;
      g.lineWidth = 1;
      for (const [, at] of this.places()) {
        const y = Math.round(at) + 0.5;
        g.beginPath();
        g.moveTo(LEFT, y);
        g.lineTo(this.w - SIDE, y);
        g.stroke();
      }
    }

    // Dims what is outside the part you practise.
    dim([from, to]) {
      const g = this.ctx, a = this.x(from), b = this.x(to);
      g.fillStyle = this.c.border;
      g.globalAlpha = 0.45;
      g.fillRect(0, 0, Math.max(0, a), this.h);
      g.fillRect(b, 0, Math.max(0, this.w - b), this.h);
      g.globalAlpha = 1;
    }

    // The two ends of the part, to drag.
    grips([from, to]) {
      const g = this.ctx;
      g.fillStyle = this.c.text;
      for (const t of [from, to]) {
        const x = Math.round(this.x(t));
        g.fillRect(x - 1, 0, 2, this.h);
        g.beginPath();
        if (g.roundRect) g.roundRect(x - 5, this.top - 14, 10, 26, 5); else g.rect(x - 5, this.top - 14, 10, 26);
        g.fill();
      }
    }

    dot(x, y, r, fill, ring) {
      const g = this.ctx;
      g.beginPath();
      g.arc(x, y, r, 0, 2 * Math.PI);
      g.fillStyle = fill;
      g.fill();
      if (ring) { g.lineWidth = 2; g.strokeStyle = ring; g.stroke(); }
    }

    ring(x, y, r) {
      const g = this.ctx;
      g.beginPath();
      g.arc(x, y, r, 0, 2 * Math.PI);
      g.lineWidth = 1.5;
      g.strokeStyle = this.c.text;
      g.stroke();
    }

    /*
      The whole recording in one small picture, with the same heights and colours. Every column runs from
      the lowest to the highest point of its moment. The frame is the part you see in the graph.
    */
    small() {
      const map = this.map;
      if (!map || this.free || !this.semis) return;
      const box = map.getBoundingClientRect(), scale = window.devicePixelRatio || 1;
      if (!box.width) return;
      const w = box.width, h = box.height, v = this.view, own = !this.semis.length;
      const semis = own ? v.yours : this.semis, loud = own || this.how !== 'line' ? null : v.loudOriginal;
      if (!semis) return;
      if (!this.picture || this.picture.of !== semis || this.picture.loud !== loud || this.picture.w !== w || this.picture.h !== h) {
        const page = document.createElement('canvas');
        page.width = map.width = Math.round(w * scale);
        page.height = map.height = Math.round(h * scale);
        const g = page.getContext('2d'), many = Math.floor(w), each = this.seconds / this.frame / many;
        const y = s => 5 + (1 - Math.max(0, Math.min(1, (s - this.lo) / (this.hi - this.lo)))) * (h - 10);
        g.scale(scale, scale);
        for (let c = 0; c < many; c++) {
          let lo = Infinity, hi = -Infinity, sum = 0, n = 0;
          const from = Math.floor(c * each), to = Math.max(from + 1, Math.floor((c + 1) * each));
          for (let i = from; i < to && i < semis.length; i++) {
            const s = semis[i];
            if (s !== s) continue;
            lo = Math.min(lo, s); hi = Math.max(hi, s); sum += loud && loud.level ? loud.level[i] : 0; n++;
          }
          if (!n) continue;
          g.fillStyle = own ? this.c.yours : this.shades[Math.round(sum / n * STEPS)];
          g.fillRect(c * w / many, y(hi) - 1.25, w / many + 0.3, y(lo) - y(hi) + 2.5);
        }
        this.picture = { page, of: semis, loud, w, h };
      }
      const g = map.getContext('2d'), x = t => t / this.seconds * w;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, map.width, map.height);
      g.drawImage(this.picture.page, 0, 0);
      g.setTransform(scale, 0, 0, scale, 0, 0);
      const a = x(this.start), b = Math.max(a + 6, x(this.start + this.visible));
      g.fillStyle = this.c.page;
      g.globalAlpha = 0.7;
      if (v.part) { g.fillRect(0, 0, x(v.part[0]), h); g.fillRect(x(v.part[1]), 0, w, h); }
      g.globalAlpha = 1;
      g.strokeStyle = this.c.text;
      g.lineWidth = 1.5;
      g.beginPath();
      const left = Math.min(a, w - 6) + 1, wide = Math.min(b, w) - left - 1;
      if (g.roundRect) g.roundRect(left, 1, wide, h - 2, 4); else g.rect(left, 1, wide, h - 2);
      g.stroke();
      g.fillStyle = this.c.text;
      g.fillRect(Math.max(0, Math.min(w - 2, x(v.at || 0) - 1)), 1, 2, h - 2);
    }

    /*
      view.at     the moment to look at, in seconds
      view.done   your line is complete, so there is no dot at its end
      view.now    draws the "now" line there
      view.yours  your line, view.shift moves it to the height of the original
      view.late   moves your line back by so many seconds, onto the part you were following
      view.off    for every point of your line, 1 when it is off the path
      view.part   [from, to] in seconds, the rest is dimmed; view.grips draws its two ends
      view.marks  the parts of the path that stand out, view.weak says which of them yours missed
      view.words  what the path does: { from, to, word } in frames, see Measure.moves
      view.hint   where to go: { up, much }
      view.loud   { db, top } of your line, for its thickness
      view.loudOriginal   { level } of the path, for its thickness and colour, and { soft, top } for its hills
      view.hills  { soft, top } of your voice
    */
    draw(view) {
      if (view) this.view = view;
      if (!this.semis) return;
      const v = this.view, g = this.ctx;
      this.start = this.left(v.at || 0);
      this.widen();
      g.clearRect(0, 0, this.w, this.h);

      g.save();
      g.beginPath();
      g.rect(LEFT - 8, 0, this.inner + 16, this.h);
      g.clip();
      this.levels();
      if (v.part && v.part[1] - v.part[0] < this.seconds - 0.05) this.dim(v.part);
      if (v.grips) this.grips(v.part);
      if (v.eyes) this.eyes(v.eyes);
      if (this.how === 'below') {
        const o = this.semis.length ? v.loudOriginal : null, y = v.hills;
        if (o) this.hills(o.soft, o.top, this.c.original, true);
        if (y) this.hills(y.soft, y.top, this.c.yours, !this.semis.length, v.late);
        g.fillStyle = this.c.border;
        g.fillRect(LEFT, this.h - FOOT, this.inner, 1);
      }
      if (this.semis.length) this.line(this.semis, 0, 13, v.loudOriginal, null, true);
      if (v.now) {
        const x = Math.round(this.x(v.at));
        g.strokeStyle = this.c.text;
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(x, this.top - 6);
        g.lineTo(x, this.h - FOOT + 4);
        g.stroke();
      }
      const mine = this.how === 'line' ? v.loud : null;
      if (v.yours && this.lo !== null) {
        if (this.semis.length) this.line(v.yours, v.shift || 0, 4, mine, null, false, v.late, true);      // a light edge, to see it on purple
        this.line(v.yours, v.shift || 0, 4, mine, v.off, false, v.late);
      }
      let spot = this.h / 2;
      if (v.now) {
        const i = Math.floor(v.at / this.frame);
        const s = this.semis[i];
        if (s === s && s !== undefined) {
          const loud = v.loudOriginal, k = this.how === 'line' && loud && loud.level ? loud.level[i] : 0;
          this.dot(this.x(v.at), this.y(s), 6 + 7 * k, k > 0.02 ? this.shades[this.shade(loud, i)] : this.c.surface, this.c.surface);
          this.ring(this.x(v.at), this.y(s), 7 + 7 * k);
        }
        if (v.yours && !v.done && this.lo !== null) {
          let j = v.yours.length - 1;
          while (j > v.yours.length - 6 && v.yours[j] !== v.yours[j]) j--;
          if (v.yours[j] === v.yours[j] && j >= 0) this.dot(this.x((j + 0.5) * this.frame - (v.late || 0)), this.y(v.yours[j] - (v.shift || 0)), 6, v.off && v.off[j] ? this.c.off : this.c.yours);
          if (v.yours[j] === v.yours[j] && j >= 0) spot = this.y(v.yours[j] - (v.shift || 0));
        }
      }
      if (v.marks) this.marks(v.marks, v.weak);
      if (v.words) this.says(v.words, v.now ? v.at : null);
      if (v.hint) this.hint(v.hint, this.x(v.at - (v.late || 0)), spot);
      g.restore();

      g.fillStyle = this.c.muted;
      g.textBaseline = 'middle';
      g.textAlign = 'left';
      g.font = '14px Inter, system-ui, sans-serif';
      for (const [name, y] of this.places()) g.fillText(name, SIDE, y);
      if (this.how === 'below') { g.font = '11.5px Inter, system-ui, sans-serif'; g.fillText('Loudness', SIDE, this.h - FOOT - this.hill / 2); }
      g.font = '13px "IBM Plex Mono", ui-monospace, monospace';
      g.textAlign = 'right';
      g.fillText(this.free ? clock(v.at || 0) : (v.now || !this.whole ? clock(v.at || 0) + ' / ' : '') + clock(this.seconds), this.w - SIDE, this.h - 15);
      this.small();
    }
  }

  function clock(s) {
    s = Math.max(0, Math.round(s));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  window.Graph = Graph;
})();
