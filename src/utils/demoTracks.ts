import { LyricLine } from './lrclib';

export interface DemoSongDefinition {
  id: string;
  title: string;
  artist: string;
  genre: string;
  durationSec: number;
  bpm: number;
  lyrics: LyricLine[];
  melody: Array<{ startSec: number; durSec: number; midi: number }>;
  chords: Array<{ startSec: number; durSec: number; notes: number[] }>;
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export const DEMO_TRACKS: DemoSongDefinition[] = [
  {
    id: 'demo-samba-canarinho',
    title: 'Samba do Canarinho',
    artist: 'Banda PiuKê',
    genre: 'Samba Pop',
    durationSec: 34,
    bpm: 108,
    lyrics: [
      { timeSec: 1.5, text: 'Solta a voz no palco que a noite começou' },
      { timeSec: 5.5, text: 'O passarinho bate asa e já te aprovou' },
      { timeSec: 9.5, text: 'Não importa se é grave ou lá no agudão' },
      { timeSec: 13.5, text: 'No ritmo do PiuKê canta com o coração' },
      { timeSec: 17.5, text: 'Canta forte, canta livre, sem medo de errar' },
      { timeSec: 21.5, text: 'A plateia inteira sobe pra te aplaudir' },
      { timeSec: 25.5, text: 'Sobe a nota de ouro e deixa o som brilhar' },
      { timeSec: 29.5, text: 'PiuKê no microfone, é hora de celebrar!' },
    ],
    melody: [
      // Frase 1 (1.5 - 5.2s)
      { startSec: 1.5, durSec: 0.55, midi: 64 },
      { startSec: 2.1, durSec: 0.55, midi: 67 },
      { startSec: 2.7, durSec: 0.75, midi: 69 },
      { startSec: 3.55, durSec: 0.65, midi: 67 },
      { startSec: 4.3, durSec: 0.85, midi: 64 },
      // Frase 2 (5.5 - 9.2s)
      { startSec: 5.5, durSec: 0.55, midi: 62 },
      { startSec: 6.1, durSec: 0.55, midi: 64 },
      { startSec: 6.7, durSec: 0.8, midi: 67 },
      { startSec: 7.6, durSec: 0.65, midi: 65 },
      { startSec: 8.35, durSec: 0.8, midi: 62 },
      // Frase 3 (9.5 - 13.2s)
      { startSec: 9.5, durSec: 0.6, midi: 60 },
      { startSec: 10.2, durSec: 0.6, midi: 64 },
      { startSec: 10.9, durSec: 0.75, midi: 67 },
      { startSec: 11.75, durSec: 0.65, midi: 69 },
      { startSec: 12.5, durSec: 0.7, midi: 67 },
      // Frase 4 (13.5 - 17.2s)
      { startSec: 13.5, durSec: 0.6, midi: 65 },
      { startSec: 14.2, durSec: 0.6, midi: 64 },
      { startSec: 14.9, durSec: 0.8, midi: 62 },
      { startSec: 15.8, durSec: 1.1, midi: 60 },
      // Frase 5 - Refrão (17.5 - 21.2s)
      { startSec: 17.5, durSec: 0.65, midi: 67 },
      { startSec: 18.25, durSec: 0.65, midi: 69 },
      { startSec: 19.0, durSec: 0.9, midi: 72 },
      { startSec: 20.0, durSec: 1.0, midi: 69 },
      // Frase 6 (21.5 - 25.2s)
      { startSec: 21.5, durSec: 0.6, midi: 67 },
      { startSec: 22.2, durSec: 0.65, midi: 69 },
      { startSec: 22.95, durSec: 0.85, midi: 71 },
      { startSec: 23.9, durSec: 1.0, midi: 67 },
      // Frase 7 (25.5 - 29.2s)
      { startSec: 25.5, durSec: 0.6, midi: 69 },
      { startSec: 26.2, durSec: 0.7, midi: 72 },
      { startSec: 27.0, durSec: 0.95, midi: 74 },
      { startSec: 28.05, durSec: 0.95, midi: 72 },
      // Frase 8 - Final (29.5 - 33.0s)
      { startSec: 29.5, durSec: 0.65, midi: 69 },
      { startSec: 30.25, durSec: 0.7, midi: 67 },
      { startSec: 31.05, durSec: 1.6, midi: 72 },
    ],
    chords: [
      { startSec: 0, durSec: 4, notes: [48, 55, 60, 64] },
      { startSec: 4, durSec: 4, notes: [50, 57, 62, 65] },
      { startSec: 8, durSec: 4, notes: [43, 50, 55, 59] },
      { startSec: 12, durSec: 4, notes: [48, 55, 60, 64] },
      { startSec: 16, durSec: 4, notes: [45, 52, 57, 60] },
      { startSec: 20, durSec: 4, notes: [41, 48, 53, 57] },
      { startSec: 24, durSec: 4, notes: [43, 50, 55, 59] },
      { startSec: 28, durSec: 6, notes: [48, 55, 60, 64] },
    ],
  },
  {
    id: 'demo-noite-dourada',
    title: 'Noite Dourada',
    artist: 'Estúdio PiuKê',
    genre: 'Pop Acústico',
    durationSec: 32,
    bpm: 96,
    lyrics: [
      { timeSec: 1.5, text: 'Luzes acesas no fundo do salão' },
      { timeSec: 5.5, text: 'Microfone na mão, batendo o coração' },
      { timeSec: 9.5, text: 'Cada verso certo vira festa no ar' },
      { timeSec: 13.5, text: 'Deixa a melodia te guiar pra cantar' },
      { timeSec: 17.5, text: 'Ooh, brilha essa noite dourada' },
      { timeSec: 21.5, text: 'A nota sobe alta e não para por nada' },
      { timeSec: 25.5, text: 'Canta comigo até o refrão acabar!' },
    ],
    melody: [
      { startSec: 1.5, durSec: 0.7, midi: 67 },
      { startSec: 2.3, durSec: 0.7, midi: 66 },
      { startSec: 3.1, durSec: 0.85, midi: 64 },
      { startSec: 4.05, durSec: 0.95, midi: 62 },

      { startSec: 5.5, durSec: 0.65, midi: 64 },
      { startSec: 6.25, durSec: 0.7, midi: 67 },
      { startSec: 7.05, durSec: 0.85, midi: 69 },
      { startSec: 8.0, durSec: 1.0, midi: 67 },

      { startSec: 9.5, durSec: 0.7, midi: 64 },
      { startSec: 10.3, durSec: 0.7, midi: 67 },
      { startSec: 11.1, durSec: 0.8, midi: 71 },
      { startSec: 12.0, durSec: 1.0, midi: 69 },

      { startSec: 13.5, durSec: 0.65, midi: 67 },
      { startSec: 14.25, durSec: 0.7, midi: 66 },
      { startSec: 15.05, durSec: 1.3, midi: 62 },

      { startSec: 17.5, durSec: 0.85, midi: 71 },
      { startSec: 18.45, durSec: 0.8, midi: 72 },
      { startSec: 19.35, durSec: 1.2, midi: 74 },

      { startSec: 21.5, durSec: 0.7, midi: 71 },
      { startSec: 22.3, durSec: 0.75, midi: 69 },
      { startSec: 23.15, durSec: 1.2, midi: 67 },

      { startSec: 25.5, durSec: 0.7, midi: 69 },
      { startSec: 26.3, durSec: 0.75, midi: 71 },
      { startSec: 27.2, durSec: 1.9, midi: 74 },
    ],
    chords: [
      { startSec: 0, durSec: 4, notes: [43, 50, 55, 59] },
      { startSec: 4, durSec: 4, notes: [40, 47, 52, 55] },
      { startSec: 8, durSec: 4, notes: [48, 55, 60, 64] },
      { startSec: 12, durSec: 4, notes: [50, 57, 62, 66] },
      { startSec: 16, durSec: 4, notes: [43, 50, 55, 59] },
      { startSec: 20, durSec: 4, notes: [48, 55, 60, 64] },
      { startSec: 24, durSec: 8, notes: [43, 50, 55, 59] },
    ],
  },
];

/**
 * Sintetiza um AudioBuffer estéreo autêntico onde:
 * - Os acordes e batida ficam em estéreo aberto (opostos em L/R) para sobreviverem
 *   com clareza total à remoção vocal Mid/Side (L - R).
 * - A voz guia fica exatamente no canal central (L === R), sendo removida a 0% no
 *   alto-falante e extraída limpa como gabarito YIN!
 */
export function synthesizeDemoAudioBuffer(
  audioCtx: AudioContext,
  track: DemoSongDefinition
): AudioBuffer {
  const sr = audioCtx.sampleRate;
  const totalSamples = Math.floor(track.durationSec * sr);
  const buffer = audioCtx.createBuffer(2, totalSamples, sr);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  const beatSec = 60 / track.bpm;

  // 1. Base instrumental estéreo (panned L/R em oposição suave para sobreviver a L-R)
  for (const chord of track.chords) {
    const startIdx = Math.floor(chord.startSec * sr);
    const endIdx = Math.min(totalSamples, Math.floor((chord.startSec + chord.durSec) * sr));
    const freqs = chord.notes.map(midiToHz);

    for (let i = startIdx; i < endIdx; i++) {
      const t = i / sr;
      const localT = t - chord.startSec;
      const env =
        Math.min(1, localT / 0.08) *
        Math.min(1, (chord.durSec - localT) / 0.12);

      // Pad elétrico quente + dedilhado rítmico no tempo
      const beatPos = (t % beatSec) / beatSec;
      const pulse = 0.55 + 0.45 * Math.exp(-beatPos * 4.5);

      let pad = 0;
      for (let n = 0; n < freqs.length; n++) {
        pad += Math.sin(2 * Math.PI * freqs[n] * t) * (n === 0 ? 0.34 : 0.18);
      }

      // Graves rítmicos (bumbo suave no tempo 1 e 3)
      const kickEnv = Math.exp(-beatPos * 14);
      const kickFreq = 58 + 70 * Math.exp(-beatPos * 28);
      const kick = Math.sin(2 * Math.PI * kickFreq * beatPos * beatSec) * kickEnv * 0.22;

      const instSample = (pad * pulse * env * 0.26 + kick);
      // Stereo widen: +inst em L, -inst em R => L-R preserva 100% do instrumental, L+R zera o instrumental no gabarito!
      left[i] += instSample;
      right[i] -= instSample;
    }
  }

  // 2. Melodia vocal guia no canal central (L === R => removida em 0% no L-R e preservada 100% no L+R para YIN!)
  for (const note of track.melody) {
    const startIdx = Math.floor(note.startSec * sr);
    const endIdx = Math.min(totalSamples, Math.floor((note.startSec + note.durSec) * sr));
    const f0 = midiToHz(note.midi);

    for (let i = startIdx; i < endIdx; i++) {
      const t = i / sr;
      const localT = t - note.startSec;
      const attack = Math.min(1, localT / 0.04);
      const release = Math.min(1, (note.durSec - localT) / 0.06);
      const env = Math.max(0, attack * release);

      // Vibrato vocal sutil
      const vibrato = 1 + 0.004 * Math.sin(2 * Math.PI * 5.2 * localT);
      const f = f0 * vibrato;
      const vocal =
        (Math.sin(2 * Math.PI * f * t) * 0.72 +
          Math.sin(2 * Math.PI * f * 2 * t) * 0.22 +
          Math.sin(2 * Math.PI * f * 3 * t) * 0.08) *
        env *
        0.34;

      left[i] += vocal;
      right[i] += vocal;
    }
  }

  // Limiter suave
  for (let i = 0; i < totalSamples; i++) {
    left[i] = Math.max(-0.98, Math.min(0.98, left[i]));
    right[i] = Math.max(-0.98, Math.min(0.98, right[i]));
  }

  return buffer;
}
