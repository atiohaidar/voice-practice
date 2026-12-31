/* Draws the voices. Higher on the graph means a higher voice. */
(function () {
  'use strict';

  const PER_SECOND = 40;     // width of one second when a long recording scrolls
  const TIGHT = 26;          // a recording that fits at this width is shown whole
  const NOW_AT = 0.38;       // where "now" sits when scrolling, so the next part is visible
  const FREE_AT = 0.82;      // the same without an original, because there is no next part
  const TOP = 20, BOTTOM = 34, LEFT = 74, SIDE = 14;
  const CLOSEST = 6;         // how far you can zoom in
  const WIDEST = 0.25;       // and out: further than this, speech is only a grey block
  const LEAST = 14;          // semitones from the bottom to the top, at least
  const WEIGHT = Array.from({ length: 17 }, (_, i) => Math.exp(-((i - 8) ** 2) / 18));

  class Graph {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.view = { at: 0 };
      this.zoom = 1;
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
        original: get('--original', '#A9A9A0'), yours: get('--yours', '#2E5A4C'), off: get('--off', '#96620A'),
        text: get('--text', '#292925'), muted: get('--muted', '#6B6B64'),
        border: get('--border', '#DADAD3'), surface: get('--surface', '#FCFCFA'),
      };
    }

    size() {
      const box = this.canvas.getBoundingClientRect();
      const scale = window.devicePixelRatio || 1;
      this.w = box.width || 340;
      this.h = box.height || 300;
      this.canvas.width = Math.round(this.w * scale);
      this.canvas.height = Math.round(this.h * scale);
      this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
    }

    // `semis` is the original line, `seconds` its length, `frame` the seconds per point.
    load(semis, seconds, frame) {
      this.semis = this.smooth(semis, 0, semis.length);
      this.tidy(this.semis);
      this.seconds = seconds;
      this.frame = frame;
      this.free = false;
      [this.lo, this.hi] = this.range(semis);
      this.view = { at: 0 };
    }

    // For speaking without an original: only your line, on an endless graph.
    loadFree(frame) {
      this.semis = [];
      this.frame = frame;
      this.free = true;
      this.lo = this.hi = null;
      this.view = { at: 0 };
    }

    // The free recording is over, so its length and heights are known.
    endFree(yours, seconds) {
      this.free = false;
      this.seconds = seconds;
      [this.lo, this.hi] = this.range(yours);
    }

    // The lowest and highest point to show, with some room around them. It follows the recording,
    // so a big change looks big. The least is LEAST semitones, so a flat voice also looks flat.
    range(semis) {
      const v = Array.from(semis).filter(s => s === s);
      const lo = Pitch.percentile(v, 0.02), hi = Pitch.percentile(v, 0.98);
      const room = Math.max(1.5, (LEAST - (hi - lo)) / 2);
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

    // While you speak, the heights widen slowly instead of jumping.
    follow(yours) {
      if (!yours.some(s => s === s)) return;
      const [lo, hi] = this.range(yours);
      const first = this.lo === null;
      this.lo = first ? lo : this.lo + (Math.min(lo, this.lo) - this.lo) * 0.25;
      this.hi = first ? hi : this.hi + (Math.max(hi, this.hi) - this.hi) * 0.25;
    }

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

    /*
      The heights on the screen. Zooming in also makes the ups and downs bigger, half as fast as the time.
      Then not everything fits, so the picture moves along with the voice you look at. What is on the
      screen always fits, so no top is cut off.
    */
    aim(v) {
      if (this.lo === null) return;
      const base = this.hi - this.lo;
      let span = base / Math.sqrt(Math.max(1, this.zoom));
      let middle = (this.lo + this.hi) / 2;
      if (span < base) {
        const own = !this.semis.length, list = own ? v.yours || [] : this.semis;
        const some = [];
        for (let i = Math.max(0, Math.floor(this.start / this.frame)); i < Math.min(list.length, (this.start + this.visible) / this.frame); i++) if (list[i] === list[i]) some.push(list[i]);
        if (some.length) {
          const least = Pitch.percentile(some, 0), most = Pitch.percentile(some, 1);
          span = Math.min(base, Math.max(span, (most - least) * 1.2));
          middle = (least + most) / 2;
        }
        middle = Math.max(this.lo + span / 2, Math.min(this.hi - span / 2, middle));
        const now = performance.now();
        if (now - (this.aimed || 0) < 120) {                       // slides while it runs
          middle = this.middle + (middle - this.middle) * 0.08;
          span = this.span + (span - this.span) * 0.08;
        }
        this.aimed = now;
      }
      this.middle = middle;
      this.span = span;
      this.low = middle - span / 2;
      this.high = middle + span / 2;
    }

    // Seconds at the left edge for the moment being looked at.
    left(at) {
      if (this.free) return Math.max(0, at - this.visible * FREE_AT);
      if (this.whole) return 0;
      return Math.max(0, Math.min(this.seconds - this.visible, at - this.visible * NOW_AT));
    }

    x(t) { return LEFT + (t - this.start) / this.visible * this.inner; }
    y(s) {
      const k = (s - this.low) / (this.high - this.low);
      return this.h - BOTTOM - Math.max(-0.04, Math.min(1.04, k)) * (this.h - TOP - BOTTOM);
    }

    /*
      `loud` makes the line thicker where the voice is louder. It is compared with the loudest
      part of the same voice, so a quiet phone does not make everything thin.
      Sounds far below the voice get a thin line, so the room does not look like a person.
    */
    line(semis, shift, width, loud, off, path, late = 0) {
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
        return width * (path ? 0.65 + 0.75 * k * k : 0.5 + 1.1 * k * k);
      };
      // One stroke goes on while the colour and the thickness stay the same, which keeps slow phones quick.
      let last = -9, px = 0, py = 0, size = 0, pen = '';
      for (let i = from; i < to; i += skip) {
        const s = v[i - from];
        if (s !== s) continue;
        const x = this.x((i + 0.5) * this.frame - late), y = this.y(s - shift);
        const joined = i - last <= skip, now = thick(i);
        size = joined ? size + (now - size) * 0.2 : now;        // changes smoothly
        const colour = path ? this.c.original : off && off[i] ? this.c.off : this.c.yours;
        const wide = Math.round(size * 2) / 2, next = colour + wide;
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

    // A small arrow above the parts that stand out. Yellow and open where yours did not.
    marks(list, weak) {
      const g = this.ctx;
      list.forEach((m, k) => {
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
      });
    }

    // Tells you where to go, on the other side of your point, so it does not cover the path.
    hint({ up, much }, x, y) {
      const g = this.ctx, text = (up ? '↑ ' : '↓ ') + (much ? (up ? 'Higher' : 'Lower') : (up ? 'A little higher' : 'A little lower'));
      g.font = '800 15px Nunito, system-ui, sans-serif';
      const w = g.measureText(text).width + 20, h = 28;
      const left = Math.max(LEFT, Math.min(this.w - SIDE - w, x - w / 2));
      let top = up ? y + 16 : y - 16 - h;
      top = Math.max(4, Math.min(this.h - BOTTOM - h + 6, top));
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
      const g = this.ctx, y = this.h - BOTTOM + 7;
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
      const top = TOP + 8, bottom = this.h - BOTTOM - 8;
      const list = [['High', top], ['Middle', (top + bottom) / 2], ['Low', bottom]];
      if (this.lo === null || this.lo === undefined || this.zoom <= 1) return list;
      const full = this.h - TOP - BOTTOM;
      return list.map(([name, y]) => [name, this.h - BOTTOM - ((this.h - BOTTOM - y) / full * (this.hi - this.lo) + this.lo - this.low) / (this.high - this.low) * full])
        .filter(([, y]) => y > 8 && y < this.h - 28);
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
    shade([from, to]) {
      const g = this.ctx, a = this.x(from), b = this.x(to);
      g.fillStyle = this.c.border;
      g.globalAlpha = 0.45;
      g.fillRect(0, 0, Math.max(0, a), this.h);
      g.fillRect(b, 0, Math.max(0, this.w - b), this.h);
      g.globalAlpha = 1;
    }

    dot(x, y, r, fill, ring) {
      const g = this.ctx;
      g.beginPath();
      g.arc(x, y, r, 0, 2 * Math.PI);
      g.fillStyle = fill;
      g.fill();
      if (ring) { g.lineWidth = 2; g.strokeStyle = ring; g.stroke(); }
    }

    /*
      view.at     the moment to look at, in seconds
      view.now    draws the "now" line there
      view.yours  your line, view.shift moves it to the height of the original
      view.late   moves your line back by so many seconds, onto the part you were following
      view.off    for every point of your line, 1 when it is off the path
      view.marks  the parts of the path that stand out, view.weak says which of them yours missed
      view.hint   where to go: { up, much }
      view.loud, view.loudOriginal   { db, top } of each line, for its thickness
    */
    draw(view) {
      if (view) this.view = view;
      if (!this.semis) return;
      const v = this.view, g = this.ctx;
      this.start = this.left(v.at || 0);
      this.aim(v);
      g.clearRect(0, 0, this.w, this.h);

      g.save();
      g.beginPath();
      g.rect(LEFT - 8, 0, this.inner + 16, this.h);
      g.clip();
      this.levels();
      if (v.part && v.part[1] - v.part[0] < this.seconds - 0.05) this.shade(v.part);
      if (v.eyes) this.eyes(v.eyes);
      if (this.semis.length) this.line(this.semis, 0, 13, v.loudOriginal, null, true);
      if (v.now) {
        const x = Math.round(this.x(v.at));
        g.strokeStyle = this.c.text;
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(x, TOP - 6);
        g.lineTo(x, this.h - BOTTOM + 8);
        g.stroke();
      }
      if (v.yours && this.lo !== null) this.line(v.yours, v.shift || 0, 4, v.loud, v.off, false, v.late);
      let spot = this.h / 2;
      if (v.now) {
        const i = Math.floor(v.at / this.frame);
        const s = this.semis[i];
        if (s === s && s !== undefined) this.dot(this.x(v.at), this.y(s), 6, this.c.surface, this.c.muted);
        if (v.yours && this.lo !== null) {
          let j = v.yours.length - 1;
          while (j > v.yours.length - 6 && v.yours[j] !== v.yours[j]) j--;
          if (v.yours[j] === v.yours[j] && j >= 0) this.dot(this.x((j + 0.5) * this.frame - (v.late || 0)), this.y(v.yours[j] - (v.shift || 0)), 6, v.off && v.off[j] ? this.c.off : this.c.yours);
          if (v.yours[j] === v.yours[j] && j >= 0) spot = this.y(v.yours[j] - (v.shift || 0));
        }
      }
      if (v.marks) this.marks(v.marks, v.weak);
      if (v.hint) this.hint(v.hint, this.x(v.at - (v.late || 0)), spot);
      g.restore();

      g.fillStyle = this.c.muted;
      g.textBaseline = 'middle';
      g.textAlign = 'left';
      g.font = '14px Inter, system-ui, sans-serif';
      for (const [name, y] of this.places()) g.fillText(name, SIDE, y);
      g.font = '13px "IBM Plex Mono", ui-monospace, monospace';
      g.textAlign = 'right';
      g.fillText(this.free ? clock(v.at || 0) : (v.now || !this.whole ? clock(v.at || 0) + ' / ' : '') + clock(this.seconds), this.w - SIDE, this.h - 15);
    }
  }

  function clock(s) {
    s = Math.max(0, Math.round(s));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  window.Graph = Graph;
})();
