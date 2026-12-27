import { APP_CONFIG } from '../config/piukeConfig';
import { LyricLine } from '../utils/lrclib';

export type SyncSource =
  | 'local-onnx-exact'
  | 'server-median'
  | 'local-storage'
  | 'duration-heuristic'
  | 'needs-one-tap';

export interface AutoSyncState {
  videoId: string | null;
  offsetSec: number;
  source: SyncSource;
  confidenceSamples: number;
  preferVideoNativeLyrics: boolean;
  needsOneTapPrompt: boolean;
}

export interface KaraokeVisualCue {
  activeIndex: number;
  currentText: string;
  nextText: string;
  fillProgress01: number; // 0.0 a 1.0 para preencher a linha em amarelo ouro
  countdownDots: number; // 0, 1, 2 ou 3 pontinhos antes do próximo verso entrar
}

const LOCAL_OFFSET_STORAGE_KEY = 'piuke_yt_offsets_v1';

function readLocalOffsets(): Record<
  string,
  { offsetSec: number; preferVideoNativeLyrics: boolean }
> {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_OFFSET_STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

function writeLocalOffset(
  videoId: string,
  offsetSec: number,
  preferVideoNativeLyrics: boolean
) {
  try {
    const map = readLocalOffsets();
    map[videoId] = { offsetSec, preferVideoNativeLyrics };
    localStorage.setItem(LOCAL_OFFSET_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignora quota
  }
}

export async function resolveAutomaticSync(params: {
  mode: 'local' | 'youtube';
  videoId?: string | null;
  youtubeDurationSec?: number | null;
  lrclibDurationSec?: number | null;
}): Promise<AutoSyncState> {
  if (params.mode === 'local' || !params.videoId) {
    return {
      videoId: null,
      offsetSec: 0,
      source: 'local-onnx-exact',
      confidenceSamples: 999,
      preferVideoNativeLyrics: false,
      needsOneTapPrompt: false,
    };
  }

  const videoId = params.videoId;

  // 1) Memória coletiva no backend (mediana de calibrações reais)
  try {
    const res = await fetch(
      `${APP_CONFIG.API_BASE_URL}/api/sync/offset/${encodeURIComponent(videoId)}`
    );
    if (res.ok) {
      const data = await res.json();
      if (data.found) {
        writeLocalOffset(videoId, data.offsetSec, Boolean(data.preferVideoNativeLyrics));
        return {
          videoId,
          offsetSec: Number(data.offsetSec) || 0,
          source: 'server-median',
          confidenceSamples: Number(data.confidenceSamples) || 1,
          preferVideoNativeLyrics: Boolean(data.preferVideoNativeLyrics),
          needsOneTapPrompt: false,
        };
      }
    }
  } catch {
    // fallback para cache local
  }

  // 2) Cache local no aparelho
  const localMap = readLocalOffsets();
  if (localMap[videoId]) {
    return {
      videoId,
      offsetSec: localMap[videoId].offsetSec,
      source: 'local-storage',
      confidenceSamples: 1,
      preferVideoNativeLyrics: localMap[videoId].preferVideoNativeLyrics,
      needsOneTapPrompt: false,
    };
  }

  // 3) Heurística determinística de duração (sem IA chutando tempo)
  if (
    params.youtubeDurationSec &&
    params.lrclibDurationSec &&
    Math.abs(params.youtubeDurationSec - params.lrclibDurationSec) < 1.5
  ) {
    return {
      videoId,
      offsetSec: 0,
      source: 'duration-heuristic',
      confidenceSamples: 0,
      preferVideoNativeLyrics: false,
      needsOneTapPrompt: false,
    };
  }

  // 4) Vídeo inédito com vinheta/intro: pede 1 único toque só na 1ª vez
  return {
    videoId,
    offsetSec: 0,
    source: 'needs-one-tap',
    confidenceSamples: 0,
    preferVideoNativeLyrics: false,
    needsOneTapPrompt: true,
  };
}

export async function calibrateWithOneTap(params: {
  videoId: string;
  trackSignature: string;
  currentVideoTimeSec: number;
  lyrics: LyricLine[];
  hasBurnedLyrics?: boolean;
  token?: string;
}): Promise<AutoSyncState> {
  const firstLyricTime = params.lyrics[0]?.timeSec ?? 0;
  const computedOffset = Number(
    (params.currentVideoTimeSec - firstLyricTime).toFixed(3)
  );
  const preferNative = Boolean(params.hasBurnedLyrics);

  writeLocalOffset(params.videoId, computedOffset, preferNative);

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (params.token) {
      headers.Authorization = `Bearer ${params.token}`;
    }
    const res = await fetch(`${APP_CONFIG.API_BASE_URL}/api/sync/offset`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        videoId: params.videoId,
        trackSignature: params.trackSignature,
        offsetSec: computedOffset,
        hasBurnedLyrics: preferNative,
      }),
    });
    if (res.ok) {
      const updated = await res.json();
      return {
        videoId: params.videoId,
        offsetSec: Number(updated.offsetSec) || computedOffset,
        source: 'server-median',
        confidenceSamples: Number(updated.confidenceSamples) || 1,
        preferVideoNativeLyrics: Boolean(updated.preferVideoNativeLyrics),
        needsOneTapPrompt: false,
      };
    }
  } catch {
    // offline
  }

  return {
    videoId: params.videoId,
    offsetSec: computedOffset,
    source: 'local-storage',
    confidenceSamples: 1,
    preferVideoNativeLyrics: preferNative,
    needsOneTapPrompt: false,
  };
}

/**
 * Relógio interpolado a 60fps para evitar saltos de ~250ms do player do YouTube.
 */
export class SmoothMediaClock {
  private anchorMediaSec = 0;
  private anchorPerfMs = 0;
  private running = false;

  sync(reportedMediaSec: number, isPlaying: boolean) {
    const now = performance.now();
    if (!this.running || !isPlaying) {
      this.anchorMediaSec = reportedMediaSec;
      this.anchorPerfMs = now;
      this.running = isPlaying;
      return;
    }
    const predicted = this.anchorMediaSec + (now - this.anchorPerfMs) / 1000;
    if (Math.abs(predicted - reportedMediaSec) > 0.15) {
      this.anchorMediaSec = reportedMediaSec;
      this.anchorPerfMs = now;
    }
  }

  reset(mediaSec = 0) {
    this.anchorMediaSec = mediaSec;
    this.anchorPerfMs = performance.now();
  }

  getTimeSec(): number {
    if (!this.running) return this.anchorMediaSec;
    return this.anchorMediaSec + (performance.now() - this.anchorPerfMs) / 1000;
  }
}

/**
 * Mantém o efeito visual de preenchimento dourado da esquerda para a direita
 * e a contagem de 3 pontinhos usando matemática determinística sobre o LRC real.
 */
export function computeKaraokeVisualCue(
  lyrics: LyricLine[],
  lyricClockSec: number
): KaraokeVisualCue {
  if (lyrics.length === 0) {
    return {
      activeIndex: -1,
      currentText: '',
      nextText: '',
      fillProgress01: 0,
      countdownDots: 0,
    };
  }

  // Antes da primeira frase: mostra contagem regressiva de 3 pontinhos nos 3s finais
  if (lyricClockSec < lyrics[0].timeSec) {
    const remaining = lyrics[0].timeSec - lyricClockSec;
    const dots = remaining <= 3 ? Math.ceil(remaining) : 0;
    return {
      activeIndex: -1,
      currentText: lyrics[0].text,
      nextText: lyrics[1]?.text || '',
      fillProgress01: 0,
      countdownDots: Math.max(0, Math.min(3, dots)),
    };
  }

  let idx = 0;
  for (let i = 0; i < lyrics.length; i++) {
    if (lyrics[i].timeSec <= lyricClockSec) idx = i;
    else break;
  }

  const start = lyrics[idx].timeSec;
  const nextStart = lyrics[idx + 1]?.timeSec ?? start + 4.0;
  const lineDuration = Math.max(0.8, Math.min(8.0, nextStart - start));
  const fillProgress01 = Math.max(0, Math.min(1, (lyricClockSec - start) / lineDuration));

  // Se houver pausa instrumental longa antes do próximo verso, mostra 3 pontinhos
  const gapToNext = nextStart - lyricClockSec;
  const isLongPause = nextStart - start > 7.5 && fillProgress01 >= 0.99;
  const countdownDots =
    isLongPause && gapToNext > 0 && gapToNext <= 3 ? Math.ceil(gapToNext) : 0;

  return {
    activeIndex: idx,
    currentText: lyrics[idx].text,
    nextText: lyrics[idx + 1]?.text || '',
    fillProgress01,
    countdownDots: Math.max(0, Math.min(3, countdownDots)),
  };
}
