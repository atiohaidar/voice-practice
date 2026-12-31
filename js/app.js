/*
  Three ways to practice:
    voice    speak, and see your own line
    camera   the same, and it checks if you look at the camera
    match    upload a voice, then follow its line with yours
  The steps are: home, line (only for match), live, result.
*/
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const FRAME = Pitch.FRAME_SEC;
  const LONGEST = 10 * 60;           // seconds
  const PRIVATE = 'Your voice and picture stay in this browser. They are not sent anywhere.';

  const graph = new Graph($('graph'));
  const audio = new Audio();
  audio.preload = 'auto';

  let original = null;               // { semis, db, fine, sounding, count, seconds, skip }
  let step = 'home';
  let mode = 'match';
  let take = null;                   // the recording being made now
  let result = null;                 // { semis, shift, seconds, eyes }
  let more = false;                  // is "More info" open
  let job = 0;                       // goes up when something new starts, so old work is dropped

  // ---- What each step shows ----

  function show(next) {
    step = next;
    const home = next === 'home', line = next === 'line', live = next === 'live', end = next === 'result';
    const match = mode === 'match', camera = mode === 'camera';
    $('app').dataset.step = next;
    $('app').dataset.mode = mode;
    $('begin').hidden = !home;
    $('graph').hidden = home;
    $('camera').hidden = !(live && camera);
    $('file-name').hidden = home || !match;
    $('legend').hidden = home || !(match || (camera && end));
    $('legend-original').hidden = !match;
    $('legend-yours').hidden = line;
    $('legend-looking').hidden = !(camera && end && result && result.eyes);
    $('play').hidden = !line;
    $('match').hidden = !(line || end);
    $('match').textContent = end ? 'Try again' : 'Match it with your voice';
    $('match').disabled = false;
    $('stop').hidden = !live;
    $('more').hidden = !live;
    $('live').hidden = !(live && more);
    $('live-eye-part').hidden = !camera;
    $('home').hidden = !(line || end);
    $('result').hidden = !end;
    $('count').hidden = true;
    $('busy').hidden = true;
    if (!home) graph.size();
    $('seek').hidden = !(line || end) || graph.whole;
    say(home ? PRIVATE : '');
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
    result = null;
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
      const a = await Pitch.analyse(sound, p => { if (mine === job) busy('Drawing the pitch line', p); });
      if (mine !== job) return;
      if (!hasVoice(a)) throw new Error('no-voice');
      original = trim(a);
      if (audio.src) URL.revokeObjectURL(audio.src);
      audio.src = URL.createObjectURL(file);
      $('file-name').textContent = file.name;
      backToLine();
      say(cut ? 'This file is long, so only the first 10 minutes are used.' : '');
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
      sounding: a.sounding.slice(from, to), count: to - from, seconds: (to - from) * FRAME, skip: from * FRAME,
    };
  }

  // ---- Look at the original and listen to it ----

  let place = 0;                     // the moment shown, in seconds

  function backToLine() {
    mode = 'match';
    graph.load(original.semis, original.seconds, FRAME);
    $('seek').max = original.seconds;
    show('line');
    look(0);
  }

  function look(t) {
    const seconds = step === 'result' ? result.seconds : original.seconds;
    place = Math.max(0, Math.min(seconds, t));
    $('seek').value = place;
    if (step === 'result') graph.draw({ at: place, yours: result.semis, shift: result.shift, eyes: result.eyes });
    else graph.draw({ at: place, now: !audio.paused || place > 0 });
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

  // ---- Speak ----

  async function start(how) {
    if (take) return;
    mode = how;
    const match = how === 'match', camera = how === 'camera';
    pause();
    for (const id of ['match', 'use-voice', 'use-camera']) $(id).disabled = true;
    say(camera ? 'Allow the camera and the microphone to start.' : 'Allow the microphone to start.');
    const mic = new Mic();
    const t = {
      mic, camera, limit: match ? original.seconds + 1 : LONGEST,
      x: new Float32Array(Pitch.RATE * (match ? Math.ceil(original.seconds + 2) : 30)), n: 0,
      reader: new Pitch.LiveReader(), numbers: new Pitch.LiveNumbers(), semis: [],
      gaps: [], shift: match ? null : 0, shown: 0, going: false, over: false, eyes: null, eyeProblem: '',
    };
    take = t;
    let problem = null;
    if (camera) Eyes.load().catch(() => {});       // starts loading while you answer the question
    try {
      await mic.open(piece => hear(t, piece), camera, () => lost(t));
    } catch (error) { problem = error; }
    for (const id of ['match', 'use-voice', 'use-camera']) $(id).disabled = false;
    if (take !== t) return mic.close();
    if (problem) {
      take = null;
      const why = {
        NotAllowedError: 'The microphone is not allowed yet. Allow it for this page in your browser, then try again.',
        NotFoundError: 'No microphone was found on this device.',
        NotReadableError: 'Another app is using the microphone. Close it, then try again.',
      };
      say(why[problem.name] || 'The microphone can’t be opened here.', true);
      return;
    }

    if (!match) graph.loadFree(FRAME);
    show('live');
    clearNumbers();
    graph.draw({ at: 0, now: match });
    keepAwake(t);
    if (camera) await prepareEyes(t);
    if (take !== t) return;
    if (match || t.eyes) {
      if (camera) scrollTo(0, 0);      // the numbers and the picture are at the top, by the lens
      if (match) say('Follow the line with your voice.');
      for (const n of ['3', '2', '1']) {
        $('count').hidden = false;
        $('count').textContent = n;
        await new Promise(r => setTimeout(r, 800));
        if (take !== t) return;
      }
      for (let i = 0; i < 30 && t.eyes && !t.eyes.ready; i++) {
        await new Promise(r => setTimeout(r, 100));
        if (take !== t) return;
      }
      $('count').hidden = true;
    }
    if (t.eyes) t.eyes.begin();
    if (!match) say(t.eyeProblem || 'Speak now. Your voice draws the line.', !!t.eyeProblem);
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
    if (!take && (step === 'result' || !part)) say('The microphone was disconnected, so the recording stopped.', true);
  }

  // Every new piece of sound comes here.
  function hear(t, piece) {
    if (t.over) return;
    if (!t.going) {                  // before the start: learn how loud the room is
      if (mode === 'match') t.reader.learnRoom(Pitch.loudness(piece, 0, piece.length || 1));
      return;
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
    while ((t.semis.length + 1) * Pitch.HOP <= t.n) {
      const i = t.semis.length;
      if (mode !== 'match') t.reader.learnWhileTalking(t.numbers.now());
      const s = t.reader.read(t.x, (i + 1) * Pitch.HOP);
      t.semis.push(s);
      if (mode !== 'match') continue;
      const o = original.semis[i];
      if (s === s && o === o && o !== undefined) t.gaps.push(s - o);
      if (s === s && (t.shift === null || i % 5 === 0)) t.shift = height(t, s);
    }
    if (t.n >= t.limit * Pitch.RATE) finish();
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
    t.frames = (t.frames || 0) + 1;
    if (graph.free && t.frames % 6 === 0) graph.follow(t.semis.slice(-1500));
    graph.draw({ at: Math.min(t.limit, t.n / Pitch.RATE, mode === 'match' ? original.seconds : Infinity), now: true, yours: t.semis, shift: t.shown });
    requestAnimationFrame(() => paint(t));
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
    more = !more;
    $('more').textContent = more ? 'Less info' : 'More info';
    $('more').setAttribute('aria-expanded', more);
    $('live').hidden = !(more && step === 'live');
    if (more && take && take.going) numbers(take);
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
    if (mode === 'match') { drop(); backToLine(); } else home();
  }

  async function finish() {
    if (take && !take.going) return giveUp();       // stopped before it began
    const t = drop();
    if (!t) return;
    const mine = job, match = mode === 'match';
    $('stop').hidden = $('more').hidden = true;
    say('Working out your result.');
    const yours = await Pitch.analyse(t.x.slice(0, t.n));
    if (mine !== job) return;
    const long = t.n > Pitch.RATE;
    const c = !long || !hasVoice(yours) ? null
      : match ? Pitch.compare(original, yours, 0, original.count) : {};
    if (!c) {
      if (match) backToLine(); else home();
      say(long ? 'Your voice was not heard clearly. Move closer to the microphone and try again.'
        : 'That was too short. Try again and speak a little longer.', true);
      return;
    }
    c.yours = t.numbers.read(t.semis) || Pitch.describe(yours);     // the same numbers as in More info
    const eyes = t.eyes && t.eyes.spans.length ? t.eyes.spans : null;
    result = { semis: yours.semis, shift: match ? c.shift : 0, seconds: match ? original.seconds : yours.seconds, eyes };
    if (!match) graph.endFree(yours.semis, yours.seconds);
    $('seek').max = result.seconds;
    show('result');
    if (match) tellMatch(c); else tellFree(c.yours);
    tellEyes(t);
    look(0);
  }

  function tellMatch(c) {
    const you = c.yours, them = c.original;
    $('result').classList.remove('alone');
    $('score-part').hidden = false;
    $('score').textContent = c.score;

    const d = Math.round(you.loudness) - Math.round(them.loudness);
    $('loud-word').textContent = Math.abs(d) < 5 ? 'Close' : d > 0 ? 'Louder' : 'Softer';
    $('loud-more').textContent = 'You ' + decibel(you.loudness) + ', original ' + decibel(them.loudness) + '. It also depends on your microphone.';

    if (you.speed.count < 4 || them.speed.count < 4) notEnough();
    else {
      const k = you.speed.perSecond / them.speed.perSecond;
      $('speed-word').textContent = k > 1.45 ? 'Faster' : k > 1.2 ? 'A bit fast' : k < 0.65 ? 'Slower' : k < 0.83 ? 'A bit slow' : 'Close';
      $('speed-more').textContent = 'You ' + you.speed.perSecond.toFixed(1) + ', original ' + them.speed.perSecond.toFixed(1)
        + ' beats a second. A rough estimate from the sound, not from words.';
    }

    const p = you.pauses, q = them.pauses, extra = p.count - q.count;
    $('pause-word').textContent = extra === 0 ? 'Same number' : Math.abs(extra) + (extra > 0 ? ' more' : ' fewer');
    $('pause-more').textContent = 'You ' + p.count + ' (' + p.seconds.toFixed(1) + ' s), original ' + q.count + ' (' + q.seconds.toFixed(1) + ' s).';
  }

  function tellFree(you) {
    $('result').classList.add('alone');
    $('score-part').hidden = true;
    $('loud-word').textContent = decibel(you.loudness);
    $('loud-more').textContent = '0 dB is the loudest this microphone can take.';
    if (you.speed.count < 4) notEnough();
    else {
      $('speed-word').textContent = you.speed.perSecond.toFixed(1) + ' beats a second';
      $('speed-more').textContent = 'A rough estimate from the sound, not from words.';
    }
    const p = you.pauses;
    $('pause-word').textContent = p.count === 0 ? 'None' : p.count + (p.count === 1 ? ' pause' : ' pauses');
    $('pause-more').textContent = p.count ? p.seconds.toFixed(1) + ' seconds in total.' : 'No silence longer than a third of a second.';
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
  $('file').addEventListener('change', e => { openFile(e.target.files[0]); e.target.value = ''; });
  $('play').addEventListener('click', play);
  $('match').addEventListener('click', () => start(mode));
  $('stop').addEventListener('click', finish);
  $('more').addEventListener('click', toggleMore);
  $('home').addEventListener('click', home);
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
  addEventListener('pointermove', e => {
    if (hold && (step === 'line' || step === 'result')) look(hold.at - (e.clientX - hold.x) / graph.inner * graph.visible);
  });
  for (const end of ['pointerup', 'pointercancel']) addEventListener(end, () => { hold = null; });

  // Drop a file anywhere on the page.
  addEventListener('dragover', e => { e.preventDefault(); $('stage').classList.add('over'); });
  addEventListener('dragleave', e => { if (!e.relatedTarget) $('stage').classList.remove('over'); });
  addEventListener('drop', e => {
    e.preventDefault();
    $('stage').classList.remove('over');
    if (!take && e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
  });

  addEventListener('resize', () => { if (step === 'line' || step === 'result') $('seek').hidden = graph.whole; });
  addEventListener('pagehide', () => { if (take) giveUp(); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => graph.draw());
  show('home');
})();
