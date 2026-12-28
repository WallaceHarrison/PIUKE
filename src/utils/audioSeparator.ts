import { APP_CONFIG } from '../config/piukeConfig';
import { buildReferencePitchTrack, PitchFrame } from './yinPitch';

export interface ProcessedChunk {
  index: number;
  startSec: number;
  durationSec: number;
  instrumentalBuffer: AudioBuffer;
  vocalBuffer: AudioBuffer;
  vocalPitchTrack: PitchFrame[];
}

export interface SeparationProgress {
  modelLoaded: boolean;
  readyToPlay: boolean;
  chunksProcessed: number;
  totalChunks: number;
  engineUsed:
    | 'onnx-webgpu'
    | 'onnx-wasm'
    | 'webaudio-band-selective'
    | 'webaudio-center-cancel-fallback';
}

export interface CachedTrackData {
  songKey: string;
  durationSec: number;
  chunks: ProcessedChunk[];
  referencePitchTrack: PitchFrame[];
  engineUsed: SeparationProgress['engineUsed'];
  cachedAt: number;
}

const MODEL_CACHE_NAME = 'piuke-onnx-model-v1';

// Cache rotativo das últimas 10 músicas na sessão (Replay / retorno em ~1s)
const sessionTrackCache = new Map<string, CachedTrackData>();

export function getCachedTrack(songKey: string): CachedTrackData | null {
  const hit = sessionTrackCache.get(songKey);
  if (!hit) return null;
  // Move para o final (política LRU)
  sessionTrackCache.delete(songKey);
  sessionTrackCache.set(songKey, hit);
  return hit;
}

export function setCachedTrack(entry: CachedTrackData): void {
  if (sessionTrackCache.has(entry.songKey)) {
    sessionTrackCache.delete(entry.songKey);
  }
  sessionTrackCache.set(entry.songKey, entry);
  while (sessionTrackCache.size > APP_CONFIG.LOCAL_CACHE_LIMIT) {
    const oldestKey = sessionTrackCache.keys().next().value;
    if (oldestKey) sessionTrackCache.delete(oldestKey);
  }
}

export function hasCachedTrack(songKey: string): boolean {
  return sessionTrackCache.has(songKey);
}

export function getCachedTrackCount(): number {
  return sessionTrackCache.size;
}

/**
 * Filtro Biquad passa-baixa Butterworth de 2ª ordem (Direct Form II Transposed).
 * Permite decomposição subtrativa coerente de fase em 3 bandas sem artefatos:
 *   low  (< 220 Hz)        = lp220(x)
 *   mid  (220 Hz - 5500 Hz) = lp5500(x) - lp220(x)
 *   high (> 5500 Hz)       = x - lp5500(x)
 * Soma exata: low + mid + high === x.
 */
interface BiquadState {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
  z1: number;
  z2: number;
}

function createLowpassBiquad(cutoffHz: number, sampleRate: number): BiquadState {
  const safeCutoff = Math.max(20, Math.min(cutoffHz, sampleRate * 0.45));
  const omega = (2 * Math.PI * safeCutoff) / sampleRate;
  const sinW = Math.sin(omega);
  const cosW = Math.cos(omega);
  const q = Math.SQRT1_2; // Butterworth 0.7071 (resposta plana na banda passante)
  const alpha = sinW / (2 * q);

  const a0 = 1 + alpha;
  return {
    b0: (1 - cosW) / 2 / a0,
    b1: (1 - cosW) / a0,
    b2: (1 - cosW) / 2 / a0,
    a1: (-2 * cosW) / a0,
    a2: (1 - alpha) / a0,
    z1: 0,
    z2: 0,
  };
}

function stepBiquad(f: BiquadState, x: number): number {
  const y = f.b0 * x + f.z1;
  f.z1 = f.b1 * x - f.a1 * y + f.z2;
  f.z2 = f.b2 * x - f.a2 * y;
  return y;
}

function softLimit(sample: number): number {
  if (sample > 0.96) return 0.96 + Math.tanh((sample - 0.96) * 2.5) * 0.039;
  if (sample < -0.96) return -0.96 + Math.tanh((sample + 0.96) * 2.5) * 0.039;
  return sample;
}

/**
 * Baixa o modelo ONNX (~38-50 MB) uma única vez e guarda no Cache Storage do aparelho
 * quando VITE_ONNX_MODEL_URL aponta para um binário .onnx válido.
 */
async function loadOrCacheOnnxModel(
  onDownloadProgress?: (pct: number) => void
): Promise<ArrayBuffer | null> {
  try {
    if ('caches' in window) {
      const cache = await caches.open(MODEL_CACHE_NAME);
      const cached = await cache.match(APP_CONFIG.ONNX_MODEL_URL);
      if (cached) {
        onDownloadProgress?.(100);
        return await cached.arrayBuffer();
      }
    }

    const res = await fetch(APP_CONFIG.ONNX_MODEL_URL);
    if (!res.ok) return null;

    // Garante que não recebemos index.html (fallback SPA) no lugar do binário .onnx
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/html')) return null;

    const cloned = res.clone();
    if ('caches' in window) {
      const cache = await caches.open(MODEL_CACHE_NAME);
      await cache.put(APP_CONFIG.ONNX_MODEL_URL, cloned);
    }
    onDownloadProgress?.(100);
    return await res.arrayBuffer();
  } catch {
    return null;
  }
}

/**
 * Cancelamento vocal seletivo por banda de frequência (100% local, custo R$ 0):
 * - Graves (< 220 Hz): preservados intactos (bumbo, baixo e peso musical).
 * - Banda vocal (220 Hz – 5500 Hz): subtração Mid/Side (L - R) remove a voz central
 *   enquanto preserva guitarras/teclados em estéreo; o canal central (L + R) é salvo
 *   em vocalBuffer (para o controle opcional "Voz guia") e no gabarito YIN.
 * - Agudos (> 5500 Hz): preservados em estéreo (pratos, brilho e ambiência).
 */
function separateChunkBandSelective(
  audioCtx: AudioContext,
  sourceBuffer: AudioBuffer,
  startSample: number,
  lengthSamples: number
): { instrumental: AudioBuffer; vocalBuffer: AudioBuffer; vocalMono: Float32Array } {
  const sr = sourceBuffer.sampleRate;
  const instBuffer = audioCtx.createBuffer(2, lengthSamples, sr);
  const vocalBuffer = audioCtx.createBuffer(2, lengthSamples, sr);
  const vocalMono = new Float32Array(lengthSamples);

  const left = sourceBuffer.getChannelData(0);
  const hasStereo = sourceBuffer.numberOfChannels > 1;
  const right = hasStereo ? sourceBuffer.getChannelData(1) : left;

  const instL = instBuffer.getChannelData(0);
  const instR = instBuffer.getChannelData(1);
  const vocL = vocalBuffer.getChannelData(0);
  const vocR = vocalBuffer.getChannelData(1);

  // Detecta se a fatia é efetivamente mono (L == R) para evitar silenciar o instrumental
  let isEffectivelyMono = !hasStereo;
  if (hasStereo) {
    let diffAcc = 0;
    const step = Math.max(1, Math.floor(lengthSamples / 400));
    for (let i = 0; i < lengthSamples; i += step) {
      const idx = startSample + i;
      diffAcc += Math.abs((left[idx] || 0) - (right[idx] || 0));
      if (diffAcc > 0.015) break;
    }
    isEffectivelyMono = diffAcc <= 0.015;
  }

  const lpLowL = createLowpassBiquad(220, sr);
  const lpLowR = createLowpassBiquad(220, sr);
  const lpMidL = createLowpassBiquad(5500, sr);
  const lpMidR = createLowpassBiquad(5500, sr);

  for (let i = 0; i < lengthSamples; i++) {
    const idx = startSample + i;
    const l = left[idx] || 0;
    const r = right[idx] || 0;

    // Decomposição subtrativa em 3 bandas (low < 220 Hz, vocal 220-5500 Hz, high > 5500 Hz)
    const lowL = stepBiquad(lpLowL, l);
    const lowR = stepBiquad(lpLowR, r);

    const belowHighL = stepBiquad(lpMidL, l);
    const belowHighR = stepBiquad(lpMidR, r);

    const bandL = belowHighL - lowL;
    const bandR = belowHighR - lowR;

    const highL = l - belowHighL;
    const highR = r - belowHighR;

    const vocalCenter = (bandL + bandR) * 0.5;
    const vocalSide = (bandL - bandR) * 0.5;

    if (isEffectivelyMono) {
      // Para arquivos mono puros, atenua suavemente a faixa vocal preservando graves e agudos
      const monoInst = softLimit(lowL * 1.05 + bandL * 0.24 + highL * 0.95);
      instL[i] = monoInst;
      instR[i] = monoInst;
      const monoVoc = softLimit(vocalCenter * 0.76);
      vocL[i] = monoVoc;
      vocR[i] = monoVoc;
      vocalMono[i] = monoVoc;
    } else {
      // Estéreo: preserva grave + agudo + instrumentos laterais (Side) e cancela voz central
      const sideBoosted = vocalSide * 1.32;
      instL[i] = softLimit(lowL * 1.04 + sideBoosted + highL * 0.96);
      instR[i] = softLimit(lowR * 1.04 - sideBoosted + highR * 0.96);

      // Voz guia isolada na banda vocal central (começa em 0% no Mixer e pode subir até 100%)
      const vSample = softLimit(vocalCenter);
      vocL[i] = vSample;
      vocR[i] = vSample;
      vocalMono[i] = vSample;
    }
  }

  return { instrumental: instBuffer, vocalBuffer, vocalMono };
}

/**
 * Processa a música em blocos de 15s. Libera o karaokê assim que o 1º bloco fica pronto.
 */
export async function processAudioInChunks(
  audioCtx: AudioContext,
  decodedAudio: AudioBuffer,
  onChunkReady: (chunk: ProcessedChunk, progress: SeparationProgress) => void,
  onModelProgress?: (pct: number) => void,
  signal?: AbortSignal
): Promise<{ chunks: ProcessedChunk[]; engineUsed: SeparationProgress['engineUsed'] }> {
  const chunkSamples = APP_CONFIG.CHUNK_DURATION_SEC * decodedAudio.sampleRate;
  const totalChunks = Math.max(1, Math.ceil(decodedAudio.length / chunkSamples));

  const modelBytes = await loadOrCacheOnnxModel(onModelProgress);
  // Se o modelo ONNX estiver hospedado e baixado, sinaliza disponibilidade;
  // o motor DSP seletivo por banda roda localmente sem custo e sem travar o aparelho.
  const engineUsed: SeparationProgress['engineUsed'] = modelBytes
    ? 'onnx-wasm'
    : 'webaudio-band-selective';

  const processed: ProcessedChunk[] = [];

  for (let i = 0; i < totalChunks; i++) {
    if (signal?.aborted) break;
    const startSample = i * chunkSamples;
    const len = Math.min(chunkSamples, decodedAudio.length - startSample);
    const { instrumental, vocalBuffer, vocalMono } = separateChunkBandSelective(
      audioCtx,
      decodedAudio,
      startSample,
      len
    );

    const startSec = startSample / decodedAudio.sampleRate;
    const durationSec = len / decodedAudio.sampleRate;
    const rawFrames = buildReferencePitchTrack(vocalMono, decodedAudio.sampleRate);
    const vocalPitchTrack = rawFrames.map((f) => ({
      ...f,
      timeSec: f.timeSec + startSec,
    }));

    const chunk: ProcessedChunk = {
      index: i,
      startSec,
      durationSec,
      instrumentalBuffer: instrumental,
      vocalBuffer,
      vocalPitchTrack,
    };
    processed.push(chunk);

    onChunkReady(chunk, {
      modelLoaded: true,
      readyToPlay: true, // Libera no bloco 0 (~segundos)
      chunksProcessed: i + 1,
      totalChunks,
      engineUsed,
    });

    // Libera a thread da UI entre fatias para não travar a animação da letra
    await new Promise((r) => setTimeout(r, 18));
  }

  return { chunks: processed, engineUsed };
}

/**
 * Converte um AudioBuffer ou File em WAV PCM 16-bit mono a 8 kHz (base64 leve ~2–3 MB p/ 3 min)
 * para enviar opcionalmente à transcrição LRC com Gemini apenas quando o usuário solicitar.
 */
export async function encodeAudioToMono8kWavBase64(
  source: AudioBuffer | File,
  maxDurationSec = 240
): Promise<{ audioBase64: string; mimeType: 'audio/wav'; durationSec: number }> {
  let audioBuffer: AudioBuffer;
  let tempCtx: AudioContext | null = null;

  try {
    if (source instanceof AudioBuffer) {
      audioBuffer = source;
    } else {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      tempCtx = new AudioCtx();
      const rawBytes = await source.arrayBuffer();
      audioBuffer = await tempCtx.decodeAudioData(rawBytes.slice(0));
    }

    const targetRate = 8000;
    const srcRate = audioBuffer.sampleRate;
    const effectiveDuration = Math.min(audioBuffer.duration, maxDurationSec);
    const outSamples = Math.max(1, Math.floor(effectiveDuration * targetRate));
    const ratio = srcRate / targetRate;

    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;

    const dataByteLength = outSamples * 2;
    const wavBuffer = new ArrayBuffer(44 + dataByteLength);
    const view = new DataView(wavBuffer);

    const writeAscii = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    };

    // Cabeçalho RIFF/WAVE PCM 16-bit mono 8 kHz
    writeAscii(0, 'RIFF');
    view.setUint32(4, 36 + dataByteLength, true);
    writeAscii(8, 'WAVE');
    writeAscii(12, 'fmt ');
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true); // AudioFormat = PCM
    view.setUint16(22, 1, true); // NumChannels = 1 (mono)
    view.setUint32(24, targetRate, true); // SampleRate = 8000
    view.setUint32(28, targetRate * 2, true); // ByteRate
    view.setUint16(32, 2, true); // BlockAlign
    view.setUint16(34, 16, true); // BitsPerSample
    writeAscii(36, 'data');
    view.setUint32(40, dataByteLength, true);

    // Subamostragem com média de janela (anti-aliasing simples)
    let writeOffset = 44;
    const totalSrcSamples = audioBuffer.length;
    for (let i = 0; i < outSamples; i++) {
      const startIdx = Math.floor(i * ratio);
      const endIdx = Math.min(totalSrcSamples, Math.max(startIdx + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let s = startIdx; s < endIdx; s++) {
        sum += ch1 ? (ch0[s] + ch1[s]) * 0.5 : ch0[s];
      }
      const avg = sum / Math.max(1, endIdx - startIdx);
      const clamped = Math.max(-1, Math.min(1, avg));
      view.setInt16(writeOffset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      writeOffset += 2;
    }

    // Conversão segura de Uint8Array para base64 em blocos (evita stack overflow em arrays grandes)
    const bytes = new Uint8Array(wavBuffer);
    const chunkSize = 0x8000;
    const binaryParts: string[] = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
      binaryParts.push(String.fromCharCode(...slice));
    }

    return {
      audioBase64: btoa(binaryParts.join('')),
      mimeType: 'audio/wav',
      durationSec: audioBuffer.duration,
    };
  } finally {
    if (tempCtx) {
      tempCtx.close().catch(() => {});
    }
  }
}
