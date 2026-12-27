import { Difficulty, DIFFICULTY_TOLERANCE_SEMITONES } from '../config/piukeConfig';

export interface PitchFrame {
  timeSec: number;
  freqHz: number | null;
  midiNote: number | null;
  rms: number;
}

export interface ScoreBreakdown {
  total: number;
  pitchAccuracy: number;
  rhythmPresence: number;
  stability: number;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/**
 * Implementação limpa do algoritmo YIN (de Cheveigné & Kawahara)
 * Inspirado na lógica de pontuação de Kantaria / Performous / Frank Karaoke,
 * escrito em TypeScript puro (sem conflitos de licença GPL).
 */
export function detectPitchYIN(
  buffer: Float32Array,
  sampleRate: number,
  threshold = 0.15,
  minFreq = 75,
  maxFreq = 1100
): { freqHz: number | null; rms: number } {
  let rmsSum = 0;
  for (let i = 0; i < buffer.length; i++) {
    rmsSum += buffer[i] * buffer[i];
  }
  const rms = Math.sqrt(rmsSum / buffer.length);
  if (rms < 0.014) return { freqHz: null, rms }; // Gate anti-ruído de fundo

  const halfSize = Math.floor(buffer.length / 2);
  const minTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxTau = Math.min(halfSize - 1, Math.floor(sampleRate / minFreq));

  if (maxTau <= minTau) return { freqHz: null, rms };

  const yinBuffer = new Float32Array(maxTau + 1);
  let runningSum = 0;
  yinBuffer[0] = 1;

  for (let tau = 1; tau <= maxTau; tau++) {
    let diff = 0;
    for (let i = 0; i < halfSize; i++) {
      const delta = buffer[i] - buffer[i + tau];
      diff += delta * delta;
    }
    yinBuffer[tau] = diff;
    runningSum += diff;
    yinBuffer[tau] = runningSum > 0 ? (yinBuffer[tau] * tau) / runningSum : 1;
  }

  let tauEstimate = -1;
  for (let tau = minTau; tau <= maxTau; tau++) {
    if (yinBuffer[tau] < threshold) {
      while (tau + 1 <= maxTau && yinBuffer[tau + 1] < yinBuffer[tau]) {
        tau++;
      }
      tauEstimate = tau;
      break;
    }
  }

  if (tauEstimate === -1) return { freqHz: null, rms };

  // Interpolação parabólica para precisão fina de frequência
  const x0 = tauEstimate > 1 ? tauEstimate - 1 : tauEstimate;
  const x2 = tauEstimate + 1 <= maxTau ? tauEstimate + 1 : tauEstimate;
  let betterTau = tauEstimate;
  if (x0 !== tauEstimate && x2 !== tauEstimate) {
    const s0 = yinBuffer[x0];
    const s1 = yinBuffer[tauEstimate];
    const s2 = yinBuffer[x2];
    const denom = 2 * s1 - s2 - s0;
    if (Math.abs(denom) > 1e-6) {
      betterTau = tauEstimate + (s2 - s0) / (2 * denom);
    }
  }

  return { freqHz: sampleRate / betterTau, rms };
}

export function freqToMidi(freqHz: number): number {
  return 69 + 12 * Math.log2(freqHz / 440);
}

export function midiToNoteName(midiNote: number | null): string {
  if (midiNote === null || !Number.isFinite(midiNote)) return '--';
  const rounded = Math.round(midiNote);
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${name}${octave}`;
}

/**
 * Distância circular em semitons ignorando oitava (vozes graves e agudas pontuam igual)
 */
export function octaveInvariantSemitoneDistance(midiA: number, midiB: number): number {
  const classA = ((midiA % 12) + 12) % 12;
  const classB = ((midiB % 12) + 12) % 12;
  const diff = Math.abs(classA - classB);
  return Math.min(diff, 12 - diff);
}

/**
 * Gera o gabarito de afinação (Hz/MIDI) a partir da faixa de voz isolada
 */
export function buildReferencePitchTrack(
  vocalChannel: Float32Array,
  sampleRate: number,
  hopSec = 0.05
): PitchFrame[] {
  const windowSize = 2048;
  const hopSamples = Math.max(128, Math.floor(sampleRate * hopSec));
  const frames: PitchFrame[] = [];

  for (let pos = 0; pos + windowSize < vocalChannel.length; pos += hopSamples) {
    const slice = vocalChannel.subarray(pos, pos + windowSize);
    const { freqHz, rms } = detectPitchYIN(slice, sampleRate);
    frames.push({
      timeSec: pos / sampleRate,
      freqHz,
      midiNote: freqHz ? freqToMidi(freqHz) : null,
      rms,
    });
  }
  return frames;
}

/**
 * Avalia em tempo real / fechamento com compensação de offset (ms)
 * Otimizado com ponteiro ordenado O(N + M) para rodar a 60fps no celular sem travar.
 */
export function computeKaraokeScore(
  referenceTrack: PitchFrame[],
  singerSamples: PitchFrame[],
  difficulty: Difficulty,
  offsetMs = 0,
  upToTimeSec?: number
): ScoreBreakdown {
  const tolerance = DIFFICULTY_TOLERANCE_SEMITONES[difficulty];
  const offsetSec = offsetMs / 1000;

  let activeRefFrames = 0;
  let pitchPoints = 0;
  let rhythmHits = 0;
  let stableTransitions = 0;
  let totalTransitions = 0;
  let prevDiff: number | null = null;
  let singerIdx = 0;

  for (let i = 0; i < referenceTrack.length; i++) {
    const ref = referenceTrack[i];
    if (upToTimeSec !== undefined && ref.timeSec > upToTimeSec) break;
    if (ref.midiNote === null) continue;
    activeRefFrames++;

    const targetTime = ref.timeSec + offsetSec;
    while (
      singerIdx < singerSamples.length &&
      singerSamples[singerIdx].timeSec < targetTime - 0.065
    ) {
      singerIdx++;
    }

    let bestSinger: PitchFrame | null = null;
    let bestDelta = 0.065;
    for (let j = singerIdx; j < singerSamples.length; j++) {
      const s = singerSamples[j];
      if (s.timeSec > targetTime + 0.065) break;
      const d = Math.abs(s.timeSec - targetTime);
      if (d <= bestDelta && s.midiNote !== null) {
        bestDelta = d;
        bestSinger = s;
      }
    }

    if (!bestSinger || bestSinger.midiNote === null) {
      prevDiff = null;
      continue;
    }

    rhythmHits++;
    const dist = octaveInvariantSemitoneDistance(ref.midiNote, bestSinger.midiNote);
    if (dist <= tolerance) {
      pitchPoints += 1;
    } else if (dist <= tolerance * 2) {
      pitchPoints += Math.max(0, 1 - (dist - tolerance) / tolerance) * 0.6;
    }

    if (prevDiff !== null) {
      totalTransitions++;
      if (Math.abs(dist - prevDiff) < 0.7) stableTransitions++;
    }
    prevDiff = dist;
  }

  if (activeRefFrames === 0) {
    return { total: 0, pitchAccuracy: 0, rhythmPresence: 0, stability: 0 };
  }

  const pitchAccuracy = (pitchPoints / activeRefFrames) * 100;
  const rhythmPresence = (rhythmHits / activeRefFrames) * 100;
  const stability =
    totalTransitions > 0 ? (stableTransitions / totalTransitions) * 100 : 0;

  // Regra anti-fraude: se quase não cantou, zera proporcionalmente
  const total =
    rhythmPresence < 10
      ? Math.round(rhythmPresence)
      : Math.round(
          pitchAccuracy * 0.65 + rhythmPresence * 0.2 + stability * 0.15
        );

  return {
    total: Math.max(0, Math.min(100, total)),
    pitchAccuracy: Math.round(pitchAccuracy),
    rhythmPresence: Math.round(rhythmPresence),
    stability: Math.round(stability),
  };
}

/**
 * Avaliação YIN em tempo real para modo YouTube (onde o vídeo toca via player oficial):
 * mede afinação cromática (proximidade real ao centro da nota musical via YIN),
 * presença vocal nas janelas de canto (com regra anti-fraude para silêncio) e firmeza vocal.
 */
export function computeYoutubeMicScore(
  singerSamples: PitchFrame[],
  lyricTimesSec: number[],
  difficulty: Difficulty,
  elapsedSec: number
): ScoreBreakdown {
  const effectiveElapsed = Math.max(1, elapsedSec);
  const tolSemitones =
    difficulty === 'easy' ? 0.42 : difficulty === 'medium' ? 0.3 : 0.2;

  let voicedFrames = 0;
  let pitchPoints = 0;
  let stableTransitions = 0;
  let totalTransitions = 0;
  let prevMidi: number | null = null;
  let prevTime = -1;

  for (let i = 0; i < singerSamples.length; i++) {
    const s = singerSamples[i];
    if (s.timeSec > effectiveElapsed + 0.1) break;
    if (s.midiNote === null) {
      prevMidi = null;
      continue;
    }

    voicedFrames++;
    // Distância em semitons até o centro da nota musical mais próxima (0 .. 0.5)
    const nearestCenter = Math.round(s.midiNote);
    const centErr = Math.abs(s.midiNote - nearestCenter);
    if (centErr <= tolSemitones) {
      pitchPoints += 1;
    } else {
      const overshoot = (centErr - tolSemitones) / Math.max(0.08, 0.5 - tolSemitones);
      pitchPoints += Math.max(0.2, 1 - overshoot * 0.75);
    }

    if (prevMidi !== null && s.timeSec - prevTime <= 0.16) {
      totalTransitions++;
      if (Math.abs(s.midiNote - prevMidi) < 1.15) {
        stableTransitions++;
      }
    }
    prevMidi = s.midiNote;
    prevTime = s.timeSec;
  }

  if (voicedFrames === 0) {
    return { total: 0, pitchAccuracy: 0, rhythmPresence: 0, stability: 0 };
  }

  // Estima quantos frames vocais eram esperados até o instante atual (~20 frames/s * fração cantada)
  const expectedActiveSec =
    lyricTimesSec.length > 0
      ? Math.max(
          4,
          lyricTimesSec.filter((t) => t <= effectiveElapsed).length * 2.2
        )
      : Math.max(4, effectiveElapsed * 0.48);
  const expectedVoicedFrames = Math.max(12, expectedActiveSec * 14);

  const pitchAccuracy = Math.min(100, (pitchPoints / voicedFrames) * 100);
  const rhythmPresence = Math.min(100, (voicedFrames / expectedVoicedFrames) * 100);
  const stability =
    totalTransitions > 0
      ? Math.min(100, (stableTransitions / totalTransitions) * 100)
      : 0;

  // Regra anti-fraude: se quase não cantou no microfone, a nota cai proporcionalmente
  const total =
    rhythmPresence < 10
      ? Math.round(rhythmPresence)
      : Math.round(
          pitchAccuracy * 0.55 + rhythmPresence * 0.25 + stability * 0.2
        );

  return {
    total: Math.max(0, Math.min(100, total)),
    pitchAccuracy: Math.round(pitchAccuracy),
    rhythmPresence: Math.round(rhythmPresence),
    stability: Math.round(stability),
  };
}

