import { ReactionId } from '../config/piukeConfig';

export type OvationIntensity = 'warm' | 'ovation';

export interface OvationPlaybackHandle {
  stop: () => void;
  blocked: boolean;
}

function createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  // Pink-tinted noise so applause & crowd sound warm rather than harsh
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99765 * b0 + white * 0.099046;
    b1 = 0.963 * b1 + white * 0.2965164;
    b2 = 0.57 * b2 + white * 1.0526913;
    data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.45) * 0.22));
  }

  return buffer;
}

function createPanNode(ctx: AudioContext, pan: number): AudioNode | null {
  if (typeof ctx.createStereoPanner === 'function') {
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    return panner;
  }
  return null;
}

async function openReadyAudioContext(): Promise<AudioContext | null> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (!AudioCtx) return null;
  const ctx = new AudioCtx();

  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      // handled below
    }
  }

  if (ctx.state !== 'running') {
    try {
      await ctx.close();
    } catch {
      // ignore
    }
    return null;
  }
  return ctx;
}

function createMasterLimiter(ctx: AudioContext, gainValue = 0.9): {
  masterGain: GainNode;
  limiter: DynamicsCompressorNode;
} {
  const now = ctx.currentTime;
  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.0001, now);
  masterGain.gain.linearRampToValueAtTime(gainValue, now + 0.06);

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.setValueAtTime(-8, now);
  limiter.knee.setValueAtTime(12, now);
  limiter.ratio.setValueAtTime(10, now);
  limiter.attack.setValueAtTime(0.003, now);
  limiter.release.setValueAtTime(0.16, now);

  masterGain.connect(limiter);
  limiter.connect(ctx.destination);
  return { masterGain, limiter };
}

function scheduleCrowdOvation(
  ctx: AudioContext,
  masterGain: GainNode,
  durationSec: number
): void {
  const now = ctx.currentTime;
  const noiseBuffer = createNoiseBuffer(ctx, durationSec + 0.3);

  // 1. Tapete denso de palmas (aplausos em camadas)
  const crowdSource = ctx.createBufferSource();
  crowdSource.buffer = noiseBuffer;

  const warmBand = ctx.createBiquadFilter();
  warmBand.type = 'bandpass';
  warmBand.frequency.setValueAtTime(980, now);
  warmBand.Q.setValueAtTime(0.85, now);

  const crispBand = ctx.createBiquadFilter();
  crispBand.type = 'bandpass';
  crispBand.frequency.setValueAtTime(2250, now);
  crispBand.Q.setValueAtTime(1.05, now);

  const crowdGain = ctx.createGain();
  crowdGain.gain.setValueAtTime(0.0001, now);
  crowdGain.gain.linearRampToValueAtTime(0.58, now + 0.22);
  crowdGain.gain.setValueAtTime(0.52, now + durationSec * 0.58);
  crowdGain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec - 0.05);

  const flutterOsc = ctx.createOscillator();
  const flutterDepth = ctx.createGain();
  flutterOsc.type = 'sine';
  flutterOsc.frequency.setValueAtTime(8.5, now);
  flutterDepth.gain.setValueAtTime(0.1, now);
  flutterOsc.connect(flutterDepth);
  flutterDepth.connect(crowdGain.gain);
  flutterOsc.start(now);
  flutterOsc.stop(now + durationSec);

  crowdSource.connect(warmBand);
  crowdSource.connect(crispBand);
  warmBand.connect(crowdGain);
  crispBand.connect(crowdGain);
  crowdGain.connect(masterGain);
  crowdSource.start(now);
  crowdSource.stop(now + durationSec);

  // 2. Estalos individuais de palmas próximas em estéreo
  const clapCount = 44;
  for (let i = 0; i < clapCount; i++) {
    const progress = i / clapCount;
    const startOffset =
      0.03 + progress * (durationSec - 0.85) + (Math.random() - 0.5) * 0.09;
    const t = Math.max(now + 0.01, now + startOffset);
    const clapSource = ctx.createBufferSource();
    clapSource.buffer = noiseBuffer;

    const clapFilter = ctx.createBiquadFilter();
    clapFilter.type = 'bandpass';
    clapFilter.frequency.setValueAtTime(1250 + Math.random() * 1450, t);
    clapFilter.Q.setValueAtTime(1.6 + Math.random() * 0.9, t);

    const clapGain = ctx.createGain();
    const peak = 0.34 * (1 - progress * 0.32);
    clapGain.gain.setValueAtTime(0.0001, t);
    clapGain.gain.linearRampToValueAtTime(peak, t + 0.004);
    clapGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.045 + Math.random() * 0.025);

    const panner = createPanNode(ctx, (Math.random() * 2 - 1) * 0.85);
    clapSource.connect(clapFilter);
    clapFilter.connect(clapGain);
    if (panner) {
      clapGain.connect(panner);
      panner.connect(masterGain);
    } else {
      clapGain.connect(masterGain);
    }

    const sampleOffset = Math.random() * Math.max(0.2, durationSec - 0.2);
    clapSource.start(t, sampleOffset, 0.08);
  }

  // 3. Gritos de torcida sendo ovacionado ("Uhuuu! / Bravo!")
  const cheers = [
    { delay: 0.12, dur: 1.05, fStart: 310, fPeak: 540, fEnd: 410, formantHz: 920, pan: -0.55, gain: 0.19 },
    { delay: 0.28, dur: 1.25, fStart: 470, fPeak: 790, fEnd: 580, formantHz: 1280, pan: 0.45, gain: 0.17 },
    { delay: 0.65, dur: 1.15, fStart: 270, fPeak: 450, fEnd: 350, formantHz: 810, pan: -0.2, gain: 0.18 },
    { delay: 1.25, dur: 1.05, fStart: 510, fPeak: 860, fEnd: 620, formantHz: 1360, pan: 0.65, gain: 0.15 },
    { delay: 1.75, dur: 0.95, fStart: 360, fPeak: 610, fEnd: 450, formantHz: 1050, pan: -0.45, gain: 0.14 },
  ];

  for (const ch of cheers) {
    const t0 = now + ch.delay;
    const tPeak = t0 + ch.dur * 0.38;
    const tEnd = Math.min(now + durationSec - 0.15, t0 + ch.dur);
    if (tEnd <= t0 + 0.1) continue;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(ch.fStart, t0);
    osc.frequency.exponentialRampToValueAtTime(ch.fPeak, tPeak);
    osc.frequency.exponentialRampToValueAtTime(ch.fEnd, tEnd);

    const formant = ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.frequency.setValueAtTime(ch.formantHz, t0);
    formant.Q.setValueAtTime(4.5, t0);

    const breath = ctx.createBufferSource();
    breath.buffer = noiseBuffer;
    const breathGain = ctx.createGain();
    breathGain.gain.setValueAtTime(0.35, t0);

    const voiceGain = ctx.createGain();
    voiceGain.gain.setValueAtTime(0.0001, t0);
    voiceGain.gain.linearRampToValueAtTime(ch.gain, t0 + 0.14);
    voiceGain.gain.setValueAtTime(ch.gain * 0.85, tPeak);
    voiceGain.gain.exponentialRampToValueAtTime(0.0001, tEnd);

    const panner = createPanNode(ctx, ch.pan);

    osc.connect(formant);
    breath.connect(breathGain);
    breathGain.connect(formant);
    formant.connect(voiceGain);

    if (panner) {
      voiceGain.connect(panner);
      panner.connect(masterGain);
    } else {
      voiceGain.connect(masterGain);
    }

    osc.start(t0);
    osc.stop(tEnd + 0.02);
    breath.start(t0, Math.random() * 0.5, ch.dur + 0.05);
  }

  // 4. Assobios de comemoração na arquibancada
  const whistles = [
    { delay: 0.35, f1: 1850, f2: 2650, f3: 2150, dur: 0.38, pan: 0.55 },
    { delay: 1.05, f1: 2050, f2: 2880, f3: 2350, dur: 0.34, pan: -0.6 },
    { delay: 1.95, f1: 1900, f2: 2550, f3: 2080, dur: 0.32, pan: 0.25 },
  ];

  for (const w of whistles) {
    const t0 = now + w.delay;
    const tEnd = t0 + w.dur;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(w.f1, t0);
    osc.frequency.exponentialRampToValueAtTime(w.f2, t0 + w.dur * 0.45);
    osc.frequency.exponentialRampToValueAtTime(w.f3, tEnd);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.05, t0 + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, tEnd);

    const panner = createPanNode(ctx, w.pan);
    osc.connect(g);
    if (panner) {
      g.connect(panner);
      panner.connect(masterGain);
    } else {
      g.connect(masterGain);
    }
    osc.start(t0);
    osc.stop(tEnd + 0.02);
  }
}

function scheduleBoosAndCrash(ctx: AudioContext, masterGain: GainNode): number {
  const now = ctx.currentTime;
  const noise = createNoiseBuffer(ctx, 2.8);

  // 1. Assobio cômico de queda + baque do PiuKê caindo duro de costas
  const fallOsc = ctx.createOscillator();
  fallOsc.type = 'sine';
  fallOsc.frequency.setValueAtTime(920, now + 0.05);
  fallOsc.frequency.exponentialRampToValueAtTime(165, now + 0.62);

  const fallGain = ctx.createGain();
  fallGain.gain.setValueAtTime(0.0001, now);
  fallGain.gain.linearRampToValueAtTime(0.24, now + 0.08);
  fallGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);

  fallOsc.connect(fallGain);
  fallGain.connect(masterGain);
  fallOsc.start(now + 0.04);
  fallOsc.stop(now + 0.68);

  // Impacto / Baque no chão
  const thudTime = now + 0.62;
  const thudOsc = ctx.createOscillator();
  thudOsc.type = 'triangle';
  thudOsc.frequency.setValueAtTime(145, thudTime);
  thudOsc.frequency.exponentialRampToValueAtTime(42, thudTime + 0.24);

  const thudGain = ctx.createGain();
  thudGain.gain.setValueAtTime(0.0001, thudTime);
  thudGain.gain.linearRampToValueAtTime(0.62, thudTime + 0.015);
  thudGain.gain.exponentialRampToValueAtTime(0.0001, thudTime + 0.34);

  thudOsc.connect(thudGain);
  thudGain.connect(masterGain);
  thudOsc.start(thudTime);
  thudOsc.stop(thudTime + 0.36);

  // Burst curto de impacto (ruído seco no chão)
  const thudNoise = ctx.createBufferSource();
  thudNoise.buffer = noise;
  const thudLP = ctx.createBiquadFilter();
  thudLP.type = 'lowpass';
  thudLP.frequency.setValueAtTime(420, thudTime);
  const thudNoiseGain = ctx.createGain();
  thudNoiseGain.gain.setValueAtTime(0.35, thudTime);
  thudNoiseGain.gain.exponentialRampToValueAtTime(0.0001, thudTime + 0.14);
  thudNoise.connect(thudLP);
  thudLP.connect(thudNoiseGain);
  thudNoiseGain.connect(masterGain);
  thudNoise.start(thudTime, 0, 0.18);

  // 2. Vaias cômicas da plateia ("Boooo!")
  const boos = [
    { delay: 0.78, dur: 1.45, f1: 185, f2: 142, formant: 420, pan: -0.4, gain: 0.22 },
    { delay: 0.86, dur: 1.55, f1: 225, f2: 170, formant: 510, pan: 0.35, gain: 0.2 },
    { delay: 1.05, dur: 1.35, f1: 155, f2: 122, formant: 380, pan: 0.05, gain: 0.22 },
  ];

  for (const b of boos) {
    const t0 = now + b.delay;
    const tEnd = t0 + b.dur;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(b.f1, t0);
    osc.frequency.exponentialRampToValueAtTime(b.f2, tEnd);

    const formant = ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.frequency.setValueAtTime(b.formant, t0);
    formant.Q.setValueAtTime(4.2, t0);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(b.gain, t0 + 0.16);
    g.gain.setValueAtTime(b.gain * 0.85, t0 + b.dur * 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, tEnd);

    const panner = createPanNode(ctx, b.pan);
    osc.connect(formant);
    formant.connect(g);
    if (panner) {
      g.connect(panner);
      panner.connect(masterGain);
    } else {
      g.connect(masterGain);
    }
    osc.start(t0);
    osc.stop(tEnd + 0.03);
  }

  return 2.65;
}

function scheduleInnocentWhistle(ctx: AudioContext, masterGain: GainNode): number {
  const now = ctx.currentTime;
  const noise = createNoiseBuffer(ctx, 2.5);

  // Assobio inocente de quem finge que não aconteceu nada
  const notes = [
    { delay: 0.12, dur: 0.34, f1: 1280, f2: 1460 },
    { delay: 0.52, dur: 0.28, f1: 1380, f2: 1220 },
    { delay: 0.88, dur: 0.36, f1: 1180, f2: 1520 },
    { delay: 1.32, dur: 0.58, f1: 1480, f2: 1320 },
  ];

  for (const n of notes) {
    const t0 = now + n.delay;
    const tEnd = t0 + n.dur;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(n.f1, t0);
    osc.frequency.exponentialRampToValueAtTime(n.f2, tEnd);

    const vib = ctx.createOscillator();
    const vibGain = ctx.createGain();
    vib.frequency.setValueAtTime(5.5, t0);
    vibGain.gain.setValueAtTime(16, t0);
    vib.connect(vibGain);
    vibGain.connect(osc.frequency);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.18, t0 + 0.06);
    g.gain.setValueAtTime(0.16, tEnd - 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, tEnd);

    osc.connect(g);
    g.connect(masterGain);
    osc.start(t0);
    vib.start(t0);
    osc.stop(tEnd + 0.02);
    vib.stop(tEnd + 0.02);
  }

  // Passinhos leves saindo de fininho
  for (let i = 0; i < 6; i++) {
    const t = now + 0.2 + i * 0.28;
    const step = ctx.createBufferSource();
    step.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(850, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.12 * (1 - i * 0.12), t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
    step.connect(f);
    f.connect(g);
    g.connect(masterGain);
    step.start(t, 0.1, 0.06);
  }

  return 2.15;
}

function scheduleScurryAndHide(ctx: AudioContext, masterGain: GainNode): number {
  const now = ctx.currentTime;
  const noise = createNoiseBuffer(ctx, 2.2);

  // Passinhos rápidos de corrida cômica
  for (let i = 0; i < 9; i++) {
    const t = now + 0.08 + i * 0.11;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const baseF = 340 + (i % 2) * 90 + i * 18;
    osc.frequency.setValueAtTime(baseF, t);
    osc.frequency.exponentialRampToValueAtTime(baseF * 1.45, t + 0.055);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.18, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);

    const pan = createPanNode(ctx, -0.6 + (i / 8) * 1.2);
    osc.connect(g);
    if (pannerOrNull(pan)) {
      g.connect(pan!);
      pan!.connect(masterGain);
    } else {
      g.connect(masterGain);
    }
    osc.start(t);
    osc.stop(t + 0.085);
  }

  // Som cômico de "opa, escondi!" (zip rápido)
  const zipT = now + 1.15;
  const zipOsc = ctx.createOscillator();
  zipOsc.type = 'sine';
  zipOsc.frequency.setValueAtTime(420, zipT);
  zipOsc.frequency.exponentialRampToValueAtTime(980, zipT + 0.16);
  zipOsc.frequency.exponentialRampToValueAtTime(320, zipT + 0.34);

  const zipGain = ctx.createGain();
  zipGain.gain.setValueAtTime(0.0001, zipT);
  zipGain.gain.linearRampToValueAtTime(0.22, zipT + 0.04);
  zipGain.gain.exponentialRampToValueAtTime(0.0001, zipT + 0.38);

  const whoosh = ctx.createBufferSource();
  whoosh.buffer = noise;
  const whooshGain = ctx.createGain();
  whooshGain.gain.setValueAtTime(0.0001, zipT);
  whooshGain.gain.linearRampToValueAtTime(0.12, zipT + 0.05);
  whooshGain.gain.exponentialRampToValueAtTime(0.0001, zipT + 0.25);

  zipOsc.connect(zipGain);
  zipGain.connect(masterGain);
  whoosh.connect(whooshGain);
  whooshGain.connect(masterGain);
  zipOsc.start(zipT);
  zipOsc.stop(zipT + 0.4);
  whoosh.start(zipT, 0, 0.3);

  return 1.8;
}

function pannerOrNull(p: AudioNode | null): AudioNode | null {
  return p;
}

function scheduleDizzyWobble(ctx: AudioContext, masterGain: GainNode): number {
  const now = ctx.currentTime;
  const freqs = [660, 740, 880, 784, 659, 587];

  freqs.forEach((f, idx) => {
    const t0 = now + 0.08 + idx * 0.22;
    const dur = 0.26;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f, t0);

    const wobble = ctx.createOscillator();
    const wobbleGain = ctx.createGain();
    wobble.frequency.setValueAtTime(9, t0);
    wobbleGain.gain.setValueAtTime(42, t0);
    wobble.connect(wobbleGain);
    wobbleGain.connect(osc.frequency);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.22, t0 + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    const pan = createPanNode(ctx, idx % 2 === 0 ? -0.45 : 0.45);
    osc.connect(g);
    if (pan) {
      g.connect(pan);
      pan.connect(masterGain);
    } else {
      g.connect(masterGain);
    }
    osc.start(t0);
    wobble.start(t0);
    osc.stop(t0 + dur + 0.02);
    wobble.stop(t0 + dur + 0.02);
  });

  return 1.75;
}

function scheduleHappyBirdLaugh(ctx: AudioContext, masterGain: GainNode): number {
  const now = ctx.currentTime;
  // Risadinha alegre / trinado do PiuKê (91-97 pts, sem palmas — palmas ficam só em 98-100)
  const chirps = [
    { delay: 0.06, f1: 780, f2: 1120, dur: 0.14 },
    { delay: 0.23, f1: 860, f2: 1240, dur: 0.14 },
    { delay: 0.4, f1: 920, f2: 1360, dur: 0.16 },
    { delay: 0.62, f1: 820, f2: 1180, dur: 0.14 },
    { delay: 0.8, f1: 980, f2: 1480, dur: 0.24 },
  ];

  for (const c of chirps) {
    const t0 = now + c.delay;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(c.f1, t0);
    osc.frequency.exponentialRampToValueAtTime(c.f2, t0 + c.dur * 0.6);
    osc.frequency.exponentialRampToValueAtTime(c.f1 * 1.15, t0 + c.dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.24, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + c.dur);

    osc.connect(g);
    g.connect(masterGain);
    osc.start(t0);
    osc.stop(t0 + c.dur + 0.02);
  }

  // Acorde alegre brilhante de parabéns
  [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
    const t0 = now + 0.95 + idx * 0.06;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.14, t0 + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.75);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(t0);
    osc.stop(t0 + 0.8);
  });

  return 1.95;
}

/**
 * Toca o efeito sonoro específico da reação alcançada pelo usuário:
 * - caindo_duro (0–64): Vaias da plateia + assobio cômico de queda + baque
 * - assobiando (65–74): Assobio inocente + passinhos saindo de fininho
 * - correndo_escondendo (75–84): Passinhos rápidos + som cômico de "opa!"
 * - andando_tonto (85–90): Efeito cômico de tontura / passarinhos girando
 * - rindo (91–97): Risadinha alegre do PiuKê + acorde brilhante (sem palmas)
 * - aplaudindo (98–100): EXCLUSIVAMENTE aqui entra palmas, gritos de ovação e assobios de estádio!
 */
export async function playReactionSound(
  reactionId: ReactionId,
  onEnded?: () => void
): Promise<OvationPlaybackHandle> {
  const ctx = await openReadyAudioContext();
  if (!ctx) {
    return { stop: () => {}, blocked: true };
  }

  let stopped = false;
  const { masterGain } = createMasterLimiter(ctx, reactionId === 'aplaudindo' ? 0.95 : 0.85);

  let durationSec = 2.0;
  switch (reactionId) {
    case 'caindo_duro':
      durationSec = scheduleBoosAndCrash(ctx, masterGain);
      break;
    case 'assobiando':
      durationSec = scheduleInnocentWhistle(ctx, masterGain);
      break;
    case 'correndo_escondendo':
      durationSec = scheduleScurryAndHide(ctx, masterGain);
      break;
    case 'andando_tonto':
      durationSec = scheduleDizzyWobble(ctx, masterGain);
      break;
    case 'rindo':
      durationSec = scheduleHappyBirdLaugh(ctx, masterGain);
      break;
    case 'aplaudindo':
      durationSec = 4.3;
      scheduleCrowdOvation(ctx, masterGain, durationSec);
      break;
  }

  const endTimer = window.setTimeout(() => {
    if (!stopped) {
      stopped = true;
      ctx.close().catch(() => {});
      onEnded?.();
    }
  }, Math.ceil(durationSec * 1000) + 120);

  return {
    blocked: false,
    stop: () => {
      if (stopped) return;
      stopped = true;
      window.clearTimeout(endTimer);
      try {
        const stopAt = ctx.currentTime;
        masterGain.gain.cancelScheduledValues(stopAt);
        masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), stopAt);
        masterGain.gain.exponentialRampToValueAtTime(0.0001, stopAt + 0.08);
      } catch {
        // ignore
      }
      window.setTimeout(() => {
        ctx.close().catch(() => {});
      }, 100);
    },
  };
}

/**
 * Mantido para compatibilidade: reproduz palmas e ovação completa (98–100) ou trinado alegre (91–97).
 */
export async function playOvationSound(
  intensity: OvationIntensity = 'ovation',
  onEnded?: () => void
): Promise<OvationPlaybackHandle> {
  return playReactionSound(intensity === 'ovation' ? 'aplaudindo' : 'rindo', onEnded);
}
