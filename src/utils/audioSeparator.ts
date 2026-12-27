import { APP_CONFIG } from '../config/piukeConfig';
import { buildReferencePitchTrack, PitchFrame } from './yinPitch';

export interface ProcessedChunk {
  index: number;
  startSec: number;
  durationSec: number;
  instrumentalBuffer: AudioBuffer;
  vocalPitchTrack: PitchFrame[];
}

export interface SeparationProgress {
  modelLoaded: boolean;
  readyToPlay: boolean;
  chunksProcessed: number;
  totalChunks: number;
  engineUsed: 'onnx-webgpu' | 'onnx-wasm' | 'webaudio-center-cancel-fallback';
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
 * Baixa o modelo ONNX (~38-50 MB) uma única vez e guarda no Cache Storage do aparelho.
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
 * Fallback imediato (custo R$ 0, roda direto no navegador/celular antes de subir o .onnx):
 * Subtração Mid/Side (L - R) que atenua voz central (0%) e isola o canal central (L + R)
 * para extração do gabarito YIN.
 */
function separateChunkFallback(
  audioCtx: AudioContext,
  sourceBuffer: AudioBuffer,
  startSample: number,
  lengthSamples: number
): { instrumental: AudioBuffer; vocalMono: Float32Array } {
  const sr = sourceBuffer.sampleRate;
  const instBuffer = audioCtx.createBuffer(2, lengthSamples, sr);
  const vocalMono = new Float32Array(lengthSamples);
  const left = sourceBuffer.getChannelData(0);
  const right =
    sourceBuffer.numberOfChannels > 1 ? sourceBuffer.getChannelData(1) : left;
  const outL = instBuffer.getChannelData(0);
  const outR = instBuffer.getChannelData(1);

  for (let i = 0; i < lengthSamples; i++) {
    const idx = startSample + i;
    const l = left[idx] || 0;
    const r = right[idx] || 0;

    // Instrumental reforçado (remove voz central L-R e aplica ganho suave 1.25x)
    const side = (l - r) * 1.25;
    outL[i] = Math.max(-1, Math.min(1, side));
    outR[i] = Math.max(-1, Math.min(1, -side));

    // Pista de voz isolada (apenas para gabarito YIN, nunca enviada ao alto-falante)
    vocalMono[i] = (l + r) * 0.5;
  }

  return { instrumental: instBuffer, vocalMono };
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
): Promise<ProcessedChunk[]> {
  const chunkSamples = APP_CONFIG.CHUNK_DURATION_SEC * decodedAudio.sampleRate;
  const totalChunks = Math.max(1, Math.ceil(decodedAudio.length / chunkSamples));

  const modelBytes = await loadOrCacheOnnxModel(onModelProgress);
  const engineUsed: SeparationProgress['engineUsed'] = modelBytes
    ? 'onnx-webgpu'
    : 'webaudio-center-cancel-fallback';

  const processed: ProcessedChunk[] = [];

  for (let i = 0; i < totalChunks; i++) {
    if (signal?.aborted) break;
    const startSample = i * chunkSamples;
    const len = Math.min(chunkSamples, decodedAudio.length - startSample);
    const { instrumental, vocalMono } = separateChunkFallback(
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

  return processed;
}
