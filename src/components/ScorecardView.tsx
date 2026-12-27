import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Home,
  RotateCcw,
  SkipForward,
  Sparkles,
  Star,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getReactionForScore } from '../config/piukeConfig';
import { getGeminiJudgeFeedback } from '../services/apiClient';
import { CustomMediaSlot } from '../utils/customMediaStore';
import {
  computeStarsForScore,
  computeXpForScore,
} from '../utils/gamificationStore';
import { triggerTactileFeedback } from '../utils/nativeAndroid';
import { OvationPlaybackHandle, playReactionSound } from '../utils/ovationSound';
import { ScoreBreakdown } from '../utils/yinPitch';
import { PiukeReactionCard } from './PiukeMascot';
import { Button3D, GamifiedCard, MascotBubble } from './ui/DuolingoPrimitives';

interface ScorecardViewProps {
  songTitle: string;
  songArtist: string;
  sourceType: 'demo' | 'file' | 'youtube';
  score: ScoreBreakdown;
  token: string;
  hasNextInQueue: boolean;
  customMedia: Partial<Record<CustomMediaSlot, string>>;
  xpEarned?: number;
  starsEarned?: 0 | 1 | 2 | 3;
  onReplay: () => void;
  onNextSong: () => void;
  onBackHome: () => void;
}

export function ScorecardView({
  songTitle,
  songArtist,
  sourceType,
  score,
  token,
  hasNextInQueue,
  customMedia,
  xpEarned,
  starsEarned,
  onReplay,
  onNextSong,
  onBackHome,
}: ScorecardViewProps) {
  const [displayedTotal, setDisplayedTotal] = useState(0);
  const [judgeComment, setJudgeComment] = useState<string | null>(null);
  const [judgeSource, setJudgeSource] = useState<'gemini' | 'offline' | null>(null);
  const [soundPlaying, setSoundPlaying] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const soundRef = useRef<OvationPlaybackHandle | null>(null);

  const isYoutube = sourceType === 'youtube';
  const reaction = getReactionForScore(score.total);
  const finalXp = xpEarned ?? computeXpForScore(score.total);
  const finalStars = starsEarned ?? computeStarsForScore(score.total);
  const isTopOvation = reaction.id === 'aplaudindo';

  useEffect(() => {
    let rafId: number;
    const start = performance.now();
    const duration = 850;

    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayedTotal(Math.round(score.total * eased));
      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [score.total]);

  useEffect(() => {
    let cancelled = false;
    setJudgeComment(null);
    setJudgeSource(null);

    getGeminiJudgeFeedback(
      token,
      songTitle,
      score,
      reaction.offlineFallbackComment
    ).then((res) => {
      if (!cancelled) {
        setJudgeComment(res.comment);
        setJudgeSource(res.source);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [token, songTitle, score, reaction.offlineFallbackComment]);

  const startReactionAudio = useCallback(async () => {
    soundRef.current?.stop();
    soundRef.current = null;
    const handle = await playReactionSound(reaction.id, () => {
      setSoundPlaying(false);
    });
    soundRef.current = handle;
    setSoundBlocked(handle.blocked);
    setSoundPlaying(!handle.blocked);
  }, [reaction.id]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (active) {
        void startReactionAudio();
      }
    }, 180);

    return () => {
      active = false;
      window.clearTimeout(timer);
      soundRef.current?.stop();
      soundRef.current = null;
      setSoundPlaying(false);
    };
  }, [startReactionAudio]);

  const handleToggleSound = async () => {
    triggerTactileFeedback('light');
    if (soundPlaying) {
      soundRef.current?.stop();
      soundRef.current = null;
      setSoundPlaying(false);
      return;
    }
    await startReactionAudio();
  };

  const scoreBadgeClass =
    score.total >= 98
      ? 'text-[#D97706]'
      : score.total >= 91
        ? 'text-[#0099CC]'
        : score.total >= 75
          ? 'text-[#0F172A]'
          : 'text-[#DC2626]';

  const soundButtonLabel = soundPlaying
    ? 'Parar efeito sonoro'
    : soundBlocked
      ? isTopOvation
        ? 'Tocar palmas e ovação'
        : 'Tocar som da reação'
      : isTopOvation
        ? 'Ouvir palmas e ovação'
        : 'Ouvir som do PiuKê';

  return (
    <div className="min-h-screen-safe bg-[#F4F7FA] text-[#0F172A] pt-safe pb-safe px-safe">
      <div className="max-w-md landscape:max-w-4xl md:max-w-4xl mx-auto min-h-screen-safe px-4 py-5 flex flex-col justify-between gap-4 sm:gap-5">
        {/* Header & Stars */}
        <div className="text-center space-y-1.5 sm:space-y-2">
          <p className="text-xs font-bold text-[#475569] truncate">
            {songTitle}
            {songArtist ? ` · ${songArtist}` : ''}
          </p>

          <div className="flex items-center justify-center gap-2">
            {[1, 2, 3].map((starIdx) => {
              const earned = starIdx <= finalStars;
              return (
                <Star
                  key={starIdx}
                  className={`w-6 h-6 sm:w-7 sm:h-7 transition-transform ${
                    earned
                      ? 'text-[#F59E0B] fill-[#FFE600] drop-shadow-sm scale-110'
                      : 'text-[#CBD5E1] fill-[#E2E8F0]'
                  }`}
                />
              );
            })}
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0F172A] tracking-tight">
            {reaction.title}
          </h1>
        </div>

        {/* Responsive 2-column body in landscape & tablet */}
        <div className="flex-1 flex flex-col landscape:grid landscape:grid-cols-12 md:grid md:grid-cols-12 landscape:items-center md:items-center gap-4 sm:gap-5">
          {/* Celebratory Mascot + Score Hero */}
          <GamifiedCard
            accent={isTopOvation ? 'gold' : score.total >= 91 ? 'neonBlue' : 'default'}
            className="landscape:col-span-6 md:col-span-6 p-5 flex flex-col items-center text-center space-y-3.5 relative overflow-hidden"
          >
            {score.total >= 91 && (
              <div className="flex items-center justify-center gap-4 text-[#F59E0B] pointer-events-none">
                <Sparkles className="w-5 h-5 piuke-sparkle" />
                <span className="px-3 py-1 rounded-full bg-[#0F172A] text-[#FFE600] font-display text-[11px] font-extrabold uppercase tracking-wider">
                  {isTopOvation ? 'Ovacionado (98–100)' : 'Apresentação Brilhante'}
                </span>
                <Sparkles className="w-5 h-5 text-[#00D4FF] piuke-sparkle" />
              </div>
            )}

            <PiukeReactionCard reaction={reaction} customMedia={customMedia} size="lg" />

            <div className="space-y-1">
              <p className="text-xs font-extrabold uppercase tracking-wider text-[#64748B]">
                {isYoutube ? 'Modo Palco · Ritmo & Voz' : 'Pontuação Final YIN'}
              </p>
              <div className="flex items-baseline justify-center gap-1">
                <span
                  className={`font-mono text-5xl sm:text-6xl font-extrabold tabular-nums leading-none ${scoreBadgeClass}`}
                >
                  {displayedTotal}
                </span>
                <span className="font-mono text-lg font-bold text-[#94A3B8]">/100</span>
              </div>
              <p className="text-xs font-mono font-semibold text-[#64748B] tabular-nums">
                Faixa {reaction.minScore} a {reaction.maxScore} pts
              </p>
            </div>

            <button
              type="button"
              onClick={handleToggleSound}
              className={`min-h-[42px] px-4 rounded-2xl border-2 border-b-3 text-xs font-extrabold uppercase tracking-wide flex items-center gap-2 transition-all active:translate-y-0.5 ${
                isTopOvation
                  ? 'bg-[#FFE600] border-[#D97706] text-[#0F172A]'
                  : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#0F172A] hover:border-[#00D4FF]'
              }`}
            >
              {soundPlaying ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              <span>{soundButtonLabel}</span>
            </button>
          </GamifiedCard>

          <div className="landscape:col-span-6 md:col-span-6 space-y-4">
            {/* 3 Metric Cards Row (Precisão / Firmeza / XP) */}
            <div className="grid grid-cols-3 gap-2.5">
              <GamifiedCard accent="gold" className="p-3 text-center space-y-1">
                <p className="font-display text-[10px] font-extrabold uppercase tracking-wide text-[#B45309]">
                  {isYoutube ? 'Ritmo' : 'Precisão YIN'}
                </p>
                <p className="font-mono text-2xl font-extrabold text-[#0F172A] tabular-nums">
                  {isYoutube ? score.rhythmPresence : score.pitchAccuracy}%
                </p>
              </GamifiedCard>

              <GamifiedCard accent="neonYellow" className="p-3 text-center space-y-1">
                <p className="font-display text-[10px] font-extrabold uppercase tracking-wide text-[#0F172A]">
                  Firmeza
                </p>
                <p className="font-mono text-2xl font-extrabold text-[#0F172A] tabular-nums">
                  {score.stability}%
                </p>
              </GamifiedCard>

              <GamifiedCard accent="neonBlue" className="p-3 text-center space-y-1">
                <p className="font-display text-[10px] font-extrabold uppercase tracking-wide text-[#007799]">
                  XP Ganho
                </p>
                <p className="font-mono text-2xl font-extrabold text-[#0099CC] tabular-nums">
                  +{finalXp}
                </p>
              </GamifiedCard>
            </div>

            {/* Mascot Judge Feedback Bubble */}
            <MascotBubble
              reactionId={reaction.id}
              customMedia={customMedia}
              badge={
                judgeSource === 'gemini' ? 'Jurado PiuKê · Gemini' : 'Comentário do PiuKê'
              }
              message={judgeComment || 'O PiuKê está preparando seu comentário...'}
            />

            {/* Bottom 3D Actions */}
            <div className="space-y-2.5 pt-1">
              <Button3D
                type="button"
                variant="neonBlue"
                size="lg"
                onClick={() => {
                  triggerTactileFeedback('medium');
                  onReplay();
                }}
                className="w-full"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Cantar Novamente</span>
              </Button3D>

              <div className={`grid gap-2.5 ${hasNextInQueue ? 'grid-cols-2' : 'grid-cols-1'}`}>
                {hasNextInQueue && (
                  <Button3D
                    type="button"
                    variant="gold"
                    size="md"
                    onClick={onNextSong}
                  >
                    <SkipForward className="w-4 h-4" />
                    <span>Próxima</span>
                  </Button3D>
                )}

                <Button3D
                  type="button"
                  variant="white"
                  size="md"
                  onClick={onBackHome}
                >
                  <Home className="w-4 h-4" />
                  <span>Escolher Outra Música</span>
                </Button3D>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
