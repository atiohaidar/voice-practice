/*
  "Clear words", the only part that needs a big download, so it starts only when you press Check.
  A speech model writes down what it hears. It runs in this browser, and the sound is not sent anywhere.
  The model also mishears clear speech, so this shows words to read back, not a mark.
*/
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const LONGEST = 60 * 16000;        // samples, so a phone does not work for minutes
  const HINT = 'Read what the computer hears, and look for words it gets wrong. It also makes mistakes with clear speech. For Indonesian. Downloads about 100 MB the first time, so use Wi-Fi.';

  let worker = null, sounds = null, turn = 0;

  function reset() {
    turn++;                          // an answer for an older recording is dropped
    $('words-word').textContent = 'Not checked';
    $('words-more').textContent = HINT;
    $('words-text').textContent = '';
    $('words-start').hidden = false;
    $('words-check').disabled = false;
  }

  function ask(sound, onStep) {
    if (!worker) worker = new Worker('js/words-worker.js?v=4', { type: 'module' });
    return new Promise((yes, no) => {
      worker.onerror = e => { worker = null; no(new Error(e.message || 'worker')); };
      worker.onmessage = ({ data }) => {
        if (data.step !== undefined) onStep(data.step);
        else if (data.error) { worker.terminate(); worker = null; no(new Error(data.error)); }
        else yes(data.text);
      };
      worker.postMessage({ sound: sound.slice(0, LONGEST) });
    });
  }

  const list = text => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);

  // How many words of `a` also come, in the same order, in `b`.
  function shared(a, b) {
    let prev = new Array(b.length + 1).fill(0);
    for (const word of a) {
      const now = [0];
      for (let j = 1; j <= b.length; j++) now[j] = word === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], now[j - 1]);
      prev = now;
    }
    return prev[b.length];
  }

  async function check() {
    const { yours, original } = sounds() || {};
    if (!yours) return;
    const mine = ++turn;
    const step = part => {
      if (mine === turn) $('words-more').textContent = part < 1 ? 'Downloading, ' + Math.round(part * 100) + '%' : 'Listening. This can take a minute on a phone.';
    };
    $('words-check').disabled = true;
    $('words-word').textContent = 'Checking';
    step(0);
    try {
      const heard = await ask(yours, step);
      const wanted = original && mine === turn ? await ask(original, step) : null;
      if (mine !== turn) return;
      const a = wanted === null ? [] : list(wanted);
      $('words-start').hidden = true;
      $('words-word').textContent = !list(heard).length ? 'No words heard'
        : a.length ? shared(a, list(heard)) + ' of ' + a.length + ' words the same as the original' : 'The computer heard';
      $('words-text').textContent = heard.trim() ? '“' + heard.trim() + '”' : '';
      $('words-more').textContent = 'A guess. The computer also mishears clear speech, about 1 word in 3.';
    } catch (_) {
      if (mine !== turn) return;
      reset();
      $('words-word').textContent = 'This could not be checked';
      $('words-more').textContent = 'The download failed, or this device has too little memory. The rest still works.';
    }
  }

  window.Words = {
    reset,
    // `get` gives { yours, original } as sound at 16,000 samples a second. The original may be missing.
    setUp(get) { sounds = get; $('words-check').addEventListener('click', check); },
  };
})();
