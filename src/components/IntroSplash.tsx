import { useCallback, useEffect, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { APP_CONFIG } from '../config/piukeConfig';
import { triggerTactileFeedback } from '../utils/nativeAndroid';

interface IntroSplashProps {
  customMedia?: unknown;
  onFinish: () => void;
}

export function IntroSplash({ onFinish }: IntroSplashProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const finishedRef = useRef(false);

  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [waitingFirstPlay, setWaitingFirstPlay] = useState(false);
  const [exiting, setExiting] = useState(false);

  const finishIntro = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setExiting(true);
    window.setTimeout(() => {
      onFinish();
    }, 180);
  }, [onFinish]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;

    const tryAutoplay = async () => {
      try {
        video.muted = false;
        await video.play();
        if (!cancelled) {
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

    tryAutoplay();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleUniversalScreenTap = async () => {
    triggerTactileFeedback('medium');
    const video = videoRef.current;
    if (!video) {
      finishIntro();
      return;
    }

    if (!audioUnlocked) {
      // Se estava mudo ou parado esperando toque, reinicia do segundo 0 com som total
      if (video.currentTime > 0.6 && video.muted) {
        video.currentTime = 0;
      }
      video.muted = false;
      setAudioUnlocked(true);
      setWaitingFirstPlay(false);
      try {
        await video.play();
      } catch {
        // Se algum dispositivo bloquear som mesmo no toque, segue a reprodução normal
        try {
          video.muted = true;
          await video.play();
        } catch {
          finishIntro();
        }
      }
      return;
    }

    // Se já estava tocando com som e o usuário clicou em qualquer lugar da tela,
    // garante que continue tocando sem interromper nem fechar antes do fim.
    if (video.paused) {
      video.muted = false;
      video.play().catch(() => {});
    }
  };

  return (
    <div
      onClick={handleUniversalScreenTap}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          void handleUniversalScreenTap();
        }
      }}
      role="button"
      tabIndex={0}
      aria-label="Toque em qualquer lugar da tela para ouvir a abertura animada do PiuKê"
      className={`fixed inset-0 z-50 w-screen h-screen-safe bg-[#0B0F17] overflow-hidden cursor-pointer select-none transition-opacity duration-200 flex items-center justify-center ${
        exiting ? 'opacity-0' : 'opacity-100'
      }`}
    >
      <video
        ref={videoRef}
        src={APP_CONFIG.INTRO_VIDEO_PATH}
        playsInline
        preload="auto"
        onEnded={finishIntro}
        onError={finishIntro}
        className="w-full h-full portrait:object-cover landscape:object-contain md:object-contain"
      />

      {(!audioUnlocked || waitingFirstPlay) && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 sm:bottom-8 pb-safe px-safe flex justify-center px-4">
          <div className="rounded-full bg-[#0F172A]/90 border-2 border-[#FFE600] px-5 py-3 shadow-2xl flex items-center gap-2.5 text-[#FFE600]">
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
