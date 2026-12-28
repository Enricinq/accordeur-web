// Signaux synthétiques, identiques à Tools/yin_reference.py et SignalFactory.swift.
const M64 = (1n << 64n) - 1n;
function lcg(seed) {
  const step = (s) => (s * 6364136223846793005n + 1442695040888963407n) & M64;
  let state = step(BigInt(seed) & M64);
  return () => { state = step(state); return Number(state >> 11n) / 2 ** 53; };
}

export const sine = (f, sr, n, amp = 0.5) =>
  Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / sr));

export const GUITAR = [0.15, 1, 0.7, 0.4, 0.25, 0.15];
export const BANJO = [0.5, 1, 0.9, 0.7, 0.6, 0.5, 0.4, 0.3];

export function plucked(f, sr, n, { amps = GUITAR, B = 1e-4, decay = 1.5, seed = 1 } = {}) {
  const random = lcg(seed);
  const y = new Float64Array(n);
  amps.forEach((a, index) => {
    if (a <= 0) return;
    const k = index + 1, fk = k * f * Math.sqrt(1 + B * k * k), phase = random() * 2 * Math.PI;
    for (let i = 0; i < n; i++) y[i] += a * Math.exp((-decay * k * i) / sr) * Math.sin((2 * Math.PI * fk * i) / sr + phase);
  });
  const peak = y.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  return Float32Array.from(y, (v) => (0.4 * v) / peak);
}

export function noise(n, level, seed = 7) {
  const random = lcg(seed);
  return Float32Array.from({ length: n }, () => {
    const u1 = Math.max(random(), 1e-12), u2 = random();
    return level * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  });
}
