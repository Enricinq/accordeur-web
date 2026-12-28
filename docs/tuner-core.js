// Cœur de l'accordeur : portage JavaScript de Packages/TunerCore (Swift).
// Module pur, sans accès au DOM ni au micro, testé par Web/tests/.

const LETTERS = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

function string(number, midi, solfege) {
  const letter = LETTERS[midi % 12];
  return { number, midi, solfege, letter, scientific: `${letter}${Math.floor(midi / 12) - 1}` };
}

/** Cordes de la plus grave à la plus aiguë, soit de gauche à droite sur le manche vertical. */
export const INSTRUMENTS = {
  classicalGuitar: {
    strings: [
      string(6, 40, 'Mi grave'), string(5, 45, 'La'), string(4, 50, 'Ré'),
      string(3, 55, 'Sol'), string(2, 59, 'Si'), string(1, 64, 'Mi aigu'),
    ],
    profile: { medianLength: 5, rmsGate: 0.003, holdFrames: 10 },
  },
  irishTenorBanjo: {
    strings: [string(4, 43, 'Sol'), string(3, 50, 'Ré'), string(2, 57, 'La'), string(1, 64, 'Mi')],
    // Attaque percussive, extinction rapide : lissage plus court, porte plus basse.
    profile: { medianLength: 3, rmsGate: 0.002, holdFrames: 14 },
  },
};

export const A4_MIN = 432;
export const A4_MAX = 446;
export const TOLERANCES = [2, 3, 5, 10];
export const DEFAULTS = {
  instrument: 'classicalGuitar', a4: 440, tolerance: 5, unit: 'cents', keepScreenOn: true,
};

export const DISPLAY_RANGE = 50; // demi-étendue du cadran, en cents
export const SECTOR_WIDTH = 10;
export const SECTORS_PER_SIDE = 5;

export const stringFrequency = (s, a4 = 440) => a4 * 2 ** ((s.midi - 69) / 12);
export const cents = (f, reference) => 1200 * Math.log2(f / reference);
export const hertzOffset = (c, reference) => reference * (2 ** (c / 1200) - 1);
export const clampCents = (c) => Math.min(Math.max(c, -DISPLAY_RANGE), DISPLAY_RANGE);

/** 'inTune' (midi, vert), 'flat' (avant midi, rouge) ou 'sharp' (après midi, rouge). */
export function zone(c, tolerance = 5) {
  if (Math.abs(c) <= tolerance) return 'inTune';
  return c < 0 ? 'flat' : 'sharp';
}

export function sectorIndex(c, tolerance = 5) {
  const a = Math.abs(c);
  if (a <= tolerance) return 0;
  const k = Math.min(Math.ceil((a - tolerance) / SECTOR_WIDTH), SECTORS_PER_SIDE);
  return c < 0 ? -k : k;
}

/** Bornes [bas, haut] d'un secteur, en cents ; le dernier s'étend toujours jusqu'à ±50. */
export function sectorBounds(index, tolerance = 5) {
  if (index === 0) return [-tolerance, tolerance];
  const n = Math.abs(index);
  const inner = tolerance + (n - 1) * SECTOR_WIDTH;
  const outer = n === SECTORS_PER_SIDE ? DISPLAY_RANGE : Math.min(inner + SECTOR_WIDTH, DISPLAY_RANGE);
  return index > 0 ? [inner, outer] : [-outer, -inner];
}

/** Nombre décimal à la française (virgule), signe facultatif. */
export function frenchNumber(x, decimals, signed = false) {
  const digits = Math.abs(x).toFixed(decimals);
  const isZero = Number(digits) === 0;
  const sign = x < 0 && !isZero ? '−' : signed && !isZero ? '+' : '';
  return sign + digits.replace('.', ',');
}

/** Libellé textuel, redondant avec la couleur (accessibilité, daltonisme). */
export function label(c, { tolerance = 5, unit = 'cents', reference = 440 } = {}) {
  const z = zone(c, tolerance);
  if (z === 'inTune') return 'Juste';
  const n = Math.round(Math.abs(c));
  const amount = unit === 'hertz'
    ? `${frenchNumber(Math.abs(hertzOffset(c, reference)), 1)} Hz`
    : `${n} cent${n > 1 ? 's' : ''}`;
  return z === 'flat'
    ? `Trop bas de ${amount} : tendez la corde`
    : `Trop haut de ${amount} : détendez la corde`;
}

/**
 * YIN (de Cheveigné & Kawahara, JASA 2002), étapes 1 à 5, avec recherche limitée à
 * [minFrequency, maxFrequency] et garde de sous-harmonique.
 * Renvoie { frequency, confidence } ou null.
 */
export function detectPitch(x, sampleRate, minFrequency, maxFrequency, threshold = 0.15) {
  const tauMin = Math.max(2, Math.floor(sampleRate / maxFrequency));
  const tauMax = Math.ceil(sampleRate / minFrequency);
  const w = x.length - tauMax - 1;
  if (w < tauMax || tauMax <= tauMin + 2) return null;

  // Fonction de différence, normalisée par sa moyenne cumulée.
  const dn = new Float64Array(tauMax + 2).fill(1);
  let running = 0;
  for (let tau = 1; tau <= tauMax + 1; tau++) {
    let d = 0;
    for (let j = 0; j < w; j++) {
      const delta = x[j] - x[j + tau];
      d += delta * delta;
    }
    running += d;
    if (running > 0) dn[tau] = (d * tau) / running;
  }

  // Premier creux sous le seuil ; à défaut, minimum global (confiance faible).
  let t0 = -1;
  for (let tau = tauMin; tau <= tauMax; tau++) {
    if (dn[tau] < threshold) {
      while (tau + 1 <= tauMax && dn[tau + 1] < dn[tau]) tau++;
      t0 = tau;
      break;
    }
  }
  if (t0 < 0) {
    t0 = tauMin;
    for (let t = tauMin; t <= tauMax; t++) if (dn[t] < dn[t0]) t0 = t;
  }
  // Un minimum collé à la borne signale une fréquence hors fenêtre.
  if (t0 <= tauMin || t0 >= tauMax || dn[t0] > dn[t0 - 1] || dn[t0] > dn[t0 + 1]) return null;

  // Périodicité au moins aussi bonne en τ/2 ou τ/3 : note plus aiguë, donc mauvaise corde.
  for (const k of [2, 3]) {
    const tk = Math.round(t0 / k);
    if (tk < 2) continue;
    const m = Math.min(dn[tk - 1], dn[tk], dn[tk + 1]);
    if (m < threshold && m < 2 * dn[t0]) return null;
  }

  // Interpolation parabolique.
  const a = dn[t0 - 1], b = dn[t0], c = dn[t0 + 1];
  const denom = a - 2 * b + c;
  let shift = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
  if (!Number.isFinite(shift) || Math.abs(shift) > 1) shift = 0;
  return { frequency: sampleRate / (t0 + shift), confidence: Math.max(0, Math.min(1, 1 - b)) };
}

export function rms(x) {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return x.length ? Math.sqrt(s / x.length) : 0;
}

/**
 * Trame d'environ 85 ms, saut d'un quart de trame : 4096 / 1024 à 44,1 et 48 kHz comme dans l'app iOS.
 * Mise à l'échelle pour les autres fréquences (un micro Bluetooth peut descendre à 16 kHz).
 */
export function frameSize(sampleRate) {
  const standard = sampleRate >= 44100 && sampleRate <= 48000;
  const frame = standard ? 4096 : Math.ceil((4096 * sampleRate) / 48000 / 4) * 4;
  return { frame, hop: frame / 4 };
}

/** Porte de niveau → YIN à ±½ octave de la cible → confiance → médiane glissante. */
export class StringTracker {
  constructor({ instrument, target, sampleRate, a4 = 440 }) {
    this.sampleRate = sampleRate;
    this.reference = stringFrequency(target, a4);
    this.profile = INSTRUMENTS[instrument].profile;
    this.history = [];
  }

  /** Renvoie { frequency, cents } ou null en l'absence de note exploitable. */
  process(frame) {
    const half = Math.SQRT2; // 6 demi-tons
    const estimate = rms(frame) >= this.profile.rmsGate
      ? detectPitch(frame, this.sampleRate, this.reference / half, this.reference * half)
      : null;
    if (!estimate || estimate.confidence < 0.8) {
      this.history.length = 0;
      return null;
    }
    this.history.push(estimate.frequency);
    if (this.history.length > this.profile.medianLength) this.history.shift();
    const sorted = [...this.history].sort((p, q) => p - q);
    const frequency = sorted[sorted.length >> 1];
    return { frequency, cents: cents(frequency, this.reference) };
  }
}
