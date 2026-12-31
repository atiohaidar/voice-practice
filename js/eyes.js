/*
  A simple check of whether you look at the camera. It is not exact eye tracking.

  MediaPipe (in vendor/) finds the face in each picture and says how far the head
  is turned and how far the eyes are turned. This file adds the two together.
  The picture is only looked at here, in the browser. Nothing is saved or sent.
*/
(function (root) {
  'use strict';

  const USUAL = { side: 0, up: -6 };       // what a face looking at the camera usually reads
  // Degrees that still count as looking at the camera. The screen starts just below
  // the camera, so there is less room downwards: reading the screen is not eye contact.
  const ROOM_SIDE = 12, ROOM_UP = 11, ROOM_DOWN = 6;

  let ready = null;

  // Loads the face finder once, about 14 MB. The next takes use it again.
  function load() {
    if (!ready) {
      ready = (async () => {
        const at = name => new URL('vendor/mediapipe/' + name, document.baseURI).href;
        const { FaceLandmarker } = await import(at('vision_bundle.js'));
        return FaceLandmarker.createFromOptions(
          { wasmLoaderPath: at('vision_wasm_internal.js'), wasmBinaryPath: at('vision_wasm_internal.wasm') },
          {
            baseOptions: { modelAssetPath: at('face_landmarker.task'), delegate: 'CPU' },
            runningMode: 'VIDEO',
            numFaces: 1,
            outputFaceBlendshapes: true,
            outputFacialTransformationMatrixes: true,
          });
      })();
      ready.catch(() => { ready = null; });
    }
    return ready;
  }

  // Turns one answer from MediaPipe into degrees to the side and up. Null when there is no face.
  function direction(result) {
    if (!result || !result.faceBlendshapes[0] || !result.facialTransformationMatrixes[0]) return null;
    const b = {};
    for (const c of result.faceBlendshapes[0].categories) b[c.categoryName] = c.score;
    const m = result.facialTransformationMatrixes[0].data;
    // The third column of the matrix points where the nose points. It is stored by columns, or by rows.
    const byColumns = Math.abs(m[11]) < 0.001;
    const [x, y, z] = byColumns ? [m[8], m[9], m[10]] : [m[2], m[6], m[10]];
    const degrees = 180 / Math.PI;
    const headSide = Math.atan2(x, z) * degrees;
    const headUp = Math.asin(Math.max(-1, Math.min(1, y))) * degrees;
    const eyeSide = (b.eyeLookOutLeft + b.eyeLookInRight - b.eyeLookInLeft - b.eyeLookOutRight) / 2;
    const eyeUp = (b.eyeLookUpLeft + b.eyeLookUpRight - b.eyeLookDownLeft - b.eyeLookDownRight) / 2;
    return {
      side: 1.1 * headSide + 37 * eyeSide,
      up: headUp + 46 * eyeUp,
      closed: Math.min(b.eyeBlinkLeft, b.eyeBlinkRight) > 0.55,
    };
  }

  const middle = list => list.slice().sort((a, b) => a - b)[list.length >> 1];

  class EyeCheck {
    constructor() {
      this.start = [];
      this.tries = 0;
      this.zero = USUAL;
      this.spans = [];           // [from, to, looking] in seconds
      this.last = [];
      this.seen = 0;
      this.total = 0;
      this.looking = false;
    }

    // During the countdown you are asked to look at the camera, so that becomes the middle.
    learn(d) {
      this.tries++;
      if (d && !d.closed) this.start.push(d);
    }

    // A slow phone needs longer than the countdown to get enough looks.
    get ready() { return this.tries >= 6; }

    begin() {
      if (this.start.length < 4) return;
      const late = this.start.slice(this.start.length >> 1);     // the eyes need a moment to settle
      const side = middle(late.map(d => d.side)), up = middle(late.map(d => d.up));
      // Far to the side or down means you were not looking at the camera yet, so the usual middle
      // is safer. Far up is fine: there is no screen up there, some faces just read higher.
      const high = up - USUAL.up;
      if (Math.abs(side - USUAL.side) < 15 && high > -15 && high < 30) this.zero = { side, up };
    }

    // Adds one look at second `t`.
    add(d, t) {
      this.total++;
      if (d) this.seen++;
      const up = d ? d.up - this.zero.up : 0;
      let on = !!d && Math.hypot((d.side - this.zero.side) / ROOM_SIDE, up / (up < 0 ? ROOM_DOWN : ROOM_UP)) <= 1;
      if (d && d.closed) {                 // a blink keeps the answer from before, closed eyes do not
        this.blink = this.blink === undefined ? t : this.blink;
        on = t - this.blink < 0.5 && this.looking;
      } else this.blink = undefined;
      // The answer changes only when two of the last three looks agree, so it stays calm.
      this.last.push(on);
      if (this.last.length > 3) this.last.shift();
      const yes = this.last.filter(Boolean).length;
      this.looking = this.last.length < 3 ? on : yes >= 2;
      const s = this.spans[this.spans.length - 1];
      if (s && t - s[1] < 1.5) {
        s[1] = t;
        if (s[2] !== this.looking) this.spans.push([t, t, this.looking]);
      } else this.spans.push([t, t, this.looking]);
    }

    // Part of the time spent looking, 0 to 1. Null when the face was mostly not visible.
    share() {
      let on = 0, all = 0;
      for (const [a, b, yes] of this.spans) { all += b - a; if (yes) on += b - a; }
      return all < 0.5 || this.seen < this.total * 0.2 ? null : on / all;
    }
  }

  const api = { load, direction, EyeCheck };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Eyes = api;
})(typeof self !== 'undefined' ? self : this);
