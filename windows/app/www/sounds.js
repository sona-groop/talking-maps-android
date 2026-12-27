// Talking Maps for Windows: sound effects (Sounds.java of the phone version). Short sounds that say what happened
// before the voice does: a search starting, results found, nothing found, an error, a place saved or removed,
// each move on the map (east in the right ear, west in the left, north higher, south lower), and a different
// sound for each kind of alert. The app makes them itself, so there are no sound files.
// Copyright (C) 2026 Josh. GPL-3.0-or-later.
"use strict";
const Sounds = (() => {
  const RATE = 22050, GAIN = [0.18, 0.35, 0.6];
  const MEANING = { WORKING: "Searching or checking has started", DONE: "Found it, or done", NONE: "Nothing found",
    ERROR: "Something went wrong", SAVED: "Place saved", REMOVED: "Removed or canceled", ROUTE: "Directions are ready",
    ZOOM_IN: "Zoomed in, smaller moves", ZOOM_OUT: "Zoomed out, bigger moves", EDGE: "Can't go further",
    SEVERE: "Severe weather alert", RAIN: "Rain or snow alert", SUNNY: "Nice sunny day", TRAFFIC: "Traffic alert", LEAVE: "Time to leave" };
  const ALL = ["WORKING", "DONE", "NONE", "ERROR", "SAVED", "REMOVED", "ROUTE", "ZOOM_IN", "ZOOM_OUT", "EDGE", "SEVERE", "RAIN", "SUNNY", "TRAFFIC", "LEAVE"];
  const VOLUMES = ["Quiet", "Medium", "Loud"];
  const env = (i, n, attack, release) => { const at = attack * RATE, rel = release * n; let e = 1; if (i < at) e = i / at; if (i > n - rel) e = Math.min(e, (n - i) / rel); return e; };
  const make = (secs, f) => { const n = Math.floor(secs * RATE), a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = f(i, i / RATE, n); return a; };
  const TAU = 2 * Math.PI;
  const note = (fr, secs, buzz) => make(secs, (i, t, n) => {
    let w = Math.sin(TAU * fr * t) + 0.25 * Math.sin(2 * TAU * fr * t);
    if (buzz > 0) w += buzz * (Math.sin(3 * TAU * fr * t) / 3 + Math.sin(5 * TAU * fr * t) / 5);
    return w * env(i, n, 0.01, 0.5) * 0.7;
  });
  const bell = (fr, secs) => make(secs, (i, t) => (Math.sin(TAU * fr * t) + 0.4 * Math.sin(TAU * fr * 2.76 * t) * Math.exp(-t * 20)) * Math.exp(-t * 6) * Math.min(1, i / (0.004 * RATE)) * 0.7);
  const tick = fr => make(0.025, (i, t) => Math.sin(TAU * fr * t) * Math.exp(-t * 180) * 0.8);
  function seeded(seed) { let x = seed; return () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }; }
  const step = fr => { const r = seeded(7); return make(0.09, (i, t) => (Math.sin(TAU * fr * t) * Math.exp(-t * 40) + (r() * 2 - 1) * 0.35 * Math.exp(-t * 90)) * Math.min(1, i / (0.002 * RATE)) * 0.8); };
  const sweep = (f0, f1, secs) => { let ph = 0; return make(secs, (i, t, n) => { ph += TAU * (f0 + (f1 - f0) * i / n) / RATE; return Math.sin(ph) * env(i, n, 0.02, 0.3) * 0.6; }); };
  const thud = () => { let ph = 0; return make(0.2, (i, t) => { ph += TAU * (140 - 70 * t / 0.2) / RATE; return Math.sin(ph) * Math.exp(-t * 18) * Math.min(1, i / (0.002 * RATE)); }); };
  const drop = fr => { let ph = 0; return make(0.07, (i, t) => { ph += TAU * fr * (1 + t * 8) / RATE; return Math.sin(ph) * Math.exp(-t * 55) * Math.min(1, i / (0.002 * RATE)) * 0.8; }); };
  const horn = secs => make(secs, (i, t, n) => { let w = 0; for (const fr of [415, 523]) for (let h = 1; h <= 5; h += 2) w += Math.sin(TAU * fr * h * t) / h; return w * 0.3 * env(i, n, 0.01, 0.1); });
  const rest = secs => new Float32Array(Math.floor(secs * RATE));
  const cat = (...parts) => { const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
  const MAKERS = {
    WORKING: () => cat(tick(1400), rest(0.05), tick(1800)),
    DONE: () => cat(note(784, 0.09, 0), note(1175, 0.18, 0)),
    NONE: () => note(392, 0.22, 0),
    ERROR: () => cat(note(330, 0.14, 0.35), note(220, 0.26, 0.35)),
    SAVED: () => cat(note(659, 0.07, 0), note(880, 0.07, 0), note(1319, 0.2, 0)),
    REMOVED: () => cat(note(784, 0.09, 0), note(523, 0.18, 0)),
    ROUTE: () => cat(bell(1047, 0.16), rest(0.04), bell(1319, 0.3)),
    ZOOM_IN: () => sweep(400, 1200, 0.18),
    ZOOM_OUT: () => sweep(1200, 400, 0.18),
    EDGE: () => thud(),
    SEVERE: () => cat(note(1047, 0.16, 0.2), note(784, 0.16, 0.2), note(1047, 0.16, 0.2), note(784, 0.16, 0.2), note(1047, 0.16, 0.2), note(784, 0.24, 0.2)),
    RAIN: () => cat(drop(1600), rest(0.09), drop(1250), rest(0.13), drop(1450), rest(0.07), drop(1100)),
    SUNNY: () => cat(bell(1047, 0.08), bell(1319, 0.08), bell(1568, 0.08), bell(2093, 0.35)),
    TRAFFIC: () => cat(horn(0.16), rest(0.07), horn(0.28)),
    LEAVE: () => cat(note(523, 0.1, 0), note(659, 0.1, 0), note(784, 0.1, 0), note(1047, 0.28, 0)),
  };
  let ctx = null, until = 0;
  /** Play mono samples, panned (-1 left, 1 right), one sound after another as on the phone. */
  function out(mono, pan, volume) {
    if (!mono.length) return;
    try {
      if (!ctx) ctx = new AudioContext({ sampleRate: RATE });
      if (ctx.state === "suspended") ctx.resume();
      const g = GAIN[Math.max(0, Math.min(2, volume == null ? 1 : volume | 0))];
      const ang = (pan + 1) * Math.PI / 4, l = Math.cos(ang) * 1.41, r = Math.sin(ang) * 1.41;
      const buf = ctx.createBuffer(2, mono.length, RATE), L = buf.getChannelData(0), R = buf.getChannelData(1);
      for (let i = 0; i < mono.length; i++) { L[i] = Math.max(-1, Math.min(1, Math.min(1, mono[i] * l) * g)); R[i] = Math.max(-1, Math.min(1, Math.min(1, mono[i] * r) * g)); }
      const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
      const at = Math.max(ctx.currentTime, until);
      src.start(at); until = at + buf.duration + 0.03;
    } catch (e) { /* no sound is never a reason to stop the app */ }
  }
  /** Play one of the sounds, if sound effects are on in settings s. */
  function play(s, name) { if (s && s.sounds === false) return; const m = MAKERS[name]; if (m) out(m(), 0, s ? s.sound_volume : 1); }
  /** A footstep on the map: dx -1 west (left ear), 1 east (right ear); dy -1 north (higher), 1 south (lower). */
  function move(s, dx, dy) { if (s && s.sounds === false) return; out(step(dy < 0 ? 880 : dy > 0 ? 330 : 554), dx < 0 ? -0.9 : dx > 0 ? 0.9 : 0, s ? s.sound_volume : 1); }
  return { play, move, ALL, MEANING, VOLUMES };
})();
