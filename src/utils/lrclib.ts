export interface LyricWord {
  text: string;
  startSec: number;
  endSec: number;
}

export interface LyricLine {
  timeSec: number;
  endTimeSec?: number;
  text: string;
  words?: LyricWord[];
}

export interface LyricsBundle {
  synced: LyricLine[];
  plainText: string;
  durationSec?: number;
}

const SHORT_WORDS = new Set([
  'a', 'o', 'e', 'é', 'de', 'do', 'da', 'em', 'no', 'na', 'se', 'te', 'me', 'um',
  'que', 'por', 'pra', 'com', 'eu', 'tu', 'ou', 'as', 'os', 'ao', 'i', 'to', 'in',
  'on', 'of', 'the', 'and', 'my', 'me', 'is', 'it', 'be', 'so', 'we', 'no', 'ya',
]);

function estimateWordWeight(word: string, isLastWord: boolean): number {
  const clean = word.toLowerCase().replace(/[^a-zà-ÿ0-9]/gi, '');
  if (!clean) return 0.5;
  // Conta grupos vocálicos como aproximação de sílabas cantadas
  const vowelGroups = clean.match(/[aeiouáéíóúâêîôûãõy]+/gi)?.length ?? 1;
  let weight = Math.max(0.85, vowelGroups * 0.95 + clean.length * 0.14);
  if (SHORT_WORDS.has(clean)) {
    weight *= 0.65;
  }
  if (isLastWord) {
    // Última palavra do verso geralmente sustenta a nota por mais tempo no canto
    weight *= 1.32;
  }
  return weight;
}

/**
 * Calcula tempos palavra por palavra (startSec -> endSec) para preenchimento progressivo
 * no ritmo do karaokê, respeitando pausas naturais entre versos.
 */
export function enrichLyricsWithWordTimings(
  lines: LyricLine[],
  totalDurationSec?: number,
  customEndTimesSec?: Array<number | null | undefined>
): LyricLine[] {
  if (!lines.length) return [];

  const sorted = [...lines]
    .filter((l) => l.text && l.text.trim().length > 0 && Number.isFinite(l.timeSec))
    .sort((a, b) => a.timeSec - b.timeSec);

  return sorted.map((line, idx) => {
    const nextLine = sorted[idx + 1];
    const startSec = Math.max(0, line.timeSec);
    const tokens = line.text.trim().split(/\s+/).filter(Boolean);

    // Duração natural estimada pelo tamanho do verso (evita esticar demais em pausas instrumentais)
    const estimatedSingSec = Math.max(
      1.6,
      Math.min(7.2, tokens.length * 0.46 + 0.75)
    );

    const maxAllowedEnd = nextLine
      ? Math.max(startSec + 0.6, nextLine.timeSec - 0.12)
      : totalDurationSec && totalDurationSec > startSec + 0.8
        ? Math.min(totalDurationSec, startSec + estimatedSingSec + 1.5)
        : startSec + estimatedSingSec;

    const customEnd = customEndTimesSec?.[idx] ?? line.endTimeSec;
    let endSec: number;

    if (typeof customEnd === 'number' && Number.isFinite(customEnd) && customEnd > startSec + 0.4) {
      endSec = Math.min(maxAllowedEnd, customEnd);
    } else if (nextLine) {
      const gapToNext = nextLine.timeSec - startSec;
      // Se o intervalo até o próximo verso for grande (pausa instrumental), encerra a frase no tempo natural de canto
      endSec =
        gapToNext > estimatedSingSec + 2.2
          ? startSec + estimatedSingSec
          : maxAllowedEnd;
    } else {
      endSec = maxAllowedEnd;
    }

    const span = Math.max(0.5, endSec - startSec);

    // Se já veio com palavras cronometradas válidas, preserva
    if (line.words && line.words.length === tokens.length) {
      return { ...line, endTimeSec: endSec };
    }

    const weights = tokens.map((w, i) => estimateWordWeight(w, i === tokens.length - 1));
    const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;

    let cursor = startSec;
    const words: LyricWord[] = tokens.map((wordText, i) => {
      const slice = (weights[i] / totalWeight) * span;
      const wStart = cursor;
      const wEnd = i === tokens.length - 1 ? endSec : cursor + slice;
      cursor = wEnd;
      return {
        text: wordText,
        startSec: Number(wStart.toFixed(3)),
        endSec: Number(wEnd.toFixed(3)),
      };
    });

    return {
      timeSec: startSec,
      endTimeSec: Number(endSec.toFixed(3)),
      text: line.text.trim(),
      words,
    };
  });
}

export function parseLRC(lrcText: string, totalDurationSec?: number): LyricLine[] {
  const lines: LyricLine[] = [];
  const regex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\](.*)/;
  for (const raw of lrcText.split('\n')) {
    const match = raw.match(regex);
    if (!match) continue;
    const min = parseInt(match[1], 10);
    const sec = parseInt(match[2], 10);
    const ms = match[3] ? parseInt(match[3].padEnd(3, '0'), 10) : 0;
    const text = match[4].trim();
    if (text) {
      lines.push({ timeSec: min * 60 + sec + ms / 1000, text });
    }
  }
  return enrichLyricsWithWordTimings(lines, totalDurationSec);
}

export function formatLyricsToLRC(lines: LyricLine[]): string {
  return lines
    .map((line) => {
      const clamped = Math.max(0, line.timeSec);
      const min = Math.floor(clamped / 60);
      const sec = Math.floor(clamped % 60);
      const cs = Math.floor((clamped - Math.floor(clamped)) * 100);
      return `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}] ${line.text}`;
    })
    .join('\n');
}

/**
 * Distribui versos em texto simples (sem timestamps) ao longo da duração da faixa
 * para uso imediato no palco quando o cantor cola a própria letra.
 */
export function plainTextToSyncedLyrics(
  plainText: string,
  totalDurationSec = 180
): LyricLine[] {
  const rawLines = plainText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (!rawLines.length) return [];

  const safeDur = Math.max(20, totalDurationSec || 180);
  const introSec = Math.min(8, safeDur * 0.06);
  const outroSec = Math.min(8, safeDur * 0.06);
  const usableSpan = Math.max(10, safeDur - introSec - outroSec);
  const step = usableSpan / rawLines.length;

  const lines: LyricLine[] = rawLines.map((text, idx) => ({
    timeSec: Number((introSec + idx * step).toFixed(2)),
    text,
  }));

  return enrichLyricsWithWordTimings(lines, safeDur);
}

export function fallbackCleanFilename(filename: string): {
  artist: string;
  title: string;
} {
  const clean = filename
    .replace(/\.[^/.]+$/, '')
    .replace(/\(.*?\)|\[.*?\]|\|.*$/g, '')
    .replace(
      /\b(320kbps|official|oficial|video|clipe|audio|hd|4k|final|lyric|lyrics|letra|com letra|karaoke|karaokê|videoke|videokê|playback|instrumental|versão|versao|tom original|acoustic|acústico)\b/gi,
      ''
    )
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const parts = clean.split(/\s+[-–—]\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return { artist: parts[0], title: parts.slice(1).join(' - ') };
  }
  return { artist: '', title: clean || filename };
}

export async function fetchLyricsBundle(
  artist: string,
  title: string
): Promise<LyricsBundle> {
  try {
    const q = encodeURIComponent(`${artist} ${title}`.trim());
    if (!q) return { synced: [], plainText: '' };
    const res = await fetch(`https://lrclib.net/api/search?q=${q}`);
    if (!res.ok) return { synced: [], plainText: '' };
    const data = (await res.json()) as Array<{
      syncedLyrics?: string;
      plainLyrics?: string;
      duration?: number;
    }>;

    const withSynced = data.find((item) => item.syncedLyrics);
    if (withSynced?.syncedLyrics) {
      const parsed = parseLRC(withSynced.syncedLyrics);
      return {
        synced: enrichLyricsWithWordTimings(parsed, withSynced.duration),
        plainText: withSynced.plainLyrics || '',
        durationSec: withSynced.duration,
      };
    }

    const withPlain = data.find((item) => item.plainLyrics && item.plainLyrics.trim().length > 20);
    if (withPlain?.plainLyrics) {
      return {
        synced: [],
        plainText: withPlain.plainLyrics.trim(),
        durationSec: withPlain.duration,
      };
    }

    return { synced: [], plainText: '' };
  } catch {
    return { synced: [], plainText: '' };
  }
}

export async function fetchSyncedLyrics(
  artist: string,
  title: string
): Promise<LyricLine[]> {
  const bundle = await fetchLyricsBundle(artist, title);
  return bundle.synced;
}
