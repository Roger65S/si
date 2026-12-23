// Runs beside the microphone and hands its sound to the page in small pieces.
registerProcessor('mic', class extends AudioWorkletProcessor {
  constructor() { super(); this.piece = new Float32Array(512); this.n = 0; }
  process([[sound]]) { if (sound) for (const v of sound) { this.piece[this.n++] = v; if (this.n === 512) { this.port.postMessage(this.piece); this.piece = new Float32Array(512); this.n = 0; } } return true; }
});
