import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../docs/tuner-core.js';
import { BANJO, noise, plucked, sine } from './signals.mjs';

const RATES = [16000, 24000, 44100, 48000, 96000];
const guitar = T.INSTRUMENTS.classicalGuitar.strings;
const banjo = T.INSTRUMENTS.irishTenorBanjo.strings;
const byName = (list, name) => list.find((s) => s.scientific === name);
const once = (x, sampleRate, instrument, target, a4 = 440) =>
  new T.StringTracker({ instrument, target, sampleRate, a4 }).process(x);
const near = (r, f, tolerance, info) => {
  assert.ok(r, `${info} : aucune lecture`);
  const error = T.cents(r.frequency, f);
  assert.ok(Math.abs(error) < tolerance, `${info} : ${error.toFixed(2)} cents`);
};

for (const sr of RATES) {
  const n = T.frameSize(sr).frame;
  test(`guitare, sinus et cordes pincées à ${sr} Hz`, () => {
    for (const s of guitar) for (const dc of [0, -20, 37, -48]) {
      const f = T.stringFrequency(s) * 2 ** (dc / 1200);
      near(once(sine(f, sr, n), sr, 'classicalGuitar', s), f, sr < 44100 ? 2 : 0.5, `sinus ${s.scientific} ${dc}`);
      near(once(plucked(f, sr, n, { seed: dc + 100 }), sr, 'classicalGuitar', s), f, sr < 44100 ? 3 : 2, `pincé ${s.scientific} ${dc}`);
    }
  });
  test(`banjo, attaque et extinction à ${sr} Hz`, () => {
    for (const s of banjo) for (const dc of [0, -15, 30]) {
      const f = T.stringFrequency(s) * 2 ** (dc / 1200);
      const long = plucked(f, sr, n + Math.floor(sr / 4), { amps: BANJO, decay: 7, B: 5e-5, seed: dc + 50 });
      for (const x of [long.slice(0, n), long.slice(-n)]) near(once(x, sr, 'irishTenorBanjo', s), f, sr < 44100 ? 3 : 2, `${s.scientific} ${dc}`);
    }
  });
}

for (const sr of [44100, 48000]) {
  const n = 4096, E2 = byName(guitar, 'E2'), A2 = byName(guitar, 'A2');
  test(`rejets et gardes à ${sr} Hz`, () => {
    assert.equal(once(new Float32Array(n), sr, 'classicalGuitar', A2), null);
    assert.equal(once(noise(n, 0.2), sr, 'classicalGuitar', A2), null);
    assert.equal(once(plucked(T.stringFrequency(byName(guitar, 'D3')), sr, n), sr, 'classicalGuitar', E2), null);
    assert.equal(once(plucked(T.stringFrequency(E2), sr, n), sr, 'classicalGuitar', byName(guitar, 'E4')), null);
    assert.equal(once(plucked(T.stringFrequency(byName(banjo, 'D3')), sr, n, { amps: BANJO, decay: 7 }), sr, 'irishTenorBanjo', byName(banjo, 'G2')), null);
    const f = T.stringFrequency(E2);
    for (const amps of [[0, 1, 0.8, 0.6, 0.3], [0.05, 1, 0.1, 0.8, 0.05, 0.5]]) {
      near(once(plucked(f, sr, n, { amps, seed: 3 }), sr, 'classicalGuitar', E2), f, 2, `spectre ${amps}`);
    }
  });
  test(`bruit additif, RSB 20 dB, à ${sr} Hz`, () => {
    for (const s of guitar) {
      const f = T.stringFrequency(s), x = plucked(f, sr, n, { seed: 11 }), b = noise(n, T.rms(x) / 10);
      near(once(x.map((v, i) => v + b[i]), sr, 'classicalGuitar', s), f, 3, s.scientific);
    }
  });
}

test('diapason 432 à 446 Hz', () => {
  for (const a4 of [432, 446]) for (const [inst, name] of [['classicalGuitar', 'E2'], ['irishTenorBanjo', 'G2'], ['classicalGuitar', 'E4']]) {
    const s = byName(T.INSTRUMENTS[inst].strings, name), f = T.stringFrequency(s, a4);
    near(once(plucked(f, 48000, 4096), 48000, inst, s, a4), f, 2, `${name} ${a4}`);
  }
});

test('fréquences et noms des cordes', () => {
  assert.deepEqual(guitar.map((s) => s.scientific), ['E2', 'A2', 'D3', 'G3', 'B3', 'E4']);
  assert.deepEqual(banjo.map((s) => s.scientific), ['G2', 'D3', 'A3', 'E4']);
  [82.4069, 110, 146.8324, 195.9977, 246.9417, 329.6276].forEach((f, i) => assert.ok(Math.abs(T.stringFrequency(guitar[i]) - f) < 1e-3));
});

test('secteurs du cadran', () => {
  for (const [c, i] of [[0, 0], [5, 0], [-5, 0], [5.1, 1], [15, 1], [15.1, 2], [-44.9, -4], [-45.1, -5], [50, 5], [80, 5], [-12, -1], [-15.1, -2]]) assert.equal(T.sectorIndex(c), i);
  for (const [t, c, i] of [[3, 3, 0], [3, 3.1, 1], [3, 13.1, 2], [3, 49, 5], [2, 45, 5], [10, 10, 0], [10, 50, 4], [10, -11, -1]]) assert.equal(T.sectorIndex(c, t), i);
  assert.deepEqual(T.sectorBounds(5, 3), [43, 50]);
  assert.deepEqual(T.sectorBounds(-5, 2), [-50, -42]);
  assert.deepEqual(T.sectorBounds(-2), [-25, -15]);
});

test('libellés', () => {
  assert.equal(T.label(2), 'Juste');
  assert.equal(T.label(-12.4), 'Trop bas de 12 cents : tendez la corde');
  assert.equal(T.label(4, { tolerance: 3 }), 'Trop haut de 4 cents : détendez la corde');
  assert.equal(T.label(-20, { unit: 'hertz', reference: 110 }), 'Trop bas de 1,3 Hz : tendez la corde');
  assert.equal(T.frenchNumber(-0.25, 2, true), '−0,25');
  assert.equal(T.frenchNumber(-0.001, 1, true), '0,0');
});
