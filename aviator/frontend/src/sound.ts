/**
 * Game sounds and background music. By default everything is synthesised
 * with Web Audio (nothing to load or license). Licensed audio files can be
 * dropped into src/assets/sounds/ and are used instead when present:
 *   music.mp3 (looped) · flying.mp3 (looped in flight) · takeoff.mp3
 *   flew-away.mp3 · cashout.mp3 · bet.mp3 · sweet.mp3
 *   wapa-ganda-nzara.mp3 · you-win.mp3 · you-lose.mp3 (voices)
 * Browsers only allow sound after the player interacts with the page, so the
 * audio context is created (or resumed) on the first tap/click. Sound and
 * music each have their own on/off switch, remembered per browser.
 */

const KEY = 'aviator-sound';
const MUSIC_KEY = 'aviator-music';

let ctx: AudioContext | null = null;
let master: GainNode | null = null; // sound effects
let musicBus: GainNode | null = null;
let enabled = true;
let musicOn = true;
let engine: { stop: () => void; set: (m: number) => void } | null = null;

const CLIP_FILES = {
  music: 'music', flying: 'flying', takeoff: 'takeoff', crash: 'flew-away', cashout: 'cashout', bet: 'bet',
  sweet: 'sweet', lowCrash: 'wapa-ganda-nzara', youWin: 'you-win', youLose: 'you-lose',
} as const;
type Clip = keyof typeof CLIP_FILES;
const clips: Partial<Record<Clip, AudioBuffer | null>> = {};
let clipsRequested = false;

const FILES = import.meta.glob<string>('./assets/sounds/*.mp3', { eager: true, query: '?url', import: 'default' });

/** Fetch the audio files this build includes; the rest are synthesised. */
function loadClips(c: AudioContext) {
  if (clipsRequested) return;
  clipsRequested = true;
  for (const [key, file] of Object.entries(CLIP_FILES) as [Clip, string][]) {
    const url = FILES[`./assets/sounds/${file}.mp3`];
    if (url) loadClip(c, key, url);
  }
}

function loadClip(c: AudioContext, key: Clip, url: string) {
  fetch(url)
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((data) => (data ? c.decodeAudioData(data) : null))
    .then((buf) => {
      clips[key] = buf;
      // The music file arrived after the synth loop started: swap over.
      if (key === 'music' && buf && music?.kind === 'synth') { stopMusic(); startMusic(); }
    })
    .catch(() => { clips[key] = null; });
}

function playClip(key: Clip, opts: { loop?: boolean; volume?: number; out?: AudioNode } = {}) {
  const c = ctx;
  const buf = clips[key];
  if (!c || !buf || !master) return null;
  const src = c.createBufferSource();
  src.buffer = buf;
  src.loop = !!opts.loop;
  const g = c.createGain();
  g.gain.value = opts.volume ?? 1;
  src.connect(g).connect(opts.out ?? master);
  src.start();
  return { src, gain: g };
}

try {
  try {
    enabled = window.localStorage.getItem(KEY) !== 'off';
    musicOn = window.localStorage.getItem(MUSIC_KEY) !== 'off';
  } catch { /* storage refused inside a frame */ }
} catch { /* storage blocked (or rendering on the server): defaults on */ }

function ac(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = enabled ? 1 : 0;
    master.connect(ctx.destination);
    musicBus = ctx.createGain();
    musicBus.gain.value = musicOn ? MUSIC_VOLUME : 0;
    musicBus.connect(ctx.destination);
  }
  return ctx;
}

/** Call from a user gesture (the page does this on the first pointer down). */
export function unlockSound() {
  const c = ac();
  if (!c) return;
  loadClips(c);
  if (c.state === 'suspended') void c.resume().then(() => { if (musicOn) startMusic(); });
  else if (musicOn) startMusic();
}

export function musicEnabled() { return musicOn; }

export function setMusicEnabled(on: boolean) {
  musicOn = on;
  try { window.localStorage.setItem(MUSIC_KEY, on ? 'on' : 'off'); } catch { /* ignore */ }
  const c = ac();
  if (c && musicBus) musicBus.gain.setTargetAtTime(on ? MUSIC_VOLUME : 0, c.currentTime, 0.3);
  if (on) unlockSound();
  else window.setTimeout(() => { if (!musicOn) stopMusic(); }, 1200);
}

export function soundEnabled() { return enabled; }

export function setSoundEnabled(on: boolean) {
  enabled = on;
  try { window.localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* ignore */ }
  const c = ac();
  if (c && master) master.gain.setTargetAtTime(on ? 1 : 0, c.currentTime, 0.05);
  if (on) unlockSound();
}

function ready(): AudioContext | null {
  const c = ac();
  return c && c.state === 'running' && enabled ? c : null;
}

let noiseCache: AudioBuffer | null = null;
function noiseBuffer(c: AudioContext, seconds: number) {
  if (noiseCache && noiseCache.duration >= seconds) return noiseCache;
  const buf = c.createBuffer(1, Math.ceil(c.sampleRate * seconds), c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  noiseCache = buf;
  return buf;
}

/** A short pitched blip with a bell-like decay. */
function tone(freq: number, at: number, dur: number, vol: number, type: OscillatorType = 'sine') {
  const c = ready();
  if (!c || !master) return;
  const t = c.currentTime + at;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

/** Bet placed / cancelled: a short wooden click. */
export function playBet() {
  if (!ready()) return;
  if (clips.bet) { playClip('bet'); return; }
  tone(1200, 0, 0.05, 0.14, 'square');
  tone(1800, 0.025, 0.06, 0.08, 'triangle');
}

/** Cash-out: a bright "cha-ching" with a little shimmer. */
export function playCashout() {
  if (!ready()) return;
  if (clips.cashout) { playClip('cashout'); return; }
  tone(1567.98, 0, 0.12, 0.16, 'square');
  tone(2093, 0.07, 0.4, 0.16, 'square');
  tone(3136, 0.07, 0.6, 0.07);
  tone(4186, 0.12, 0.7, 0.05);
}

/**
 * The plane passed 2.00x: a short sweet tune (a rising major arpeggio with a bell shimmer).
 * A sounds/sweet.mp3 file replaces it.
 */
export function playSweet() {
  if (!ready()) return;
  if (clips.sweet) { playClip('sweet', { volume: 0.9 }); return; }
  const notes = [72, 76, 79, 84, 79, 84, 88]; // C E G C' G C' E'
  notes.forEach((n, i) => {
    const f = 440 * 2 ** ((n - 69) / 12);
    tone(f, i * 0.11, 0.55, 0.11, 'triangle');
    tone(f * 2, i * 0.11 + 0.01, 0.35, 0.03, 'sine');
  });
  tone(2093, 0.8, 1.1, 0.05, 'sine');
  tone(2637, 0.86, 1.1, 0.04, 'sine');
}

/**
 * Says a line in the phone's or computer's voice, after any line already being said.
 * A recording (`clip`) replaces the voice when the build includes it.
 */
function say(text: string, clip: Clip, pitch = 1.05) {
  if (!enabled) return;
  if (ready() && clips[clip]) { playClip(clip); return; }
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const u = new SpeechSynthesisUtterance(text);
    const voices = synth.getVoices();
    const v = voices.find((x) => /en[-_](ZA|ZW|GB)/i.test(x.lang)) ?? voices.find((x) => /^en/i.test(x.lang));
    if (v) u.voice = v;
    u.rate = 1;
    u.pitch = pitch;
    u.volume = 1;
    synth.speak(u);
  } catch { /* no speech in this browser */ }
}

/** A round flew away at 1.99x or lower: "Wapa ganda nzara!" (sounds/wapa-ganda-nzara.mp3 replaces the voice). */
export function sayLowCrash() { say('Wapa ganda nzara!', 'lowCrash'); }

/** The player cashed out before the plane flew away (sounds/you-win.mp3 replaces the voice). */
export function sayWin() { say('You win! You will become a millionaire!', 'youWin', 1.15); }

/** The plane flew away before the player cashed out (sounds/you-lose.mp3 replaces the voice). */
export function sayLose() { say('You lose! You will die poorly with poverty!', 'youLose', 0.9); }

/** Last seconds of the countdown. */
export function playTick() {
  tone(980, 0, 0.04, 0.05, 'triangle');
}

/**
 * While the plane is in the air: sounds/flying.mp3 (looped) when the build has it,
 * otherwise the sweet flying tune below.
 */
export function startEngine() {
  const c = ready();
  if (!c || !master || engine) return;
  const t = c.currentTime;

  if (clips.takeoff) playClip('takeoff');
  const file = clips.flying ? playClip('flying', { loop: true, volume: 0.0001 }) : null;
  if (file) {
    file.gain.gain.exponentialRampToValueAtTime(0.9, t + 0.8);
    engine = {
      set(m: number) { file.src.playbackRate.setTargetAtTime(1 + Math.min(Math.log(Math.max(1, m)), 3) * 0.08, c.currentTime, 0.3); },
      stop() { const now = c.currentTime; file.gain.gain.setTargetAtTime(0.0001, now, 0.06); file.src.stop(now + 0.4); },
    };
    return;
  }

  engine = startFlightTune(c, master);
}

/* ------------------------------------------------------------------------ */
/* The flying tune: an original, gentle music-box melody (bells over a soft */
/* pad, with a light echo) that plays while the plane is in the air and     */
/* speeds up a little as the multiplier climbs. The background music is     */
/* turned down meanwhile so the two don't clash.                            */
/* ------------------------------------------------------------------------ */

const TUNE_STEP = 60 / 104 / 2; // eighth notes at 104 BPM
// C – Am – F – G, twice; the second time ends on a lift back to C.
const TUNE_CHORDS = [48, 45, 41, 43, 48, 45, 41, 43];
const TUNE: (number | null)[][] = [
  [76, 79, 84, 79, 76, null, 72, 76],
  [76, 81, 84, 81, 76, null, 72, 69],
  [77, 81, 84, 81, 77, null, 72, 77],
  [79, null, 83, 86, 83, 79, 74, 71],
  [84, 83, 79, 76, 79, null, 76, 72],
  [81, 79, 76, 72, 76, null, 81, 84],
  [84, 81, 77, 81, 84, null, 86, 84],
  [83, 79, 74, 79, 83, 86, 88, null],
];

/** A music-box bell: a pure tone with a soft overtone, struck and fading. */
function bell(c: AudioContext, out: AudioNode, freq: number, at: number, dur: number, vol: number) {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  g.connect(out);
  const o1 = c.createOscillator();
  o1.type = 'sine'; o1.frequency.value = freq;
  const o2 = c.createOscillator();
  o2.type = 'sine'; o2.frequency.value = freq * 3.01;
  const g2 = c.createGain(); g2.gain.value = 0.12;
  o1.connect(g);
  o2.connect(g2).connect(g);
  [o1, o2].forEach((o) => { o.start(at); o.stop(at + dur + 0.05); });
}

function duckMusic(on: boolean) {
  const c = ctx;
  if (!c || !musicBus || !musicOn) return;
  musicBus.gain.setTargetAtTime(on ? MUSIC_VOLUME * 0.15 : MUSIC_VOLUME, c.currentTime, on ? 0.2 : 0.8);
}

function startFlightTune(c: AudioContext, dest: AudioNode) {
  const out = c.createGain();
  const t = c.currentTime;
  out.gain.setValueAtTime(0.0001, t);
  out.gain.exponentialRampToValueAtTime(1, t + 0.4);
  out.connect(dest);
  // A soft echo makes the bells shimmer.
  const echo = c.createDelay(1);
  echo.delayTime.value = TUNE_STEP * 1.5;
  const fb = c.createGain(); fb.gain.value = 0.28;
  const tone = c.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 3200;
  echo.connect(tone).connect(fb).connect(echo);
  tone.connect(out);
  const dry = c.createGain(); dry.gain.value = 1;
  dry.connect(out); dry.connect(echo);
  duckMusic(true);

  let speed = 1; // 1 at take-off, up to about 1.35 high in the sky
  let step = 0;
  let next = t + 0.05;
  const timer = window.setInterval(() => {
    while (next < c.currentTime + 0.2) {
      const bar = Math.floor(step / 8) % TUNE.length;
      const beat = step % 8;
      const len = TUNE_STEP / speed;
      const n = TUNE[bar][beat];
      if (n !== null) bell(c, dry, midi(n), next, len * 3, 0.09);
      if (beat === 0 || beat === 4) {
        // Warm pad: the chord's root and fifth, swelling softly.
        const root = TUNE_CHORDS[bar];
        for (const k of [root + 12, root + 19]) note(c, dry, midi(k), next, len * 4.2, 0.022, 'triangle', len * 1.2);
        note(c, dry, midi(root), next, len * 3.8, 0.05, 'sine', 0.02);
      }
      if (beat === 0) bell(c, dry, midi(TUNE_CHORDS[bar] + 36), next, len * 6, 0.025); // a high sparkle each bar
      next += len;
      step = (step + 1) % (8 * TUNE.length);
    }
  }, 50);

  return {
    set(m: number) { speed = 1 + Math.min(Math.log(Math.max(1, m)), 3) * 0.12; },
    stop() {
      window.clearInterval(timer);
      const now = c.currentTime;
      out.gain.cancelScheduledValues(now);
      out.gain.setTargetAtTime(0.0001, now, 0.12);
      window.setTimeout(() => out.disconnect(), 3000);
      duckMusic(false);
    },
  };
}

export function updateEngine(multiplier: number) { engine?.set(multiplier); }

export function stopEngine() {
  engine?.stop();
  engine = null;
}

/** Flew away: the plane zooms past and away — a buzz that drops in pitch (Doppler) under a whoosh. */
export function playCrash() {
  stopEngine();
  const c = ready();
  if (!c || !master) return;
  if (clips.crash) { playClip('crash'); return; }
  const t = c.currentTime;

  const o = c.createOscillator();
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(260, t);
  o.frequency.exponentialRampToValueAtTime(70, t + 0.9);
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(2200, t);
  lp.frequency.exponentialRampToValueAtTime(300, t + 0.9);
  const og = c.createGain();
  og.gain.setValueAtTime(0.0001, t);
  og.gain.exponentialRampToValueAtTime(0.14, t + 0.06);
  og.gain.exponentialRampToValueAtTime(0.0001, t + 1);
  o.connect(lp).connect(og).connect(master);
  o.start(t); o.stop(t + 1.05);

  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c, 2);
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass'; bp.Q.value = 1.5;
  bp.frequency.setValueAtTime(3000, t);
  bp.frequency.exponentialRampToValueAtTime(400, t + 0.8);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.26, t + 0.05);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.85);
  src.connect(bp).connect(g).connect(master);
  src.start(t, 0, 0.9);
}

/* ------------------------------------------------------------------------ */
/* Background music: a laid-back synth loop (pad, arpeggio, bass, soft beat) */
/* scheduled a little ahead of time so it stays in time.                    */
/* ------------------------------------------------------------------------ */

const MUSIC_VOLUME = 0.5;
const BPM = 118;
const STEP = 60 / BPM / 2; // eighth notes
// I–V–vi–IV in C: bouncy and bright, like an arcade game's lobby loop.
const ROOTS = [48, 43, 45, 41];
const STABS = [[60, 64, 67], [59, 62, 67], [60, 64, 69], [60, 65, 69]];
const LEAD: (number | null)[][] = [
  [72, null, 76, 79, 76, null, 74, 72],
  [71, null, 74, 79, 74, null, 71, 67],
  [69, null, 72, 76, 72, null, 74, 76],
  [77, 76, 74, 72, 69, null, 72, null],
];
const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);

let music:
  | { kind: 'synth'; timer: number; next: number; step: number; filter: BiquadFilterNode }
  | { kind: 'file'; src: AudioBufferSourceNode; filter: BiquadFilterNode }
  | null = null;
let energy = 0; // 0 waiting, 1 flying — opens the filter and adds drive

/** Lift the music while the plane is in the air (0–1). */
export function setMusicEnergy(v: number) {
  energy = Math.max(0, Math.min(1, v));
  if (music?.kind === 'synth' && ctx) music.filter.frequency.setTargetAtTime(2200 + energy * 3800, ctx.currentTime, 0.6);
}

function note(c: AudioContext, out: AudioNode, freq: number, at: number, dur: number, vol: number,
  type: OscillatorType, attack = 0.005, detune = 0) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type; o.frequency.value = freq; o.detune.value = detune;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.linearRampToValueAtTime(vol, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(out);
  o.start(at); o.stop(at + dur + 0.05);
}

function hit(c: AudioContext, out: AudioNode, at: number, freq: number, q: number, vol: number, dur: number, type: BiquadFilterType = 'bandpass') {
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c, 2);
  const f = c.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(f).connect(g).connect(out);
  src.start(at, Math.random() * 1.5, dur + 0.02);
}

function scheduleStep(c: AudioContext, out: AudioNode, step: number, at: number) {
  const bar = Math.floor(step / 8) % ROOTS.length;
  const beat = step % 8;
  const root = ROOTS[bar];

  // Bouncy bass: root on the beat, octave on the "and".
  note(c, out, midi(beat % 2 === 0 ? root : root + 12), at, STEP * 0.9, 0.17, 'triangle');
  // Off-beat chord stabs.
  if (beat % 2 === 1) for (const n of STABS[bar]) note(c, out, midi(n), at, STEP * 0.7, 0.03, 'sawtooth', 0.005, beat === 3 ? 4 : -4);
  // Plucky lead melody (comes in fuller while flying).
  const lead = LEAD[bar][beat];
  if (lead !== null) note(c, out, midi(lead), at, STEP * 1.1, 0.045 + energy * 0.02, 'square');
  // Kick on 1 and 3, clap on 2 and 4, hats on every off-beat.
  if (beat === 0 || beat === 4) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.setValueAtTime(150, at);
    o.frequency.exponentialRampToValueAtTime(45, at + 0.15);
    g.gain.setValueAtTime(0.3, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
    o.connect(g).connect(out);
    o.start(at); o.stop(at + 0.25);
  }
  if (beat === 2 || beat === 6) hit(c, out, at, 1400, 0.9, 0.13, 0.14);
  if (beat % 2 === 1) hit(c, out, at, 8000, 0.7, 0.05, 0.04, 'highpass');
  else if (energy > 0.5) hit(c, out, at, 8000, 0.7, 0.025, 0.03, 'highpass');
}

export function startMusic() {
  const c = ac();
  if (!c || !musicBus || music || c.state !== 'running') return;
  const filter = c.createBiquadFilter();
  filter.type = 'lowpass'; filter.Q.value = 0.7;
  filter.connect(musicBus);
  if (clips.music) {
    filter.frequency.value = 20000;
    const src = c.createBufferSource();
    src.buffer = clips.music; src.loop = true;
    src.connect(filter);
    src.start();
    music = { kind: 'file', src, filter };
    return;
  }
  filter.frequency.value = 2200 + energy * 3800;
  const m = { kind: 'synth' as const, timer: 0, next: c.currentTime + 0.1, step: 0, filter };
  m.timer = window.setInterval(() => {
    while (m.next < c.currentTime + 0.2) {
      scheduleStep(c, filter, m.step, m.next);
      m.next += STEP;
      m.step = (m.step + 1) % (8 * ROOTS.length);
    }
  }, 50);
  music = m;
}

export function stopMusic() {
  if (!music) return;
  const f = music.filter;
  if (music.kind === 'synth') window.clearInterval(music.timer);
  else music.src.stop(ctx ? ctx.currentTime + 1.5 : 0);
  window.setTimeout(() => f.disconnect(), 3000);
  music = null;
}
