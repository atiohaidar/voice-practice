/* Draws the pitch lines. Higher on the graph means a higher tone. */
(function () {
  'use strict';

  const PER_SECOND = 40;     // width of one second when a long recording scrolls
  const TIGHT = 26;          // a recording that fits at this width is shown whole
  const NOW_AT = 0.38;       // where "now" sits when scrolling, so the next part is visible
  const FREE_AT = 0.82;      // the same without an original, because there is no next part
  const TOP = 30, BOTTOM = 34, SIDE = 14;

  class Graph {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.view = { at: 0 };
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
        original: get('--original', '#A9A9A0'), yours: get('--yours', '#2E5A4C'),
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
      this.semis = semis;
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

    // The lowest and highest tone to show, with some room around them.
    range(semis) {
      const v = Array.from(semis).filter(s => s === s);
      const lo = Pitch.percentile(v, 0.01), hi = Pitch.percentile(v, 0.99);
      // Never zoom in on less than two octaves, so a small change also looks small.
      const room = Math.max(2, (24 - (hi - lo)) / 2);
      return [lo - room, hi + room];
    }

    // While you speak, the heights widen slowly instead of jumping.
    follow(yours) {
      if (!yours.some(s => s === s)) return;
      const [lo, hi] = this.range(yours);
      const first = this.lo === null;
      this.lo = first ? lo : this.lo + (Math.min(lo, this.lo) - this.lo) * 0.25;
      this.hi = first ? hi : this.hi + (Math.max(hi, this.hi) - this.hi) * 0.25;
    }

    get inner() { return this.w - 2 * SIDE; }
    get whole() { return !this.free && this.seconds * TIGHT <= this.inner; }
    get visible() { return this.whole ? this.seconds : this.inner / PER_SECOND; }

    // Seconds at the left edge for the moment being looked at.
    left(at) {
      if (this.free) return Math.max(0, at - this.visible * FREE_AT);
      if (this.whole) return 0;
      return Math.max(0, Math.min(this.seconds - this.visible, at - this.visible * NOW_AT));
    }

    x(t) { return SIDE + (t - this.start) / this.visible * this.inner; }
    y(s) {
      const k = (s - this.lo) / (this.hi - this.lo);
      return this.h - BOTTOM - Math.max(-0.04, Math.min(1.04, k)) * (this.h - TOP - BOTTOM);
    }

    /*
      `loud` makes the line thicker where the voice is louder. It is compared with the loudest
      part of the same voice, so a quiet phone does not make everything thin.
      Sounds far below the voice get a thin line, so the room does not look like a person.
    */
    line(semis, shift, colour, width, loud) {
      const g = this.ctx;
      const from = Math.max(0, Math.floor(this.start / this.frame) - 1);
      const to = Math.min(semis.length, Math.ceil((this.start + this.visible) / this.frame) + 1);
      g.strokeStyle = colour;
      g.lineWidth = width;
      g.lineCap = g.lineJoin = 'round';
      const thick = i => {
        const k = Math.max(0, Math.min(1, (loud.db[i] - loud.top + 24) / 24));
        return width * (0.45 + 1.35 * k * k);
      };
      let last = -9, px = 0, py = 0, size = 0;
      if (loud) {
        for (let i = from; i < to; i++) {
          if (semis[i] !== semis[i]) continue;
          const x = this.x((i + 0.5) * this.frame), y = this.y(semis[i] - shift);
          const joined = i - last <= 4, now = thick(i);
          size = joined ? size + (now - size) * 0.35 : now;      // changes smoothly
          g.lineWidth = size;
          g.beginPath();
          g.moveTo(joined ? px : x, joined ? py : y);
          g.lineTo(x + 0.01, y);
          g.stroke();
          px = x; py = y; last = i;
        }
        return;
      }
      g.beginPath();
      for (let i = from; i < to; i++) {
        if (semis[i] !== semis[i]) continue;
        const x = this.x((i + 0.5) * this.frame), y = this.y(semis[i] - shift);
        // Gaps of up to 60 ms are joined. Longer ones stay open, because the voice stopped.
        if (i - last > 4) { g.moveTo(x, y); g.lineTo(x + 0.01, y); } else g.lineTo(x, y);
        last = i;
      }
      g.stroke();
    }

    // A strip under the line: strong where you looked at the camera, faint where you did not.
    eyes(spans) {
      const g = this.ctx, y = this.h - BOTTOM + 7;
      for (const [from, to, looking] of spans) {
        const a = Math.max(SIDE, this.x(from)), b = Math.min(this.w - SIDE, this.x(to));
        if (b <= a) continue;
        g.globalAlpha = looking ? 0.55 : 1;
        g.fillStyle = looking ? this.c.yours : this.c.border;
        g.fillRect(a, looking ? y - 2 : y, b - a, looking ? 5 : 1);
      }
      g.globalAlpha = 1;
    }

    // Faint lines at the notes C and G, to see how big a step is.
    notes() {
      if (this.lo === null || this.lo === undefined) return;
      const g = this.ctx;
      g.fillStyle = this.c.muted;
      g.strokeStyle = this.c.border;
      g.lineWidth = 1;
      g.font = '12px "IBM Plex Mono", ui-monospace, monospace';
      g.textAlign = 'right';
      g.textBaseline = 'bottom';
      for (let s = Math.ceil(this.lo); s <= this.hi; s++) {
        const name = Measure.note(s);
        if (!/^[CG]\d/.test(name)) continue;
        const y = Math.round(this.y(s)) + 0.5;
        if (y < TOP + 6 || y > this.h - BOTTOM) continue;
        g.beginPath();
        g.moveTo(SIDE, y);
        g.lineTo(this.w - SIDE, y);
        g.stroke();
        g.fillText(name, this.w - SIDE, y - 1);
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
      view.loud, view.loudOriginal   { db, top } of each line, for its thickness
    */
    draw(view) {
      if (view) this.view = view;
      if (!this.semis) return;
      const v = this.view, g = this.ctx;
      this.start = this.left(v.at || 0);
      g.clearRect(0, 0, this.w, this.h);

      g.save();
      g.beginPath();
      g.rect(SIDE - 8, 0, this.inner + 16, this.h);
      g.clip();
      this.notes();
      if (v.part && v.part[1] - v.part[0] < this.seconds - 0.05) this.shade(v.part);
      if (v.eyes) this.eyes(v.eyes);
      if (this.semis.length) this.line(this.semis, 0, this.c.original, 7, v.loudOriginal);
      if (v.now) {
        const x = Math.round(this.x(v.at));
        g.strokeStyle = this.c.text;
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(x, TOP - 6);
        g.lineTo(x, this.h - BOTTOM + 8);
        g.stroke();
      }
      if (v.yours && this.lo !== null) this.line(v.yours, v.shift || 0, this.c.yours, 3.5, v.loud);
      if (v.now) {
        const i = Math.floor(v.at / this.frame);
        const s = this.semis[i];
        if (s === s && s !== undefined) this.dot(this.x(v.at), this.y(s), 6, this.c.surface, this.c.muted);
        if (v.yours && this.lo !== null) {
          let j = v.yours.length - 1;
          while (j > v.yours.length - 6 && v.yours[j] !== v.yours[j]) j--;
          if (v.yours[j] === v.yours[j] && j >= 0) this.dot(this.x((j + 0.5) * this.frame), this.y(v.yours[j] - (v.shift || 0)), 5, this.c.yours);
        }
      }
      g.restore();

      g.fillStyle = this.c.muted;
      g.textBaseline = 'middle';
      g.textAlign = 'left';
      g.font = '14px Inter, system-ui, sans-serif';
      g.fillText('High', SIDE, 16);
      g.fillText('Low', SIDE, this.h - 15);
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
