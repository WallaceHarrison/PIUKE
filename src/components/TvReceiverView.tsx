import { useEffect, useRef, useState } from 'react';
import { Mic, Sparkles, Tv, Volume2, Wifi } from 'lucide-react';
import { APP_CONFIG, getReactionForScore } from '../config/piukeConfig';
import { TvDisplayMode, TvSyncPayload } from '../services/tvSync';
import { PiukeReactionCard } from './PiukeMascot';
import { Button3D } from './ui/DuolingoPrimitives';

interface TvReceiverViewProps {
  initialCode?: string | null;
}

interface YTReceiverPlayer {
  loadVideoById: (id: string) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (sec: number, allowSeekAhead?: boolean) => void;
  setVolume: (vol: number) => void;
  unMute: () => void;
  getCurrentTime?: () => number;
  getPlayerState?: () => number;
  destroy: () => void;
}

interface YTReceiverGlobal {
  Player: new (
    el: HTMLElement,
    opts: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (ev: { target: YTReceiverPlayer }) => void;
        onStateChange?: (ev: { data: number; target: YTReceiverPlayer }) => void;
      };
    }
  ) => YTReceiverPlayer;
}

function applyTvIframeAttributes(container: HTMLElement | null): void {
  const iframe = container?.querySelector('iframe');
  if (iframe) {
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    iframe.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
  }
}

export function TvReceiverView({ initialCode }: TvReceiverViewProps) {
  const [codeInput, setCodeInput] = useState(initialCode || '');
  const [connectedCode, setConnectedCode] = useState<string | null>(initialCode || null);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [displayMode, setDisplayMode] = useState<TvDisplayMode>('telao');
  const [voiceLive, setVoiceLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const webrtcSupported = typeof RTCPeerConnection !== 'undefined';
  const [trackInfo, setTrackInfo] = useState<{
    title: string;
    artist: string;
    youtubeVideoId?: string;
    youtubeSearchMode?: 'karaoke' | 'original';
  } | null>(null);
  const [lyric, setLyric] = useState<{ current: string; next: string; progress: number }>({
    current: '',
    next: '',
    progress: 0,
  });
  const [liveScore, setLiveScore] = useState<number>(0);

  const ytMountRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTReceiverPlayer | null>(null);
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const remoteDescSetRef = useRef<boolean>(false);
  const pendingVideoIdRef = useRef<string | null>(null);
  const musicVolPctRef = useRef<number>(80);
  const lyricProgressBarRef = useRef<HTMLDivElement | null>(null);
  const isPlayingRef = useRef<boolean>(false);
  const lyricMotionRef = useRef<{
    lineKey: string;
    baseProgress: number;
    ratePerSec: number;
    updatedAtMs: number;
  }>({
    lineKey: '',
    baseProgress: 0,
    ratePerSec: 0,
    updatedAtMs: 0,
  });

  const postToHost = (code: string, type: string, data: Record<string, unknown>) => {
    fetch(`${APP_CONFIG.API_BASE_URL}/api/tv/${encodeURIComponent(code)}/signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'tv', type, data }),
    }).catch(() => {});
  };

  const mountOrLoadYouTubeVideo = (videoId: string) => {
    pendingVideoIdRef.current = videoId;
    const win = window as unknown as { YT?: YTReceiverGlobal };
    if (!win.YT?.Player || !ytMountRef.current) return;

    if (ytPlayerRef.current) {
      try {
        ytPlayerRef.current.loadVideoById(videoId);
        ytPlayerRef.current.unMute();
        ytPlayerRef.current.setVolume(musicVolPctRef.current);
        ytPlayerRef.current.playVideo();
        return;
      } catch {
        try {
          ytPlayerRef.current.destroy();
        } catch {
          // ignore
        }
        ytPlayerRef.current = null;
      }
    }

    ytMountRef.current.innerHTML = '';
    const div = document.createElement('div');
    div.style.width = '100%';
    div.style.height = '100%';
    ytMountRef.current.appendChild(div);

    const shouldSendOrigin =
      typeof window !== 'undefined' &&
      window.location.protocol === 'https:' &&
      window.location.hostname !== 'localhost';

    ytPlayerRef.current = new win.YT.Player(div, {
      videoId,
      width: '100%',
      height: '100%',
      playerVars: {
        autoplay: 1,
        playsinline: 1,
        rel: 0,
        modestbranding: 1,
        controls: 0,
        enablejsapi: 1,
        ...(shouldSendOrigin ? { origin: window.location.origin } : {}),
      },
      events: {
        onReady: (ev) => {
          applyTvIframeAttributes(ytMountRef.current);
          try {
            ev.target.unMute();
            ev.target.setVolume(musicVolPctRef.current);
            ev.target.playVideo();
          } catch {
            // navegador pode exigir o clique em Ativar Som do Telão
          }
        },
        onStateChange: (ev) => {
          if (ev.data === 1 && connectedCode) {
            const t = ev.target.getCurrentTime?.();
            if (typeof t === 'number' && Number.isFinite(t)) {
              postToHost(connectedCode, 'TV_TIME', { timeSec: t, status: 'playing' });
            }
          }
        },
      },
    });
    applyTvIframeAttributes(ytMountRef.current);
  };

  // Carrega API oficial do YouTube uma única vez na tela da TV (com polling seguro)
  useEffect(() => {
    if (!connectedCode) return;
    const win = window as unknown as {
      YT?: YTReceiverGlobal;
      onYouTubeIframeAPIReady?: () => void;
    };

    if (win.YT?.Player) {
      if (pendingVideoIdRef.current) {
        mountOrLoadYouTubeVideo(pendingVideoIdRef.current);
      }
      return;
    }

    const prev = win.onYouTubeIframeAPIReady;
    win.onYouTubeIframeAPIReady = () => {
      try {
        if (prev) prev();
      } catch {
        // ignore
      }
      if (pendingVideoIdRef.current) {
        mountOrLoadYouTubeVideo(pendingVideoIdRef.current);
      }
    };

    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      document.head.appendChild(s);
    }

    const pollId = window.setInterval(() => {
      if (win.YT?.Player) {
        window.clearInterval(pollId);
        if (pendingVideoIdRef.current && !ytPlayerRef.current) {
          mountOrLoadYouTubeVideo(pendingVideoIdRef.current);
        }
      }
    }, 250);

    return () => {
      window.clearInterval(pollId);
    };
  }, [connectedCode]);

  // Conexão SSE + Receptor WebRTC da voz vinda do celular
  useEffect(() => {
    if (!connectedCode) return;
    setError(null);

    const es = new EventSource(
      `${APP_CONFIG.API_BASE_URL}/api/tv/${encodeURIComponent(connectedCode)}/events?role=tv`
    );

    const handleOffer = async (sdp: string) => {
      if (typeof RTCPeerConnection === 'undefined') {
        setError('Este navegador da TV não suporta WebRTC para receber o áudio ao vivo do microfone.');
        return;
      }
      if (pcRef.current) {
        try {
          pcRef.current.close();
        } catch {
          // ignore
        }
      }
      pendingIceRef.current = [];
      remoteDescSetRef.current = false;

      const pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      });
      pcRef.current = pc;

      pc.ontrack = (ev) => {
        const stream = ev.streams[0];
        if (voiceAudioRef.current && stream) {
          voiceAudioRef.current.srcObject = stream;
          voiceAudioRef.current.muted = false;
          voiceAudioRef.current.volume = 1.0;
          voiceAudioRef.current.play().catch(() => {});
          setVoiceLive(true);
        }
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          postToHost(connectedCode, 'RTC_ICE', { candidate: ev.candidate.toJSON() });
        }
      };

      await pc.setRemoteDescription(new RTCSessionDescription({ type: 'offer', sdp }));
      remoteDescSetRef.current = true;

      if (pendingIceRef.current.length > 0) {
        const queued = pendingIceRef.current.splice(0, pendingIceRef.current.length);
        for (const cand of queued) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(cand));
          } catch {
            // ignora candidato expirado
          }
        }
      }

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      postToHost(connectedCode, 'RTC_ANSWER', { sdp: answer.sdp, type: answer.type });
    };

    es.onmessage = async (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as TvSyncPayload;
        setError(null);

        if (msg.type === 'LOAD_TRACK') {
          const videoId =
            typeof msg.data?.youtubeVideoId === 'string' ? msg.data.youtubeVideoId : undefined;
          setTrackInfo({
            title: String(msg.data?.title || ''),
            artist: String(msg.data?.artist || ''),
            youtubeVideoId: videoId,
            youtubeSearchMode: msg.data?.youtubeSearchMode === 'karaoke' ? 'karaoke' : 'original',
          });
          setLyric({ current: '', next: '', progress: 0 });
          lyricMotionRef.current = { lineKey: '', baseProgress: 0, ratePerSec: 0, updatedAtMs: performance.now() };
          if (videoId) {
            mountOrLoadYouTubeVideo(videoId);
          }
        } else if (msg.type === 'STATE') {
          if (msg.data?.status === 'playing') {
            isPlayingRef.current = true;
            ytPlayerRef.current?.playVideo();
          }
          if (msg.data?.status === 'paused') {
            isPlayingRef.current = false;
            ytPlayerRef.current?.pauseVideo();
          }
        } else if (msg.type === 'SEEK' && typeof msg.data?.timeSec === 'number') {
          ytPlayerRef.current?.seekTo(msg.data.timeSec, true);
        } else if (msg.type === 'LYRIC') {
          const current = String(msg.data?.current || '');
          const next = String(msg.data?.next || '');
          const progress = Math.max(0, Math.min(1, Number(msg.data?.progress || 0)));
          const nowMs = performance.now();
          const prev = lyricMotionRef.current;

          if (current !== prev.lineKey) {
            lyricMotionRef.current = {
              lineKey: current,
              baseProgress: progress,
              ratePerSec: 0.25,
              updatedAtMs: nowMs,
            };
          } else {
            const dtSec = (nowMs - prev.updatedAtMs) / 1000;
            const estimatedRate =
              dtSec > 0.05 && dtSec < 2.0 && progress >= prev.baseProgress
                ? Math.max(0.05, Math.min(1.25, (progress - prev.baseProgress) / dtSec))
                : prev.ratePerSec;
            lyricMotionRef.current = {
              lineKey: current,
              baseProgress: progress,
              ratePerSec: estimatedRate,
              updatedAtMs: nowMs,
            };
          }

          setLyric((old) =>
            old.current === current && old.next === next && Math.abs(old.progress - progress) < 0.015
              ? old
              : { current, next, progress }
          );
          if (lyricProgressBarRef.current) {
            lyricProgressBarRef.current.style.width = `${Math.round(progress * 100)}%`;
          }
        } else if (msg.type === 'SCORE_LIVE' || msg.type === 'SCORE_FINAL') {
          setLiveScore(Math.round(Number(msg.data?.total || 0)));
        } else if (msg.type === 'TV_MODE') {
          setDisplayMode(msg.data?.mode === 'espelho' ? 'espelho' : 'telao');
        } else if (msg.type === 'TV_MIXER') {
          if (typeof msg.data?.musicVolume === 'number') {
            const volPct = Math.max(0, Math.min(100, Math.round(msg.data.musicVolume * 100)));
            musicVolPctRef.current = volPct;
            ytPlayerRef.current?.setVolume(volPct);
          }
          if (typeof msg.data?.voiceVolume === 'number' && voiceAudioRef.current) {
            voiceAudioRef.current.volume = Math.max(0, Math.min(1, msg.data.voiceVolume));
          }
        } else if (msg.type === 'RTC_OFFER' && typeof msg.data?.sdp === 'string') {
          await handleOffer(msg.data.sdp);
        } else if (msg.type === 'RTC_ICE' && msg.data?.candidate) {
          const cand = msg.data.candidate as RTCIceCandidateInit;
          if (!pcRef.current || !remoteDescSetRef.current) {
            if (pendingIceRef.current.length < 64) {
              pendingIceRef.current.push(cand);
            }
          } else {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(cand));
          }
        } else if (msg.type === 'RTC_STOP') {
          pendingIceRef.current = [];
          remoteDescSetRef.current = false;
          pcRef.current?.close();
          pcRef.current = null;
          setVoiceLive(false);
        }
      } catch {
        // ignora eventos malformados
      }
    };

    es.onerror = () => {
      setError('Aguardando reconexão com a sala do celular...');
    };

    const timeSyncInterval = window.setInterval(() => {
      const player = ytPlayerRef.current;
      if (!player) return;
      try {
        if (player.getPlayerState?.() === 1) {
          isPlayingRef.current = true;
          const t = player.getCurrentTime?.();
          if (typeof t === 'number' && Number.isFinite(t)) {
            postToHost(connectedCode, 'TV_TIME', { timeSec: t, status: 'playing' });
          }
        }
      } catch {
        // ignore
      }
    }, 1000);

    // Interpolação suave da barra de progresso entre pacotes LYRIC de 280ms sem re-renderizar o React
    let rafId: number | null = null;
    const animateLyricBar = () => {
      const bar = lyricProgressBarRef.current;
      const motion = lyricMotionRef.current;
      if (bar && motion.lineKey && isPlayingRef.current && motion.ratePerSec > 0) {
        const elapsedSec = Math.min(0.45, Math.max(0, (performance.now() - motion.updatedAtMs) / 1000));
        const interpolated = Math.max(0, Math.min(1, motion.baseProgress + elapsedSec * motion.ratePerSec));
        bar.style.width = `${(interpolated * 100).toFixed(1)}%`;
      }
      rafId = window.requestAnimationFrame(animateLyricBar);
    };
    rafId = window.requestAnimationFrame(animateLyricBar);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.clearInterval(timeSyncInterval);
      es.close();
      pendingIceRef.current = [];
      remoteDescSetRef.current = false;
      pcRef.current?.close();
      pcRef.current = null;
      try {
        ytPlayerRef.current?.destroy();
      } catch {
        // ignore
      }
      ytPlayerRef.current = null;
    };
  }, [connectedCode]);

  const handleUnlockAudio = () => {
    setAudioUnlocked(true);
    if (voiceAudioRef.current) {
      voiceAudioRef.current.muted = false;
      voiceAudioRef.current.play().catch(() => {});
    }
    try {
      ytPlayerRef.current?.unMute();
      ytPlayerRef.current?.setVolume(musicVolPctRef.current);
      ytPlayerRef.current?.playVideo();
    } catch {
      // ignore
    }
  };

  if (!connectedCode) {
    return (
      <div className="min-h-screen bg-[#050814] text-white flex items-center justify-center p-6">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const clean = codeInput.replace(/\D/g, '').slice(0, 4);
            if (clean.length === 4) setConnectedCode(clean);
          }}
          className="w-full max-w-md rounded-3xl bg-[#0F172A] border-2 border-[#00D4FF]/50 p-7 space-y-5 text-center shadow-2xl"
        >
          <Tv className="w-12 h-12 text-[#00D4FF] mx-auto" />
          <div className="space-y-1">
            <h1 className="font-display text-2xl font-black">PiuKê · Telão TV / Projetor</h1>
            <p className="text-xs text-slate-300">
              Digite o código de 4 dígitos mostrado no celular para conectar áudio e vídeo.
            </p>
          </div>
          <input
            type="text"
            inputMode="numeric"
            maxLength={4}
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
            placeholder="0000"
            className="w-full h-16 rounded-2xl bg-[#050814] border-2 border-[#00D4FF] font-mono text-4xl font-black tracking-[0.4em] text-center text-[#FFE600] focus:outline-none"
          />
          <Button3D type="submit" variant="neonBlue" size="lg" className="w-full">
            <Wifi className="w-5 h-5" />
            <span>Conectar Telão</span>
          </Button3D>
        </form>
      </div>
    );
  }

  const reaction = getReactionForScore(liveScore);
  const fillPct = Math.max(0, Math.min(100, Math.round(lyric.progress * 100)));

  return (
    <div className="min-h-screen bg-[#050814] text-white flex flex-col justify-between p-4 sm:p-6 gap-4">
      <audio ref={voiceAudioRef} autoPlay playsInline />

      {/* Topo da TV */}
      <header className="flex items-center justify-between gap-4 bg-[#0F172A] border border-white/15 rounded-2xl px-5 py-3">
        <div className="flex items-center gap-3 min-w-0">
          <PiukeReactionCard reaction={reaction} customMedia={{}} size="sm" />
          <div className="min-w-0">
            <p className="text-xs font-extrabold uppercase tracking-wider text-[#00D4FF]">
              PiuKê Telão · Sala #{connectedCode} ·{' '}
              {displayMode === 'espelho' ? 'Modo Espelho' : 'Modo Telão'}
            </p>
            <h1 className="font-display text-xl sm:text-2xl font-black truncate">
              {trackInfo?.title || 'Aguardando música do celular...'}
            </h1>
            {trackInfo?.artist && (
              <p className="text-xs font-semibold text-slate-400 truncate">{trackInfo.artist}</p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span
            className={`px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 ${
              voiceLive
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                : 'bg-white/10 text-slate-300'
            }`}
          >
            <Mic className="w-4 h-4" />
            <span>{voiceLive ? 'Voz ao vivo na TV' : 'Aguardando voz'}</span>
          </span>
          <div className="px-4 py-1.5 rounded-xl bg-[#FFE600] text-[#0F172A] font-mono text-2xl font-black tabular-nums flex items-center gap-1.5">
            <Sparkles className="w-5 h-5" />
            <span>{liveScore} pts</span>
          </div>
        </div>
      </header>

      {/* Botão obrigatório de 1 clique para o navegador da TV liberar áudio */}
      {!audioUnlocked && (
        <div className="rounded-3xl bg-[#FFE600] text-[#0F172A] p-4 flex flex-wrap items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-2.5 font-extrabold text-sm">
            <Volume2 className="w-6 h-6 shrink-0" />
            <span>Toque uma vez para liberar o som da música e do microfone na TV</span>
          </div>
          <Button3D type="button" variant="darkBadge" size="md" onClick={handleUnlockAudio}>
            Ativar Som do Telão
          </Button3D>
        </div>
      )}

      {!webrtcSupported && (
        <div className="rounded-2xl bg-amber-500/15 border border-amber-400/40 px-4 py-2.5 text-xs font-bold text-amber-200 text-center">
          Este navegador da TV não suporta WebRTC: a música e a letra vão aparecer aqui, mas o áudio do microfone ao vivo precisa de um navegador moderno (Chrome, Edge, Safari ou Firefox).
        </div>
      )}

      {error && <p className="text-xs text-amber-300 font-bold text-center">{error}</p>}

      {/* Palco Principal da TV */}
      <main
        className={`flex-1 grid gap-4 items-center ${
          displayMode === 'espelho' ? 'grid-cols-1 lg:grid-cols-12' : 'grid-cols-1'
        }`}
      >
        <div
          className={`relative rounded-3xl overflow-hidden bg-black border-2 border-[#00D4FF]/40 ${
            displayMode === 'espelho'
              ? 'lg:col-span-6 aspect-video'
              : trackInfo?.youtubeSearchMode === 'karaoke'
                ? 'w-full max-w-6xl mx-auto aspect-video max-h-[72vh]'
                : 'w-full max-w-5xl mx-auto aspect-video max-h-[54vh]'
          }`}
        >
          <div ref={ytMountRef} className="w-full h-full" />
          {!trackInfo?.youtubeVideoId && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center p-6 bg-gradient-to-br from-[#0F172A] to-[#050814]">
              <Tv className="w-12 h-12 text-[#00D4FF]/70" />
              <p className="font-display text-xl font-black text-white">
                Telão pronto para cantar!
              </p>
              <p className="text-xs text-slate-400 max-w-sm">
                Escolha uma música no celular. O vídeo e a sua voz sairão sincronizados aqui na TV.
              </p>
            </div>
          )}
        </div>

        {/* Legenda Gigante (mostrada automaticamente no modo Original ou Espelho) */}
        {(trackInfo?.youtubeSearchMode !== 'karaoke' || displayMode === 'espelho') && (
          <div
            className={`rounded-3xl bg-[#0F172A] border-2 border-white/10 p-6 text-center space-y-3 ${
              displayMode === 'espelho' ? 'lg:col-span-6' : 'w-full max-w-5xl mx-auto'
            }`}
          >
            <p className="font-display text-3xl sm:text-5xl font-black text-[#FFE600] leading-tight">
              {lyric.current || 'Solta a voz no microfone!'}
            </p>
            {lyric.current && (
              <div className="w-full max-w-xl mx-auto h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  ref={lyricProgressBarRef}
                  className="h-full bg-gradient-to-r from-[#00D4FF] to-[#FFE600]"
                  style={{ width: `${fillPct}%` }}
                />
              </div>
            )}
            {lyric.next && (
              <p className="font-display text-xl sm:text-2xl font-bold text-slate-300">
                {lyric.next}
              </p>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
