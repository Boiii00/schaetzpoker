export class Sound {
  private ctx: AudioContext | null = null;
  enabled = localStorage.getItem('sp-sound') !== '0';
  private ensure(): AudioContext | null {
    try {
      if (!this.ctx) this.ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return this.ctx;
    } catch { return null; }
  }
  set(on: boolean) { this.enabled = on; localStorage.setItem('sp-sound', on ? '1' : '0'); }
  private tone(freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.08, delay = 0) {
    if (!this.enabled) return;
    const ctx = this.ensure(); if (!ctx) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * 0.6), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + dur);
  }
  bet() { this.tone(520, 0.09, 'square', 0.05); this.tone(780, 0.08, 'square', 0.04, 0.06); }
  tick() { this.tone(950, 0.05, 'sine', 0.045); }
  warn() { this.tone(440, 0.14, 'sine', 0.07); }
  win() { [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.18, 'sine', 0.08, i * 0.11)); }
  fold() { this.tone(200, 0.16, 'sawtooth', 0.05); }
  reveal() { this.tone(880, 0.12, 'triangle', 0.06); }
  click() { this.tone(1400, 0.04, 'square', 0.035); }
  slotStop() { this.tone(300, 0.09, 'square', 0.07); this.tone(180, 0.12, 'square', 0.05, 0.05); }
  slotWin(big: boolean) {
    const notes = big ? [523, 659, 784, 1046, 1318] : [659, 880];
    notes.forEach((f, i) => this.tone(f, 0.16, 'sine', 0.08, i * 0.09));
    if (big) [784, 1046, 1568].forEach((f, i) => this.tone(f, 0.2, 'triangle', 0.05, 0.45 + i * 0.1));
  }
}
export const sound = new Sound();
