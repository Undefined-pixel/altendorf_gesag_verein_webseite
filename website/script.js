document.documentElement.classList.add('js');

/* Menü */
const menuBtn = document.querySelector('.menu-btn');
const nav = document.querySelector('.nav');
const setMenu = (open) => {
  nav.classList.toggle('open', open);
  menuBtn.setAttribute('aria-expanded', String(open));
  menuBtn.textContent = open ? 'Schließen' : 'Menü';
};
menuBtn.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
nav.addEventListener('click', (e) => { if (e.target.closest('a')) setMenu(false); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && nav.classList.contains('open')) { setMenu(false); menuBtn.focus(); }
});

/* Klang: wird im Browser erzeugt, keine Tondateien, kein automatischer Start */
let ctx, master;
const audio = () => {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createDynamicsCompressor();
    const vol = ctx.createGain();
    vol.gain.value = 0.5;
    master.connect(vol).connect(ctx.destination);
  }
  ctx.resume();
  return ctx;
};

// Gesungenes „Ah“: leicht verstimmte Sägezähne durch drei Vokalfilter
function sing(freq, start, length) {
  const out = ctx.createGain();
  out.gain.setValueAtTime(0, start);
  out.gain.linearRampToValueAtTime(0.32, start + (length ? 0.05 : 0.35));
  out.connect(master);
  const filters = [[750, 5, 1], [1150, 7, 0.5], [2800, 9, 0.16]].map(([f, q, g]) => {
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
    const gain = ctx.createGain(); gain.gain.value = g;
    bp.connect(gain).connect(out);
    return bp;
  });
  const body = ctx.createBiquadFilter();
  body.type = 'lowpass'; body.frequency.value = Math.max(420, freq * 1.3);
  const bodyGain = ctx.createGain(); bodyGain.gain.value = 0.35;
  body.connect(bodyGain).connect(out);
  const oscs = [-9, 0, 8].map((cents, i) => {
    const o = ctx.createOscillator();
    o.type = 'sawtooth'; o.frequency.value = freq; o.detune.value = cents;
    const vib = ctx.createOscillator(); vib.frequency.value = 4.7 + i * 0.35;
    const depth = ctx.createGain(); depth.gain.value = 9;
    vib.connect(depth).connect(o.detune);
    const g = ctx.createGain(); g.gain.value = 0.3;
    o.connect(g);
    [...filters, body].forEach((n) => g.connect(n));
    o.start(start); vib.start(start);
    return [o, vib];
  }).flat();
  const stop = (at, fade) => {
    out.gain.cancelScheduledValues(at);
    out.gain.setTargetAtTime(0, at, fade / 4);
    oscs.forEach((o) => o.stop(at + fade * 2));
  };
  if (length) stop(start + length * 0.9, 0.18);
  return () => {
    const t = ctx.currentTime;
    out.gain.cancelScheduledValues(t);
    out.gain.setTargetAtTime(0, t, 0.08);
    oscs.forEach((o) => o.stop(t + 0.6));
  };
}

/* Melodie im Kopfbereich */
if (document.querySelector('#play')) {
const melody = document.querySelector('.melody');
const playBtn = document.querySelector('#play');
const playLabel = playBtn.querySelector('span');
const notes = [...melody.querySelectorAll('.note')];
let running = null;
function stopMelody() {
  if (!running) return;
  running.timers.forEach(clearTimeout);
  running.voices.forEach((s) => s());
  running = null;
  melody.classList.remove('playing');
  notes.forEach((n) => n.classList.remove('on'));
  playLabel.textContent = 'Melodie anhören';
}
playBtn.addEventListener('click', () => {
  if (running) return stopMelody();
  stopVoices();
  audio();
  const beat = 0.5;
  let t = 0.08;
  running = { timers: [], voices: [] };
  melody.classList.add('playing', 'played');
  playLabel.textContent = 'Melodie anhalten';
  for (const n of notes) {
    const len = Number(n.dataset.beats) * beat;
    running.voices.push(sing(Number(n.dataset.freq), ctx.currentTime + t, len));
    running.timers.push(setTimeout(() => {
      notes.forEach((m) => m.classList.toggle('on', m === n));
    }, t * 1000));
    t += len;
  }
  running.timers.push(setTimeout(stopMelody, t * 1000 + 300));
});

/* Vier Stimmen: reiner G-Dur-Akkord */
const FREQ = { tenor1: 392, tenor2: 245, bass1: 147, bass2: 98 };
const NAME = { tenor1: '1. Tenor', tenor2: '2. Tenor', bass1: '1. Bass', bass2: '2. Bass' };
const active = new Map();
const voiceBtns = [...document.querySelectorAll('.voice')];
const allBtn = document.querySelector('#all');
const status = document.querySelector('.voice-status');
const list = new Intl.ListFormat('de', { type: 'conjunction' });
function showVoices() {
  for (const b of voiceBtns) {
    const on = active.has(b.dataset.voice);
    b.setAttribute('aria-pressed', String(on));
    document.querySelector(`.lamps [data-group=${b.dataset.voice}]`).classList.toggle('on', on);
  }
  const names = Object.keys(FREQ).filter((v) => active.has(v)).map((v) => NAME[v]);
  allBtn.textContent = active.size === 4 ? 'Alle Stimmen anhalten' : 'Alle vier singen lassen';
  status.textContent = names.length === 4 ? 'Alle vier zusammen: ein G-Dur-Akkord.'
    : names.length ? `Zu hören: ${list.format(names)}.` : 'Noch ist es still.';
}
function toggleVoice(v, on = !active.has(v)) {
  if (on === active.has(v)) return;
  if (on) { audio(); active.set(v, sing(FREQ[v], ctx.currentTime)); }
  else { active.get(v)(); active.delete(v); }
}
function stopVoices() { Object.keys(FREQ).forEach((v) => toggleVoice(v, false)); showVoices(); }
voiceBtns.forEach((b) => b.addEventListener('click', () => { stopMelody(); toggleVoice(b.dataset.voice); showVoices(); }));
allBtn.addEventListener('click', () => {
  stopMelody();
  const on = active.size !== 4;
  Object.keys(FREQ).forEach((v) => toggleVoice(v, on));
  showVoices();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) { stopMelody(); stopVoices(); } });
}
