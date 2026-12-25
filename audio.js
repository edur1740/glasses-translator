// Cuts the mic stream into one clip per phrase, using loudness.
export class Segmenter {
  constructor(rate, onClip) { this.rate = rate; this.onClip = onClip; this.noise = 0.003; this.reset(); }
  reset() { this.parts = []; this.pre = []; this.on = false; this.quiet = 0; this.voiced = 0; this.len = 0; }
  push(x) {
    let s = 0; for (const v of x) s += v * v;
    const rms = Math.sqrt(s / x.length), sec = x.length / this.rate;
    const loud = rms > Math.max(this.noise * 2.5, 0.006);
    this.noise += (rms - this.noise) * (rms < this.noise ? 0.2 : this.on ? 0.002 : 0.02);
    if (!this.on) {
      this.pre.push(x); if (this.pre.length * sec > 0.4) this.pre.shift();
      if (loud) { this.on = true; this.parts = this.pre; this.pre = []; this.len = this.parts.length * sec; this.quiet = 0; this.voiced = sec; }
      return rms;
    }
    this.parts.push(x); this.len += sec;
    if (loud) { this.quiet = 0; this.voiced += sec; } else this.quiet += sec;
    if (this.quiet > 0.7 || this.len > 20) {
      const { parts, voiced } = this;
      this.reset();
      if (voiced > 0.3) {
        const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
        let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
        this.onClip(out);
      }
    }
    return rms;
  }
}
// Averages neighbouring samples, which is enough filtering for speech.
export function resample(x, from, to) {
  const r = from / to, out = new Float32Array(Math.floor(x.length / r));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * r), b = Math.max(a + 1, Math.min(x.length, Math.floor((i + 1) * r)));
    let s = 0; for (let j = a; j < b; j++) s += x[j];
    out[i] = s / (b - a);
  }
  return out;
}
