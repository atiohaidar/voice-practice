/* Opens the microphone (and the camera, if asked) and gives its sound at 16,000 samples a second. */
(function () {
  'use strict';

  class Mic {
    // onSound(Float32Array) is called about 50 times a second.
    // With camera, `stream` also holds the picture. If only the camera fails, the voice still opens.
    // With laptop, it listens to another tab (or the whole computer) instead of the microphone.
    // onEnd() is called when the sound is taken away, for example the microphone is unplugged.
    async open(onSound, camera, onEnd, laptop) {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('no-mic');
      // Made first, while the tap still counts, because phones only start sound from a tap.
      const Context = window.AudioContext || window.webkitAudioContext;
      this.ctx = new Context();
      this.ctx.resume();
      try {
        // Phone "improvements" change loudness and cut long notes, so they are switched off.
        const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
        const video = { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } };
        if (laptop) this.stream = await this.share(audio);
        else try {
          this.stream = await navigator.mediaDevices.getUserMedia(camera ? { audio, video } : { audio });
          this.camera = !!camera;
        } catch (error) {
          if (!camera) throw error;
          this.stream = await navigator.mediaDevices.getUserMedia({ audio });
          this.camera = false;
        }
        this.stream.getAudioTracks()[0].addEventListener('ended', onEnd);
        await this.ctx.resume();
        const source = this.ctx.createMediaStreamSource(this.stream);
        const soft = this.ctx.createBiquadFilter();      // removes what 16,000 samples can't hold
        soft.type = 'lowpass';
        soft.frequency.value = 6500;
        source.connect(soft);
        let clean = soft;                                // the same hum filter as for an uploaded file
        for (const q of Pitch.RUMBLE_Q) {
          const cut = this.ctx.createBiquadFilter();
          cut.type = 'highpass';
          cut.frequency.value = Pitch.RUMBLE_HZ;
          cut.Q.value = 20 * Math.log10(q);              // the browser wants this one in decibels
          clean.connect(cut);
          clean = cut;
        }
        const give = this.resampler(onSound);
        try {
          await this.ctx.audioWorklet.addModule('js/mic-worklet.js');
          this.tap = new AudioWorkletNode(this.ctx, 'mic-tap');
          this.tap.port.onmessage = e => give(e.data);
          clean.connect(this.tap);
          this.tap.connect(this.ctx.destination);    // silent, but some browsers only run connected parts
        } catch (_) {
          // Older way, for browsers without worklets.
          this.tap = this.ctx.createScriptProcessor(1024, 1, 1);
          this.tap.onaudioprocess = e => give(e.inputBuffer.getChannelData(0).slice());
          clean.connect(this.tap);
          this.tap.connect(this.ctx.destination);
        }
      } catch (error) {
        this.close();
        throw error;
      }
    }

    // The browser asks what to share. It always wants a picture too, so that is tiny and never shown or read.
    async share(audio) {
      const ask = { audio: { ...audio, suppressLocalAudioPlayback: false }, video: { displaySurface: 'browser', width: { max: 160 }, frameRate: { max: 1 } }, systemAudio: 'include', selfBrowserSurface: 'exclude' };
      if (window.CaptureController) {
        ask.controller = new CaptureController();
        try { ask.controller.setFocusBehavior('no-focus-change'); } catch (_) { /* then the browser goes to the other tab */ }
      }
      const stream = await navigator.mediaDevices.getDisplayMedia(ask);
      if (stream.getAudioTracks().length) return stream;
      stream.getTracks().forEach(t => t.stop());
      throw new Error('no-sound');
    }

    // Only Chrome, Edge and their relatives on a computer can share sound. They are also the ones that know this setting.
    static get canShare() {
      const m = navigator.mediaDevices;
      return !!(m && m.getDisplayMedia && m.getSupportedConstraints().suppressLocalAudioPlayback);
    }

    resampler(onSound) {
      const step = this.ctx.sampleRate / Pitch.RATE;
      let pos = 0, last = 0;
      return x => {
        // `pos` counts from the last sample of the piece before.
        const out = new Float32Array(Math.max(0, Math.ceil((x.length - pos) / step)));
        let n = 0;
        for (; pos < x.length; pos += step) {
          const i = Math.floor(pos), k = pos - i;
          const a = i ? x[i - 1] : last;
          out[n++] = a + (x[i] - a) * k;
        }
        pos -= x.length;
        last = x[x.length - 1];
        onSound(out.subarray(0, n));
      };
    }

    close() {
      if (this.tap) { this.tap.onaudioprocess = null; if (this.tap.port) this.tap.port.onmessage = null; this.tap.disconnect(); }
      if (this.stream) this.stream.getTracks().forEach(t => t.stop());
      if (this.ctx && this.ctx.state !== 'closed') this.ctx.close();
      this.tap = this.stream = this.ctx = null;
    }
  }

  window.Mic = Mic;
})();
