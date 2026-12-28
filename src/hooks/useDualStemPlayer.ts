import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PhaseVocalRemover } from '../audio/phaseVocalRemover';
import { fetchMultiSourceLyrics, LyricsEngineResult } from '../services/lyricsEngine';

export interface DualStemUrls {
  instrumentalUrl: string;
  vocalsUrl?: string;
}

export interface DualStemPlayerOptions {
  stems: DualStemUrls | null;
  musicVolume: number; // 0..1
  guideVocalVolume: number; // 0..1 (0% = karaokê puro, 20%-30% = voz guia suave)
  turboPhaseStrength?: number; // 0..1 (usado apenas em stream único sem vocalsUrl separado)
  onEnded?: () => void;
  onDurationResolved?: (durationSec: number) => void;
}

export interface DualStemPlayerControls {
  ready: boolean;
  isPlaying: boolean;
  error: string | null;
  play: () => Promise<void>;
  pause: () => void;
  seek: (targetSec: number) => void;
  getCurrentTimeSec: () => number;
  getDurationSec: () => number;
}

const DRIFT_CORRECTION_THRESHOLD_SEC = 0.04; // 40ms

function isSafeStreamingUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url, window.location.origin);
    return (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'blob:'
    );
  } catch {
    return false;
  }
}

/**
 * MÓDULO 4A — Reprodutor Dual-Stem em Streaming (0 MB permanentes no celular):
 * Sincroniza instrumental.mp3 + vocals.mp3 (corrigindo deriva > 40ms automaticamente),
 * aplica Slider de Voz Guia (0–100%) e suporta PhaseVocalRemover no modo stream único.
 */
export function useDualStemPlayer({
  stems,
  musicVolume,
  guideVocalVolume,
  turboPhaseStrength = 0,
  onEnded,
  onDurationResolved,
}: DualStemPlayerOptions): DualStemPlayerControls {
  const [ready, setReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const instAudioRef = useRef<HTMLAudioElement | null>(null);
  const vocAudioRef = useRef<HTMLAudioElement | null>(null);
  const phaseRemoverRef = useRef<PhaseVocalRemover | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const onEndedRef = useRef(onEnded);
  const onDurationRef = useRef(onDurationResolved);
  onEndedRef.current = onEnded;
  onDurationRef.current = onDurationResolved;

  useEffect(() => {
    if (!stems || !isSafeStreamingUrl(stems.instrumentalUrl)) {
      setReady(false);
      setIsPlaying(false);
      setError(null);
      return;
    }

    let disposed = false;
    setReady(false);
    setIsPlaying(false);
    setError(null);

    const inst = new Audio();
    inst.crossOrigin = 'anonymous';
    inst.preload = 'auto';
    inst.src = stems.instrumentalUrl;
    inst.volume = Math.max(0, Math.min(1, musicVolume));
    instAudioRef.current = inst;

    let voc: HTMLAudioElement | null = null;
    if (stems.vocalsUrl && isSafeStreamingUrl(stems.vocalsUrl)) {
      voc = new Audio();
      voc.crossOrigin = 'anonymous';
      voc.preload = 'auto';
      voc.src = stems.vocalsUrl;
      voc.volume = Math.max(0, Math.min(1, guideVocalVolume));
      vocAudioRef.current = voc;
    } else {
      vocAudioRef.current = null;
    }

    // Se vier stream único sem vocalsUrl, acopla PhaseVocalRemover sob demanda para Modo Turbo
    if (!voc) {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const remover = new PhaseVocalRemover(inst, ctx);
        remover.setStrength(turboPhaseStrength);
        phaseRemoverRef.current = remover;
      } catch {
        // Fallback gracioso se CORS do stream bloquear MediaElementSource
        phaseRemoverRef.current = null;
      }
    }

    const handleLoadedMetadata = () => {
      if (disposed) return;
      if (Number.isFinite(inst.duration) && inst.duration > 0) {
        onDurationRef.current?.(inst.duration);
      }
      setReady(true);
    };

    const handleEnded = () => {
      if (disposed) return;
      setIsPlaying(false);
      voc?.pause();
      onEndedRef.current?.();
    };

    const handleError = () => {
      if (disposed) return;
      setError('Não foi possível reproduzir o streaming de áudio em nuvem.');
      setIsPlaying(false);
    };

    inst.addEventListener('loadedmetadata', handleLoadedMetadata);
    inst.addEventListener('canplay', handleLoadedMetadata);
    inst.addEventListener('ended', handleEnded);
    inst.addEventListener('error', handleError);

    // Loop leve de correção de deriva > 40ms entre instrumental e voz guia
    const driftTimer = window.setInterval(() => {
      if (!voc || inst.paused) return;
      const drift = Math.abs(voc.currentTime - inst.currentTime);
      if (drift > DRIFT_CORRECTION_THRESHOLD_SEC) {
        try {
          voc.currentTime = inst.currentTime;
        } catch {
          // ignora se o buffer ainda estiver carregando
        }
      }
    }, 250);

    return () => {
      disposed = true;
      window.clearInterval(driftTimer);
      inst.removeEventListener('loadedmetadata', handleLoadedMetadata);
      inst.removeEventListener('canplay', handleLoadedMetadata);
      inst.removeEventListener('ended', handleEnded);
      inst.removeEventListener('error', handleError);
      inst.pause();
      inst.src = '';
      if (voc) {
        voc.pause();
        voc.src = '';
      }
      phaseRemoverRef.current?.destroy();
      phaseRemoverRef.current = null;
      audioCtxRef.current?.close().catch(() => {});
      audioCtxRef.current = null;
      instAudioRef.current = null;
      vocAudioRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stems?.instrumentalUrl, stems?.vocalsUrl]);

  // Atualiza volume da música em tempo real
  useEffect(() => {
    if (instAudioRef.current) {
      instAudioRef.current.volume = Math.max(0, Math.min(1, musicVolume));
    }
  }, [musicVolume]);

  // Atualiza volume da Voz Guia (0–100%) em tempo real
  useEffect(() => {
    if (vocAudioRef.current) {
      vocAudioRef.current.volume = Math.max(0, Math.min(1, guideVocalVolume));
    }
  }, [guideVocalVolume]);

  // Atualiza força do cancelamento de fase (Modo Turbo) em tempo real
  useEffect(() => {
    phaseRemoverRef.current?.setStrength(turboPhaseStrength);
  }, [turboPhaseStrength]);

  const play = useCallback(async () => {
    const inst = instAudioRef.current;
    const voc = vocAudioRef.current;
    if (!inst) return;
    await phaseRemoverRef.current?.resume();
    if (voc) {
      try {
        voc.currentTime = inst.currentTime;
      } catch {
        // ignora
      }
    }
    await Promise.all([
      inst.play(),
      voc ? voc.play().catch(() => {}) : Promise.resolve(),
    ]);
    setIsPlaying(true);
  }, []);

  const pause = useCallback(() => {
    instAudioRef.current?.pause();
    vocAudioRef.current?.pause();
    setIsPlaying(false);
  }, []);

  const seek = useCallback((targetSec: number) => {
    const inst = instAudioRef.current;
    const voc = vocAudioRef.current;
    if (!inst) return;
    const clamped = Math.max(0, targetSec);
    inst.currentTime = clamped;
    if (voc) {
      try {
        voc.currentTime = clamped;
      } catch {
        // ignora
      }
    }
  }, []);

  const getCurrentTimeSec = useCallback(() => {
    return instAudioRef.current?.currentTime ?? 0;
  }, []);

  const getDurationSec = useCallback(() => {
    const d = instAudioRef.current?.duration;
    return d && Number.isFinite(d) ? d : 0;
  }, []);

  return useMemo(
    () => ({
      ready,
      isPlaying,
      error,
      play,
      pause,
      seek,
      getCurrentTimeSec,
      getDurationSec,
    }),
    [ready, isPlaying, error, play, pause, seek, getCurrentTimeSec, getDurationSec]
  );
}

// =========================================================================
// MÓDULO 4B — Pré-carregamento Silencioso da Fila (iTunes Cover + Letras)
// Apenas em memória (JSON), nunca salva músicas no armazenamento do aparelho
// =========================================================================

export interface PreloadedTrackMeta {
  key: string;
  artworkUrl?: string;
  lyricsResult?: LyricsEngineResult;
  preloadedAt: number;
}

const inMemoryPreloadCache = new Map<string, PreloadedTrackMeta>();

export function getPreloadedTrackMeta(key: string): PreloadedTrackMeta | undefined {
  return inMemoryPreloadCache.get(key);
}

/**
 * Busca capa e metadados limpos na API pública gratuita do iTunes Search.
 */
export async function fetchItunesTrackArtwork(
  artist: string,
  title: string
): Promise<string | undefined> {
  const term = `${artist} ${title}`.trim();
  if (!term) return undefined;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 4500);
  try {
    const params = new URLSearchParams({
      term,
      entity: 'song',
      limit: '1',
    });
    const res = await fetch(`https://itunes.apple.com/search?${params.toString()}`, {
      signal: controller.signal,
    });
    if (!res.ok) return undefined;
    const data = (await res.json()) as {
      results?: Array<{ artworkUrl100?: string; artworkUrl60?: string }>;
    };
    const hit = data.results?.[0];
    const rawUrl = hit?.artworkUrl100 || hit?.artworkUrl60;
    if (!rawUrl || !rawUrl.startsWith('https://')) return undefined;
    return rawUrl.replace(/100x100bb\.jpg$/i, '300x300bb.jpg');
  } catch {
    return undefined;
  } finally {
    window.clearTimeout(timeout);
  }
}

export interface QueuePreloadCandidate {
  key: string;
  title: string;
  artist: string;
  durationSec?: number;
  hasLyrics: boolean;
}

/**
 * Hook de pré-carregamento silencioso: ao atingir 50% da música atual (ou logo após dar play),
 * pré-busca a letra multi-fonte e a capa (iTunes Search) da próxima faixa da fila em memória.
 */
export function useQueuePreloader(options: {
  nextSong: QueuePreloadCandidate | null;
  progressRatio01: number;
  isPlaying: boolean;
  onPreloaded?: (key: string, meta: PreloadedTrackMeta) => void;
}): void {
  const { nextSong, progressRatio01, isPlaying, onPreloaded } = options;
  const triggeredKeyRef = useRef<string | null>(null);
  const onPreloadedRef = useRef(onPreloaded);
  onPreloadedRef.current = onPreloaded;

  useEffect(() => {
    if (!nextSong || !isPlaying) return;
    // Dispara logo após estabilizar o play (>= 5%) ou ao atingir 50% da faixa
    if (progressRatio01 < 0.05) return;
    if (triggeredKeyRef.current === nextSong.key || inMemoryPreloadCache.has(nextSong.key)) {
      return;
    }

    triggeredKeyRef.current = nextSong.key;
    let cancelled = false;

    const run = async () => {
      const [artworkUrl, lyricsResult] = await Promise.all([
        fetchItunesTrackArtwork(nextSong.artist, nextSong.title),
        nextSong.hasLyrics
          ? Promise.resolve(undefined)
          : fetchMultiSourceLyrics({
              artist: nextSong.artist,
              title: nextSong.title,
              videoDurationSec: nextSong.durationSec,
            }),
      ]);

      if (cancelled) return;
      const meta: PreloadedTrackMeta = {
        key: nextSong.key,
        artworkUrl,
        lyricsResult,
        preloadedAt: Date.now(),
      };
      // Mantém no máximo 20 itens em memória
      if (inMemoryPreloadCache.size > 20) {
        const oldestKey = inMemoryPreloadCache.keys().next().value;
        if (oldestKey) inMemoryPreloadCache.delete(oldestKey);
      }
      inMemoryPreloadCache.set(nextSong.key, meta);
      onPreloadedRef.current?.(nextSong.key, meta);
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [isPlaying, nextSong, progressRatio01]);
}
