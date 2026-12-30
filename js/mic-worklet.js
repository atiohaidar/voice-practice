/* Passes the microphone sound to the page in small pieces. */
class MicTap extends AudioWorkletProcessor {
  constructor() { super(); this.piece = new Float32Array(1024); this.n = 0; }
  process(inputs) {
    const x = inputs[0] && inputs[0][0];
    if (x) for (let i = 0; i < x.length; i++) {
      this.piece[this.n++] = x[i];
      if (this.n === this.piece.length) { this.port.postMessage(this.piece.slice()); this.n = 0; }
    }
    return true;
  }
}
registerProcessor('mic-tap', MicTap);
