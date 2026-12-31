/*
  Four ways to practice:
    voice    speak, and see your own line
    camera   the same, and it checks if you look at the camera
    laptop   the line of a sound playing on this computer; only the line, the sound is not kept
    match    upload a voice, then follow its line with yours, all of it or one part
  The steps are: home, past, line (only for match), live, result.
*/
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const FRAME = Pitch.FRAME_SEC;
  const LONGEST = 10 * 60;           // seconds
  const PRIVATE = 'Your voice and picture stay in this browser. They are not sent anywhere.';

  const graph = new Graph($('graph'), $('map'));

  let original = null;               // { semis, raw, db, fine, sounding, count, seconds, skip }
  let aim = null;                    // the part of the original to follow, maybe slowed down
  let part = null;                   // { from, to, rate } in seconds of the original
  let step = 'home';
  let mode = 'match';
  let lesson = null;                 // learning part by part: { pieces: [{ from, to, best, tries }], at }
  let take = null;                   // the recording being made now
  let result = null;                 // { semis, shift, seconds, eyes }
  let more = false;                  // is "More info" open while you speak
  let about = false;                 // is "More info" open for the uploaded voice
  let job = 0;                       // goes up when something new starts, so old work is dropped

  // ---- What each step shows ----

  function show(next) {
    step = next;
    const home = next === 'home', line = next === 'line', live = next === 'live', end = next === 'result';
    const match = mode === 'match', camera = mode === 'camera', past = next === 'past';
    $('app').dataset.step = next;
    $('app').dataset.mode = mode;
    $('begin').hidden = !home;
    $('stage').hidden = past;
    $('graph').hidden = home;
    $('camera').hidden = !(live && camera);
    $('file-name').hidden = home || past || !match;
    $('legend').hidden = home || past || !!lesson;
    $('legend-original').hidden = !match;
    $('legend-yours').hidden = line || !(match || (camera && end));
    $('legend-yours').textContent = match ? 'You, on the path' : 'Your voice';
    $('use-laptop').hidden = !Mic.canShare;
    $('legend-off').hidden = !match || line;
    $('legend-strong').hidden = !match || !original || !original.marks.length;
    $('legend-loud').hidden = graph.how !== 'line';
    $('legend-loud').textContent = match ? 'Thicker and purple is louder' : 'Thicker is louder';
    $('legend-loud').classList.toggle('coloured', match);
    $('legend-looking').hidden = !(camera && end && result && result.eyes);
    $('play').hidden = !line;
    $('match').hidden = !(line || end);
    $('match').textContent = end ? (mode === 'laptop' ? 'Listen again' : 'Try again') : 'Match it with your voice';
    $('match').classList.toggle('primary', !line);
    $('learn').hidden = !line;
    $('match').disabled = false;
    $('stop').hidden = !live;
    $('more').hidden = !(live || line) || mode === 'laptop';
    showMore();
    $('live-eye-part').hidden = !camera;
    $('choose').hidden = $('rate').hidden = !line;
    $('part').hidden = !(line && choosing);
    $('home').hidden = !(line || end || past);
    $('home').textContent = past ? 'Back' : 'Start over';
    $('result').hidden = !end || mode === 'laptop';
    $('past').hidden = !past;
    $('open-past').hidden = !history().length;
    $('count').hidden = true;
    $('busy').hidden = true;
    if (!home && !past) graph.size();
    $('under').hidden = home || past;
    if (!home && !past) zoom(1);
    showLesson();
    say(home ? PRIVATE : line && !lesson ? (matchMedia('(pointer: coarse)').matches ? 'Hold, then drag on the graph to pick a part.' : 'Hold ' + (/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl') + ' and drag on the graph to pick a part.') : '');
  }

  function say(text, problem) {
    $('note').textContent = text;
    $('note').classList.toggle('problem', !!problem);
  }

  // Without a part (0 to 1), the bar only shows that something is happening.
  function busy(text, part) {
    $('busy').hidden = false;
    $('busy-text').textContent = text;
    if (part === undefined) $('busy-bar').removeAttribute('value');
    else $('busy-bar').value = part;
  }

  function home() {
    job++;
    drop();
    pause();
    result = lesson = null;
    graph.zoom = 1;
    show('home');
  }

  // ---- Upload a voice to match ----

  async function openFile(file) {
    if (!file) return;
    home();
    const mine = ++job;
    $('begin').hidden = true;
    busy('Reading the sound', 0);
    try {
      const { sound, cut } = await decode(file);
      if (mine !== job) return;
      const a = await Pitch.analyse(sound, p => { if (mine === job) busy('Drawing the path', p); });
      if (mine !== job) return;
      if (!hasVoice(a)) throw new Error('no-voice');
      original = trim(a);
      original.loud = { ...loudness(original.semis, original.db), level: Measure.levels(original.semis, original.db), soft: Float32Array.from(Measure.evened(original.db)) };
      original.marks = Measure.standOut(original);
      original.words = Measure.moves(original.semis, original.db);
      const heard = original;
      heard.full = Stretch.read(file, LONGEST).then(x => { heard.ready = true; return x; }, () => null);
      $('file-name').textContent = file.name;
      part = { from: 0, to: original.seconds, rate: 1 };
      choosing = about = false;
      setPart();
      setRate(1);
      backToLine();
      if (cut) say('This file is long, so only the first 10 minutes are used.');
    } catch (error) {
      if (mine !== job) return;
      show('home');
      say(error.message === 'no-voice'
        ? 'No clear voice was found in this file. Try another recording.'
        : 'This file can’t be opened here. Try an MP3, M4A, WAV or MP4 file.', true);
    }
  }

  const hasVoice = a => a.semis.filter(s => s === s).length * FRAME >= 0.4;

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
    return { sound: Pitch.cutRumble(sound), cut: buffer.length > length };
  }

  // Leaves out the silence before the first tone and after the last sound.
  function trim(a) {
    let first = 0, last = a.count - 1;
    while (first < a.count && a.semis[first] !== a.semis[first]) first++;
    while (last > first && !a.sounding[last]) last--;
    const from = Math.max(0, first - 25), to = Math.min(a.count, last + 16);
    return {
      semis: a.semis.slice(from, to), db: a.db.slice(from, to), fine: a.fine.slice(2 * from, 2 * to),
      raw: a.raw.slice(from, to), sounding: a.sounding.slice(from, to), count: to - from, seconds: (to - from) * FRAME, skip: from * FRAME,
    };
  }

  // ---- Look at the original and listen to it ----

  let choosing = false;              // is a part picked
  let place = 0;                     // the moment shown, in seconds

  function backToLine() {
    mode = 'match';
    graph.load(original.semis, original.seconds, FRAME);
    original.heights = [graph.lo, graph.hi];
    $('seek').max = original.seconds;
    show('line');
    look(part.from);
  }

  // The part changed: its times and its ups and downs in words.
  function setPart() {
    $('choose').textContent = choosing ? 'Use all of it' : 'Practise a part';
    $('part').hidden = !(step === 'line' && choosing) || !!lesson;
    const a = Math.floor(part.from / FRAME), b = Math.ceil(part.to / FRAME), long = part.to - part.from;
    const shape = choosing && long <= 5 && graph.semis && graph.semis.length === original.count ? Measure.shape(graph.semis.subarray(a, b)) : null;
    $('part').textContent = choosing ? clock(part.from) + ' to ' + clock(part.to) + ', ' + long.toFixed(1) + ' seconds. ' + (shape || '') : '';
    if (about) tellFile();
  }

  const SHORTEST = 0.3;              // seconds
  function pick(from, to) {
    choosing = true;
    part.from = Math.max(0, Math.min(from, original.seconds - SHORTEST));
    part.to = Math.min(original.seconds, Math.max(to, part.from + SHORTEST));
    setPart();
  }

  function unpick() {
    if (!choosing) return;
    pause();
    choosing = false;
    part.from = 0;
    part.to = original.seconds;
    graph.hold(null);
    setPart();
  }

  // One button goes through the speeds. It is for listening and for matching, all of it or a part.
  const RATES = [1, 0.75, 0.5];
  function setRate(rate) {
    part.rate = rate;
    $('rate').textContent = 'Speed ' + rate + '×';
    if (sounding) { pause(); play(); }
  }

  // For the thickness of a line: how loud each moment is, and how loud the voice gets.
  const loudness = (semis, db) => ({ db, top: Pitch.percentile(Array.from(db).filter((_, i) => semis[i] === semis[i]), 0.95) });

  const clock = s => Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0');

  // Cuts the part out of the original and stretches it when it is slowed down.
  function cutPart() {
    const { from, to, rate } = part;
    const a = Math.floor(from / FRAME), length = Math.min(original.count, Math.ceil(to / FRAME)) - a;
    const count = Math.floor(length / rate);
    const take = (list, many) => {
      const out = new list.constructor(count * many);
      for (let i = 0; i < out.length; i++) out[i] = list[a * many + Math.floor(i * rate)];
      return out;
    };
    const cut = {
      semis: take(original.semis, 1), db: take(original.db, 1), sounding: take(original.sounding, 1),
      fine: take(original.fine, 2), count, seconds: count * FRAME,
    };
    cut.loud = { level: take(original.loud.level, 1), soft: take(original.loud.soft, 1), top: original.loud.top };
    cut.words = original.words.filter(w => w.to > a && w.from < a + length).map(w => ({ word: w.word, from: Math.max(0, Math.floor((w.from - a) / rate)), to: Math.min(count, Math.floor((w.to - a) / rate)) }));
    cut.marks = original.marks.filter(m => m.at >= a && m.at < a + length).map(m => ({ at: Math.floor((m.at - a) / rate), why: m.why }));
    return cut;
  }

  function look(t) {
    const seconds = step === 'result' ? result.seconds : original.seconds;
    place = Math.max(0, Math.min(seconds, t));
    $('seek').value = place;
    if (step === 'result') graph.draw({ at: place, now: !!lesson && playing(), done: true, part: result.spot, yours: result.semis, shift: result.shift, late: result.late, marks: mode === 'match' ? aim.marks : null, words: mode === 'match' ? aim.words : null, weak: result.weak, off: result.off, eyes: result.eyes, loud: result.loud, hills: result.hills, loudOriginal: mode === 'match' ? aim.loud : null });
    else graph.draw({ at: place, now: playing() || place > 0, part: [part.from, part.to], grips: choosing, marks: original.marks, words: original.words, loudOriginal: original.loud });
  }

  /*
    The sound is played from the same samples as the line is drawn from, never from the file itself:
    after a jump in an MP3 a browser only guesses where it is, and can be a second away.
    The sound is laid out a few seconds ahead. `plan` says which moment comes out when, so the marker
    follows what you hear.
  */
  let sounding = null;               // what plays now: { gain, plan: [{ at, end, from, rate }], ... }
  let speaker = null;
  let resting = null;
  const playing = () => !!sounding;
  const AHEAD = 3, PIECE = 1.5;      // seconds

  function play() {
    if (playing()) return pause();
    const long = part.to - part.from;
    if (place < part.from || place > part.to - Math.min(0.1, long / 5)) place = part.from;
    $('play').textContent = 'Pause';
    sound();
  }

  async function sound() {
    const mine = sounding = { plan: [], last: -1, sources: [], note: $('note').textContent };
    clearTimeout(resting);
    if (navigator.audioSession) navigator.audioSession.type = 'playback';     // an iPhone on silent still plays
    if (!speaker) speaker = new (window.AudioContext || window.webkitAudioContext)();
    const awake = speaker.resume();
    if (!original.ready) say('Getting the sound ready.');
    const [x] = await Promise.all([original.full, awake]).catch(() => [null]);
    if (sounding !== mine) return;
    if (!x) {
      pause();
      say('This sound can’t be played in this browser, but you can still match it.', true);
      return;
    }
    if ($('note').textContent === 'Getting the sound ready.') say(mine.note);
    mine.gain = speaker.createGain();
    mine.gain.connect(speaker.destination);
    mine.x = x;
    mine.next = speaker.currentTime + 0.03;
    const long = part.to - part.from;
    if (choosing && long <= 20) {                  // short: one piece that repeats by itself
      let y = Stretch.cut(x, original.skip + part.from, original.skip + part.to, part.rate);
      if (lesson) y = joined([y, new Float32Array(BREATH * Stretch.RATE)]);        // time to take a breath
      const src = lay(mine, y, mine.next, (place - part.from) / part.rate, true);
      mine.loop = src.buffer.duration;
      mine.start = mine.next - Math.min(mine.loop - 0.01, (place - part.from) / part.rate);
    } else {
      mine.at = place;
      fill(mine);
      mine.timer = setInterval(() => fill(mine), 300);
    }
    follow();
  }

  function lay(s, y, at, into, loop) {
    const buffer = speaker.createBuffer(1, Math.max(1, y.length), Stretch.RATE), src = speaker.createBufferSource();
    buffer.getChannelData(0).set(y);
    src.buffer = buffer;
    src.loop = loop;
    src.connect(s.gain);
    s.sources.push(src);
    src.onended = () => s.sources.splice(s.sources.indexOf(src), 1);
    src.start(at, Math.min(into, buffer.duration - 0.01));
    return src;
  }

  // Lays the next pieces of a long sound. They overlap for 5 ms with the same sound, so no seam is heard.
  function fill(s) {
    const R = Stretch.RATE, over = 160;
    if (s.next < speaker.currentTime) s.next = speaker.currentTime + 0.03;         // the page was held up
    while (!s.done && s.next < speaker.currentTime + AHEAD) {
      if (!s.stream) {
        s.stream = Stretch.stream(s.x, Math.round((original.skip + s.at) * R), Math.min(s.x.length, Math.round((original.skip + part.to) * R)), part.rate);
        s.given = 0;
        s.rest = new Float32Array(0);
      }
      const fresh = s.stream.next(Math.round(PIECE * R) + over - s.rest.length);
      const y = new Float32Array(s.rest.length + fresh.length);
      y.set(s.rest);
      y.set(fresh, s.rest.length);
      const end = s.given + y.length >= s.stream.count, keep = end ? 0 : over;
      s.rest = y.slice(y.length - keep);
      for (let i = 0; i < over && i < y.length; i++) { y[i] *= i / over; y[y.length - 1 - i] *= i / over; }
      lay(s, y, s.next, 0, false);
      const many = y.length - keep, from = s.at + s.given / R * part.rate;
      s.plan.push({ at: s.next, end: s.next + many / R, from, rate: part.rate });
      s.next += many / R;
      s.given += many;
      if (end) {
        s.stream = null;
        s.at = part.from;
        s.done = !choosing;                        // a part repeats until you press Pause
      }
    }
  }

  function pause() {
    const s = sounding;
    sounding = null;
    $('play').textContent = step === 'result' ? 'Hear both' : 'Play';
    $('lesson-now').textContent = '';
    if (!s) return;
    clearInterval(s.timer);
    if ($('note').textContent === 'Getting the sound ready.') say(s.note);
    if (s.gain) {
      const now = speaker.currentTime;
      s.gain.gain.setValueAtTime(1, now);
      s.gain.gain.linearRampToValueAtTime(0, now + 0.01);
      for (const src of s.sources) src.stop(now + 0.02);
      setTimeout(() => s.gain.disconnect(), 60);
    }
    clearTimeout(resting);
    resting = setTimeout(() => { if (!sounding) speaker.suspend(); }, 1000);
  }

  // The moment on the speaker's clock that you hear now, counting the delay to the speaker or headphones.
  function hearing(s) {
    const now = speaker.currentTime, stamp = speaker.getOutputTimestamp ? speaker.getOutputTimestamp() : null;
    let t = stamp && stamp.performanceTime > 0 ? stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000 : NaN;
    if (!(t > now - 1 && t <= now + 0.02)) t = now - (speaker.outputLatency || speaker.baseLatency || 0);
    return s.last = Math.max(s.last, t);           // never a step back
  }

  function follow() {
    const s = sounding;
    if (!s || !s.gain || step !== (s.both ? 'result' : 'line')) return;
    const t = hearing(s);
    if (s.both) {
      const at = Math.max(0, t - s.start), you = at >= s.both;
      if (at >= s.both + s.long) { pause(); look(0); return; }
      $('lesson-now').textContent = you ? 'Now: you' : 'Now: the original';
      look(Math.min(aim.seconds, you ? at - s.both : at));
    } else if (s.loop) look(Math.min(part.to, part.from + Math.max(0, t - s.start) % s.loop * part.rate));
    else {
      while (s.plan.length > 1 && t >= s.plan[0].end) s.plan.shift();
      const p = s.plan[0];
      if (s.done && s.plan.length === 1 && t >= p.end) { pause(); look(part.from); return; }
      look(p.from + Math.max(0, Math.min(p.end, t) - p.at) * p.rate);
    }
    requestAnimationFrame(follow);
  }

  // ---- Learn part by part: listen, do it, hear both, and one thing to change ----

  const GOOD = 75;                   // from this score on you can go to the next part
  const BREATH = 0.7;                // seconds between two times of the same part

  const joined = list => {
    const out = new Float32Array(list.reduce((n, x) => n + x.length, 0));
    let n = 0;
    for (const x of list) { out.set(x, n); n += x.length; }
    return out;
  };

  function learn() {
    pause();
    const now = place;
    if (!original.pieces) original.pieces = Measure.pieces(original.semis, original.db).map(([a, b]) => ({ from: a * FRAME, to: Math.min(original.seconds, b * FRAME), best: null, tries: 0 }));
    const pieces = original.pieces, at = pieces.findIndex(p => p.to > now);
    lesson = { pieces, at: Math.max(0, at) };
    listen();
  }

  // Shows and plays one part, again and again, until you are ready.
  function listen(sounds = true) {
    const p = lesson.pieces[lesson.at];
    pause();
    pick(p.from, p.to);
    graph.zoom = 1;
    graph.load(original.semis, original.seconds, FRAME, original.heights);
    graph.zoom = Math.max(1, Math.min(6, graph.visible * 0.7 / (p.to - p.from)));
    backToLine();
    if (sounds) play();
  }

  function goToPiece(k) {
    lesson.at = k;
    part.rate = 1;
    $('rate').textContent = 'Speed 1×';
    listen();
  }

  function leave() {
    pause();
    lesson = null;
    graph.zoom = 1;
    unpick();
    setRate(1);
    backToLine();
    look(place);
  }

  function showLesson() {
    $('app').classList.toggle('lesson-on', !!lesson);
    $('lesson').hidden = !lesson;
    for (const id of ['again', 'next', 'leave', 'slower']) $(id).hidden = true;
    if (!lesson) return;
    const line = step === 'line', end = step === 'result', { pieces, at } = lesson, p = pieces[at];
    const ready = end && result && result.score >= GOOD, last = at === pieces.length - 1;
    for (const id of ['learn', 'choose', 'more', 'home', 'result', 'part']) $(id).hidden = true;
    $('live').hidden = $('about').hidden = true;
    $('play').hidden = step === 'live';
    if (end) $('play').textContent = 'Hear both';
    $('match').textContent = end ? 'Try again' : 'My turn';
    $('match').classList.toggle('primary', !ready);
    $('again').hidden = !end;
    $('next').hidden = step === 'live' || (last && !end);
    $('next').textContent = last ? 'Do all of it' : 'Next part';
    $('next').classList.toggle('primary', !!ready);
    $('slower').hidden = !(end && !ready && p.tries >= 2 && part.rate > 0.5);
    $('leave').hidden = step === 'live';
    const good = pieces.filter(q => q.best >= GOOD).length;
    $('lesson-count').textContent = 'Part ' + (at + 1) + ' of ' + pieces.length + (good ? ', ' + good + ' good' : '');
    $('lesson-now').textContent = '';
    $('lesson-bar').replaceChildren(...pieces.map((q, k) => {
      const i = document.createElement('i');
      i.className = (q.best >= GOOD ? 'good' : q.tries ? 'tried' : '') + (k === at ? ' here' : '');
      return i;
    }));
    if (line) $('lesson-say').textContent = 'Listen. When you have it in your ear, press “My turn”.';
    if (step === 'live') $('lesson-say').textContent = 'Your turn. Follow the line.';
    if (end) $('lesson-say').textContent = '';
  }

  // After your turn: how it went, the one thing to change, and both voices one after the other.
  function judge(t, c, yours, by) {
    const p = lesson.pieces[lesson.at], tip = Measure.advice(aim.semis, yours.semis, c.shift, c.late, aim.words, c.pairs);
    p.tries++;
    p.best = Math.max(p.best === null ? 0 : p.best, c.score);
    result.score = c.score;
    result.mine = t.x.slice(0, t.n);
    result.by = by === by ? by : 0;
    result.spot = tip ? [tip.from * FRAME, tip.to * FRAME] : null;
    showLesson();
    const ready = c.score >= GOOD, text = tip && tip.text;
    $('lesson-say').textContent = c.score + '%. ' + (ready ? (text ? 'Good. To make it even better: ' + text[0].toLowerCase() + text.slice(1) : 'Very close to the original.')
      : (c.score >= 50 ? 'Almost. ' : 'Not yet. ') + (text || 'Listen to both and follow the ups and downs.'));
    look(0);
    $(ready ? 'next' : 'match').focus({ preventScroll: true });
    both();
  }

  // The original and then you, at the same loudness and from the same moment.
  async function both() {
    if (playing()) return pause();
    const mine = sounding = { plan: [], last: -1, sources: [], note: '' };
    $('play').textContent = 'Pause';
    clearTimeout(resting);
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    if (!speaker) speaker = new (window.AudioContext || window.webkitAudioContext)();
    const [x] = await Promise.all([original.full, speaker.resume()]).catch(() => [null]);
    if (sounding !== mine) return;
    if (!x || !result || !result.mine) return pause();
    const R = Stretch.RATE, a = Stretch.cut(x, original.skip + part.from, original.skip + part.to, part.rate), step1 = Pitch.RATE / R, own = result.mine, from = result.late * Pitch.RATE;
    const b = new Float32Array(Math.round(Math.max(aim.seconds, own.length / Pitch.RATE - result.late) * R));
    let peak = 0;
    for (let i = 0; i < b.length; i++) {
      const s = from + i * step1, k = Math.floor(s), y = own[k] || 0;
      b[i] = y + ((own[k + 1] || 0) - y) * (s - k);
      peak = Math.max(peak, Math.abs(b[i]));
    }
    const gain = Math.min(10 ** (-result.by / 20), 0.95 / Math.max(peak, 1e-6));
    for (let i = 0; i < b.length; i++) b[i] *= gain * Math.min(1, i / 160, (b.length - i) / 160);
    mine.gain = speaker.createGain();
    mine.gain.connect(speaker.destination);
    mine.both = a.length / R + 0.5;
    mine.long = b.length / R;
    mine.start = speaker.currentTime + 0.05;
    lay(mine, joined([a, new Float32Array(R / 2), b]), mine.start, 0, false);
    follow();
  }

  // ---- Speak ----

  async function start(how) {
    if (take) return;
    if (how === 'match' && part.to - part.from < (lesson ? 0.4 : 1)) { say('This part is too short to match. Make it at least 1 second.', true); return; }
    mode = how;
    if (how === 'match') aim = cutPart();
    const match = how === 'match', camera = how === 'camera', laptop = how === 'laptop';
    pause();
    if (navigator.audioSession) navigator.audioSession.type = 'auto';
    for (const id of ['match', 'use-voice', 'use-camera', 'use-laptop']) $(id).disabled = true;
    say(laptop ? 'Choose the tab that makes the sound, and turn on sharing its sound.' : camera ? 'Allow the camera and the microphone to start.' : 'Allow the microphone to start.');
    const mic = new Mic();
    const t = {
      mic, camera, limit: match ? aim.seconds + (lesson ? 3 : 1) : laptop ? 60 * 60 : LONGEST, gone: 0,
      x: new Float32Array(Pitch.RATE * (match ? Math.ceil(aim.seconds + 4) : 30)), n: 0,
      reader: new Pitch.LiveReader(), numbers: new Pitch.LiveNumbers(), semis: [], off: [], far: [], hint: null, hintAt: 0,
      gaps: [], shift: match ? null : 0, shown: 0, late: 0, shownLate: 0, going: false, over: false, eyes: null, eyeProblem: '',
    };
    take = t;
    let problem = null;
    if (camera) Eyes.load().catch(() => {});       // starts loading while you answer the question
    try {
      await mic.open(piece => hear(t, piece), camera, () => lost(t), laptop);
    } catch (error) { problem = error; }
    for (const id of ['match', 'use-voice', 'use-camera', 'use-laptop']) $(id).disabled = false;
    if (take !== t) return mic.close();
    if (problem) {
      take = null;
      const why = {
        NotAllowedError: 'The microphone is not allowed yet. Allow it for this page in your browser, then try again.',
        NotFoundError: 'No microphone was found on this device.',
        NotReadableError: 'Another app is using the microphone. Close it, then try again.',
      };
      if (laptop) say(problem.message === 'no-sound' ? 'No sound was shared. Try again, choose the tab, and turn on sharing its sound.'
        : problem.name === 'NotAllowedError' ? 'Nothing was shared. Try again and choose the tab that makes the sound.' : 'The sound of this computer can’t be shared here.', true);
      else say(why[problem.name] || 'The microphone can’t be opened here.', true);
      return;
    }

    if (lesson) graph.zoom = 1;
    if (match) graph.load(aim.semis, aim.seconds, FRAME, original.heights);
    else graph.loadFree(FRAME);
    show('live');
    clearNumbers();
    graph.draw({ at: 0, now: match, marks: match ? aim.marks : null, words: match ? aim.words : null, loudOriginal: match ? aim.loud : null });
    keepAwake(t);
    if (camera) await prepareEyes(t);
    if (take !== t) return;
    if (match || t.eyes) {
      if (camera) scrollTo(0, 0);      // the numbers and the picture are at the top, by the lens
      if (match && !lesson) say('Follow the path with your voice.' + (part.rate < 1 ? ' It goes at ' + part.rate + '× speed.' : ''));
      for (const n of ['3', '2', '1']) {
        $('count').hidden = false;
        $('count').textContent = n;
        await new Promise(r => setTimeout(r, lesson ? 600 : 800));
        if (take !== t) return;
      }
      for (let i = 0; i < 30 && t.eyes && !t.eyes.ready; i++) {
        await new Promise(r => setTimeout(r, 100));
        if (take !== t) return;
      }
      $('count').hidden = true;
    }
    if (t.eyes) t.eyes.begin();
    if (laptop) say('Play the sound now. One clear voice works best. Sounds behind it give a wrong line.');
    else if (!match) say(t.eyeProblem || 'Speak now. Your voice draws the line.', !!t.eyeProblem);
    t.going = true;
    paint(t);
    tick(t);
  }

  // The phone screen would switch off while you speak. The phone drops this when you leave the page.
  function keepAwake(t) {
    if (navigator.wakeLock) navigator.wakeLock.request('screen').then(l => { if (take === t) t.lock = l; else l.release(); }).catch(() => {});
  }

  document.addEventListener('visibilitychange', () => {
    if (take && document.visibilityState === 'visible') keepAwake(take);
  });

  // The microphone was taken away: keep what was recorded so far.
  async function lost(t) {
    if (take !== t) return;
    const part = t.going;
    await finish();
    if (!take && (step === 'result' || !part)) say(mode === 'laptop' ? 'Sharing was stopped.' : 'The microphone was disconnected, so the recording stopped.', mode !== 'laptop');
  }

  // Every new piece of sound comes here.
  function hear(t, piece) {
    if (t.over) return;
    if (!t.going) {                  // before the start: learn how loud the room is
      if (mode === 'match') t.reader.learnRoom(Pitch.loudness(piece, 0, piece.length || 1));
      return;
    }
    if (mode === 'laptop' && t.n + piece.length > t.x.length) {      // keeps the last 4 seconds, the rest is wiped
      const cut = Math.floor(t.n / Pitch.HOP) * Pitch.HOP - 4 * Pitch.RATE;
      t.x.copyWithin(0, cut, t.n);
      t.n -= cut;
      t.x.fill(0, t.n);
      t.gone += cut;
      t.reader.forget(cut);
      t.numbers.forget(cut);
    }
    if (t.n + piece.length > t.x.length && mode !== 'match') {
      const bigger = new Float32Array(t.x.length * 2);
      bigger.set(t.x);
      t.x = bigger;
    }
    const fits = Math.min(piece.length, t.x.length - t.n);
    t.x.set(piece.subarray(0, fits), t.n);
    t.n += fits;
    t.numbers.add(t.x, t.n);
    while ((t.semis.length + 1) * Pitch.HOP - t.gone <= t.n) {
      const i = t.semis.length;
      if (mode !== 'match') t.reader.learnWhileTalking(t.numbers.now());
      t.reader.read(t.x, (i + 1) * Pitch.HOP - t.gone, t.semis);
      const s = t.semis[i];
      if (mode !== 'match') continue;
      const o = aim.semis[i];
      if (s === s && o === o && o !== undefined) t.gaps.push(s - o);
      if (t.shift === null ? s === s : i % 10 === 0) align(t, i);
      guide(t, i);
    }
    // In a lesson a sound may be held longer than the original: it stops when you do.
    const done = lesson && t.semis.length > aim.count + 20 && t.semis.slice(-25).every(s => s !== s);
    if (done || t.n + t.gone >= t.limit * Pitch.RATE) finish();
  }

  /*
    How far your voice sits above the original (t.shift), and how late you are (t.late, in frames).
    Everybody follows a little late, so both are looked for together: the pair where your last
    12 seconds fit the path best.
  */
  function align(t, i) {
    const from = Math.max(0, i - 600);
    let best = null;
    for (let late = 0; late <= 80; late += 4) {
      const gaps = [];
      for (let j = Math.max(from, late); j <= i; j += 3) {
        const d = t.semis[j] - graph.semis[j - late];
        if (d === d) gaps.push(d);
      }
      if (gaps.length < 20) continue;
      const middle = Pitch.median(gaps);
      let off = 0.004 * late;                    // when it makes no difference, take the least late
      for (const d of gaps) off += Math.min(4, Math.abs(d - middle)) / gaps.length;
      if (!best || off < best.off) best = { off, middle, late };
    }
    if (best) { t.shift = best.middle; t.late = best.late; t.sure = true; }
    else if (!t.sure && t.semis[i] === t.semis[i]) t.shift = height(t, t.semis[i]);
  }

  /*
    Is your voice on the path? `t.off` colours the line. The hint looks at your last 0.6 s together, because
    speech moves too fast to follow every bit, and it stays for at least 0.8 s, so it is calm.
  */
  function guide(t, i) {
    const near = t.semis.slice(Math.max(0, i - 6), i + 1).filter(s => s === s);
    const was = t.off[i - 1] || 0;
    let off = was, far = NaN;
    if (t.sure && near.length >= 3 && t.semis[i] === t.semis[i]) {
      const mine = Pitch.median(near) - t.shift, at = i - 3 - t.late;       // `near` is about 3 frames old
      for (let k = Math.max(0, at - 7); k <= at + 7 && k < aim.count; k++) {
        const d = graph.semis[k] - mine;
        if (d === d && !(Math.abs(d) >= Math.abs(far))) far = d;
      }
      off = far !== far ? was : Math.abs(far) < (was ? 1 : 1.5) ? 0 : 1;
    }
    t.off[i] = off;
    t.far.push(far);
    const last = t.far.slice(-30).filter(v => v === v), way = last.length >= 12 ? Pitch.median(last) : 0;
    const want = Math.abs(way) < (t.hint ? 1 : 1.5) ? null : { up: way > 0, much: Math.abs(way) > 4 };
    const other = !want !== !t.hint || (want && want.up !== t.hint.up);
    if (other && i - t.hintAt >= 40) { t.hint = want; t.hintAt = i; }
  }

  // Before that is known: your voice so far, next to the path at the same moment.
  function height(t, s) {
    if (t.gaps.length) return Pitch.median(t.gaps);
    if (t.middle === undefined) t.middle = Pitch.median(aim.semis.filter(v => v === v));
    return s - t.middle;
  }

  function paint(t) {
    if (take !== t || t.over) return;
    if (t.shift !== null) {
      if (!t.settled) { t.shown = t.shift; t.settled = true; }
      t.shown += (t.shift - t.shown) * 0.12;
      t.shownLate += (t.late * FRAME - t.shownLate) * 0.05;
    }
    t.frames = (t.frames || 0) + 1;
    if (t.frames % 30 === 1 || !t.loud) {
      const from = Math.max(0, t.semis.length - 1500);
      const top = loudness(t.semis.slice(from), t.numbers.db.slice(from)).top;
      t.loud = { db: t.numbers.db, top: top === top ? (t.loud && t.loud.top === t.loud.top ? t.loud.top + (top - t.loud.top) * 0.3 : top) : NaN };
    }
    if (graph.free && t.frames % 6 === 0) graph.follow(t.semis.slice(-1500));
    graph.draw({ at: Math.min(t.limit, (t.n + t.gone) / Pitch.RATE, mode === 'match' ? aim.seconds : Infinity), now: true, yours: t.semis, shift: t.shown, late: t.shownLate, marks: mode === 'match' ? aim.marks : null, words: mode === 'match' ? aim.words : null, off: mode === 'match' ? t.off : null, hint: mode === 'match' ? t.hint : null,
      loud: t.loud.top === t.loud.top ? t.loud : null, hills: hillsNow(t), loudOriginal: mode === 'match' ? aim.loud : null });
    requestAnimationFrame(() => paint(t));
  }

  /*
    Your loudness while you speak. With an original, it is put at the same level as the original.
    Without one, the scale only goes up, when you get louder than before.
  */
  function hillsNow(t) {
    const db = t.numbers.db;
    if (graph.how !== 'below') { t.soft = null; return null; }
    if (!t.soft) t.soft = [];
    Measure.evened(db, t.soft, t.soft.length - 9);
    if (mode !== 'match') {
      const top = t.loud.top;
      if (top === top) t.peak = t.peak === undefined ? top : Math.max(t.peak, top);
      return t.peak === undefined ? null : { soft: t.soft, top: t.peak };
    }
    if (t.sure && (t.gain === undefined || t.frames % 30 === 0)) {
      const pairs = [];
      for (let j = Math.max(t.late, t.semis.length - 600); j < Math.min(t.semis.length, db.length); j += 3) if (j - t.late < aim.count) pairs.push([j - t.late, j]);
      const now = Measure.gain(aim, { semis: t.semis, db }, pairs);
      if (now === now) { if (t.gain === undefined) t.shownGain = now; t.gain = now; }
    }
    if (t.gain === undefined) return null;
    t.shownGain += (t.gain - t.shownGain) * 0.05;
    return { soft: t.soft, top: aim.loud.top + t.shownGain };
  }

  function drop() {
    const t = take;
    if (!t) return null;
    t.over = true;
    t.mic.close();
    $('video').srcObject = null;
    if (t.lock) t.lock.release().catch(() => {});
    take = null;
    return t;
  }

  // ---- More info, while you speak ----

  function clearNumbers() {
    for (const id of ['live-loud', 'live-speed', 'live-pauses', 'live-eye']) $(id).textContent = '–';
    $('live-looking').textContent = '';
    $('live-meter').style.width = '0%';
  }

  // The bar and the looking mark move four times a second, the numbers once a second.
  function tick(t) {
    if (take !== t || t.over) return;
    t.ticks = (t.ticks || 0) + 1;
    if (more) {
      const db = t.numbers.now();
      $('live-meter').style.width = Math.round(Math.max(0, Math.min(100, (db + 60) * 2))) + '%';
      if (t.camera) $('live-looking').textContent = !t.eyes ? 'Off' : t.eyes.looking ? 'Looking' : 'Away';
      if (t.ticks % 4 === 1) numbers(t);
    }
    setTimeout(() => tick(t), 250);
  }

  function numbers(t) {
    const d = t.semis.filter(s => s === s).length * FRAME >= 0.4 ? t.numbers.read(t.semis) : null;
    if (d) {
      $('live-loud').textContent = decibel(d.loudness);
      $('live-speed').textContent = d.speed.count < 4 ? '–' : d.speed.perSecond.toFixed(1);
      $('live-pauses').textContent = d.pauses.count;
    }
    const share = t.eyes && t.eyes.share();
    if (share !== null && share !== undefined) $('live-eye').textContent = Math.round(share * 100) + '%';
  }

  function toggleMore() {
    if (step === 'line') about = !about; else more = !more;
    showMore();
    if (step === 'line') { if (about) $('about').scrollIntoView({ block: 'nearest' }); }
    else if (more && take && take.going) numbers(take);
  }

  function showMore() {
    const line = step === 'line', open = line ? about : more;
    $('more').textContent = open ? 'Less info' : 'More info';
    $('more').setAttribute('aria-expanded', open);
    $('more').setAttribute('aria-controls', line ? 'about' : 'live');
    $('live').hidden = !(more && step === 'live' && mode !== 'laptop');
    $('about').hidden = !(line && about);
    if (line && about) tellFile();
  }

  // The uploaded voice on its own, or the part you chose. These are the same numbers as "original" in the result.
  function tellFile() {
    const from = Math.floor(part.from / FRAME), to = Math.min(original.count, Math.ceil(part.to / FRAME));
    const d = Pitch.describe(original, from, to), p = d.pauses;
    const raw = original.raw.slice(from, to), semis = original.semis.slice(from, to);
    const long = Measure.longNotes(raw), breath = Measure.breath(semis, original.db.slice(from, to)), range = Measure.range(semis);
    $('about-what').textContent = to - from >= original.count - 1 ? 'About this recording'
      : 'About the part from ' + clock(part.from) + ' to ' + clock(part.to);
    const rows = [
      ['Loudness', decibel(d.loudness), '0 dB is the loudest a file can hold.'],
      d.speed.count < 4 ? ['Speed', 'Not enough sound', '']
        : ['Speed', d.speed.perSecond.toFixed(1) + ' syllables a second', 'At normal speed. A rough estimate from the sound, not from words.'],
      ['Pauses', pauseWord(p), pauseMore(p)],
      ['Range', !range ? 'Not measured' : range.high - range.low < 7 ? 'Narrow' : range.high - range.low < 14 ? 'Medium' : 'Wide',
        range ? 'Mostly from ' + hertz(range.low) + ' to ' + hertz(range.high) + ' Hz. A bigger number is a higher voice.' : 'Not enough voice to tell.'],
      ['Long sounds', holdWord(long), long ? holdMore(long) : 'No sound is held for most of a second.'],
      ['Vibration', vibratoWord(long), vibratoMore(long)],
      ['Breath', breathWord(breath), breath ? breathMore(breath) : 'No phrase is long enough to tell.'],
    ];
    $('about-facts').replaceChildren(...rows.map(([name, word, text]) => {
      const div = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
      const strong = document.createElement('strong'), span = document.createElement('span');
      dt.textContent = name;
      strong.textContent = word;
      span.textContent = text;
      dd.append(strong, span);
      div.append(dt, dd);
      return div;
    }));
  }

  const decibel = v => String(Math.round(v)).replace('-', '−') + ' dB';

  // ---- Camera ----

  async function prepareEyes(t) {
    if (!t.mic.camera) {
      $('camera').hidden = true;
      t.eyeProblem = 'The camera can’t be opened, so this is voice only.';
      return;
    }
    const video = $('video');
    video.srcObject = t.mic.stream;
    Promise.resolve(video.play()).catch(() => {});
    busy('Getting the camera check ready');
    let finder = null;
    try {
      finder = await Promise.race([Eyes.load(), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 60000))]);
    } catch (_) {
      t.eyeProblem = 'The camera check can’t be loaded, so this is voice only.';
    }
    if (take !== t) return;
    $('busy').hidden = true;
    if (!finder) return;
    t.eyes = new Eyes.EyeCheck();
    watch(t, finder, video);
  }

  // Looks at the picture a few times a second. A slow phone gets longer rests.
  function watch(t, finder, video) {
    if (take !== t || t.over || !t.eyes) return;
    const began = performance.now();
    if (video.readyState >= 2) {
      try {
        const d = Eyes.direction(finder.detectForVideo(video, began));
        if (t.going) t.eyes.add(d, t.n / Pitch.RATE);
        else t.eyes.learn(d);
        t.misses = 0;
      } catch (_) {
        t.misses = (t.misses || 0) + 1;
        if (t.misses > 4) {
          t.eyes = null;
          t.eyeProblem = 'The camera check stopped, so this is voice only.';
          if (t.going) say(t.eyeProblem, true);
          return;
        }
      }
    }
    setTimeout(() => watch(t, finder, video), Math.max(120, 2 * (performance.now() - began)));
  }

  // ---- Result ----

  // Drops the recording and goes back to where it was started.
  function giveUp() {
    if (mode === 'match') { drop(); if (lesson) listen(); else backToLine(); } else home();
  }

  async function finish() {
    if (take && !take.going) return giveUp();       // stopped before it began
    const t = drop();
    if (!t) return;
    const mine = job, match = mode === 'match';
    $('stop').hidden = $('more').hidden = true;
    if (mode === 'laptop') return showLine(t);
    say('Working out your result.');
    const yours = await Pitch.analyse(t.x.slice(0, t.n));
    if (mine !== job) return;
    const long = t.n > Pitch.RATE * (lesson ? 0.5 : 1);
    const c = !long || !hasVoice(yours) ? null
      : match ? Pitch.compare(aim, yours, 0, aim.count) : {};
    if (!c) {
      if (lesson) listen(false); else if (match) backToLine(); else home();
      say(long ? 'Your voice was not heard clearly. Move closer to the microphone and try again.'
        : 'That was too short. Try again and speak a little longer.', true);
      return;
    }
    c.yours = t.numbers.read(t.semis) || Pitch.describe(yours);     // the same numbers as in More info
    const eyes = t.eyes && t.eyes.spans.length ? t.eyes.spans : null;
    result = { semis: yours.semis, shift: match ? c.shift : 0, seconds: match ? aim.seconds : yours.seconds, eyes, loud: loudness(yours.semis, yours.db),
      late: match ? c.late * FRAME : 0, off: match ? Measure.offPath(aim.semis, yours.semis, c.shift, c.pairs) : null };
    const by = match ? Measure.gain(aim, yours, c.pairs) : 0;
    result.hills = { soft: Measure.evened(yours.db), top: !match ? result.loud.top : by === by ? aim.loud.top + by : result.loud.top };
    if (!match) graph.endFree(yours.semis, yours.seconds);
    $('seek').max = result.seconds;
    show('result');
    if (match) tellMatch(c, yours); else tellFree(c.yours);
    tellEyes(t);
    tellMore(yours);
    look(0);
    if (lesson) judge(t, c, yours, by);
  }

  // The sound of the computer: the line stays to look back at, the sound itself is gone.
  function showLine(t) {
    t.x = null;
    const semis = Float32Array.from(t.semis), db = Float32Array.from(semis, (_, i) => t.numbers.db[i] || -100);
    if (!hasVoice({ semis })) { home(); say('No clear voice was heard in that sound.', true); return; }
    result = { semis, shift: 0, seconds: semis.length * FRAME, eyes: null, loud: loudness(semis, db), late: 0, off: null };
    result.hills = { soft: Measure.evened(db), top: result.loud.top };
    graph.endFree(semis, result.seconds);
    $('seek').max = result.seconds;
    show('result');
    look(0);
  }

  // Which strong parts of the original were weak in yours.
  function tellStrong(c, yours) {
    const same = Measure.sameStress(aim.marks, yours, c.pairs), heard = same.filter(v => v !== null).length;
    const weak = aim.marks.filter((_, k) => same[k] === false);
    result.weak = same.map(v => v === false);
    $('strong-word').textContent = !aim.marks.length ? 'None' : !heard ? 'Not measured' : heard - weak.length + ' of ' + heard;
    $('strong-more').textContent = !aim.marks.length ? 'Nothing stands out clearly in the original.'
      : (weak.length ? 'Yours was weaker at ' + weak.slice(0, 5).map(m => clock(m.at * FRAME) + (m.why.length ? ' (' + m.why.join(', ') + ')' : '')).join(', ') + (weak.length > 5 ? ' and more' : '') + '. ' : '')
        + 'An estimate of the parts that are louder, longer or higher than the rest.';
  }

  function tellMatch(c, yours) {
    tellStrong(c, yours);
    const tune = Measure.tune(aim.semis, yours.semis, c.shift, c.pairs), time = Measure.timing(aim.semis, yours.semis, c.late);
    remember(c.score, tune);
    $('tune-word').textContent = tune === null ? 'Not measured' : Math.round(tune * 100) + '% on the path';
    $('tune-more').textContent = 'How much of the original you followed closely. A higher or lower voice is fine.';
    if (!time) { $('time-word').textContent = 'Not measured'; $('time-more').textContent = ''; } else {
      const late = time.late, by = Math.abs(late).toFixed(1) + ' s', long = time.length === null ? null : Math.round((time.length - 1) * 100);
      $('time-word').textContent = Math.abs(late) < 0.25 ? 'On time' : late > 0 ? by + ' late' : by + ' early';
      $('time-more').textContent = long === null ? '' : Math.abs(long) < 15 ? 'You hold phrases about as long as the original.'
        : 'Your phrases are ' + Math.abs(long) + '% ' + (long < 0 ? 'shorter' : 'longer') + ' than the original.';
      const held = Measure.lengths(aim.semis, yours.semis, c.shift, c.late, aim.words).slice(0, 3).sort((a, b) => a.from - b.from);
      if (held.length) $('time-more').textContent += ' ' + held.map(v => 'At ' + clock(v.from * FRAME) + ' too ' + (v.yours < v.theirs ? 'short' : 'long') + ': ' + v.yours.toFixed(1) + ' s, the original ' + v.theirs.toFixed(1) + ' s.').join(' ');
    }
    const you = c.yours, them = c.original;
    $('result').classList.remove('alone');
    $('score-part').hidden = false;
    for (const e of document.querySelectorAll('.only-match')) e.hidden = false;
    $('score').textContent = c.score;

    const d = Math.round(you.loudness) - Math.round(them.loudness);
    $('loud-word').textContent = Math.abs(d) < 5 ? 'Close' : d > 0 ? 'Louder' : 'Softer';
    $('loud-more').textContent = 'You ' + decibel(you.loudness) + ', original ' + decibel(them.loudness) + '. It also depends on your microphone.';

    if (you.speed.count < 4 || them.speed.count < 4) notEnough();
    else {
      const k = you.speed.perSecond / them.speed.perSecond;
      $('speed-word').textContent = k > 1.45 ? 'Faster' : k > 1.2 ? 'A bit fast' : k < 0.65 ? 'Slower' : k < 0.83 ? 'A bit slow' : 'Close';
      $('speed-more').textContent = 'You ' + you.speed.perSecond.toFixed(1) + ', original ' + them.speed.perSecond.toFixed(1)
        + ' syllables a second. A rough estimate from the sound, not from words.';
    }

    const p = you.pauses, q = them.pauses, extra = p.count - q.count;
    $('pause-word').textContent = extra === 0 ? 'Same number' : Math.abs(extra) + (extra > 0 ? ' more' : ' fewer');
    $('pause-more').textContent = 'You ' + p.count + ' (' + p.seconds.toFixed(1) + ' s), original ' + q.count + ' (' + q.seconds.toFixed(1) + ' s).';
  }

  function tellFree(you) {
    $('result').classList.add('alone');
    $('score-part').hidden = true;
    for (const e of document.querySelectorAll('.only-match')) e.hidden = true;
    $('loud-word').textContent = decibel(you.loudness);
    $('loud-more').textContent = '0 dB is the loudest this microphone can take.';
    if (you.speed.count < 4) notEnough();
    else {
      $('speed-word').textContent = you.speed.perSecond.toFixed(1) + ' syllables a second';
      $('speed-more').textContent = 'A rough estimate from the sound, not from words.';
    }
    const p = you.pauses;
    $('pause-word').textContent = pauseWord(p);
    $('pause-more').textContent = pauseMore(p);
  }

  // The same words for your voice and for an uploaded one.
  const pauseWord = p => (p.count === 0 ? 'None' : p.count + (p.count === 1 ? ' pause' : ' pauses'));
  const pauseMore = p => (p.count ? p.seconds.toFixed(1) + ' seconds in total.' : 'No silence longer than a third of a second.');
  const holdWord = long => (!long ? 'None' : long.wobble < 20 ? 'Steady' : long.wobble < 28 ? 'A little shaky' : 'Shaky');
  const hertz = s => Math.round(55 * 2 ** (s / 12));
  const holdMore = long => long.count + (long.count === 1 ? ' long sound' : ' long sounds') + (long.wobble < 20 ? ', staying at the same height.' : long.wobble < 28 ? ', drifting up or down a little.' : ', drifting up or down.');
  const vibratoWord = long => (!long ? 'Not measured' : long.vibrato ? 'Yes' : 'None heard');
  const vibratoMore = long => (long && long.vibrato ? 'About ' + Math.round(long.vibrato.rate) + ' swings a second.' : 'An even, fast swing on long sounds. Speech does not need it.');
  const breathWord = b => (!b ? 'Not enough sound' : b.drop > 9 ? 'Fades at the end' : 'Strong to the end');
  const breathMore = b => 'Longest phrase ' + b.longest.toFixed(1) + ' s. A guess from how loud the phrases end.';

  function tellMore(yours) {
    const long = Measure.longNotes(yours.raw), breath = Measure.breath(yours.semis, yours.db);
    $('hold-word').textContent = holdWord(long);
    $('hold-more').textContent = long ? holdMore(long) : 'Hold one sound for a second to see how steady it is.';
    $('vib-word').textContent = vibratoWord(long);
    $('vib-more').textContent = vibratoMore(long);
    $('breath-word').textContent = breathWord(breath);
    $('breath-more').textContent = breath ? breathMore(breath) : 'Speak a longer phrase to see this.';
  }

  // ---- Practice history, only in this browser ----

  // Since this moment one big miss costs less, so earlier scores are not comparable. They get their own line.
  const NEW_SCORE = Date.parse('2026-12-31T02:11:27Z');

  function history() {
    try { return JSON.parse(localStorage.getItem('practice')) || []; } catch (_) { return []; }
  }

  function remember(score, tune) {
    const whole = part.to - part.from > original.seconds - 0.1;
    const list = history();
    list.push({ at: Date.now(), name: $('file-name').textContent, part: whole ? null : [part.from, part.to], rate: part.rate, score, tune });
    try { localStorage.setItem('practice', JSON.stringify(list.slice(-1000))); } catch (_) { /* private windows may not save */ }
  }

  function showPast() {
    const groups = new Map();
    for (const p of history()) {
      const day = new Date(p.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
      const what = p.name + (p.part ? ', ' + clock(p.part[0]) + ' to ' + clock(p.part[1]) : '') + (p.rate < 1 ? ', slower' : '');
      const old = p.at < NEW_SCORE;
      const id = day + '\n' + what + '\n' + old, g = groups.get(id) || { day, what, old, best: 0, tries: 0 };
      g.best = Math.max(g.best, p.score);
      g.tries++;
      groups.delete(id);
      groups.set(id, g);
    }
    $('past-list').replaceChildren(...[...groups.values()].reverse().map(g => {
      const li = document.createElement('li'), name = document.createElement('span'), best = document.createElement('strong'), more = document.createElement('small');
      name.textContent = g.what;
      best.textContent = 'Best ' + g.best + '%';
      more.textContent = g.day + ', ' + g.tries + (g.tries === 1 ? ' try' : ' tries') + (g.old ? ', scored with the old, stricter rule' : '');
      li.append(name, best, more);
      return li;
    }));
    show('past');
  }

  function notEnough() {
    $('speed-word').textContent = 'Not enough sound';
    $('speed-more').textContent = 'Speak a little longer to see this.';
  }

  function tellEyes(t) {
    $('eye-part').hidden = !t.camera;
    if (!t.camera) return;
    const share = t.eyes ? t.eyes.share() : null;
    $('eye-word').textContent = share === null ? 'Not measured' : Math.round(share * 100) + '%';
    $('eye-more').textContent = share !== null ? 'Of the time you looked at the camera. A simple check, not exact eye tracking.'
      : t.eyeProblem || 'Your face was not seen clearly.';
  }

  // ---- Buttons ----

  $('use-voice').addEventListener('click', () => start('voice'));
  $('use-camera').addEventListener('click', () => start('camera'));
  $('use-laptop').addEventListener('click', () => start('laptop'));
  $('open-past').addEventListener('click', showPast);
  $('past-clear').addEventListener('click', () => {
    if (!confirm('Delete your whole practice history?')) return;
    try { localStorage.removeItem('practice'); } catch (_) { /* nothing was saved */ }
    home();
  });
  $('choose').addEventListener('click', () => {
    if (choosing) { unpick(); look(place); return; }
    const from = place >= graph.start && place < graph.start + graph.visible * 0.8 ? place : graph.start + graph.visible / 3;
    pause();
    pick(from, from + Math.min(2, graph.visible / 3));
    settle();
  });

  // The part is picked: hold the view on it and play it.
  function settle() {
    graph.hold([part.from, part.to]);
    if (lesson) Object.assign(lesson.pieces[lesson.at], { from: part.from, to: part.to });
    look(part.from);
    play();
  }
  $('rate').addEventListener('click', () => setRate(RATES[(RATES.indexOf(part.rate) + 1) % RATES.length]));
  $('file').addEventListener('change', e => { openFile(e.target.files[0]); e.target.value = ''; e.target.blur(); });
  $('play').addEventListener('click', () => (step === 'result' ? both() : play()));
  $('learn').addEventListener('click', learn);
  $('again').addEventListener('click', () => listen());
  $('slower').addEventListener('click', () => { part.rate = RATES[RATES.indexOf(part.rate) + 1]; $('rate').textContent = 'Speed ' + part.rate + '×'; listen(); });
  $('next').addEventListener('click', () => {
    if (lesson.at < lesson.pieces.length - 1) return goToPiece(lesson.at + 1);
    leave();
    look(0);
    start('match');
  });
  $('leave').addEventListener('click', leave);
  $('match').addEventListener('click', () => start(mode));
  $('stop').addEventListener('click', finish);
  $('more').addEventListener('click', toggleMore);
  $('home').addEventListener('click', home);
  function goTo(t) {
    t = Math.max(0, Math.min(graph.seconds, t));
    if (step === 'line' && lesson && (t < part.from || t > part.to)) {      // press on another part to go there
      const k = lesson.pieces.findIndex(p => t < p.to);
      if (k >= 0 && k !== lesson.at) goToPiece(k);
      return;
    }
    if (step === 'line' && choosing && (t < part.from || t > part.to)) unpick();
    const was = playing();
    if (was) pause();
    look(t);
    if (was) play();
  }

  // The small picture of the whole recording: press or drag on it. The slider in it is for the keyboard.
  $('seek').addEventListener('input', e => goTo(Number(e.target.value)));
  // With Ctrl, Cmd or Shift held, a drag picks a part, here and on the graph.
  const picks = e => e.pointerType === 'mouse' && (e.ctrlKey || e.metaKey || e.shiftKey);
  let sliding = null;                // { x, first, picks, picked }
  const onMap = e => { const box = $('map').getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * graph.seconds; };
  $('whole').addEventListener('pointerdown', e => {
    if (e.button) return;
    sliding = { x: e.clientX, first: onMap(e), picks: step === 'line' && picks(e), picked: false };
    $('whole').setPointerCapture(e.pointerId);
    if (!sliding.picks) goTo(onMap(e));
  });
  $('whole').addEventListener('pointermove', e => {
    if (!sliding) return;
    if (!sliding.picks) { goTo(onMap(e)); return; }
    if (!sliding.picked && Math.abs(e.clientX - sliding.x) <= 4) return;
    if (!sliding.picked) pause();
    sliding.picked = true;
    const t = onMap(e);
    pick(Math.min(sliding.first, t), Math.max(sliding.first, t));
    graph.hold([part.from, part.to]);
    look(part.from);
  });
  for (const end of ['pointerup', 'pointercancel']) $('whole').addEventListener(end, () => {
    const s = sliding;
    sliding = null;
    if (s && s.picked) settle();
    else if (s && s.picks && end === 'pointerup') goTo(s.first);
  });
  // A drag must not select the text around it, and Ctrl + click opens a menu on a Mac.
  for (const id of ['graph', 'whole']) $(id).addEventListener('mousedown', e => e.preventDefault());
  $('whole').addEventListener('contextmenu', e => { if (sliding) e.preventDefault(); });

  // Where the loudness is shown. This browser remembers it.
  function setLoudness(how) {
    graph.how = ['below', 'line', 'off'].includes(how) ? how : 'below';
    $('how').value = graph.how;
    $('legend-loud').hidden = graph.how !== 'line';
    graph.draw();
  }
  $('how').addEventListener('change', e => {
    setLoudness(e.target.value);
    if (!tabbed) e.target.blur();                  // so Space plays again
    try { localStorage.setItem('loudness', graph.how); } catch (_) { /* private windows may not save */ }
  });
  try { setLoudness(localStorage.getItem('loudness')); } catch (_) { setLoudness('below'); }

  // Zoom: the buttons, two fingers, or Ctrl and the mouse wheel.
  function zoom(times) {
    const open = graph.zoomBy(times);
    $('zoom-in').disabled = !open.closer;
    $('zoom-out').disabled = !open.wider;
    $('whole').hidden = !(step === 'line' || step === 'result') || graph.whole;
    if (step === 'line' && choosing) graph.hold([part.from, part.to]);
    if (times !== 1) graph.draw();
  }
  $('zoom-in').addEventListener('click', () => zoom(1.5));
  $('zoom-out').addEventListener('click', () => zoom(1 / 1.5));
  $('graph').addEventListener('wheel', e => {
    if (!e.ctrlKey) {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || graph.whole || !(step === 'line' || step === 'result')) return;
      e.preventDefault();                          // sideways on a trackpad: along the recording
      if (!choosing || step !== 'line') { pause(); look(place + e.deltaX / graph.inner * graph.visible); }
      return;
    }
    e.preventDefault();
    zoom(Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) / 150));
  }, { passive: false });
  const fingers = new Map();
  let apart = 0;
  const between = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };

  /*
    On the graph:
      mouse    drag to move along, Ctrl (or Cmd, or Shift) and drag to pick a part, click to go to a moment
      finger   swipe to move along, hold and then drag to pick a part, tap to go to a moment
      both     drag an end of the part to move it; press outside the part to use all of it again
  */
  let hand = null;                   // { x, now, touch, at, does: null, 'swipe', 'pick', 'from' or 'to', timer }
  const across = e => e.clientX - $('graph').getBoundingClientRect().left;

  function beginPick() {
    hand.does = 'pick';
    clearTimeout(hand.timer);
    pause();
    hand.first = graph.time(hand.x);
    graph.still = graph.start;                     // the view stands still while you drag
    dragPart();
    if (hand.touch && navigator.vibrate) navigator.vibrate(15);
  }

  // Runs while you drag. Past the edge of the graph, the view moves along.
  function dragPart() {
    const h = hand;
    if (!h || !h.does || h.does === 'swipe') return;
    if (!graph.whole) {
      const over = h.now < graph.x(graph.start) ? h.now - graph.x(graph.start) : Math.max(0, h.now - graph.x(graph.start + graph.visible));
      if (over) graph.still = Math.max(0, Math.min(graph.seconds - graph.visible, graph.start + Math.max(-60, Math.min(60, over)) / 60 * graph.visible * 0.005));
      if (over) graph.draw();
    }
    const t = Math.max(0, Math.min(original.seconds, graph.time(h.now)));
    if (h.does === 'from') pick(Math.min(t, part.to - SHORTEST), part.to);
    else if (h.does === 'to') pick(part.from, t);
    else pick(Math.min(h.first, t), Math.max(h.first, t));
    look(part.from);
    h.frame = requestAnimationFrame(dragPart);
  }

  function letGo(done) {
    const h = hand;
    hand = null;
    if (!h) return;
    clearTimeout(h.timer);
    cancelAnimationFrame(h.frame);
    if (h.does && h.does !== 'swipe') settle();
    else if (done && !h.does && (step === 'line' || !graph.whole)) goTo(graph.time(h.x));
  }

  $('graph').addEventListener('pointerdown', e => {
    if (e.button) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 2) { letGo(false); apart = between(); }
    if (fingers.size > 1 || !(step === 'line' || step === 'result')) return;
    const touch = e.pointerType !== 'mouse', x = across(e);
    hand = { x, now: x, y: e.clientY, touch, at: place, does: null, picks: picks(e) };
    if (step !== 'line') return;
    if (choosing) {
      const a = Math.abs(x - graph.x(part.from)), b = Math.abs(x - graph.x(part.to));
      if (Math.min(a, b) <= (touch ? 22 : 8)) {
        hand.does = b < a || (a === b && x > graph.x(part.to)) ? 'to' : 'from';
        pause();
        graph.still = graph.start;
        dragPart();
        return;
      }
    }
    if (touch) hand.timer = setTimeout(beginPick, 350);
  });
  addEventListener('pointermove', e => {
    if (fingers.has(e.pointerId)) {
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.size === 2) {
        const now = between();
        if (apart > 0 && now > 0) zoom(now / apart);
        apart = now;
        return;
      }
    }
    if (!hand) {
      if (e.target === $('graph')) {
        const x = across(e), end = step === 'line' && choosing && Math.min(Math.abs(x - graph.x(part.from)), Math.abs(x - graph.x(part.to))) <= 8;
        $('graph').style.cursor = end ? 'ew-resize' : step === 'line' && picks(e) ? 'crosshair' : '';
      }
      return;
    }
    hand.now = across(e);
    if (!hand.does && Math.abs(hand.now - hand.x) > (hand.touch ? 10 : 4)) {
      if (!hand.picks || step !== 'line') { hand.does = 'swipe'; clearTimeout(hand.timer); if (lesson && step === 'line') { hand = null; return; } pause(); if (step === 'line' && choosing && !graph.whole) { hand.at = graph.start + graph.visible * 0.38; unpick(); } } else beginPick();
    }
    if (hand.does !== 'swipe') return;
    if (!graph.whole) look(hand.at - (hand.now - hand.x) / graph.inner * graph.visible);
    else if (step === 'line') look(Math.max(part.from, Math.min(part.to, graph.time(hand.now))));
  });
  for (const end of ['pointerup', 'pointercancel']) addEventListener(end, e => { if (!fingers.delete(e.pointerId)) return; letGo(end === 'pointerup'); });
  // While a finger picks a part, the page must not scroll and no menu may open.
  $('graph').addEventListener('touchmove', e => { if (hand && hand.does && hand.does !== 'swipe' && e.cancelable) e.preventDefault(); }, { passive: false });
  $('graph').addEventListener('contextmenu', e => { if (hand) e.preventDefault(); });

  /*
    Keys. They work wherever the focus is, also right after a click on a button. Someone who walks through
    the buttons with Tab can still press them with Space.
  */
  let tabbed = false;

  // How far an arrow key goes, in seconds. One press is a small step, to check a moment again. Pressing
  // quickly or holding the key makes the steps longer. A pause or the other way starts small again.
  const STRIDES = [0.5, 0.5, 1, 1, 2, 2, 3];
  let walk = { way: 0, many: 0, at: -Infinity };
  function stride(e, way) {
    if (e.shiftKey) return 0.1;
    const now = performance.now();
    if (e.repeat && now - walk.at < 110) return 0;      // a held key repeats up to 30 times a second
    walk = { way, many: way === walk.way && now - walk.at < 600 ? walk.many + 1 : 0, at: now };
    return STRIDES[Math.min(walk.many, STRIDES.length - 1)];
  }
  addEventListener('pointerdown', () => { tabbed = false; }, true);
  const own = e => {
    const t = e.target;
    if (e.ctrlKey || e.altKey || e.metaKey || !t.closest) return true;
    if (t.closest('select, textarea, [contenteditable], input:not([type="range"])')) return true;
    return e.key === ' ' && tabbed && !!t.closest('button, summary, label, a');
  };
  addEventListener('keydown', e => {
    if (e.key === 'Tab') tabbed = true;
    if (own(e)) return;
    const line = step === 'line', key = e.key;
    const to = way => {
      const d = way * stride(e, way);
      if (!d) return;
      if (line && choosing) return goTo(Math.max(part.from, Math.min(part.to - 0.02, place + d)));
      goTo(place + d);
    };
    const doing = {
      ' ': line ? play : step === 'live' ? finish : lesson && step === 'result' ? both : null,
      ArrowLeft: line || (step === 'result' && !graph.whole) ? () => to(-1) : null,
      ArrowRight: line || (step === 'result' && !graph.whole) ? () => to(1) : null,
      s: line ? () => $('rate').click() : null,
      '+': $('under').hidden ? null : () => zoom(1.5),
      '-': $('under').hidden ? null : () => zoom(1 / 1.5),
      '[': line ? () => { pause(); pick(place, choosing ? part.to : original.seconds); settle(); } : null,
      ']': line ? () => { pause(); const end = place; pick(part.from, end); settle(); } : null,
      Escape: lesson && step !== 'live' ? leave : line && choosing ? () => { unpick(); look(place); } : null,
    }[key === '=' ? '+' : key === '_' ? '-' : key === 'S' ? 's' : key];
    if (!doing) return;
    e.preventDefault();
    if (e.repeat && !key.startsWith('Arrow') && !'+=-_'.includes(key)) return;
    doing();
  }, true);
  // Some browsers press the focused button when Space comes up.
  addEventListener('keyup', e => { if (e.key === ' ' && !own(e) && (step === 'line' || step === 'live' || lesson)) e.preventDefault(); }, true);

  // Drop a file anywhere on the page.
  addEventListener('dragover', e => { e.preventDefault(); $('stage').classList.add('over'); });
  addEventListener('dragleave', e => { if (!e.relatedTarget) $('stage').classList.remove('over'); });
  addEventListener('drop', e => {
    e.preventDefault();
    $('stage').classList.remove('over');
    if (!take && e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
  });

  addEventListener('resize', () => { if (step !== 'home' && step !== 'past') zoom(1); });
  addEventListener('pagehide', () => { if (take) giveUp(); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => graph.draw());
  show('home');
})();
