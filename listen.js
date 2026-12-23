// Splits the microphone's sound into the things you say. It learns how loud the room is and
// starts when a voice rises above that. While SI is talking it also learns how much of SI's
// own voice comes back through the speakers, so your voice can cut in and SI's can't.
export const PIECE = 512 / 16000; // seconds of sound in one piece
export class Listener {
  constructor(on) { this.on = on; this.floor = .004; this.echo = 0; this.guard = 1; this.settle = 14; this.speaking = false; this.before = []; this.recent = []; this.now = null; this.still = 0; this.tail = []; this.quiet = 0; }
  hear(f) {
    let e = 0; for (const v of f) e += v * v; const level = Math.sqrt(e / f.length); this.on.level?.(level);
    if (!this.now && this.speaking) { const first = this.settle > 0; if (first) this.settle--; this.echo += (level - this.echo) * (first ? .2 : level > this.echo ? .05 : .03); }
    else if (!this.now) this.floor = level < this.floor ? this.floor * .7 + level * .3 : this.floor * .996 + Math.min(level, this.floor * 3) * .004;
    const bar = Math.max(.007, this.floor * 3.4);
    if (!this.now) {
      this.before.push(f); if (this.before.length > 14) this.before.shift();
      const over = this.speaking; this.recent.push(level > (over ? Math.max(bar * 1.1, this.echo * 2.4) * this.guard : bar)); if (this.recent.length > (over ? 6 : 3)) this.recent.shift();
      if (over) this.#doubt(f, level > bar * .8); else this.tail = [];
      if (this.recent.filter(Boolean).length < (over ? 4 : 3) || (over && this.settle)) return;
      this.now = this.before; this.#begin(over); return;
    }
    this.now.push(f); this.still = level < bar * .55 ? this.still + 1 : 0; const long = this.now.length * PIECE;
    if (this.still * PIECE >= (this.over && long < 1.3 ? .45 : this.on.pause) || long > 40) return this.done();
    if (this.on.part && long - this.sent > .9 && !this.busy) { this.sent = long; this.busy = true; const me = this.now; this.on.ask(me).then((t) => { if (this.now === me && t) this.on.part(t); }, () => { }).finally(() => { this.busy = false; }); }
  }
  #begin(over) { this.before = []; this.recent = []; this.tail = []; this.still = 0; this.sent = 0; this.over = over; this.on.start?.(over); }
  // A soft voice under SI's own: every so often the words are checked, and words SI isn't saying are yours.
  #doubt(f, sound) {
    this.tail.push(f); if (this.tail.length > 48) this.tail.shift(); this.quiet = sound ? 0 : this.quiet + 1; this.heard = (this.heard ?? 0) * .93 + (sound ? .07 : 0);
    if (!this.on.yours || this.checking || this.settle || this.heard < .4 || this.tail.length < 32 || Date.now() - (this.checked ?? 0) < 700) return;
    const l = [...this.tail]; this.checking = true; this.on.ask(l).then((t) => { if (this.speaking && !this.now && t && this.on.yours(t)) { this.now = [...this.tail]; this.#begin(true); } }, () => { }).finally(() => { this.checking = false; this.checked = Date.now(); });
  }
  done() { const l = this.now; if (!l) return; this.now = null; this.recent = []; this.on.said(this.on.ask(l), this.over); }
  // It was SI's own voice or a noise after all: from now on it takes a clearer voice.
  mistaken() { this.guard = Math.min(5, this.guard * 1.45); }
}
