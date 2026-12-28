import { APP_CONFIG } from '../config/piukeConfig';
import {
  enrichLyricsWithWordTimings,
  LyricLine,
  LyricWord,
  parseLRC,
} from '../utils/lrclib';

export const MAX_DURATION_SECONDS = 420; // Limite rígido de 7 minutos para processamento de IA

export type LyricsSource =
  | 'lyrica'
  | 'lrclib'
  | 'groq-whisper'
  | 'gemini'
  | 'manual'
  | 'none';

export interface LyricsEngineResult {
  lines: LyricLine[];
  plainText: string;
  source: LyricsSource;
  lyricsDurationSec?: number;
  syncWarning: boolean;
  syncDiffSec: number;
  hasWordTimings: boolean;
}

export interface FetchMultiSourceLyricsOptions {
  artist: string;
  title: string;
  videoDurationSec?: number;
  /** Opcional: URL de streaming ou base64 do áudio separado (<= 420s) para fallback Groq Whisper */
  audioUrl?: string;
  audioBase64?: string;
  audioMimeType?: string;
  authToken?: string;
  enableGroqFallback?: boolean;
}

const LYRIC_OFFSET_STORAGE_PREFIX = 'piuke_lyric_offset_v2:';

export function loadTrackLyricOffset(trackId: string | null | undefined): number {
  if (!trackId) return 0;
  try {
    const raw = localStorage.getItem(`${LYRIC_OFFSET_STORAGE_PREFIX}${trackId}`);
    if (raw === null) return 0;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return 0;
    return Math.max(-60, Math.min(120, Number(parsed.toFixed(2))));
  } catch {
    return 0;
  }
}

export function saveTrackLyricOffset(
  trackId: string | null | undefined,
  offsetSec: number
): void {
  if (!trackId || !Number.isFinite(offsetSec)) return;
  try {
    const clamped = Math.max(-60, Math.min(120, Number(offsetSec.toFixed(2))));
    localStorage.setItem(`${LYRIC_OFFSET_STORAGE_PREFIX}${trackId}`, String(clamped));
  } catch {
    // ignora quota de localStorage
  }
}

export function clearTrackLyricOffset(trackId: string | null | undefined): void {
  if (!trackId) return;
  try {
    localStorage.removeItem(`${LYRIC_OFFSET_STORAGE_PREFIX}${trackId}`);
  } catch {
    // ignora erro de storage
  }
}

function getLyricaBaseUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const raw = env?.VITE_LYRICA_API_URL?.trim() || '';
  return raw.replace(/\/+$/, '');
}

/**
 * Avalia se a duração do vídeo difere mais de 4 segundos da duração da letra,
 * sinalizando introdução/vinheta diferente para o cantor.
 */
export function evaluateSyncDurationWarning(
  videoDurationSec?: number,
  lyricsDurationSec?: number
): { syncWarning: boolean; syncDiffSec: number } {
  if (
    typeof videoDurationSec === 'number' &&
    Number.isFinite(videoDurationSec) &&
    videoDurationSec > 10 &&
    typeof lyricsDurationSec === 'number' &&
    Number.isFinite(lyricsDurationSec) &&
    lyricsDurationSec > 10
  ) {
    const diff = Number(Math.abs(videoDurationSec - lyricsDurationSec).toFixed(1));
    return {
      syncWarning: diff > 4,
      syncDiffSec: diff,
    };
  }
  return { syncWarning: false, syncDiffSec: 0 };
}

/**
 * Faz parse tanto de LRC padrão ([mm:ss.xx] verso) quanto de LRC estendido com
 * timestamps palavra por palavra (<mm:ss.xx>palavra).
 */
export function parseEnhancedLRC(
  lrcText: string,
  totalDurationSec?: number
): { lines: LyricLine[]; hasWordTimings: boolean } {
  if (!lrcText || !lrcText.trim()) {
    return { lines: [], hasWordTimings: false };
  }

  const hasWordTags = /<\d{1,2}:\d{2}(?:\.\d{1,3})?>/.test(lrcText);
  if (!hasWordTags) {
    return {
      lines: parseLRC(lrcText, totalDurationSec),
      hasWordTimings: false,
    };
  }

  const lineRegex = /^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\](.*)$/;
  const wordRegex = /<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>([^<]+)/g;
  const parsedLines: LyricLine[] = [];

  for (const rawLine of lrcText.split(/\r?\n/)) {
    const match = rawLine.trim().match(lineRegex);
    if (!match) continue;
    const min = parseInt(match[1], 10);
    const sec = parseInt(match[2], 10);
    const ms = match[3] ? parseInt(match[3].padEnd(3, '0'), 10) : 0;
    const lineStart = min * 60 + sec + ms / 1000;
    const body = match[4].trim();
    if (!body) continue;

    const rawWords: Array<{ text: string; startSec: number }> = [];
    let wMatch: RegExpExecArray | null;
    wordRegex.lastIndex = 0;
    while ((wMatch = wordRegex.exec(body)) !== null) {
      const wMin = parseInt(wMatch[1], 10);
      const wSec = parseInt(wMatch[2], 10);
      const wMs = wMatch[3] ? parseInt(wMatch[3].padEnd(3, '0'), 10) : 0;
      const wText = wMatch[4].trim();
      if (wText) {
        rawWords.push({ text: wText, startSec: wMin * 60 + wSec + wMs / 1000 });
      }
    }

    if (rawWords.length > 0) {
      const words: LyricWord[] = rawWords.map((w, idx) => {
        const nextStart = rawWords[idx + 1]?.startSec;
        const endSec =
          typeof nextStart === 'number' && nextStart > w.startSec
            ? nextStart
            : w.startSec + 0.45;
        return {
          text: w.text,
          startSec: Number(w.startSec.toFixed(3)),
          endSec: Number(endSec.toFixed(3)),
        };
      });
      const text = words.map((w) => w.text).join(' ');
      parsedLines.push({
        timeSec: Number(lineStart.toFixed(3)),
        endTimeSec: words[words.length - 1]?.endSec,
        text,
        words,
      });
    } else {
      const cleanBody = body.replace(/<\d{1,2}:\d{2}(?:\.\d{1,3})?>/g, '').trim();
      if (cleanBody) {
        parsedLines.push({ timeSec: lineStart, text: cleanBody });
      }
    }
  }

  return {
    lines: enrichLyricsWithWordTimings(parsedLines, totalDurationSec),
    hasWordTimings: parsedLines.some((l) => Boolean(l.words && l.words.length > 0)),
  };
}

interface RawWordItem {
  text?: string;
  word?: string;
  start?: number;
  end?: number;
  startSec?: number;
  endSec?: number;
  startTimeMs?: number;
  endTimeMs?: number;
}

interface RawLineItem {
  text?: string;
  words?: RawWordItem[] | string;
  timeSec?: number;
  start?: number;
  end?: number;
  endTimeSec?: number;
  startTimeMs?: number;
  endTimeMs?: number;
  time?: number;
}

/**
 * Converte JSON estruturado de letras (Lyrica, Groq Whisper normalizado ou APIs palavra-por-palavra)
 * para o formato LyricLine[] usado pelo KaraokeLyricsView.
 */
export function parseWordSyncedJson(
  rawLines: RawLineItem[],
  totalDurationSec?: number
): { lines: LyricLine[]; hasWordTimings: boolean } {
  const normalized: LyricLine[] = [];
  let hasRealWords = false;

  for (const item of rawLines) {
    if (!item || typeof item !== 'object') continue;

    let startSec = 0;
    if (typeof item.timeSec === 'number') startSec = item.timeSec;
    else if (typeof item.start === 'number') startSec = item.start;
    else if (typeof item.time === 'number') startSec = item.time;
    else if (typeof item.startTimeMs === 'number') startSec = item.startTimeMs / 1000;

    let endSec: number | undefined;
    if (typeof item.endTimeSec === 'number') endSec = item.endTimeSec;
    else if (typeof item.end === 'number') endSec = item.end;
    else if (typeof item.endTimeMs === 'number') endSec = item.endTimeMs / 1000;

    let words: LyricWord[] | undefined;
    if (Array.isArray(item.words) && item.words.length > 0) {
      const parsedWords: LyricWord[] = [];
      for (const w of item.words) {
        const txt = String(w.text ?? w.word ?? '').trim();
        if (!txt) continue;
        const ws =
          typeof w.startSec === 'number'
            ? w.startSec
            : typeof w.start === 'number'
              ? w.start
              : typeof w.startTimeMs === 'number'
                ? w.startTimeMs / 1000
                : startSec;
        const we =
          typeof w.endSec === 'number'
            ? w.endSec
            : typeof w.end === 'number'
              ? w.end
              : typeof w.endTimeMs === 'number'
                ? w.endTimeMs / 1000
                : ws + 0.35;
        parsedWords.push({
          text: txt,
          startSec: Number(Math.max(0, ws).toFixed(3)),
          endSec: Number(Math.max(ws + 0.05, we).toFixed(3)),
        });
      }
      if (parsedWords.length > 0) {
        words = parsedWords;
        hasRealWords = true;
        if (startSec === 0 && parsedWords[0].startSec > 0) {
          startSec = parsedWords[0].startSec;
        }
        if (endSec === undefined) {
          endSec = parsedWords[parsedWords.length - 1].endSec;
        }
      }
    }

    const text =
      (typeof item.text === 'string' && item.text.trim()) ||
      (typeof item.words === 'string' && item.words.trim()) ||
      (words ? words.map((w) => w.text).join(' ') : '');

    if (!text) continue;

    normalized.push({
      timeSec: Number(Math.max(0, startSec).toFixed(3)),
      endTimeSec: typeof endSec === 'number' ? Number(endSec.toFixed(3)) : undefined,
      text,
      words,
    });
  }

  return {
    lines: enrichLyricsWithWordTimings(normalized, totalDurationSec),
    hasWordTimings: hasRealWords,
  };
}

/**
 * Camada 1: Consulta Lyrica (8 fontes com sync por palavra), se VITE_LYRICA_API_URL estiver configurada.
 */
async function fetchFromLyrica(
  artist: string,
  title: string,
  videoDurationSec?: number
): Promise<LyricsEngineResult | null> {
  const baseUrl = getLyricaBaseUrl();
  if (!baseUrl) return null;

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 5500);
  try {
    const params = new URLSearchParams({
      artist: artist.trim(),
      title: title.trim(),
      word: 'true',
    });
    const res = await fetch(`${baseUrl}/lyrics?${params.toString()}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;

    const payload = (await res.json()) as {
      status?: string;
      data?: {
        lyrics?: string | RawLineItem[];
        syncedLyrics?: string;
        plainLyrics?: string;
        lines?: RawLineItem[];
        duration?: number;
      };
      lyrics?: string | RawLineItem[];
      syncedLyrics?: string;
      plainLyrics?: string;
      lines?: RawLineItem[];
      duration?: number;
    };

    const data = payload.data ?? payload;
    const rawDur = typeof data.duration === 'number' ? data.duration : undefined;
    const lyricsDurationSec =
      rawDur && rawDur > 1000 ? Math.round(rawDur / 1000) : rawDur;

    // Formato JSON estruturado (linhas com palavras)
    const structured = Array.isArray(data.lines)
      ? data.lines
      : Array.isArray(data.lyrics)
        ? data.lyrics
        : null;

    if (structured && structured.length > 0) {
      const { lines, hasWordTimings } = parseWordSyncedJson(
        structured,
        lyricsDurationSec || videoDurationSec
      );
      if (lines.length > 0) {
        const { syncWarning, syncDiffSec } = evaluateSyncDurationWarning(
          videoDurationSec,
          lyricsDurationSec
        );
        return {
          lines,
          plainText:
            typeof data.plainLyrics === 'string' && data.plainLyrics.trim()
              ? data.plainLyrics.trim()
              : lines.map((l) => l.text).join('\n'),
          source: 'lyrica',
          lyricsDurationSec,
          syncWarning,
          syncDiffSec,
          hasWordTimings,
        };
      }
    }

    // Formato LRC padrão ou estendido
    const lrcString =
      typeof data.syncedLyrics === 'string' && data.syncedLyrics.trim()
        ? data.syncedLyrics
        : typeof data.lyrics === 'string' && /\[\d{1,2}:\d{2}/.test(data.lyrics)
          ? data.lyrics
          : '';

    if (lrcString) {
      const { lines, hasWordTimings } = parseEnhancedLRC(
        lrcString,
        lyricsDurationSec || videoDurationSec
      );
      if (lines.length > 0) {
        const { syncWarning, syncDiffSec } = evaluateSyncDurationWarning(
          videoDurationSec,
          lyricsDurationSec
        );
        return {
          lines,
          plainText:
            typeof data.plainLyrics === 'string' && data.plainLyrics.trim()
              ? data.plainLyrics.trim()
              : lines.map((l) => l.text).join('\n'),
          source: 'lyrica',
          lyricsDurationSec,
          syncWarning,
          syncDiffSec,
          hasWordTimings,
        };
      }
    }

    return null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeout);
  }
}

interface LrcLibItem {
  syncedLyrics?: string;
  plainLyrics?: string;
  duration?: number;
}

/**
 * Camada 2: Consulta LRCLIB (/api/get primeiro quando artista+título existem, com fallback para /api/search).
 */
async function fetchFromLrcLib(
  artist: string,
  title: string,
  videoDurationSec?: number
): Promise<LyricsEngineResult | null> {
  const cleanArtist = artist.trim();
  const cleanTitle = title.trim();
  if (!cleanArtist && !cleanTitle) return null;

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 6500);
  try {
    let bestItem: LrcLibItem | null = null;

    // 2a) Busca exata /api/get
    if (cleanArtist && cleanTitle) {
      try {
        const getParams = new URLSearchParams({
          artist_name: cleanArtist,
          track_name: cleanTitle,
        });
        if (videoDurationSec && videoDurationSec > 10) {
          getParams.set('duration', String(Math.round(videoDurationSec)));
        }
        const getRes = await fetch(`https://lrclib.net/api/get?${getParams.toString()}`, {
          signal: controller.signal,
        });
        if (getRes.ok) {
          const item = (await getRes.json()) as LrcLibItem;
          if (item && (item.syncedLyrics || item.plainLyrics)) {
            bestItem = item;
          }
        }
      } catch {
        // segue para /api/search
      }
    }

    // 2b) Fallback /api/search (escolhe o resultado sincronizado com duração mais próxima do vídeo)
    if (!bestItem?.syncedLyrics) {
      const q = encodeURIComponent(`${cleanArtist} ${cleanTitle}`.trim());
      const searchRes = await fetch(`https://lrclib.net/api/search?q=${q}`, {
        signal: controller.signal,
      });
      if (searchRes.ok) {
        const items = (await searchRes.json()) as LrcLibItem[];
        if (Array.isArray(items) && items.length > 0) {
          const syncedCandidates = items.filter((it) => Boolean(it.syncedLyrics));
          if (syncedCandidates.length > 0) {
            if (videoDurationSec && videoDurationSec > 10) {
              syncedCandidates.sort((a, b) => {
                const da = typeof a.duration === 'number' ? Math.abs(a.duration - videoDurationSec) : 9999;
                const db = typeof b.duration === 'number' ? Math.abs(b.duration - videoDurationSec) : 9999;
                return da - db;
              });
            }
            bestItem = syncedCandidates[0];
          } else if (!bestItem) {
            const plainCandidate = items.find(
              (it) => it.plainLyrics && it.plainLyrics.trim().length > 20
            );
            if (plainCandidate) {
              bestItem = plainCandidate;
            }
          }
        }
      }
    }

    if (!bestItem) return null;

    const lyricsDurationSec =
      typeof bestItem.duration === 'number' && Number.isFinite(bestItem.duration)
        ? bestItem.duration
        : undefined;

    if (bestItem.syncedLyrics) {
      const { lines, hasWordTimings } = parseEnhancedLRC(
        bestItem.syncedLyrics,
        lyricsDurationSec || videoDurationSec
      );
      if (lines.length > 0) {
        const { syncWarning, syncDiffSec } = evaluateSyncDurationWarning(
          videoDurationSec,
          lyricsDurationSec
        );
        return {
          lines,
          plainText: bestItem.plainLyrics?.trim() || lines.map((l) => l.text).join('\n'),
          source: 'lrclib',
          lyricsDurationSec,
          syncWarning,
          syncDiffSec,
          hasWordTimings,
        };
      }
    }

    if (bestItem.plainLyrics && bestItem.plainLyrics.trim().length > 20) {
      const { syncWarning, syncDiffSec } = evaluateSyncDurationWarning(
        videoDurationSec,
        lyricsDurationSec
      );
      return {
        lines: [],
        plainText: bestItem.plainLyrics.trim(),
        source: 'lrclib',
        lyricsDurationSec,
        syncWarning,
        syncDiffSec,
        hasWordTimings: false,
      };
    }

    return null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Camada 3: Transcrição palavra por palavra via backend `/api/lyrics/transcribe` (Groq Whisper Large v3 Turbo).
 * Respeita estritamente o limite máximo de 420s (7 minutos).
 */
export async function transcribeLyricsWithGroq(options: {
  authToken: string;
  audioUrl?: string;
  audioBase64?: string;
  mimeType?: string;
  durationSec?: number;
  language?: string;
}): Promise<LyricsEngineResult> {
  if (
    typeof options.durationSec === 'number' &&
    options.durationSec > MAX_DURATION_SECONDS
  ) {
    throw new Error(
      `Limite máximo de ${MAX_DURATION_SECONDS / 60} minutos (${MAX_DURATION_SECONDS}s) excedido para transcrição com IA.`
    );
  }

  const res = await fetch(`${APP_CONFIG.API_BASE_URL}/api/lyrics/transcribe`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${options.authToken}`,
    },
    body: JSON.stringify({
      audioUrl: options.audioUrl,
      audioBase64: options.audioBase64,
      mimeType: options.mimeType || 'audio/mpeg',
      durationSec: options.durationSec,
      language: options.language,
    }),
  });

  const text = await res.text();
  let data: {
    lines?: RawLineItem[];
    plainText?: string;
    durationSec?: number;
    error?: string;
  } | null = null;
  try {
    data = text.trim().startsWith('{') ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!res.ok || !data || !Array.isArray(data.lines) || data.lines.length === 0) {
    throw new Error(
      data?.error || 'Não foi possível transcrever a letra com Groq Whisper agora.'
    );
  }

  const { lines, hasWordTimings } = parseWordSyncedJson(
    data.lines,
    data.durationSec || options.durationSec
  );

  return {
    lines,
    plainText: data.plainText || lines.map((l) => l.text).join('\n'),
    source: 'groq-whisper',
    lyricsDurationSec: data.durationSec || options.durationSec,
    syncWarning: false,
    syncDiffSec: 0,
    hasWordTimings,
  };
}

/**
 * Motor de Letras Multi-Fonte em cascata (Lyrica -> LRCLIB -> Groq Whisper opcional <= 420s).
 */
export async function fetchMultiSourceLyrics(
  options: FetchMultiSourceLyricsOptions
): Promise<LyricsEngineResult> {
  // 1) Lyrica (8 fontes com sync por palavra, quando VITE_LYRICA_API_URL estiver configurado)
  const lyricaHit = await fetchFromLyrica(
    options.artist,
    options.title,
    options.videoDurationSec
  );
  if (lyricaHit && lyricaHit.lines.length > 0) {
    return lyricaHit;
  }

  // 2) LRCLIB (/api/get com fallback /api/search)
  const lrcLibHit = await fetchFromLrcLib(
    options.artist,
    options.title,
    options.videoDurationSec
  );
  if (lrcLibHit && lrcLibHit.lines.length > 0) {
    return lrcLibHit;
  }

  // 3) Groq Whisper Large v3 Turbo via backend (somente se áudio disponível e <= 420s)
  const hasAudioInput = Boolean(options.audioUrl || options.audioBase64);
  const withinDurationLimit =
    !options.videoDurationSec || options.videoDurationSec <= MAX_DURATION_SECONDS;

  if (
    options.enableGroqFallback &&
    options.authToken &&
    hasAudioInput &&
    withinDurationLimit
  ) {
    try {
      return await transcribeLyricsWithGroq({
        authToken: options.authToken,
        audioUrl: options.audioUrl,
        audioBase64: options.audioBase64,
        mimeType: options.audioMimeType,
        durationSec: options.videoDurationSec,
      });
    } catch {
      // segue para fallback plainText se existir
    }
  }

  return (
    lrcLibHit ?? {
      lines: [],
      plainText: '',
      source: 'none',
      syncWarning: false,
      syncDiffSec: 0,
      hasWordTimings: false,
    }
  );
}
