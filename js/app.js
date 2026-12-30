/* The four steps: upload, line, live, result. */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const FRAME = Pitch.FRAME_SEC;
  const LONGEST = 10 * 60;           // seconds
  const PRIVATE = 'Your sound stays in this browser. It is not sent anywhere.';

  const graph = new Graph($('graph'));
  const audio = new Audio();
  audio.preload = 'auto';

  let original = null;               // { semis, db, sounding, count, seconds, skip }
  let step = 'upload';
  let take = null;                   // the live recording
  let result = null;
  let job = 0;                       // goes up when a new file is opened, so old work is dropped

  // ---- What each step shows ----

  function show(next) {
    step = next;
    $('app').dataset.step = next;
    const on = { upload: next === 'upload', line: next === 'line', live: next === 'live', result: next === 'result' };
    $('drop').hidden = !on.upload;
    $('graph').hidden = on.upload;
    $('legend').hidden = on.upload;
    $('legend-yours').hidden = !(on.live || on.result);
    $('play').hidden = !on.line;
    $('match').hidden = !(on.line || on.result);
    $('match').textContent = on.result ? 'Try again' : 'Match it with your voice';
    $('match').disabled = false;
    $('change').hidden = !(on.line || on.result);
    $('stop').hidden = !on.live;
    $('result').hidden = !on.result;
    $('count').hidden = true;
    $('busy').hidden = true;
    $('file-name').hidden = on.upload;
    if (!on.upload) graph.size();
    $('seek').hidden = !(on.line || on.result) || graph.whole;
    say(on.upload ? PRIVATE : '');
  }

  function say(text, problem) {
    $('note').textContent = text;
    $('note').classList.toggle('problem', !!problem);
  }

  function busy(text, part) {
    $('busy').hidden = false;
    $('busy-text').textContent = text;
    $('busy-bar').value = part;
  }

  // ---- Step 1: upload ----

  async function openFile(file) {
    if (!file) return;
    const mine = ++job;
    drop();
    pause();
    original = null;
    show('upload');
    $('drop').hidden = true;
    busy('Reading the sound', 0);
    try {
      const { sound, cut } = await decode(file);
      if (mine !== job) return;
      const a = await Pitch.analyse(sound, p => { if (mine === job) busy('Drawing the pitch line', p); });
      if (mine !== job) return;
      const tones = a.semis.filter(s => s === s).length;
      if (tones * FRAME < 0.4) throw new Error('no-voice');
      original = trim(a);
      if (audio.src) URL.revokeObjectURL(audio.src);
      audio.src = URL.createObjectURL(file);
      $('file-name').textContent = file.name;
      graph.load(original.semis, original.seconds, FRAME);
      $('seek').max = original.seconds;
      show('line');
      look(0);
      say(cut ? 'This file is long, so only the first 10 minutes are used.' : '');
    } catch (error) {
      if (mine !== job) return;
      show('upload');
      say(error.message === 'no-voice'
        ? 'No clear voice was found in this file. Try another recording.'
        : 'This file can’t be opened here. Try an MP3, M4A, WAV or MP4 file.', true);
    }
  }

  // Turns any audio or video file into one channel at 16,000 samples a second.
  async function decode(file) {
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const data = await file.arrayBuffer();
    const buffer = await new Offline(1, 1, Pitch.RATE).decodeAudioData(data);
    const length = Math.min(buffer.length, LONGEST * Pitch.RATE);
    const sound = new Float32Array(length);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const x = buffer.getChannelData(c);
      for (let i = 0; i < length; i++) sound[i] += x[i] / buffer.numberOfChannels;
    }
    return { sound, cut: buffer.length > length };
  }

  // Leaves out the silence before the first tone and after the last sound.
  function trim(a) {
    let first = 0, last = a.count - 1;
    while (first < a.count && a.semis[first] !== a.semis[first]) first++;
    while (last > first && !a.sounding[last]) last--;
    const from = Math.max(0, first - 25), to = Math.min(a.count, last + 16);
    return {
      semis: a.semis.slice(from, to), db: a.db.slice(from, to), fine: a.fine.slice(2 * from, 2 * to),
      sounding: a.sounding.slice(from, to), count: to - from, seconds: (to - from) * FRAME, skip: from * FRAME,
    };
  }

  // ---- Step 2: look and listen ----

  let place = 0;                     // the moment shown, in seconds

  function look(t) {
    place = Math.max(0, Math.min(original.seconds, t));
    $('seek').value = place;
    if (step === 'result') graph.draw({ at: place, yours: result.semis, shift: result.shift });
    else graph.draw({ at: place, now: step === 'live' || !audio.paused || place > 0 });
  }

  function play() {
    if (!audio.paused) return pause();
    if (place > original.seconds - 0.1) place = 0;
    audio.currentTime = original.skip + place;
    audio.play().then(follow).catch(() => {
      pause();
      say('This file can’t be played in this browser, but you can still match it.', true);
    });
    $('play').textContent = 'Pause';
  }

  function pause() {
    audio.pause();
    $('play').textContent = 'Play';
  }

  function follow() {
    if (audio.paused || step !== 'line') return;
    const t = audio.currentTime - original.skip;
    if (t >= original.seconds || audio.ended) { pause(); look(0); return; }
    look(t);
    requestAnimationFrame(follow);
  }
  audio.addEventListener('ended', () => { pause(); if (step === 'line' && original) look(0); });

  // ---- Step 3: match it live ----

  async function start() {
    pause();
    $('match').disabled = true;
    say('Allow the microphone to start.');
    const mic = new Mic();
    const t = {
      mic, x: new Float32Array(Math.ceil((original.seconds + 2) * Pitch.RATE)), n: 0,
      reader: new Pitch.LiveReader(), semis: [], gaps: [], shift: null, shown: 0, going: false,
      over: false,
    };
    take = t;
    try {
      await mic.open(piece => hear(t, piece));
    } catch (error) {
      if (take !== t) return;
      take = null;
      $('match').disabled = false;
      const why = { NotAllowedError: 'The microphone is not allowed yet. Allow it for this page in your browser, then try again.',
        NotFoundError: 'No microphone was found on this device.' };
      say(why[error.name] || 'The microphone can’t be opened here.', true);
      return;
    }
    if (take !== t) return mic.close();
    show('live');
    say('Follow the line with your voice.');
    keepAwake(t);
    look(0);
    for (const n of ['3', '2', '1']) {
      $('count').hidden = false;
      $('count').textContent = n;
      await new Promise(r => setTimeout(r, 800));
      if (take !== t) return;
    }
    $('count').hidden = true;
    t.going = true;
    paint(t);
  }

  // The phone screen would switch off while you recite.
  function keepAwake(t) {
    if (navigator.wakeLock) navigator.wakeLock.request('screen').then(l => { if (take === t) t.lock = l; else l.release(); }).catch(() => {});
  }

  // Every new piece of sound comes here.
  function hear(t, piece) {
    if (t.over) return;
    if (!t.going) {                  // the countdown: learn how loud the room is
      t.reader.learnRoom(Pitch.loudness(piece, 0, piece.length || 1));
      return;
    }
    const fits = Math.min(piece.length, t.x.length - t.n);
    t.x.set(piece.subarray(0, fits), t.n);
    t.n += fits;
    while ((t.semis.length + 1) * Pitch.HOP <= t.n) {
      const i = t.semis.length;
      const s = t.reader.read(t.x, (i + 1) * Pitch.HOP);
      t.semis.push(s);
      const o = original.semis[i];
      if (s === s && o === o && o !== undefined) t.gaps.push(s - o);
      if (s === s && (t.shift === null || i % 5 === 0)) t.shift = height(t, s);
    }
    if (t.n >= (original.seconds + 1) * Pitch.RATE || t.n >= t.x.length) finish();
  }

  // How far your voice sits above or below the original.
  function height(t, s) {
    if (t.gaps.length) return Pitch.median(t.gaps.length > 600 ? t.gaps.slice(-600) : t.gaps);
    if (t.middle === undefined) t.middle = Pitch.median(original.semis.filter(v => v === v));
    return s - t.middle;
  }

  function paint(t) {
    if (take !== t || t.over) return;
    if (t.shift !== null) {
      if (!t.settled) { t.shown = t.shift; t.settled = true; }
      t.shown += (t.shift - t.shown) * 0.12;
    }
    graph.draw({ at: Math.min(original.seconds, t.n / Pitch.RATE), now: true, yours: t.semis, shift: t.shown });
    requestAnimationFrame(() => paint(t));
  }

  function drop() {
    const t = take;
    if (!t) return;
    t.over = true;
    t.mic.close();
    if (t.lock) t.lock.release().catch(() => {});
    take = null;
    return t;
  }

  // ---- Step 4: result ----

  async function finish() {
    const t = drop();
    if (!t) return;
    const mine = job;
    $('stop').hidden = true;
    say('Working out your result.');
    const yours = await Pitch.analyse(t.x.slice(0, t.n));
    if (mine !== job) return;
    const c = t.n > Pitch.RATE ? Pitch.compare(original, yours, 0, original.count) : null;
    if (!c) {
      show('line');
      look(0);
      say(t.n > Pitch.RATE ? 'Your voice was not heard clearly. Move closer to the microphone and try again.'
        : 'That was too short to compare. Try again and follow the line.', true);
      return;
    }
    result = { semis: yours.semis, shift: c.shift };
    show('result');
    tell(c);
    look(0);
  }

  function tell(c) {
    $('score').textContent = c.score;

    const d = Math.round(c.loudness.yours - c.loudness.original);
    $('loud-word').textContent = Math.abs(d) < 5 ? 'Close' : d > 0 ? 'Louder' : 'Softer';
    $('loud-more').textContent = (Math.abs(d) < 1 ? 'The same level as the original.' : Math.abs(d) + ' dB ' + (d > 0 ? 'above' : 'below') + ' the original.')
      + ' It also depends on your microphone.';

    const { yours, original: theirs } = c.speed;
    if (yours.count < 4 || theirs.count < 4) {
      $('speed-word').textContent = 'Not enough sound';
      $('speed-more').textContent = 'Recite a little longer to see this.';
    } else {
      const k = yours.perSecond / theirs.perSecond;
      $('speed-word').textContent = k > 1.45 ? 'Faster' : k > 1.2 ? 'A bit fast' : k < 0.65 ? 'Slower' : k < 0.83 ? 'A bit slow' : 'Close';
      $('speed-more').textContent = 'You ' + yours.perSecond.toFixed(1) + ', original ' + theirs.perSecond.toFixed(1)
        + ' beats a second. A rough estimate from the sound, not from words.';
    }

    const p = c.pauses.yours, q = c.pauses.original;
    const more = p.count - q.count;
    $('pause-word').textContent = more === 0 ? 'Same number' : Math.abs(more) + (more > 0 ? ' more' : ' fewer');
    $('pause-more').textContent = 'You ' + p.count + ' (' + p.seconds.toFixed(1) + ' s), original ' + q.count + ' (' + q.seconds.toFixed(1) + ' s).';
  }

  // ---- Buttons ----

  $('file').addEventListener('change', e => { openFile(e.target.files[0]); e.target.value = ''; });
  $('play').addEventListener('click', play);
  $('match').addEventListener('click', start);
  $('stop').addEventListener('click', finish);
  $('change').addEventListener('click', () => $('file').click());
  $('seek').addEventListener('input', e => {
    const t = Number(e.target.value);
    if (step === 'line' && !audio.paused) audio.currentTime = original.skip + t;
    look(t);
  });

  // Swipe along a long recording.
  let hold = null;
  $('graph').addEventListener('pointerdown', e => {
    if ((step === 'line' || step === 'result') && !graph.whole) { pause(); hold = { x: e.clientX, at: place }; }
  });
  addEventListener('pointermove', e => { if (hold && step !== 'live') look(hold.at - (e.clientX - hold.x) / graph.inner * graph.visible); });
  for (const end of ['pointerup', 'pointercancel']) addEventListener(end, () => { hold = null; });

  // Drop a file anywhere on the page.
  addEventListener('dragover', e => { e.preventDefault(); $('stage').classList.add('over'); });
  addEventListener('dragleave', e => { if (!e.relatedTarget) $('stage').classList.remove('over'); });
  addEventListener('drop', e => {
    e.preventDefault();
    $('stage').classList.remove('over');
    if (step !== 'live' && e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
  });

  addEventListener('resize', () => { if (step === 'line' || step === 'result') $('seek').hidden = graph.whole; });
  addEventListener('pagehide', drop);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => graph.draw());
  show('upload');
})();
