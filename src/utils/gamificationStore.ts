export interface SongProgressStats {
  bestScore: number;
  stars: 0 | 1 | 2 | 3;
  plays: number;
}

export interface GamificationProfile {
  xp: number;
  streakDays: number;
  lastPlayedDate: string | null;
  totalSongsCompleted: number;
  songStats: Record<string, SongProgressStats>;
}

const STORAGE_KEY = 'piuke_gamification_profile_v1';

function todayIsoDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function yesterdayIsoDate(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function loadGamificationProfile(): GamificationProfile {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GamificationProfile>;
      return {
        xp: typeof parsed.xp === 'number' ? parsed.xp : 0,
        streakDays: typeof parsed.streakDays === 'number' ? parsed.streakDays : 1,
        lastPlayedDate: parsed.lastPlayedDate ?? null,
        totalSongsCompleted:
          typeof parsed.totalSongsCompleted === 'number' ? parsed.totalSongsCompleted : 0,
        songStats: parsed.songStats ?? {},
      };
    }
  } catch {
    // ignore corrupted localStorage
  }
  return {
    xp: 0,
    streakDays: 1,
    lastPlayedDate: null,
    totalSongsCompleted: 0,
    songStats: {},
  };
}

export function computeStarsForScore(scoreTotal: number): 0 | 1 | 2 | 3 {
  if (scoreTotal >= 98) return 3;
  if (scoreTotal >= 85) return 2;
  if (scoreTotal >= 65) return 1;
  return 0;
}

export function computeXpForScore(scoreTotal: number): number {
  const clamped = Math.max(0, Math.min(100, Math.round(scoreTotal)));
  const baseXp = Math.max(15, Math.round(clamped * 1.4));
  const ovationBonus = clamped >= 98 ? 60 : clamped >= 91 ? 25 : 0;
  return baseXp + ovationBonus;
}

export function recordSongPerformance(
  songKey: string,
  scoreTotal: number
): {
  xpEarned: number;
  starsEarned: 0 | 1 | 2 | 3;
  profile: GamificationProfile;
} {
  const prev = loadGamificationProfile();
  const xpEarned = computeXpForScore(scoreTotal);
  const starsEarned = computeStarsForScore(scoreTotal);

  const today = todayIsoDate();
  const yesterday = yesterdayIsoDate();
  let nextStreak = prev.streakDays || 1;
  if (prev.lastPlayedDate === yesterday) {
    nextStreak = prev.streakDays + 1;
  } else if (prev.lastPlayedDate && prev.lastPlayedDate !== today) {
    nextStreak = 1;
  }

  const prevSong = prev.songStats[songKey];
  const bestScore = Math.max(prevSong?.bestScore ?? 0, Math.round(scoreTotal));
  const bestStars = Math.max(prevSong?.stars ?? 0, starsEarned) as 0 | 1 | 2 | 3;

  const updated: GamificationProfile = {
    xp: prev.xp + xpEarned,
    streakDays: nextStreak,
    lastPlayedDate: today,
    totalSongsCompleted: prev.totalSongsCompleted + 1,
    songStats: {
      ...prev.songStats,
      [songKey]: {
        bestScore,
        stars: bestStars,
        plays: (prevSong?.plays ?? 0) + 1,
      },
    },
  };

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // ignore storage errors
  }

  return { xpEarned, starsEarned, profile: updated };
}
