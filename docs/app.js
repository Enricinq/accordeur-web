import {
  A4_MAX, A4_MIN, DEFAULTS, DISPLAY_RANGE, INSTRUMENTS, SECTORS_PER_SIDE, StringTracker, TOLERANCES,
  clampCents, frenchNumber, hertzOffset, label, rms, sectorBounds, sectorIndex, stringFrequency, zone,
} from './tuner-core.js';
import { AudioInput } from './audio-input.js';

const VERSION = 'web 1.0';
const $ = (id) => document.getElementById(id);

// ---------- Réglages mémorisés ----------
const STORE = 'accordeur';
function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { /* stockage indisponible */ }
  const valid = {
    instrument: Object.hasOwn(INSTRUMENTS, saved.instrument),
    a4: Number.isInteger(saved.a4) && saved.a4 >= A4_MIN && saved.a4 <= A4_MAX,
    tolerance: TOLERANCES.includes(saved.tolerance),
    unit: saved.unit === 'cents' || saved.unit === 'hertz',
    keepScreenOn: typeof saved.keepScreenOn === 'boolean',
  };
  const settings = { ...DEFAULTS, startedBefore: saved.startedBefore === true };
  for (const key in valid) if (valid[key]) settings[key] = saved[key];
  return settings;
}
const settings = loadSettings();
function saveSettings() {
  try { localStorage.setItem(STORE, JSON.stringify(settings)); } catch { /* stockage indisponible */ }
}

// ---------- État ----------
let selected = INSTRUMENTS[settings.instrument].strings[0];
let status = 'idle'; // idle | starting | listening | error
let message = '';
let reading = null;
let tracker = null;
let missedFrames = 0;
let zeroFrames = 0;
let wakeLock = null;

const reference = () => stringFrequency(selected, settings.a4);

function resetAnalysis() {
  reading = null;
  missedFrames = 0;
  tracker = new StringTracker({
    instrument: settings.instrument, target: selected, sampleRate: audio.sampleRate, a4: settings.a4,
  });
}

// ---------- Micro ----------
const audio = new AudioInput({
  onFrame(frame) {
    // Un micro réel n'est jamais parfaitement nul : un zéro prolongé trahit une capture muette.
    zeroFrames = rms(frame) === 0 ? zeroFrames + 1 : 0;
    const r = tracker.process(frame);
    if (r) {
      missedFrames = 0;
      reading = r;
    } else if (++missedFrames >= INSTRUMENTS[settings.instrument].profile.holdFrames) {
      reading = null;
    }
    renderReading();
  },
  onStop() {
    fail("L'écoute a été interrompue (appel, Siri ou autre app).");
  },
});

const ERRORS = {
  NotAllowedError: "Accès au micro refusé. Touchez de nouveau le bouton et choisissez « Autoriser ». Si rien ne s'affiche, vérifiez l'autorisation du micro pour ce site dans Safari.",
  NotFoundError: 'Aucun micro disponible.',
  NotReadableError: 'Le micro est utilisé par une autre app.',
  AudioSuspended: "Touchez le bouton pour activer l'écoute.",
};

function fail(text) {
  status = 'error';
  message = text;
  reading = null;
  updateWakeLock();
  renderReading();
}

async function start() {
  if (status === 'starting' || status === 'listening') return;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
    fail("Micro inaccessible : la page doit être ouverte par une adresse https, dans un navigateur à jour.");
    return;
  }
  status = 'starting';
  renderReading();
  try {
    if (!(await audio.start())) return; // arrêt demandé entre-temps
    status = 'listening';
    zeroFrames = 0;
    if (!settings.startedBefore) { settings.startedBefore = true; saveSettings(); }
    resetAnalysis();
    updateWakeLock();
    renderReading();
    renderDiagnostic();
  } catch (error) {
    fail(ERRORS[error.name] ?? `Démarrage du micro impossible (${error.name}).`);
  }
}

function stop() {
  audio.stop();
  status = 'idle';
  reading = null;
  updateWakeLock();
  renderReading();
}

// ---------- Écran allumé ----------
async function updateWakeLock() {
  const wanted = () => settings.keepScreenOn && status === 'listening' && !document.hidden;
  if (!wanted()) {
    wakeLock?.release().catch(() => {});
    wakeLock = null;
    return;
  }
  if (!('wakeLock' in navigator) || (wakeLock && !wakeLock.released)) return;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (wanted() && (!wakeLock || wakeLock.released)) wakeLock = lock;
    else lock.release().catch(() => {});
  } catch { /* refusé, par exemple en mode économie d'énergie */ }
}

// ---------- Cadran ----------
const CX = 160, CY = 160, RADIUS = 136, SWEEP = 120; // 120 degrés pour 50 cents
const degrees = (c) => (c / DISPLAY_RANGE) * SWEEP;
function polar(c, r) {
  const a = ((degrees(c) - 90) * Math.PI) / 180;
  return [CX + r * Math.cos(a), CY + r * Math.sin(a)];
}
function svg(tag, attributes, text) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
}

function renderDial() {
  const gap = 0.6;
  const sectors = [];
  for (let i = -SECTORS_PER_SIDE; i <= SECTORS_PER_SIDE; i++) {
    const [lo, hi] = sectorBounds(i, settings.tolerance);
    if (hi - lo <= 2 * gap) continue; // secteur vide à ±10 cents
    const [x1, y1] = polar(lo + gap, RADIUS), [x2, y2] = polar(hi - gap, RADIUS);
    sectors.push(svg('path', {
      d: `M${x1} ${y1}A${RADIUS} ${RADIUS} 0 0 1 ${x2} ${y2}`, 'data-index': i, class: i === 0 ? 'center' : '',
    }));
  }
  $('sectors').replaceChildren(...sectors);

  $('ticks').replaceChildren(...[-50, -25, 0, 25, 50].map((c) => {
    const [x, y] = polar(c, RADIUS - 34);
    const hz = hertzOffset(c, reference());
    const text = settings.unit === 'hertz'
      ? frenchNumber(hz, c === 0 || Math.abs(hz) >= 10 ? 0 : 1, true)
      : frenchNumber(c, 0, true);
    return svg('text', { x, y }, text);
  }));
}

// ---------- Lecture ----------
let announced = '', announcedAt = 0;
function announce(text) {
  // Lecteur d'écran : au plus une annonce toutes les 1,5 s.
  const now = performance.now();
  if (text === announced || now - announcedAt < 1500) return;
  announced = text;
  announcedAt = now;
  $('announcer').textContent = text;
}

function renderReading() {
  const options = { tolerance: settings.tolerance, unit: settings.unit, reference: reference() };
  const lit = reading ? sectorIndex(reading.cents, settings.tolerance) : null;
  for (const p of $('sectors').children) p.classList.toggle('lit', Number(p.dataset.index) === lit);

  const needle = $('needle');
  needle.toggleAttribute('hidden', !reading);
  if (reading) needle.style.transform = `rotate(${degrees(clampCents(reading.cents))}deg)`;

  let verdict, detail = '', tone = 'idle';
  if (reading) {
    verdict = label(reading.cents, options);
    tone = zone(reading.cents, settings.tolerance);
    detail = `${frenchNumber(reading.frequency, 2)} Hz  ·  ` + (settings.unit === 'hertz'
      ? `écart ${frenchNumber(hertzOffset(reading.cents, options.reference), 2, true)} Hz`
      : `${frenchNumber(reading.cents, 1, true)} cents`);
  } else if (status === 'listening') {
    if (zeroFrames > 100) {
      verdict = "Le micro ne transmet aucun son. Fermez puis rouvrez l'accordeur.";
      tone = 'error';
    } else {
      verdict = `Jouez la corde ${selected.solfege}`;
    }
  } else if (status === 'starting') {
    verdict = 'Activation du micro…';
  } else if (status === 'error') {
    verdict = message;
    tone = 'error';
  } else {
    verdict = "Le son est analysé sur votre appareil, sans enregistrement ni envoi.";
  }
  $('verdict').textContent = verdict;
  $('verdict').className = tone;
  $('detail').textContent = detail;
  $('start').hidden = status === 'listening' || status === 'starting';
  $('start').textContent = status === 'error' ? "Reprendre l'écoute" : "Démarrer l'accordeur";
  announce(verdict);
}

// ---------- Manche ----------
function renderNeck() {
  const { strings } = INSTRUMENTS[settings.instrument];
  $('neck').classList.toggle('four', strings.length === 4);
  $('neck').replaceChildren(...strings.map((s, rank) => {
    const button = document.createElement('button');
    button.setAttribute('aria-label',
      `Corde ${s.number}, ${s.solfege}, ${s.scientific}, ${frenchNumber(stringFrequency(s, settings.a4), 2)} hertz`);
    button.style.setProperty('--thickness', `${1.5 + (strings.length - 1 - rank) * 0.6}px`);
    for (const [tag, text] of [['b', s.letter], ['small', s.scientific], ['i', '']]) {
      const el = document.createElement(tag);
      el.textContent = text;
      button.append(el);
    }
    button.addEventListener('click', () => {
      selected = s;
      refresh();
    });
    return button;
  }));
}

/** Sélection, sans recréer les boutons : le focus clavier est conservé. */
function renderSelection() {
  INSTRUMENTS[settings.instrument].strings.forEach((s, i) => {
    $('neck').children[i].setAttribute('aria-pressed', s === selected);
  });
  $('string-name').textContent = `${selected.solfege} · ${selected.scientific}`;
  $('target').textContent = `Cible ${frenchNumber(reference(), 2)} Hz · La = ${settings.a4} Hz`;
}

// ---------- Réglages ----------
function renderSettings() {
  for (const name of ['instrument', 'unit', 'tolerance']) {
    for (const input of document.getElementsByName(name)) input.checked = input.value === String(settings[name]);
  }
  $('keep-screen-on').checked = settings.keepScreenOn;
  $('a4-value').textContent = settings.a4;
  $('a4-down').disabled = settings.a4 <= A4_MIN;
  $('a4-up').disabled = settings.a4 >= A4_MAX;
  $('a4-reset').disabled = settings.a4 === DEFAULTS.a4;
  const hz = frenchNumber(hertzOffset(settings.tolerance, reference()), 2);
  $('tolerance-note').textContent = `Sur la corde ${selected.solfege}, ±${settings.tolerance} cents = ±${hz} Hz. ±5 cents par défaut ; ±2 ou ±3 pour un réglage fin, ±10 en environnement bruyant.`;
}

function renderDiagnostic() {
  const parts = [`Version ${VERSION}`];
  const track = audio.trackSettings;
  if (track) {
    const state = (v) => (v === undefined ? 'non précisé' : v ? 'actif' : 'désactivé');
    parts.push(`échantillonnage ${frenchNumber(audio.sampleRate / 1000, 1)} kHz`,
      `annulation d'écho : ${state(track.echoCancellation)}`,
      `réduction de bruit : ${state(track.noiseSuppression)}`,
      `gain automatique : ${state(track.autoGainControl)}`);
  }
  $('diagnostic').textContent = parts.join(' · ');
}

/** À appeler après tout changement de corde, d'instrument ou de réglage. */
function refresh() {
  resetAnalysis();
  renderSelection();
  renderSettings();
  renderDial();
  renderReading();
}

function change(key, value) {
  settings[key] = value;
  saveSettings();
  if (key === 'instrument') selected = INSTRUMENTS[value].strings[0];
  if (key === 'instrument' || key === 'a4') renderNeck();
  refresh();
}

$('tolerance').append(...TOLERANCES.map((t) => {
  const wrapper = document.createElement('label'), input = document.createElement('input');
  const text = document.createElement('span');
  Object.assign(input, { type: 'radio', name: 'tolerance', value: t });
  text.textContent = `±${t} c`;
  wrapper.append(input, text);
  return wrapper;
}));

$('instrument').addEventListener('change', (e) => change('instrument', e.target.value));
$('unit').addEventListener('change', (e) => change('unit', e.target.value));
$('tolerance').addEventListener('change', (e) => change('tolerance', Number(e.target.value)));
$('a4-down').addEventListener('click', () => change('a4', Math.max(A4_MIN, settings.a4 - 1)));
$('a4-up').addEventListener('click', () => change('a4', Math.min(A4_MAX, settings.a4 + 1)));
$('a4-reset').addEventListener('click', () => change('a4', DEFAULTS.a4));
$('keep-screen-on').addEventListener('change', (e) => {
  settings.keepScreenOn = e.target.checked;
  saveSettings();
  updateWakeLock();
});
if (!('wakeLock' in navigator)) {
  $('keep-screen-on').disabled = true;
  $('wake-note').textContent = 'Ce navigateur ne permet pas de maintenir l\'écran allumé.';
}

$('open-settings').addEventListener('click', () => { renderDiagnostic(); $('settings').showModal(); });
$('close-settings').addEventListener('click', () => $('settings').close());
$('settings').addEventListener('click', (e) => { if (e.target === $('settings')) $('settings').close(); });
$('start').addEventListener('click', start);

// Micro libéré dès que l'accordeur n'est plus à l'écran, repris au retour.
let resumeOnReturn = false;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    resumeOnReturn = status === 'listening';
    if (status === 'listening' || status === 'starting') stop();
  } else if (resumeOnReturn) {
    resumeOnReturn = false;
    start();
  }
});

renderNeck();
refresh();
renderDiagnostic();
// Après une première activation volontaire, l'écoute démarre dès l'ouverture.
if (settings.startedBefore && !document.hidden) start();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
