import { useCallback, useEffect, useRef, useState } from 'react';
import { FastForward, Volume2 } from 'lucide-react';
import { APP_CONFIG } from '../config/piukeConfig';
import { triggerTactileFeedback } from '../utils/nativeAndroid';

interface IntroSplashProps {
  customMedia?: unknown;
  onFinish: () => void;
  onStartFadeOut?: () => void;
}

const EXIT_TRANSITION_MS = 500;
const AUTOPLAY_STALL_FALLBACK_MS = 4500;
const MAX_INTRO_DURATION_MS = 18000;

export function IntroSplash({ onFinish, onStartFadeOut }: IntroSplashProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const finishedRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);

  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [waitingFirstPlay, setWaitingFirstPlay] = useState(false);
  const [exiting, setExiting] = useState(false);

  const finishIntro = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setExiting(true);
    onStartFadeOut?.();
    const video = videoRef.current;
    if (video) {
      try {
        video.pause();
      } catch {
        // ignore pause failures on unmounting media
      }
    }
    exitTimerRef.current = window.setTimeout(() => {
      onFinish();
    }, EXIT_TRANSITION_MS);
  }, [onFinish, onStartFadeOut]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;
    let playbackStarted = false;

    const handlePlaying = () => {
      playbackStarted = true;
    };

    video.addEventListener('playing', handlePlaying);

    const tryAutoplay = async () => {
      try {
        video.muted = false;
        await video.play();
        if (!cancelled) {
          playbackStarted = true;
          setAudioUnlocked(true);
          setWaitingFirstPlay(false);
        }
      } catch {
        // Navegadores mobile bloqueiam autoplay com som antes de um toque:
        // inicia a animação em mudo e transforma toda a tela em permissão de áudio.
        try {
          video.muted = true;
          await video.play();
          if (!cancelled) {
            playbackStarted = true;
            setAudioUnlocked(false);
            setWaitingFirstPlay(false);
          }
        } catch {
          if (!cancelled) {
            setAudioUnlocked(false);
            setWaitingFirstPlay(true);
          }
        }
      }
    };

    void tryAutoplay();

    // Fallback automático caso o Android bloqueie autoplay completamente ou o vídeo trave
    const stallGuardTimer = window.setTimeout(() => {
      if (!cancelled && !playbackStarted && !finishedRef.current) {
        finishIntro();
      }
    }, AUTOPLAY_STALL_FALLBACK_MS);

    // Trava máxima de segurança para nunca prender o usuário no splash
    const maxSafetyTimer = window.setTimeout(() => {
      if (!cancelled && !finishedRef.current) {
        finishIntro();
      }
    }, MAX_INTRO_DURATION_MS);

    return () => {
      cancelled = true;
      video.removeEventListener('playing', handlePlaying);
      window.clearTimeout(stallGuardTimer);
      window.clearTimeout(maxSafetyTimer);
    };
  }, [finishIntro]);

  const handleUniversalScreenTap = async () => {
    if (exiting) return;
    triggerTactileFeedback('medium');
    const video = videoRef.current;
    if (!video) {
      finishIntro();
      return;
    }

    if (!audioUnlocked) {
      if (video.currentTime > 0.6 && video.muted) {
        video.currentTime = 0;
      }
      video.muted = false;
      setAudioUnlocked(true);
      setWaitingFirstPlay(false);
      try {
        await video.play();
      } catch {
        try {
          video.muted = true;
          await video.play();
        } catch {
          finishIntro();
        }
      }
      return;
    }

    if (video.paused) {
      video.muted = false;
      video.play().catch(() => {});
    }
  };

  const handleSkipClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    triggerTactileFeedback('light');
    finishIntro();
  };

  return (
    <div
      onClick={handleUniversalScreenTap}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          void handleUniversalScreenTap();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finishIntro();
        }
      }}
      role="button"
      tabIndex={0}
      aria-label="Toque em qualquer lugar da tela para ouvir a abertura animada do PiuKê"
      className={`fixed inset-0 z-50 w-screen h-screen-safe bg-[#050814] overflow-hidden cursor-pointer select-none transition-opacity duration-[500ms] ease-out flex items-center justify-center ${
        exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <video
        ref={videoRef}
        src={APP_CONFIG.INTRO_VIDEO_PATH}
        autoPlay
        muted
        playsInline
        preload="auto"
        onEnded={finishIntro}
        onError={finishIntro}
        className="w-full h-full portrait:object-cover landscape:object-contain md:object-contain"
      />

      {/* Botão discreto "Pular" no canto superior direito */}
      <div className="fixed top-3 right-3 sm:top-5 sm:right-5 pt-safe px-safe z-10">
        <button
          type="button"
          onClick={handleSkipClick}
          className="min-h-[40px] px-3.5 rounded-xl bg-[#090E1A]/75 hover:bg-[#0F172A]/90 backdrop-blur-md border border-white/20 hover:border-[#00D4FF]/60 text-xs font-extrabold text-white/90 hover:text-white flex items-center gap-1.5 shadow-lg transition-all active:scale-95"
        >
          <span>Pular</span>
          <FastForward className="w-3.5 h-3.5 text-[#00D4FF]" />
        </button>
      </div>

      {(!audioUnlocked || waitingFirstPlay) && !exiting && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 sm:bottom-8 pb-safe px-safe flex justify-center px-4">
          <div className="rounded-2xl bg-[#0F172A]/90 backdrop-blur-md border-2 border-[#FFE600] px-5 py-3 shadow-2xl flex items-center gap-2.5 text-[#FFE600]">
            <Volume2 className="w-5 h-5 shrink-0" />
            <span className="font-display text-xs sm:text-sm font-extrabold tracking-wide">
              Toque em qualquer lugar para ouvir o PiuKê
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
