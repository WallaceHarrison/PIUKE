import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileEdit,
  Flag,
  Loader2,
  Mic,
  MicOff,
  Music2,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Tv,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import {
  Difficulty,
  DIFFICULTY_LABELS,
  getReactionForScore,
} from '../config/piukeConfig';
import {
  isPhaseRemovalSupported,
  YOUTUBE_PHASE_BLOCKED_TOOLTIP,
} from '../audio/phaseVocalRemover';
import {
  DualStemUrls,
  PreloadedTrackMeta,
  QueuePreloadCandidate,
  useDualStemPlayer,
  useQueuePreloader,
} from '../hooks/useDualStemPlayer';
import { fetchYouTubeSyncedCaptions, generateLyricsWithGemini } from '../services/apiClient';
import {
  evaluateSyncDurationWarning,
  loadTrackLyricOffset,
  LyricsSource,
  MAX_DURATION_SECONDS,
  saveTrackLyricOffset,
  transcribeLyricsWithGroq,
} from '../services/lyricsEngine';
import {
  encodeAudioToMono8kWavBase64,
  getCachedTrack,
  processAudioInChunks,
  ProcessedChunk,
  SeparationProgress,
  setCachedTrack,
} from '../utils/audioSeparator';
import { DemoSongDefinition, synthesizeDemoAudioBuffer } from '../utils/demoTracks';
import {
  enrichLyricsWithWordTimings,
  formatLyricsToLRC,
  LyricLine,
  parseLRC,
  plainTextToSyncedLyrics,
} from '../utils/lrclib';
import {
  createDualVocalChain,
  VocalChainControls,
} from '../utils/vocalAudioChain';
import {
  computeKaraokeScore,
  computeYoutubeMicScore,
  detectPitchYIN,
  freqToMidi,
  PitchFrame,
  ScoreBreakdown,
} from '../utils/yinPitch';
import {
  AutoSyncState,
  calibrateWithOneTap,
  computeKaraokeVisualCue,
  requestAiYoutubeSync,
  resolveAutomaticSync,
  SmoothMediaClock,
} from '../services/autoSyncService';
import { TvBridgeClient, TvConnectionStatus, TvDisplayMode } from '../services/tvSync';
import { CustomMediaSlot } from '../utils/customMediaStore';
import { KaraokeLyricsView } from './KaraokeLyricsView';
import { MelodyCanvas } from './MelodyCanvas';
import { getReactionById, PiukeReactionCard } from './PiukeMascot';
import { Button3D } from './ui/DuolingoPrimitives';

export interface ActiveSongItem {
  key: string;
  title: string;
  artist: string;
  sourceType: 'demo' | 'file' | 'youtube';
  demoTrack?: DemoSongDefinition;
  file?: File;
  youtubeVideoId?: string;
  youtubeThumbnail?: string;
  youtubeSearchMode?: 'karaoke' | 'original';
  cloudStems?: DualStemUrls;
  lyrics: LyricLine[];
  plainLyrics?: string;
  lyricsSource?: LyricsSource;
  durationSec?: number;
  lrclibDurationSec?: number;
  syncWarning?: boolean;
  syncDiffSec?: number;
  artworkUrl?: string;
  requestedBy?: string;
  partyItemId?: string;
}

interface KaraokeStageProps {
  song: ActiveSongItem;
  authToken: string;
  difficulty: Difficulty;
  onDifficultyChange: (d: Difficulty) => void;
  planSummaryText: string;
  tvBridge: TvBridgeClient;
  tvStatus: TvConnectionStatus;
  onOpenTvModal: () => void;
  customMedia: Partial<Record<CustomMediaSlot, string>>;
  nextQueueSong?: QueuePreloadCandidate | null;
  onPreloadedTrackMeta?: (key: string, meta: PreloadedTrackMeta) => void;
  onUpdateSongLyrics?: (
    songKey: string,
    lyrics: LyricLine[],
    plainLyrics?: string
  ) => void;
  onExit: () => void;
  onFinish: (score: ScoreBreakdown) => void;
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  setVolume?: (volume: number) => void;
  mute?: () => void;
  unMute?: () => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  destroy: () => void;
}

interface YTGlobal {
  Player: new (
    element: HTMLElement,
    options: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (ev: { target: YTPlayerInstance }) => void;
        onStateChange?: (ev: { data: number; target: YTPlayerInstance }) => void;
        onError?: (ev: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
}

declare global {
  interface Window {
    YT?: YTGlobal;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YTGlobal> | null = null;

function applyYoutubeIframeAttributes(container: HTMLElement | null): HTMLIFrameElement | null {
  const iframe = container?.querySelector('iframe') ?? null;
  if (iframe) {
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    iframe.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
  }
  return iframe;
}

function loadYouTubeIframeApi(): Promise<YTGlobal> {
  if (typeof window !== 'undefined' && window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<YTGlobal>((resolve, reject) => {
    let settled = false;
    let pollIntervalId: number | null = null;
    let timeoutId: number | null = null;

    const cleanup = () => {
      if (pollIntervalId !== null) {
        window.clearInterval(pollIntervalId);
        pollIntervalId = null;
      }
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    const resolveOnce = (yt: YTGlobal) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(yt);
    };

    const rejectOnce = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      ytApiPromise = null;
      reject(error);
    };

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      try {
        if (prevCallback) prevCallback();
      } catch {
        // ignora erro em callback anterior
      }
      if (window.YT?.Player) {
        resolveOnce(window.YT);
      }
    };

    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        script.remove();
        rejectOnce(new Error('Não foi possível carregar a API oficial do YouTube.'));
      };
      document.head.appendChild(script);
    }

    pollIntervalId = window.setInterval(() => {
      if (window.YT?.Player) {
        resolveOnce(window.YT);
      }
    }, 200);

    timeoutId = window.setTimeout(() => {
      if (window.YT?.Player) {
        resolveOnce(window.YT);
      } else {
        rejectOnce(new Error('Tempo esgotado (8s) ao carregar a API oficial do YouTube.'));
      }
    }, 8000);
  });

  return ytApiPromise;
}

function formatClock(sec: number): string {
  const clamped = Math.max(0, Math.floor(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

interface MixerModePrefs {
  partyTvMode: boolean;
  tvOffsetMs: number;
  normalOffsetMs: number;
  musicVolume: number;
  noisyRoomSuppression: boolean;
}

const MIXER_PREFS_STORAGE_KEY = 'piuke_mixer_prefs_v1';

function loadMixerPrefs(): MixerModePrefs {
  try {
    const raw = localStorage.getItem(MIXER_PREFS_STORAGE_KEY);
    if (!raw) {
      return {
        partyTvMode: false,
        tvOffsetMs: 220,
        normalOffsetMs: 0,
        musicVolume: 0.75,
        noisyRoomSuppression: false,
      };
    }
    const parsed = JSON.parse(raw) as Partial<MixerModePrefs>;
    return {
      partyTvMode: Boolean(parsed.partyTvMode),
      tvOffsetMs:
        typeof parsed.tvOffsetMs === 'number' && Number.isFinite(parsed.tvOffsetMs)
          ? Math.max(-300, Math.min(400, parsed.tvOffsetMs))
          : 220,
      normalOffsetMs:
        typeof parsed.normalOffsetMs === 'number' && Number.isFinite(parsed.normalOffsetMs)
          ? Math.max(-300, Math.min(400, parsed.normalOffsetMs))
          : 0,
      musicVolume:
        typeof parsed.musicVolume === 'number' && Number.isFinite(parsed.musicVolume)
          ? Math.max(0, Math.min(1, parsed.musicVolume))
          : 0.75,
      noisyRoomSuppression: Boolean(parsed.noisyRoomSuppression),
    };
  } catch {
    return {
      partyTvMode: false,
      tvOffsetMs: 220,
      normalOffsetMs: 0,
      musicVolume: 0.75,
      noisyRoomSuppression: false,
    };
  }
}

function saveMixerPrefs(prefs: MixerModePrefs): void {
  try {
    localStorage.setItem(MIXER_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignora quota do localStorage
  }
}

export function KaraokeStage({
  song,
  authToken,
  difficulty,
  onDifficultyChange,
  planSummaryText,
  tvBridge,
  tvStatus,
  onOpenTvModal,
  customMedia,
  nextQueueSong,
  onPreloadedTrackMeta,
  onUpdateSongLyrics,
  onExit,
  onFinish,
}: KaraokeStageProps) {
  const hasCloudStems = Boolean(song.cloudStems?.instrumentalUrl);
  const isYoutube =
    song.sourceType === 'youtube' && Boolean(song.youtubeVideoId) && !hasCloudStems;
  const hasYoutubeVisual = Boolean(song.youtubeVideoId) && (isYoutube || hasCloudStems);
  const isKaraokeVideoTab = isYoutube && song.youtubeSearchMode === 'karaoke';
  const isOriginalVideoTab = isYoutube && song.youtubeSearchMode === 'original';

  // Letra ao vivo no palco (pode ser gerada com IA ou editada sem reiniciar a música)
  const [stageLyrics, setStageLyrics] = useState<LyricLine[]>(song.lyrics);
  const [stagePlainLyrics, setStagePlainLyrics] = useState<string>(song.plainLyrics || '');
  const [karaokeExtraLyricsVisible, setKaraokeExtraLyricsVisible] = useState(false);
  const [aiGeneratingLyrics, setAiGeneratingLyrics] = useState(false);
  const [aiLyricsError, setAiLyricsError] = useState<string | null>(null);
  const [showLyricsModal, setShowLyricsModal] = useState(false);
  const [lyricsDraftText, setLyricsDraftText] = useState('');
  const [customAiPrompt, setCustomAiPrompt] = useState('');

  // Voz guia original (0% padrão = karaokê puro; pode subir até 100% em nuvem/arquivos locais/demo)
  const [guideVocalVolume, setGuideVocalVolume] = useState(0);
  // Modo Turbo Sem Voz (Cancelamento de Fase < 135 Hz) para streams diretos / arquivos locais
  const [turboPhaseStrength, setTurboPhaseStrength] = useState(0);
  // Modo Foco na Letra (minimiza vídeo YouTube e expande painel de 4 linhas)
  const [focusMode, setFocusMode] = useState(false);
  // Notas de Ouro (>= 85% de precisão sustentada por > 1.5s -> bônus 2x)
  const [goldenNoteActive, setGoldenNoteActive] = useState(false);
  const [goldenBonusPoints, setGoldenBonusPoints] = useState(0);

  const [stagePhase, setStagePhase] = useState<'preparing' | 'ready' | 'error'>(
    isYoutube || hasCloudStems ? 'ready' : 'preparing'
  );
  const [prepError, setPrepError] = useState<string | null>(null);
  const [ytReady, setYtReady] = useState(false);
  const [ytEmbedError, setYtEmbedError] = useState<string | null>(null);
  const [ytLoadingStage, setYtLoadingStage] = useState<
    'Carregando API do YouTube...' | 'Montando player...' | 'Aguardando vídeo...'
  >('Carregando API do YouTube...');
  const [ytUseFallbackIframe, setYtUseFallbackIframe] = useState(false);
  const [sepProgress, setSepProgress] = useState<SeparationProgress | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [durationSec, setDurationSec] = useState(song.durationSec || (isYoutube ? 210 : 34));
  const [liveScore, setLiveScore] = useState<ScoreBreakdown>({
    total: 0,
    pitchAccuracy: 0,
    rhythmPresence: 0,
    stability: 0,
  });

  // Auto-Sync determinístico (Memória Coletiva Backend + LocalStorage + Heurística de Duração + 1 Toque)
  const [syncState, setSyncState] = useState<AutoSyncState>({
    videoId: isYoutube ? song.youtubeVideoId || null : null,
    offsetSec: 0,
    source: isYoutube ? 'duration-heuristic' : 'local-onnx-exact',
    confidenceSamples: isYoutube ? 0 : 999,
    preferVideoNativeLyrics: false,
    needsOneTapPrompt: false,
  });
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [aiSyncing, setAiSyncing] = useState(false);

  const initialMixerPrefs = useMemo(() => loadMixerPrefs(), []);

  const [lyricOffsetSec, setLyricOffsetSec] = useState<number>(() =>
    loadTrackLyricOffset(song.key)
  );
  const [partyTvMode, setPartyTvMode] = useState<boolean>(initialMixerPrefs.partyTvMode);
  const [savedTvOffsetMs, setSavedTvOffsetMs] = useState<number>(initialMixerPrefs.tvOffsetMs);
  const [savedNormalOffsetMs, setSavedNormalOffsetMs] = useState<number>(
    initialMixerPrefs.normalOffsetMs
  );
  const [micOffsetMs, setMicOffsetMs] = useState<number>(
    initialMixerPrefs.partyTvMode
      ? initialMixerPrefs.tvOffsetMs
      : initialMixerPrefs.normalOffsetMs
  );
  const [showCalibration, setShowCalibration] = useState(false);

  // Cadeia Vocal Profissional (inicia MUDA no alto-falante local para eliminar microfonia; YIN segue 100% ativo)
  const [voiceMonitorEnabled, setVoiceMonitorEnabled] = useState(false);
  const [tvAudioOnly, setTvAudioOnly] = useState(false);
  const [tvDisplayMode, setTvDisplayMode] = useState<TvDisplayMode>('telao');
  const [voiceVolume, setVoiceVolume] = useState(initialMixerPrefs.partyTvMode ? 0.5 : 0.85);
  const [musicVolume, setMusicVolume] = useState<number>(initialMixerPrefs.musicVolume);
  const [echoAmount, setEchoAmount] = useState(initialMixerPrefs.partyTvMode ? 0 : 0.2);
  const [noisyRoomSuppression, setNoisyRoomSuppression] = useState<boolean>(
    initialMixerPrefs.noisyRoomSuppression
  );
  const [latencyWarning, setLatencyWarning] = useState<string | null>(null);

  const [micState, setMicState] = useState<'idle' | 'active' | 'denied'>('idle');
  const [micLevelPct, setMicLevelPct] = useState(0);
  const [currentSingerMidi, setCurrentSingerMidi] = useState<number | null>(null);
  const [referenceTrack, setReferenceTrack] = useState<PitchFrame[]>([]);
  const [replayedNotice, setReplayedNotice] = useState(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const musicGainRef = useRef<GainNode | null>(null);
  const guideVocalGainRef = useRef<GainNode | null>(null);
  const localStageOutGainRef = useRef<GainNode | null>(null);
  const tvExternalConnectedNodeRef = useRef<GainNode | null>(null);
  const decodedAudioRef = useRef<AudioBuffer | null>(null);
  const vocalChainRef = useRef<VocalChainControls | null>(null);
  const smoothClockRef = useRef<SmoothMediaClock>(new SmoothMediaClock());

  const chunksRef = useRef<ProcessedChunk[]>([]);
  const scheduledChunkIndicesRef = useRef<Set<number>>(new Set());
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const referenceTrackRef = useRef<PitchFrame[]>([]);
  const singerSamplesRef = useRef<PitchFrame[]>([]);

  const ytContainerRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const ytReloadFnRef = useRef<(() => void) | null>(null);

  const playbackOffsetRef = useRef(0);
  const ctxStartTimeRef = useRef(0);
  const currentTimeRef = useRef(0);
  const isPlayingRef = useRef(false);
  const durationRef = useRef(durationSec);
  const difficultyRef = useRef(difficulty);
  const micOffsetMsRef = useRef(micOffsetMs);
  const partyTvModeRef = useRef(partyTvMode);
  const voiceVolumeRef = useRef(voiceVolume);
  const musicVolumeRef = useRef(musicVolume);
  const echoAmountRef = useRef(echoAmount);
  const noisyRoomSuppressionRef = useRef(noisyRoomSuppression);
  const guideVocalVolumeRef = useRef(guideVocalVolume);
  const tvAudioOnlyRef = useRef(tvAudioOnly);
  const tvDisplayModeRef = useRef(tvDisplayMode);
  const userDisabledTvAudioRef = useRef(false);
  const aiSyncedVideoKeyRef = useRef<string | null>(null);
  const ytCaptionsCheckedKeyRef = useRef<string | null>(null);
  const lastTvTimeSyncMsRef = useRef(0);

  const micTimeBufRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const lastSampleTimeRef = useRef(-1);
  const lastScoreUpdateRef = useRef(0);
  const lastSentLyricIdxRef = useRef(-1);
  const lastTvLyricPushRef = useRef(0);
  const finishedRef = useRef(false);

  // Refs de Notas de Ouro (evita re-renders a 60fps; só dispara setState quando status/pontos mudam)
  const goldenStreakMsRef = useRef(0);
  const goldenMissMsRef = useRef(0);
  const goldenBonusPointsRef = useRef(0);
  const goldenActiveRef = useRef(false);
  const goldenLastIntRef = useRef(0);
  const lastRafPerfRef = useRef(0);
  const lastUiClockUpdateRef = useRef(0);
  const lastMicUiUpdateRef = useRef(0);
  const lastMicLevelSentRef = useRef(-1);
  const lastMidiSentRef = useRef<number | null>(null);
  const stageLyricsRef = useRef<LyricLine[]>(stageLyrics);
  stageLyricsRef.current = stageLyrics;
  const syncStateRef = useRef<AutoSyncState>(syncState);
  syncStateRef.current = syncState;
  const lyricOffsetSecRef = useRef<number>(lyricOffsetSec);
  lyricOffsetSecRef.current = lyricOffsetSec;

  const firstStageLyricText = stageLyrics[0]?.text ?? '';
  const firstStageLyricTimeSec = stageLyrics[0]?.timeSec ?? null;

  // Resolve sincronia automática (cache 0ms primeiro; se vídeo inédito no YouTube, Gemini 3.5 Flash-Lite analisa 1x e salva em cache)
  useEffect(() => {
    let cancelled = false;
    setSyncNotice(null);
    setAiSyncing(false);

    const runSync = async () => {
      const resolved = await resolveAutomaticSync({
        mode: isYoutube ? 'youtube' : 'local',
        videoId: song.youtubeVideoId ?? null,
        youtubeDurationSec: song.durationSec ?? null,
        lrclibDurationSec: song.lrclibDurationSec ?? null,
      });

      if (cancelled) return;
      setSyncState(resolved);

      const needsAiCheck =
        isYoutube &&
        !isKaraokeVideoTab &&
        Boolean(song.youtubeVideoId) &&
        firstStageLyricTimeSec !== null &&
        firstStageLyricText.length > 0 &&
        (resolved.source === 'duration-heuristic' || resolved.source === 'needs-one-tap');

      if (!needsAiCheck || !song.youtubeVideoId) return;

      const aiSyncKey = `${song.youtubeVideoId}::${firstStageLyricTimeSec}`;
      if (aiSyncedVideoKeyRef.current === aiSyncKey) return;
      aiSyncedVideoKeyRef.current = aiSyncKey;

      setAiSyncing(true);
      try {
        const aiResult = await requestAiYoutubeSync({
          videoId: song.youtubeVideoId,
          firstLyricText: firstStageLyricText,
          firstLyricTimeSec: firstStageLyricTimeSec,
          durationSec: song.durationSec || durationRef.current || 210,
          token: authToken,
        });
        if (!cancelled && aiResult) {
          setSyncState(aiResult);
          setLyricOffsetSec(0);
          setSyncNotice('Entrada sincronizada pela IA e salva para as próximas vezes!');
          window.setTimeout(() => {
            if (!cancelled) setSyncNotice(null);
          }, 3600);
        }
      } finally {
        if (!cancelled) {
          setAiSyncing(false);
        }
      }
    };

    runSync();

    return () => {
      cancelled = true;
    };
  }, [
    authToken,
    firstStageLyricText,
    firstStageLyricTimeSec,
    isKaraokeVideoTab,
    isYoutube,
    song.durationSec,
    song.lrclibDurationSec,
    song.youtubeVideoId,
  ]);

  // Aba "Vídeo Original": prioridade máxima para a legenda cronometrada real do próprio vídeo (json3 + revisão Gemini usando LRCLIB como referência)
  useEffect(() => {
    if (!isOriginalVideoTab || !song.youtubeVideoId || !authToken) return;
    if (ytCaptionsCheckedKeyRef.current === song.key) return;
    ytCaptionsCheckedKeyRef.current = song.key;

    let cancelled = false;
    setAiSyncing(true);

    fetchYouTubeSyncedCaptions(authToken, {
      videoId: song.youtubeVideoId,
      title: song.title,
      artist: song.artist,
      plainLyrics: song.plainLyrics,
    })
      .then((res) => {
        if (cancelled || !res.found || !res.lines || res.lines.length === 0) return;
        const resolvedDur = durationRef.current || song.durationSec || 210;
        const enriched = enrichLyricsWithWordTimings(res.lines, resolvedDur);
        setStageLyrics(enriched);
        setStagePlainLyrics(res.plainText || enriched.map((l) => l.text).join('\n'));
        setLyricOffsetSec(0);
        saveTrackLyricOffset(song.key, 0);
        setSyncState((prev) => ({
          ...prev,
          offsetSec: 0,
          preferVideoNativeLyrics: false,
          needsOneTapPrompt: false,
        }));
        onUpdateSongLyrics?.(song.key, enriched, res.plainText);
        setSyncNotice(
          res.polished
            ? `Legenda real do vídeo revisada pelo Gemini (${enriched.length} versos)!`
            : `Legenda sincronizada pelo vídeo real do YouTube (${enriched.length} versos)!`
        );
        window.setTimeout(() => {
          if (!cancelled) setSyncNotice(null);
        }, 3800);
      })
      .finally(() => {
        if (!cancelled) setAiSyncing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    authToken,
    isOriginalVideoTab,
    onUpdateSongLyrics,
    song.artist,
    song.durationSec,
    song.key,
    song.plainLyrics,
    song.title,
    song.youtubeVideoId,
  ]);

  // Atualiza letra local do palco e restaura offset salvo ao trocar de faixa (não reinicia o áudio ao editar letra)
  useEffect(() => {
    setStageLyrics(song.lyrics);
    setStagePlainLyrics(song.plainLyrics || '');
    setKaraokeExtraLyricsVisible(false);
    setAiLyricsError(null);
    setGuideVocalVolume(0);
    setTurboPhaseStrength(0);
    setFocusMode(false);
    setLyricOffsetSec(loadTrackLyricOffset(song.key));
    userDisabledTvAudioRef.current = false;
    goldenStreakMsRef.current = 0;
    goldenMissMsRef.current = 0;
    goldenBonusPointsRef.current = 0;
    goldenActiveRef.current = false;
    goldenLastIntRef.current = 0;
    setGoldenNoteActive(false);
    setGoldenBonusPoints(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [song.key]);

  // Pré-carregamento silencioso em memória (capa iTunes + letra multi-fonte) da próxima faixa da fila
  useQueuePreloader({
    nextSong: nextQueueSong ?? null,
    progressRatio01: durationSec > 0 ? currentTime / durationSec : 0,
    isPlaying,
    onPreloaded: onPreloadedTrackMeta,
  });

  const lyricTimesSec = useMemo(
    () => stageLyrics.map((l) => l.timeSec),
    [stageLyrics]
  );
  const lyricTimesRef = useRef<number[]>(lyricTimesSec);

  useEffect(() => {
    lyricTimesRef.current = lyricTimesSec;
  }, [lyricTimesSec]);

  useEffect(() => {
    difficultyRef.current = difficulty;
  }, [difficulty]);

  useEffect(() => {
    micOffsetMsRef.current = micOffsetMs;
  }, [micOffsetMs]);

  useEffect(() => {
    durationRef.current = durationSec;
  }, [durationSec]);

  useEffect(() => {
    partyTvModeRef.current = partyTvMode;
    saveMixerPrefs({
      partyTvMode,
      tvOffsetMs: savedTvOffsetMs,
      normalOffsetMs: savedNormalOffsetMs,
      musicVolume,
      noisyRoomSuppression,
    });
  }, [partyTvMode, savedTvOffsetMs, savedNormalOffsetMs, musicVolume, noisyRoomSuppression]);

  useEffect(() => {
    voiceVolumeRef.current = voiceVolume;
    if (tvStatus === 'connected') {
      tvBridge.send('TV_MIXER', {
        musicVolume: musicVolumeRef.current,
        voiceVolume: Math.min(1, voiceVolume),
      });
    }
  }, [tvBridge, tvStatus, voiceVolume]);

  useEffect(() => {
    musicVolumeRef.current = musicVolume;
    const ctx = audioCtxRef.current;
    const musicGain = musicGainRef.current;
    if (ctx && musicGain) {
      musicGain.gain.setTargetAtTime(musicVolume, ctx.currentTime, 0.03);
    }
    if (isYoutube && !tvAudioOnlyRef.current) {
      try {
        ytPlayerRef.current?.setVolume?.(Math.round(musicVolume * 100));
      } catch {
        // player ainda inicializando
      }
    }
    if (tvStatus === 'connected') {
      tvBridge.send('TV_MIXER', {
        musicVolume,
        voiceVolume: Math.min(1, voiceVolumeRef.current),
      });
    }
  }, [isYoutube, musicVolume, tvBridge, tvStatus]);

  useEffect(() => {
    tvAudioOnlyRef.current = tvAudioOnly;
  }, [tvAudioOnly]);

  useEffect(() => {
    tvDisplayModeRef.current = tvDisplayMode;
  }, [tvDisplayMode]);

  useEffect(() => {
    echoAmountRef.current = echoAmount;
  }, [echoAmount]);

  useEffect(() => {
    noisyRoomSuppressionRef.current = noisyRoomSuppression;
  }, [noisyRoomSuppression]);

  useEffect(() => {
    guideVocalVolumeRef.current = guideVocalVolume;
    const ctx = audioCtxRef.current;
    const gainNode = guideVocalGainRef.current;
    if (ctx && gainNode) {
      gainNode.gain.setTargetAtTime(guideVocalVolume, ctx.currentTime, 0.03);
    }
  }, [guideVocalVolume]);

  // Aplica controles do Mixer na cadeia vocal dupla em tempo real
  useEffect(() => {
    vocalChainRef.current?.setMonitorEnabled(voiceMonitorEnabled);
  }, [voiceMonitorEnabled]);

  useEffect(() => {
    vocalChainRef.current?.setMicVolume(voiceVolume);
  }, [voiceVolume]);

  useEffect(() => {
    vocalChainRef.current?.setEchoAmount(echoAmount);
  }, [echoAmount]);

  useEffect(() => {
    vocalChainRef.current?.setGateThreshold(partyTvMode ? 0.03 : 0.015);
  }, [partyTvMode]);

  const stopScheduledAudio = useCallback(() => {
    for (const node of activeSourcesRef.current) {
      try {
        node.onended = null;
        node.stop();
        node.disconnect();
      } catch {
        // node already stopped
      }
    }
    activeSourcesRef.current = [];
    scheduledChunkIndicesRef.current.clear();
  }, []);

  const syncLocalAudioRoutingForTv = useCallback(
    (routeOnlyToTv: boolean) => {
      const ctx = audioCtxRef.current;
      const localOut = localStageOutGainRef.current;
      const musicGain = musicGainRef.current;
      const guideGain = guideVocalGainRef.current;
      const tvExtInput = vocalChainRef.current?.getTvExternalInputNode() ?? null;

      if (isYoutube) {
        try {
          if (routeOnlyToTv) {
            ytPlayerRef.current?.mute?.();
          } else {
            ytPlayerRef.current?.unMute?.();
            ytPlayerRef.current?.setVolume?.(Math.round(musicVolumeRef.current * 100));
          }
        } catch {
          // player ainda inicializando
        }
        return;
      }

      if (!hasCloudStems && ctx && localOut) {
        if (routeOnlyToTv && tvExtInput) {
          // MP3 local ou faixa demo: silencia no celular e encaminha instrumental + voz guia junto da voz no stream WebRTC da TV
          localOut.gain.setTargetAtTime(0.0, ctx.currentTime, 0.02);
          if (tvExternalConnectedNodeRef.current !== tvExtInput) {
            if (tvExternalConnectedNodeRef.current) {
              try {
                musicGain?.disconnect(tvExternalConnectedNodeRef.current);
              } catch {}
              try {
                guideGain?.disconnect(tvExternalConnectedNodeRef.current);
              } catch {}
            }
            try {
              musicGain?.connect(tvExtInput);
            } catch {}
            try {
              guideGain?.connect(tvExtInput);
            } catch {}
            tvExternalConnectedNodeRef.current = tvExtInput;
          }
        } else {
          localOut.gain.setTargetAtTime(1.0, ctx.currentTime, 0.02);
          if (tvExternalConnectedNodeRef.current) {
            try {
              musicGain?.disconnect(tvExternalConnectedNodeRef.current);
            } catch {}
            try {
              guideGain?.disconnect(tvExternalConnectedNodeRef.current);
            } catch {}
            tvExternalConnectedNodeRef.current = null;
          }
        }
      }
    },
    [hasCloudStems, isYoutube]
  );

  const stopMicrophone = useCallback(() => {
    tvBridge.stopVoiceStream(false);
    if (tvExternalConnectedNodeRef.current) {
      try {
        musicGainRef.current?.disconnect(tvExternalConnectedNodeRef.current);
      } catch {}
      try {
        guideVocalGainRef.current?.disconnect(tvExternalConnectedNodeRef.current);
      } catch {}
      tvExternalConnectedNodeRef.current = null;
    }
    if (vocalChainRef.current) {
      vocalChainRef.current.destroy();
      vocalChainRef.current = null;
    }
    micTimeBufRef.current = null;
  }, [tvBridge]);

  const initMicrophone = useCallback(async (overrideNoisyRoom?: boolean) => {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }
    if (vocalChainRef.current) {
      setMicState('active');
      return;
    }
    try {
      const isParty = partyTvModeRef.current;
      const useNoisySuppression =
        typeof overrideNoisyRoom === 'boolean'
          ? overrideNoisyRoom
          : noisyRoomSuppressionRef.current;
      // Regra anti-microfonia: retorno local NUNCA liga sozinho ao abrir a música (YIN continua 100% ativo)
      const chain = await createDualVocalChain(ctx, {
        initialMonitorEnabled: false,
        noisyRoomSuppression: useNoisySuppression,
      });
      vocalChainRef.current = chain;
      micTimeBufRef.current = new Float32Array(
        new ArrayBuffer(chain.analyserDryForYin.fftSize * 4)
      );

      setVoiceMonitorEnabled(false);
      chain.setMicVolume(voiceVolumeRef.current);
      chain.setEchoAmount(echoAmountRef.current);
      chain.setGateThreshold(isParty ? 0.03 : 0.015);
      if (tvAudioOnlyRef.current) {
        chain.setTvStreamEnabled(true);
      }
      setMicState('active');

      const warning = await chain.getLatencyWarning();
      setLatencyWarning(warning);
    } catch {
      setMicState('denied');
    }
  }, []);

  const syncFullStateToTv = useCallback(
    async (enableVoiceStream: boolean) => {
      tvBridge.send('LOAD_TRACK', {
        title: song.title,
        artist: song.artist,
        youtubeVideoId: song.youtubeVideoId,
        youtubeSearchMode: song.youtubeSearchMode || (isKaraokeVideoTab ? 'karaoke' : 'original'),
      });
      tvBridge.send('TV_MODE', { mode: tvDisplayModeRef.current });
      tvBridge.send('TV_MIXER', {
        musicVolume: musicVolumeRef.current,
        voiceVolume: Math.min(1, voiceVolumeRef.current),
      });
      tvBridge.send('STATE', {
        status: isPlayingRef.current ? 'playing' : 'paused',
        title: song.title,
        artist: song.artist,
        timeSec: currentTimeRef.current,
      });
      if (currentTimeRef.current > 0.4) {
        tvBridge.send('SEEK', { timeSec: currentTimeRef.current });
      }

      if (enableVoiceStream) {
        await initMicrophone();
        const chain = vocalChainRef.current;
        if (!chain) return;
        setVoiceMonitorEnabled(false);
        chain.setTvStreamEnabled(true);
        syncLocalAudioRoutingForTv(true);
        const stream = chain.getProcessedTvStream();
        if (stream) {
          await tvBridge.startVoiceStream(stream);
        }
      }
    },
    [
      initMicrophone,
      isKaraokeVideoTab,
      song.artist,
      song.title,
      song.youtubeSearchMode,
      song.youtubeVideoId,
      syncLocalAudioRoutingForTv,
      tvBridge,
    ]
  );

  const handleToggleTvAudioOnly = useCallback(async () => {
    if (tvStatus !== 'connected') {
      onOpenTvModal();
      return;
    }
    const next = !tvAudioOnly;
    if (next) {
      userDisabledTvAudioRef.current = false;
      setTvAudioOnly(true);
      tvAudioOnlyRef.current = true;
      setVoiceMonitorEnabled(false);
      await syncFullStateToTv(true);
      setSyncNotice(
        isYoutube
          ? 'Áudio só na TV ativo: celular mudo e voz ao vivo na TV!'
          : 'Áudio só na TV ativo: instrumental local e voz enviados para a TV!'
      );
      window.setTimeout(() => setSyncNotice(null), 3400);
    } else {
      userDisabledTvAudioRef.current = true;
      setTvAudioOnly(false);
      tvAudioOnlyRef.current = false;
      vocalChainRef.current?.setTvStreamEnabled(false);
      tvBridge.stopVoiceStream(true);
      syncLocalAudioRoutingForTv(false);
    }
  }, [isYoutube, onOpenTvModal, syncFullStateToTv, syncLocalAudioRoutingForTv, tvAudioOnly, tvBridge, tvStatus]);

  const handleChangeTvDisplayMode = useCallback(
    (mode: TvDisplayMode) => {
      setTvDisplayMode(mode);
      tvDisplayModeRef.current = mode;
      tvBridge.send('TV_MODE', { mode });
    },
    [tvBridge]
  );

  // Ativa "Áudio só na TV (Celular mudo)" automaticamente quando uma TV está conectada
  useEffect(() => {
    if (tvStatus === 'connected' && !userDisabledTvAudioRef.current) {
      setTvAudioOnly(true);
      tvAudioOnlyRef.current = true;
      setVoiceMonitorEnabled(false);
      void syncFullStateToTv(true);
      return;
    }
    if (tvStatus !== 'connected' && tvAudioOnlyRef.current) {
      setTvAudioOnly(false);
      tvAudioOnlyRef.current = false;
      vocalChainRef.current?.setTvStreamEnabled(false);
      syncLocalAudioRoutingForTv(false);
    }
  }, [song.key, syncFullStateToTv, syncLocalAudioRoutingForTv, tvStatus]);

  // Escuta eventos vindos da TV: TV_JOINED (reenvia tudo no meio da música) e TV_TIME (alinha buffer TV <-> letra celular)
  useEffect(() => {
    return tvBridge.subscribeEvents((msg) => {
      if (msg.type === 'TV_JOINED') {
        userDisabledTvAudioRef.current = false;
        setTvAudioOnly(true);
        tvAudioOnlyRef.current = true;
        setVoiceMonitorEnabled(false);
        void syncFullStateToTv(true);
        return;
      }
      if (msg.type === 'TV_TIME' && tvAudioOnlyRef.current && isYoutube) {
        const tvSec = typeof msg.data?.timeSec === 'number' ? msg.data.timeSec : NaN;
        if (!Number.isFinite(tvSec) || tvSec < 0) return;
        const now = performance.now();
        if (now - lastTvTimeSyncMsRef.current < 2500) return;
        if (Math.abs(tvSec - currentTimeRef.current) > 0.6) {
          lastTvTimeSyncMsRef.current = now;
          try {
            ytPlayerRef.current?.seekTo(tvSec, true);
          } catch {
            // ignore
          }
          currentTimeRef.current = tvSec;
          smoothClockRef.current.sync(tvSec, true);
        }
      }
    });
  }, [isYoutube, syncFullStateToTv, tvBridge]);

  const handleToggleNoisyRoomSuppression = useCallback(async () => {
    const next = !noisyRoomSuppressionRef.current;
    setNoisyRoomSuppression(next);
    noisyRoomSuppressionRef.current = next;

    if (vocalChainRef.current) {
      stopMicrophone();
      await initMicrophone(next);
      if (tvAudioOnlyRef.current && tvStatus === 'connected') {
        await syncFullStateToTv(true);
      }
    }
  }, [initMicrophone, stopMicrophone, syncFullStateToTv, tvStatus]);

  const handleTogglePartyTvMode = useCallback(async () => {
    const nextPartyMode = !partyTvMode;
    setPartyTvMode(nextPartyMode);
    partyTvModeRef.current = nextPartyMode;

    if (nextPartyMode) {
      audioCtxRef.current?.resume().catch(() => {});
      setEchoAmount(0);
      setVoiceVolume(0.5);
      setMicOffsetMs(savedTvOffsetMs);

      if (!vocalChainRef.current) {
        await initMicrophone();
      }
      if (vocalChainRef.current) {
        vocalChainRef.current.setEchoAmount(0);
        vocalChainRef.current.setMicVolume(0.5);
        vocalChainRef.current.setGateThreshold(0.03);
        const warn = await vocalChainRef.current.getLatencyWarning();
        setLatencyWarning(warn);
      }
    } else {
      setEchoAmount(0.2);
      setVoiceVolume(0.85);
      setMicOffsetMs(savedNormalOffsetMs);
      if (vocalChainRef.current) {
        vocalChainRef.current.setEchoAmount(0.2);
        vocalChainRef.current.setMicVolume(0.85);
        vocalChainRef.current.setGateThreshold(0.015);
      }
    }
  }, [initMicrophone, partyTvMode, savedNormalOffsetMs, savedTvOffsetMs]);

  const handleMicOffsetChange = useCallback(
    (nextMs: number) => {
      const clamped = Math.max(-300, Math.min(400, nextMs));
      setMicOffsetMs(clamped);
      if (partyTvMode) {
        setSavedTvOffsetMs(clamped);
      } else {
        setSavedNormalOffsetMs(clamped);
      }
    },
    [partyTvMode]
  );

  const handleToggleVoiceMonitor = useCallback(async () => {
    const next = !voiceMonitorEnabled;
    audioCtxRef.current?.resume().catch(() => {});

    if (next) {
      // Se ligar retorno local no fone/cabo, desativa envio exclusivo para TV para manter exclusividade anti-microfonia
      if (tvAudioOnlyRef.current) {
        userDisabledTvAudioRef.current = true;
        setTvAudioOnly(false);
        tvAudioOnlyRef.current = false;
        tvBridge.stopVoiceStream(true);
        syncLocalAudioRoutingForTv(false);
      }
      if (!vocalChainRef.current) {
        await initMicrophone();
      }
      setVoiceMonitorEnabled(true);
      if (vocalChainRef.current) {
        vocalChainRef.current.setMonitorEnabled(true);
        const warn = await vocalChainRef.current.getLatencyWarning();
        setLatencyWarning(warn);
      }
    } else {
      setVoiceMonitorEnabled(false);
      vocalChainRef.current?.setMonitorEnabled(false);
    }
  }, [initMicrophone, syncLocalAudioRoutingForTv, tvBridge, voiceMonitorEnabled]);

  const handleAdjustManualOffset = useCallback(
    (deltaSec: number) => {
      setLyricOffsetSec((prev) => {
        const next = Math.max(-60, Math.min(120, Math.round((prev + deltaSec) * 10) / 10));
        saveTrackLyricOffset(song.key, next);
        return next;
      });
    },
    [song.key]
  );

  const handleOneTapCalibrate = useCallback(async () => {
    const nowSec = smoothClockRef.current.getTimeSec();
    if (song.youtubeVideoId && isYoutube) {
      const updated = await calibrateWithOneTap({
        videoId: song.youtubeVideoId,
        trackSignature: `${song.artist} - ${song.title}`.trim(),
        currentVideoTimeSec: nowSec,
        lyrics: stageLyrics,
        hasBurnedLyrics: false,
        token: authToken,
      });
      setSyncState(updated);
      setLyricOffsetSec(0);
      saveTrackLyricOffset(song.key, 0);
      setSyncNotice('Sincronia calibrada e salva para as próximas vezes!');
      window.setTimeout(() => setSyncNotice(null), 3200);
      return;
    }

    const firstTime = stageLyrics[0]?.timeSec;
    if (typeof firstTime === 'number') {
      const computedOffset = Number((firstTime - nowSec).toFixed(2));
      setLyricOffsetSec(computedOffset);
      saveTrackLyricOffset(song.key, computedOffset);
      setSyncNotice('Entrada sincronizada com 1 toque e salva!');
      window.setTimeout(() => setSyncNotice(null), 3200);
    }
  }, [authToken, isYoutube, song.artist, song.key, song.title, song.youtubeVideoId, stageLyrics]);

  const handlePreferNativeVideoLyrics = useCallback((hide = true) => {
    // Oculta apenas nesta faixa quando o cantor escolher; nunca grava ocultação permanente no servidor
    setSyncState((prev) => ({
      ...prev,
      preferVideoNativeLyrics: hide,
      needsOneTapPrompt: false,
    }));
    if (hide) {
      setSyncNotice('Letra ocultada nesta música. Toque em "Mostrar letra do PiuKê" para voltar.');
      window.setTimeout(() => setSyncNotice(null), 3000);
    }
  }, []);

  const openLyricsEditorModal = useCallback(() => {
    setAiLyricsError(null);
    if (stageLyrics.length > 0) {
      setLyricsDraftText(formatLyricsToLRC(stageLyrics));
    } else if (stagePlainLyrics) {
      setLyricsDraftText(stagePlainLyrics);
    } else {
      setLyricsDraftText('');
    }
    setShowLyricsModal(true);
  }, [stageLyrics, stagePlainLyrics]);

  const handleApplyPastedLyrics = useCallback(() => {
    const draft = lyricsDraftText.trim();
    if (!draft) {
      setAiLyricsError('Cole os versos ou timestamps LRC antes de aplicar.');
      return;
    }
    const hasTimestamps = /\[\d{1,2}:\d{2}/.test(draft);
    const parsed = hasTimestamps
      ? parseLRC(draft, durationRef.current)
      : plainTextToSyncedLyrics(draft, durationRef.current);

    if (parsed.length === 0) {
      setAiLyricsError('Não foi possível ler versos válidos no texto colado.');
      return;
    }

    const updatedPlain = hasTimestamps ? stagePlainLyrics : draft;
    setStageLyrics(parsed);
    setStagePlainLyrics(updatedPlain);
    setLyricOffsetSec(0);
    saveTrackLyricOffset(song.key, 0);
    setSyncState((prev) => ({ ...prev, preferVideoNativeLyrics: false }));
    onUpdateSongLyrics?.(song.key, parsed, updatedPlain);
    setShowLyricsModal(false);
    setAiLyricsError(null);
    setSyncNotice(`Letra aplicada ao vivo (${parsed.length} versos)!`);
    window.setTimeout(() => setSyncNotice(null), 3200);
  }, [lyricsDraftText, onUpdateSongLyrics, song.key, stagePlainLyrics]);

  const handleGenerateLyricsWithAI = useCallback(
    async (options?: { draftText?: string; promptText?: string }) => {
      if (aiGeneratingLyrics) return;

      const resolvedDurationCheck = Math.round(durationRef.current || song.durationSec || 180);
      if (resolvedDurationCheck > MAX_DURATION_SECONDS) {
        setAiLyricsError(
          `Limite máximo de ${MAX_DURATION_SECONDS / 60} minutos (${MAX_DURATION_SECONDS}s) para processamento de IA. Para músicas mais longas, cante pelo vídeo ou cole a letra manualmente.`
        );
        return;
      }

      setAiGeneratingLyrics(true);
      setAiLyricsError(null);

      try {
        const draftRaw = options?.draftText?.trim() || '';
        const promptRaw = options?.promptText?.trim() || '';
        // Remove timestamps LRC caso o usuário queira ressincronizar com a IA
        const cleanedPlainFromDraft = draftRaw
          ? draftRaw.replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]\s*/g, '').trim()
          : '';

        let audioBase64: string | undefined;
        let mimeType: string | undefined;
        let resolvedDuration = resolvedDurationCheck;

        // Prioridade 1 para vídeos do YouTube: legenda cronometrada real do próprio vídeo (json3 + revisão Gemini)
        if (isYoutube && song.youtubeVideoId && !promptRaw) {
          const ytCap = await fetchYouTubeSyncedCaptions(authToken, {
            videoId: song.youtubeVideoId,
            title: song.title,
            artist: song.artist,
            plainLyrics: cleanedPlainFromDraft || stagePlainLyrics || undefined,
          });
          if (ytCap.found && ytCap.lines && ytCap.lines.length > 0) {
            const enriched = enrichLyricsWithWordTimings(ytCap.lines, resolvedDuration);
            setStageLyrics(enriched);
            setStagePlainLyrics(ytCap.plainText || enriched.map((l) => l.text).join('\n'));
            setLyricsDraftText(formatLyricsToLRC(enriched));
            setLyricOffsetSec(0);
            saveTrackLyricOffset(song.key, 0);
            setSyncState((prev) => ({
              ...prev,
              offsetSec: 0,
              preferVideoNativeLyrics: false,
              needsOneTapPrompt: false,
            }));
            onUpdateSongLyrics?.(song.key, enriched, ytCap.plainText);
            setShowLyricsModal(false);
            setSyncNotice(
              ytCap.polished
                ? `Legenda real do vídeo revisada pelo Gemini (${enriched.length} versos)!`
                : `Legenda sincronizada pelo vídeo real do YouTube (${enriched.length} versos)!`
            );
            window.setTimeout(() => setSyncNotice(null), 3800);
            return;
          }
        }

        // Para arquivo local (MP3/WAV/M4A/OGG), envia WAV mono 8 kHz leve para transcrição no tempo real
        if (!isYoutube && !hasCloudStems && !promptRaw && (decodedAudioRef.current || song.file)) {
          try {
            const source = decodedAudioRef.current || song.file!;
            const encoded = await encodeAudioToMono8kWavBase64(source, 240);
            audioBase64 = encoded.audioBase64;
            mimeType = encoded.mimeType;
            resolvedDuration = Math.round(encoded.durationSec || resolvedDuration);
          } catch {
            // Se falhar a compactação de áudio, segue em modo texto/metadados
          }
        }

        // Camada 3 PiuKê 2.0: tenta Groq Whisper Large v3 Turbo (sync palavra por palavra) para áudio <= 420s
        const cloudAudioUrl = song.cloudStems?.vocalsUrl || song.cloudStems?.instrumentalUrl;
        if (!promptRaw && !cleanedPlainFromDraft && (cloudAudioUrl || audioBase64)) {
          try {
            const whisperRes = await transcribeLyricsWithGroq({
              authToken,
              audioUrl: cloudAudioUrl,
              audioBase64,
              mimeType,
              durationSec: resolvedDuration,
            });
            if (whisperRes.lines.length > 0) {
              setStageLyrics(whisperRes.lines);
              setStagePlainLyrics(whisperRes.plainText);
              setLyricsDraftText(formatLyricsToLRC(whisperRes.lines));
              setLyricOffsetSec(0);
              saveTrackLyricOffset(song.key, 0);
              setSyncState((prev) => ({ ...prev, preferVideoNativeLyrics: false }));
              onUpdateSongLyrics?.(song.key, whisperRes.lines, whisperRes.plainText);
              setShowLyricsModal(false);
              setSyncNotice(
                `Letra sincronizada palavra por palavra com Groq Whisper (${whisperRes.lines.length} versos)!`
              );
              window.setTimeout(() => setSyncNotice(null), 3600);
              return;
            }
          } catch {
            // Fallback automático para Gemini caso GROQ_API_KEY não esteja configurado
          }
        }

        const res = await generateLyricsWithGemini(authToken, {
          title: song.title,
          artist: song.artist,
          durationSec: resolvedDuration,
          plainLyrics: cleanedPlainFromDraft || stagePlainLyrics || undefined,
          customPrompt: promptRaw || undefined,
          audioBase64,
          mimeType,
        });

        const parsed = parseLRC(res.lrc, resolvedDuration);
        if (parsed.length === 0) {
          throw new Error('A IA não retornou versos sincronizados válidos.');
        }

        setStageLyrics(parsed);
        setLyricsDraftText(res.lrc);
        setLyricOffsetSec(0);
        saveTrackLyricOffset(song.key, 0);
        setSyncState((prev) => ({ ...prev, preferVideoNativeLyrics: false }));
        onUpdateSongLyrics?.(
          song.key,
          parsed,
          cleanedPlainFromDraft || stagePlainLyrics || undefined
        );
        setShowLyricsModal(false);
        setSyncNotice(`Letra sincronizada com IA Gemini (${parsed.length} versos)!`);
        window.setTimeout(() => setSyncNotice(null), 3600);
      } catch (err) {
        setAiLyricsError(
          (err as Error).message || 'Não foi possível gerar a letra com a IA agora.'
        );
      } finally {
        setAiGeneratingLyrics(false);
      }
    },
    [
      aiGeneratingLyrics,
      authToken,
      hasCloudStems,
      isYoutube,
      onUpdateSongLyrics,
      song.artist,
      song.cloudStems,
      song.durationSec,
      song.file,
      song.key,
      song.title,
      song.youtubeVideoId,
      stagePlainLyrics,
    ]
  );

  const scheduleReadyChunks = useCallback(() => {
    const ctx = audioCtxRef.current;
    if (!ctx || !isPlayingRef.current || isYoutube || hasCloudStems) return;

    const baseOffset = playbackOffsetRef.current;
    const baseCtxTime = ctxStartTimeRef.current;
    const guideGain = guideVocalGainRef.current;

    for (const chunk of chunksRef.current) {
      if (scheduledChunkIndicesRef.current.has(chunk.index)) continue;
      const chunkEnd = chunk.startSec + chunk.durationSec;
      if (chunkEnd <= baseOffset) continue;

      const instSrc = ctx.createBufferSource();
      instSrc.buffer = chunk.instrumentalBuffer;
      instSrc.connect(musicGainRef.current || ctx.destination);

      let vocalSrc: AudioBufferSourceNode | null = null;
      if (chunk.vocalBuffer && guideGain) {
        vocalSrc = ctx.createBufferSource();
        vocalSrc.buffer = chunk.vocalBuffer;
        vocalSrc.connect(guideGain);
      }

      if (chunk.startSec >= baseOffset) {
        const startWhen = Math.max(ctx.currentTime, baseCtxTime + (chunk.startSec - baseOffset));
        instSrc.start(startWhen, 0);
        vocalSrc?.start(startWhen, 0);
      } else {
        const innerOffset = baseOffset - chunk.startSec;
        const startNow = ctx.currentTime;
        instSrc.start(startNow, innerOffset);
        vocalSrc?.start(startNow, innerOffset);
      }

      scheduledChunkIndicesRef.current.add(chunk.index);
      activeSourcesRef.current.push(instSrc);
      if (vocalSrc) {
        activeSourcesRef.current.push(vocalSrc);
      }
    }
  }, [hasCloudStems, isYoutube]);

  const completePerformanceRef = useRef<() => void>(() => {});

  // Módulo 4A: Player Dual-Stem em Streaming (Cloudflare R2 / nuvem) com Slider de Voz Guia e deriva < 40ms
  const dualStemPlayer = useDualStemPlayer({
    stems: song.cloudStems ?? null,
    musicVolume,
    guideVocalVolume,
    turboPhaseStrength,
    onEnded: () => completePerformanceRef.current(),
    onDurationResolved: (dur) => {
      if (Number.isFinite(dur) && dur > 0) {
        setDurationSec(dur);
        durationRef.current = dur;
      }
    },
  });

  const startOrResumePlayback = useCallback(async () => {
    await initMicrophone();

    if (hasCloudStems) {
      await dualStemPlayer.play();
      if (song.youtubeVideoId) {
        try {
          ytPlayerRef.current?.mute?.();
          ytPlayerRef.current?.seekTo(dualStemPlayer.getCurrentTimeSec(), true);
          ytPlayerRef.current?.playVideo();
        } catch {
          // ignore
        }
      }
      isPlayingRef.current = true;
      setIsPlaying(true);
      smoothClockRef.current.sync(dualStemPlayer.getCurrentTimeSec(), true);
      tvBridge.send('STATE', {
        status: 'playing',
        title: song.title,
        artist: song.artist,
      });
      return;
    }

    if (isYoutube) {
      try {
        if (tvAudioOnlyRef.current) {
          ytPlayerRef.current?.mute?.();
        }
        ytPlayerRef.current?.playVideo();
      } catch {
        // ignore if player not ready yet
      }
      isPlayingRef.current = true;
      setIsPlaying(true);
      smoothClockRef.current.sync(currentTimeRef.current, true);
      tvBridge.send('STATE', {
        status: 'playing',
        title: song.title,
        artist: song.artist,
      });
      return;
    }

    const ctx = audioCtxRef.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    stopScheduledAudio();
    ctxStartTimeRef.current = ctx.currentTime;
    isPlayingRef.current = true;
    setIsPlaying(true);
    smoothClockRef.current.sync(playbackOffsetRef.current, true);
    scheduleReadyChunks();
    tvBridge.send('STATE', {
      status: 'playing',
      title: song.title,
      artist: song.artist,
    });
  }, [
    dualStemPlayer,
    hasCloudStems,
    initMicrophone,
    isYoutube,
    scheduleReadyChunks,
    song.artist,
    song.title,
    song.youtubeVideoId,
    stopScheduledAudio,
    tvBridge,
  ]);

  const pausePlayback = useCallback(() => {
    if (hasCloudStems) {
      dualStemPlayer.pause();
      if (song.youtubeVideoId) {
        try {
          ytPlayerRef.current?.pauseVideo();
        } catch {
          // ignore
        }
      }
      const t = dualStemPlayer.getCurrentTimeSec();
      currentTimeRef.current = t;
      setCurrentTime(t);
      smoothClockRef.current.sync(t, false);
      isPlayingRef.current = false;
      setIsPlaying(false);
      tvBridge.send('STATE', { status: 'paused', timeSec: t });
      return;
    }

    if (isYoutube) {
      try {
        ytPlayerRef.current?.pauseVideo();
      } catch {
        // ignore
      }
      isPlayingRef.current = false;
      setIsPlaying(false);
      smoothClockRef.current.sync(currentTimeRef.current, false);
      tvBridge.send('STATE', { status: 'paused', timeSec: currentTimeRef.current });
      return;
    }

    const ctx = audioCtxRef.current;
    if (!ctx || !isPlayingRef.current) return;
    const elapsed = playbackOffsetRef.current + (ctx.currentTime - ctxStartTimeRef.current);
    playbackOffsetRef.current = Math.min(durationRef.current, Math.max(0, elapsed));
    currentTimeRef.current = playbackOffsetRef.current;
    setCurrentTime(playbackOffsetRef.current);
    smoothClockRef.current.sync(playbackOffsetRef.current, false);
    isPlayingRef.current = false;
    setIsPlaying(false);
    stopScheduledAudio();
    tvBridge.send('STATE', { status: 'paused', timeSec: playbackOffsetRef.current });
  }, [dualStemPlayer, hasCloudStems, isYoutube, song.youtubeVideoId, stopScheduledAudio, tvBridge]);

  const seekToTime = useCallback(
    (targetSec: number) => {
      const maxDur = Math.max(0, durationRef.current);
      const clamped = Math.max(0, Math.min(maxDur > 0.4 ? maxDur - 0.3 : maxDur, targetSec));
      finishedRef.current = false;
      lastSentLyricIdxRef.current = -1;
      lastSampleTimeRef.current = -1;

      if (hasCloudStems) {
        dualStemPlayer.seek(clamped);
        if (song.youtubeVideoId) {
          try {
            ytPlayerRef.current?.seekTo(clamped, true);
          } catch {
            // ignore
          }
        }
        currentTimeRef.current = clamped;
        setCurrentTime(clamped);
        smoothClockRef.current.sync(clamped, isPlayingRef.current);
        tvBridge.send('SEEK', { timeSec: clamped });
        return;
      }

      if (isYoutube) {
        try {
          ytPlayerRef.current?.seekTo(clamped, true);
        } catch {
          // ignora se player ainda está inicializando
        }
        currentTimeRef.current = clamped;
        setCurrentTime(clamped);
        smoothClockRef.current.sync(clamped, isPlayingRef.current);
        tvBridge.send('SEEK', { timeSec: clamped });
        return;
      }

      playbackOffsetRef.current = clamped;
      currentTimeRef.current = clamped;
      setCurrentTime(clamped);
      smoothClockRef.current.sync(clamped, isPlayingRef.current);
      tvBridge.send('SEEK', { timeSec: clamped });

      const ctx = audioCtxRef.current;
      if (ctx && isPlayingRef.current) {
        stopScheduledAudio();
        ctxStartTimeRef.current = ctx.currentTime;
        scheduleReadyChunks();
      }
    },
    [
      dualStemPlayer,
      hasCloudStems,
      isYoutube,
      scheduleReadyChunks,
      song.youtubeVideoId,
      stopScheduledAudio,
      tvBridge,
    ]
  );

  // Mantém a tela sempre acesa enquanto o palco estiver aberto (Screen Wake Lock + reaquisição ao voltar para a aba)
  useEffect(() => {
    let sentinel: { release: () => Promise<void> } | null = null;
    let disposed = false;

    const requestWakeLock = async () => {
      if (disposed) return;
      try {
        const navWithWake = navigator as Navigator & {
          wakeLock?: {
            request: (type: 'screen') => Promise<{ release: () => Promise<void> }>;
          };
        };
        if (navWithWake.wakeLock && typeof navWithWake.wakeLock.request === 'function') {
          const acquired = await navWithWake.wakeLock.request('screen');
          if (disposed) {
            acquired.release().catch(() => {});
          } else {
            sentinel = acquired;
          }
        }
      } catch {
        // Navegador ou economia extrema de bateria recusou o Wake Lock
      }
    };

    requestWakeLock();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      sentinel?.release().catch(() => {});
      sentinel = null;
    };
  }, []);

  const handleReplay = useCallback(async () => {
    if (!isYoutube && !hasCloudStems) {
      stopScheduledAudio();
    }
    finishedRef.current = false;
    playbackOffsetRef.current = 0;
    currentTimeRef.current = 0;
    lastSampleTimeRef.current = -1;
    lastSentLyricIdxRef.current = -1;
    singerSamplesRef.current = [];
    goldenStreakMsRef.current = 0;
    goldenMissMsRef.current = 0;
    goldenBonusPointsRef.current = 0;
    goldenActiveRef.current = false;
    goldenLastIntRef.current = 0;
    setGoldenNoteActive(false);
    setGoldenBonusPoints(0);
    smoothClockRef.current.reset(0);
    setCurrentTime(0);
    setLiveScore({ total: 0, pitchAccuracy: 0, rhythmPresence: 0, stability: 0 });
    setReplayedNotice(true);
    window.setTimeout(() => setReplayedNotice(false), 2200);

    if (hasCloudStems) {
      dualStemPlayer.seek(0);
      await dualStemPlayer.play();
      if (song.youtubeVideoId) {
        try {
          ytPlayerRef.current?.mute?.();
          ytPlayerRef.current?.seekTo(0, true);
          ytPlayerRef.current?.playVideo();
        } catch {
          // ignore
        }
      }
      await initMicrophone();
      isPlayingRef.current = true;
      setIsPlaying(true);
      smoothClockRef.current.sync(0, true);
      tvBridge.send('SEEK', { timeSec: 0 });
      tvBridge.send('STATE', { status: 'playing', title: song.title, artist: song.artist });
      return;
    }

    if (isYoutube) {
      try {
        ytPlayerRef.current?.seekTo(0, true);
        if (tvAudioOnlyRef.current) {
          ytPlayerRef.current?.mute?.();
        }
        ytPlayerRef.current?.playVideo();
      } catch {
        // ignore
      }
      await initMicrophone();
      isPlayingRef.current = true;
      setIsPlaying(true);
      smoothClockRef.current.sync(0, true);
      tvBridge.send('SEEK', { timeSec: 0 });
      tvBridge.send('STATE', { status: 'playing', title: song.title, artist: song.artist });
      return;
    }

    await startOrResumePlayback();
    tvBridge.send('SEEK', { timeSec: 0 });
  }, [
    dualStemPlayer,
    hasCloudStems,
    initMicrophone,
    isYoutube,
    song.artist,
    song.title,
    song.youtubeVideoId,
    startOrResumePlayback,
    stopScheduledAudio,
    tvBridge,
  ]);

  const completePerformance = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    isPlayingRef.current = false;
    setIsPlaying(false);
    smoothClockRef.current.sync(currentTimeRef.current, false);

    if (hasCloudStems) {
      dualStemPlayer.pause();
    } else if (isYoutube) {
      try {
        ytPlayerRef.current?.pauseVideo();
      } catch {
        // ignore
      }
    } else {
      stopScheduledAudio();
    }
    stopMicrophone();

    const baseScore =
      isYoutube || hasCloudStems
        ? computeYoutubeMicScore(
            singerSamplesRef.current,
            lyricTimesRef.current,
            difficultyRef.current,
            Math.max(currentTimeRef.current, 10)
          )
        : computeKaraokeScore(
            referenceTrackRef.current,
            singerSamplesRef.current,
            difficultyRef.current,
            micOffsetMsRef.current
          );

    const goldenBonus = Math.round(goldenBonusPointsRef.current);
    const finalScore: ScoreBreakdown = {
      ...baseScore,
      total: Math.min(100, baseScore.total + goldenBonus),
    };

    tvBridge.send('SCORE_FINAL', {
      title: song.title,
      ...finalScore,
    });
    onFinish(finalScore);
  }, [dualStemPlayer, hasCloudStems, isYoutube, onFinish, song.title, stopMicrophone, stopScheduledAudio, tvBridge]);

  completePerformanceRef.current = completePerformance;

  const startOrResumePlaybackRef = useRef(startOrResumePlayback);
  startOrResumePlaybackRef.current = startOrResumePlayback;
  const initMicrophoneRef = useRef(initMicrophone);
  initMicrophoneRef.current = initMicrophone;
  const scheduleReadyChunksRef = useRef(scheduleReadyChunks);
  scheduleReadyChunksRef.current = scheduleReadyChunks;
  const dualStemPlayerRef = useRef(dualStemPlayer);
  dualStemPlayerRef.current = dualStemPlayer;

  // Preparação: Dual-Stem Cloud OU YouTube Player oficial OU áudio local/demo em fatias de 15s
  useEffect(() => {
    const abortController = new AbortController();
    finishedRef.current = false;
    chunksRef.current = [];
    referenceTrackRef.current = [];
    singerSamplesRef.current = [];
    playbackOffsetRef.current = 0;
    currentTimeRef.current = 0;
    smoothClockRef.current.reset(0);
    setCurrentTime(0);
    setPrepError(null);
    setYtEmbedError(null);
    setYtReady(false);
    setYtUseFallbackIframe(false);
    setYtLoadingStage('Carregando API do YouTube...');

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    let ctx: AudioContext;
    try {
      ctx = new AudioCtx({ latencyHint: 'interactive' });
    } catch {
      ctx = new AudioCtx();
    }
    audioCtxRef.current = ctx;
    decodedAudioRef.current = null;

    // Saída local master do instrumental/guia (permite silenciar no celular quando enviado à TV via WebRTC)
    const localStageOutGain = ctx.createGain();
    localStageOutGain.gain.value = tvAudioOnlyRef.current && !isYoutube && !hasCloudStems ? 0.0 : 1.0;
    localStageOutGain.connect(ctx.destination);
    localStageOutGainRef.current = localStageOutGain;

    // GainNode dedicado da Música / Instrumental (padrão 75% para destacar a voz do cantor)
    const musicGain = ctx.createGain();
    musicGain.gain.value = musicVolumeRef.current;
    musicGain.connect(localStageOutGain);
    musicGainRef.current = musicGain;

    // GainNode dedicado da Voz Guia original (0% padrão = karaokê puro)
    const guideGain = ctx.createGain();
    guideGain.gain.value = guideVocalVolumeRef.current;
    guideGain.connect(localStageOutGain);
    guideVocalGainRef.current = guideGain;

    // --- MODO DUAL-STEM EM NUVEM (R2 Streaming · 0 MB no aparelho) ---
    if (hasCloudStems) {
      setStagePhase('ready');
      initMicrophoneRef.current();

      let destroyedDualVisual = false;
      if (song.youtubeVideoId) {
        setYtLoadingStage('Carregando API do YouTube...');
        loadYouTubeIframeApi()
          .then((YT) => {
            if (destroyedDualVisual || !ytContainerRef.current) return;
            setYtLoadingStage('Montando player...');
            ytContainerRef.current.innerHTML = '';
            const mountEl = document.createElement('div');
            mountEl.style.width = '100%';
            mountEl.style.height = '100%';
            ytContainerRef.current.appendChild(mountEl);

            const shouldSendOrigin =
              typeof window !== 'undefined' &&
              window.location.protocol === 'https:' &&
              window.location.hostname !== 'localhost';

            const visualPlayer = new YT.Player(mountEl, {
              videoId: song.youtubeVideoId!,
              width: '100%',
              height: '100%',
              playerVars: {
                autoplay: 0,
                mute: 1,
                controls: 0,
                playsinline: 1,
                rel: 0,
                modestbranding: 1,
                enablejsapi: 1,
                ...(shouldSendOrigin ? { origin: window.location.origin } : {}),
              },
              events: {
                onReady: (ev) => {
                  if (destroyedDualVisual) return;
                  applyYoutubeIframeAttributes(ytContainerRef.current);
                  try {
                    ev.target.mute?.();
                  } catch {}
                  setYtReady(true);
                },
                onError: () => {
                  if (!destroyedDualVisual) setYtReady(true);
                },
              },
            });
            ytPlayerRef.current = visualPlayer;
            applyYoutubeIframeAttributes(ytContainerRef.current);
            setYtLoadingStage('Aguardando vídeo...');
          })
          .catch(() => {
            if (!destroyedDualVisual) setYtReady(true);
          });
      }

      return () => {
        destroyedDualVisual = true;
        abortController.abort();
        isPlayingRef.current = false;
        try {
          ytPlayerRef.current?.destroy();
        } catch {}
        ytPlayerRef.current = null;
        stopMicrophone();
        musicGainRef.current?.disconnect();
        musicGainRef.current = null;
        guideVocalGainRef.current?.disconnect();
        guideVocalGainRef.current = null;
        localStageOutGainRef.current?.disconnect();
        localStageOutGainRef.current = null;
        ctx.close().catch(() => {});
        audioCtxRef.current = null;
      };
    }

    // --- MODO YOUTUBE ---
    if (isYoutube && song.youtubeVideoId) {
      setStagePhase('ready');
      initMicrophoneRef.current();

      let destroyed = false;
      let attemptId = 0;
      let fallbackTimer: number | null = null;
      let iframeLoadTimer: number | null = null;
      let fallbackUnlockTimer: number | null = null;
      let pendingRafId: number | null = null;
      let boundIframe: HTMLIFrameElement | null = null;
      let boundIframeLoadHandler: (() => void) | null = null;

      const clearAttemptResources = () => {
        if (fallbackTimer !== null) {
          window.clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        if (iframeLoadTimer !== null) {
          window.clearTimeout(iframeLoadTimer);
          iframeLoadTimer = null;
        }
        if (fallbackUnlockTimer !== null) {
          window.clearTimeout(fallbackUnlockTimer);
          fallbackUnlockTimer = null;
        }
        if (pendingRafId !== null) {
          window.cancelAnimationFrame(pendingRafId);
          pendingRafId = null;
        }
        if (boundIframe && boundIframeLoadHandler) {
          boundIframe.removeEventListener('load', boundIframeLoadHandler);
        }
        boundIframe = null;
        boundIframeLoadHandler = null;
        try {
          ytPlayerRef.current?.destroy();
        } catch {
          // ignore
        }
        ytPlayerRef.current = null;
        if (ytContainerRef.current) {
          ytContainerRef.current.innerHTML = '';
        }
      };

      const activateFallbackIframe = () => {
        if (destroyed) return;
        attemptId += 1;
        clearAttemptResources();
        setYtEmbedError(null);
        setYtUseFallbackIframe(true);
        setYtLoadingStage('Aguardando vídeo...');
        fallbackUnlockTimer = window.setTimeout(() => {
          if (!destroyed) {
            setYtReady(true);
          }
        }, 2000);
      };

      const mountYoutubePlayer = () => {
        if (destroyed) return;
        const myAttempt = ++attemptId;
        clearAttemptResources();
        setYtUseFallbackIframe(false);
        setYtEmbedError(null);
        setYtReady(false);
        setYtLoadingStage('Carregando API do YouTube...');

        let apiConnected = false;

        // Timeout de segurança de 6s: se onReady não disparar, ativa iframe direto funcional
        fallbackTimer = window.setTimeout(() => {
          if (!destroyed && myAttempt === attemptId && !apiConnected) {
            activateFallbackIframe();
          }
        }, 6000);

        loadYouTubeIframeApi()
          .then((YT) => {
            if (destroyed || myAttempt !== attemptId) return;
            setYtLoadingStage('Montando player...');

            pendingRafId = window.requestAnimationFrame(() => {
              pendingRafId = null;
              if (destroyed || myAttempt !== attemptId || !ytContainerRef.current) return;

              ytContainerRef.current.innerHTML = '';
              const mountEl = document.createElement('div');
              mountEl.style.width = '100%';
              mountEl.style.height = '100%';
              ytContainerRef.current.appendChild(mountEl);

              const shouldSendOrigin =
                typeof window !== 'undefined' &&
                window.location.protocol === 'https:' &&
                window.location.hostname !== 'localhost';

              const playerVars: Record<string, string | number> = {
                autoplay: 1,
                playsinline: 1,
                rel: 0,
                modestbranding: 1,
                enablejsapi: 1,
                ...(shouldSendOrigin ? { origin: window.location.origin } : {}),
              };

              const player = new YT.Player(mountEl, {
                videoId: song.youtubeVideoId!,
                width: '100%',
                height: '100%',
                playerVars,
                events: {
                  onReady: (ev) => {
                    if (destroyed || myAttempt !== attemptId) return;
                    apiConnected = true;
                    if (fallbackTimer !== null) {
                      window.clearTimeout(fallbackTimer);
                      fallbackTimer = null;
                    }
                    if (iframeLoadTimer !== null) {
                      window.clearTimeout(iframeLoadTimer);
                      iframeLoadTimer = null;
                    }
                    applyYoutubeIframeAttributes(ytContainerRef.current);
                    setYtReady(true);
                    const dur = ev.target.getDuration();
                    if (Number.isFinite(dur) && dur > 0) {
                      setDurationSec(dur);
                      durationRef.current = dur;
                    }
                    try {
                      if (tvAudioOnlyRef.current) {
                        ev.target.mute?.();
                      } else {
                        ev.target.unMute?.();
                        ev.target.setVolume?.(Math.round(musicVolumeRef.current * 100));
                      }
                    } catch {
                      // ignora caso player ainda esteja montando
                    }
                    try {
                      ev.target.playVideo();
                    } catch {
                      // autoplay pode exigir toque no celular
                    }
                  },
                  onStateChange: (ev) => {
                    if (destroyed || myAttempt !== attemptId) return;
                    if (ev.data === 1 || ev.data === 2 || ev.data === 3 || ev.data === 5) {
                      apiConnected = true;
                      if (fallbackTimer !== null) {
                        window.clearTimeout(fallbackTimer);
                        fallbackTimer = null;
                      }
                      if (iframeLoadTimer !== null) {
                        window.clearTimeout(iframeLoadTimer);
                        iframeLoadTimer = null;
                      }
                      setYtReady(true);
                    }
                    if (ev.data === 1) {
                      isPlayingRef.current = true;
                      setIsPlaying(true);
                      initMicrophoneRef.current();
                      const dur = ev.target.getDuration();
                      if (Number.isFinite(dur) && dur > 0) {
                        setDurationSec(dur);
                        durationRef.current = dur;
                      }
                      const t = ev.target.getCurrentTime?.() ?? currentTimeRef.current;
                      smoothClockRef.current.sync(t, true);
                      tvBridge.send('STATE', {
                        status: 'playing',
                        title: song.title,
                        artist: song.artist,
                      });
                    } else if (ev.data === 2) {
                      isPlayingRef.current = false;
                      setIsPlaying(false);
                      const t = ev.target.getCurrentTime?.() ?? currentTimeRef.current;
                      smoothClockRef.current.sync(t, false);
                      tvBridge.send('STATE', {
                        status: 'paused',
                        timeSec: currentTimeRef.current,
                      });
                    } else if (ev.data === 0) {
                      completePerformanceRef.current();
                    }
                  },
                  onError: (ev) => {
                    if (destroyed || myAttempt !== attemptId) return;
                    apiConnected = true;
                    if (fallbackTimer !== null) {
                      window.clearTimeout(fallbackTimer);
                      fallbackTimer = null;
                    }
                    if (iframeLoadTimer !== null) {
                      window.clearTimeout(iframeLoadTimer);
                      iframeLoadTimer = null;
                    }
                    setYtReady(true);
                    const blockedEmbed = ev.data === 101 || ev.data === 150;
                    setYtEmbedError(
                      blockedEmbed
                        ? 'O dono deste vídeo bloqueou a reprodução fora do YouTube. Volte e escolha outra versão karaokê nos resultados.'
                        : 'Não foi possível reproduzir este vídeo do YouTube. Tente outra versão na busca.'
                    );
                  },
                },
              });

              ytPlayerRef.current = player;
              setYtLoadingStage('Aguardando vídeo...');

              const iframe = applyYoutubeIframeAttributes(ytContainerRef.current);
              if (iframe) {
                boundIframe = iframe;
                boundIframeLoadHandler = () => {
                  if (destroyed || myAttempt !== attemptId) return;
                  if (iframeLoadTimer !== null) {
                    window.clearTimeout(iframeLoadTimer);
                  }
                  iframeLoadTimer = window.setTimeout(() => {
                    if (!destroyed && myAttempt === attemptId) {
                      setYtReady(true);
                    }
                  }, 1500);
                };
                iframe.addEventListener('load', boundIframeLoadHandler);
              }
            });
          })
          .catch(() => {
            if (!destroyed && myAttempt === attemptId) {
              activateFallbackIframe();
            }
          });
      };

      ytReloadFnRef.current = mountYoutubePlayer;
      mountYoutubePlayer();

      return () => {
        destroyed = true;
        ytReloadFnRef.current = null;
        abortController.abort();
        isPlayingRef.current = false;
        clearAttemptResources();
        stopMicrophone();
        musicGainRef.current?.disconnect();
        musicGainRef.current = null;
        guideVocalGainRef.current?.disconnect();
        guideVocalGainRef.current = null;
        localStageOutGainRef.current?.disconnect();
        localStageOutGainRef.current = null;
        ctx.close().catch(() => {});
        audioCtxRef.current = null;
      };
    }

    // --- MODO LOCAL / DEMO ---
    setStagePhase('preparing');

    const prepare = async () => {
      try {
        const cached = getCachedTrack(song.key);
        if (cached) {
          chunksRef.current = cached.chunks;
          referenceTrackRef.current = cached.referencePitchTrack;
          setReferenceTrack(cached.referencePitchTrack);
          setDurationSec(cached.durationSec);
          durationRef.current = cached.durationSec;
          setSepProgress({
            modelLoaded: true,
            readyToPlay: true,
            chunksProcessed: cached.chunks.length,
            totalChunks: cached.chunks.length,
            engineUsed: cached.engineUsed,
          });
          setStagePhase('ready');
          await startOrResumePlaybackRef.current();
          return;
        }

        let decoded: AudioBuffer;
        if (song.sourceType === 'demo' && song.demoTrack) {
          decoded = synthesizeDemoAudioBuffer(ctx, song.demoTrack);
        } else if (song.file) {
          const arrayBuf = await song.file.arrayBuffer();
          decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        } else {
          throw new Error('Arquivo de áudio indisponível.');
        }

        if (abortController.signal.aborted) return;

        decodedAudioRef.current = decoded;
        setDurationSec(decoded.duration);
        durationRef.current = decoded.duration;

        let startedStage = false;
        const allFrames: PitchFrame[] = [];

        const { chunks: finishedChunks, engineUsed } = await processAudioInChunks(
          ctx,
          decoded,
          (chunk, progress) => {
            if (abortController.signal.aborted) return;
            chunksRef.current = [...chunksRef.current, chunk];
            allFrames.push(...chunk.vocalPitchTrack);
            referenceTrackRef.current = [...allFrames];
            setReferenceTrack([...allFrames]);
            setSepProgress(progress);

            if (!startedStage && progress.readyToPlay) {
              startedStage = true;
              setStagePhase('ready');
              startOrResumePlaybackRef.current();
            } else if (isPlayingRef.current) {
              scheduleReadyChunksRef.current();
            }
          },
          undefined,
          abortController.signal
        );

        if (!abortController.signal.aborted && finishedChunks.length > 0) {
          setCachedTrack({
            songKey: song.key,
            durationSec: decoded.duration,
            chunks: finishedChunks,
            referencePitchTrack: [...allFrames],
            engineUsed,
            cachedAt: Date.now(),
          });
        }
      } catch (err) {
        if (!abortController.signal.aborted) {
          setPrepError(
            (err as Error).message ||
              'Não foi possível decodificar este arquivo de áudio. Tente MP3, WAV, M4A ou OGG.'
          );
          setStagePhase('error');
        }
      }
    };

    prepare();

    return () => {
      abortController.abort();
      isPlayingRef.current = false;
      stopScheduledAudio();
      stopMicrophone();
      musicGainRef.current?.disconnect();
      musicGainRef.current = null;
      guideVocalGainRef.current?.disconnect();
      guideVocalGainRef.current = null;
      localStageOutGainRef.current?.disconnect();
      localStageOutGainRef.current = null;
      decodedAudioRef.current = null;
      ctx.close().catch(() => {});
      audioCtxRef.current = null;
    };
    // Dependemos apenas da identidade do áudio/faixa para que gerar/editar a letra ao vivo não reinicie a música
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hasCloudStems,
    isYoutube,
    song.key,
    song.sourceType,
    song.youtubeVideoId,
    song.demoTrack,
    song.file,
    stopMicrophone,
    stopScheduledAudio,
    tvBridge,
  ]);

  // Loop a 60 FPS: SmoothMediaClock + Noise Gate (Ramo B) + YIN Seco (Ramo A) + Notas de Ouro + Placar
  useEffect(() => {
    let rafId: number | null = null;
    lastRafPerfRef.current = performance.now();

    const tick = (perfNow: number) => {
      const ctx = audioCtxRef.current;
      const dtMs = Math.min(80, Math.max(0, perfNow - lastRafPerfRef.current));
      lastRafPerfRef.current = perfNow;

      let reportedNow = currentTimeRef.current;
      if (hasCloudStems) {
        const t = dualStemPlayerRef.current.getCurrentTimeSec();
        if (Number.isFinite(t) && t >= 0) {
          reportedNow = t;
        }
      } else if (isYoutube) {
        if (ytPlayerRef.current && typeof ytPlayerRef.current.getCurrentTime === 'function') {
          try {
            const t = ytPlayerRef.current.getCurrentTime();
            if (Number.isFinite(t) && t >= 0) {
              reportedNow = t;
            }
          } catch {
            // ignore while player initializes
          }
        }
      } else if (isPlayingRef.current && ctx) {
        reportedNow = playbackOffsetRef.current + (ctx.currentTime - ctxStartTimeRef.current);
      }

      smoothClockRef.current.sync(reportedNow, isPlayingRef.current);
      const interpolatedNow = smoothClockRef.current.getTimeSec();

      // Ramo A (SECO p/ YIN) + atualização em tempo real do Noise Gate no Ramo B + Notas de Ouro
      if (vocalChainRef.current && micTimeBufRef.current && ctx) {
        const rms = vocalChainRef.current.updateGateAndGetRms(micTimeBufRef.current);
        const { freqHz } = detectPitchYIN(micTimeBufRef.current, ctx.sampleRate);
        const midi = freqHz ? freqToMidi(freqHz) : null;

        // Isola re-renders de medidor/nota (~10fps) mantendo a detecção YIN e pontuação em tempo real
        if (perfNow - lastMicUiUpdateRef.current >= 95) {
          lastMicUiUpdateRef.current = perfNow;
          const nextLevel = Math.min(100, Math.round(rms * 420));
          if (Math.abs(nextLevel - lastMicLevelSentRef.current) >= 2 || (nextLevel === 0 && lastMicLevelSentRef.current !== 0)) {
            lastMicLevelSentRef.current = nextLevel;
            setMicLevelPct(nextLevel);
          }
          const roundedMidi = midi !== null ? Math.round(midi * 4) / 4 : null;
          if (roundedMidi !== lastMidiSentRef.current) {
            lastMidiSentRef.current = roundedMidi;
            setCurrentSingerMidi(midi);
          }
        }

        if (isPlayingRef.current) {
          if (interpolatedNow - lastSampleTimeRef.current >= 0.045) {
            lastSampleTimeRef.current = interpolatedNow;
            singerSamplesRef.current.push({
              timeSec: interpolatedNow,
              freqHz,
              midiNote: midi,
              rms,
            });
          }

          // Notas de Ouro: >= 85% de precisão vocal sustentada por > 1.5s -> aura dourada + bônus 2x
          let frameAccurate = false;
          if (midi !== null && rms > 0.014) {
            const diff = difficultyRef.current;
            if (!isYoutube && !hasCloudStems && referenceTrackRef.current.length > 0) {
              const targetT = interpolatedNow - micOffsetMsRef.current / 1000;
              const refFrames = referenceTrackRef.current;
              let bestDist = Infinity;
              for (let i = refFrames.length - 1; i >= 0; i--) {
                const f = refFrames[i];
                if (f.timeSec < targetT - 0.18) break;
                if (Math.abs(f.timeSec - targetT) <= 0.16 && f.midiNote !== null) {
                  bestDist = Math.min(bestDist, Math.abs(midi - f.midiNote));
                }
              }
              const maxAllowedSemitones = diff === 'hard' ? 0.55 : diff === 'medium' ? 0.85 : 1.25;
              frameAccurate = bestDist <= maxAllowedSemitones;
            } else {
              const nearestDist = Math.abs(midi - Math.round(midi));
              const maxAllowed = diff === 'hard' ? 0.24 : diff === 'medium' ? 0.34 : 0.42;
              frameAccurate = nearestDist <= maxAllowed;
            }
          }

          if (frameAccurate) {
            goldenMissMsRef.current = 0;
            goldenStreakMsRef.current += dtMs;
          } else {
            goldenMissMsRef.current += dtMs;
            if (goldenMissMsRef.current > 280) {
              goldenStreakMsRef.current = 0;
            }
          }

          const isGoldenNow = goldenStreakMsRef.current >= 1500;
          if (isGoldenNow) {
            goldenBonusPointsRef.current = Math.min(
              12,
              goldenBonusPointsRef.current + (dtMs / 1000) * 1.5
            );
          }

          if (isGoldenNow !== goldenActiveRef.current) {
            goldenActiveRef.current = isGoldenNow;
            setGoldenNoteActive(isGoldenNow);
          }
          const roundedBonus = Math.round(goldenBonusPointsRef.current);
          if (roundedBonus !== goldenLastIntRef.current) {
            goldenLastIntRef.current = roundedBonus;
            setGoldenBonusPoints(roundedBonus);
          }
        }
      }

      if (isPlayingRef.current) {
        currentTimeRef.current = interpolatedNow;

        // Barra de progresso do palco atualizada a ~4.5fps (220ms) — KaraokeLyricsView segue em 60fps via ref
        if (perfNow - lastUiClockUpdateRef.current >= 220) {
          lastUiClockUpdateRef.current = perfNow;
          setCurrentTime(interpolatedNow);
        }

        const tvConnectedNow = tvBridge.getStatus() === 'connected';

        // Sincroniza verso atual com a TV SOMENTE quando conectada (troca de verso ou a cada 280ms)
        if (
          tvConnectedNow &&
          !syncStateRef.current.preferVideoNativeLyrics &&
          stageLyricsRef.current.length > 0
        ) {
          const lyricClockSecNow =
            interpolatedNow - syncStateRef.current.offsetSec + lyricOffsetSecRef.current;
          const cue = computeKaraokeVisualCue(stageLyricsRef.current, lyricClockSecNow);
          if (cue.currentText) {
            const changedLine = cue.activeIndex !== lastSentLyricIdxRef.current;
            if (changedLine || perfNow - lastTvLyricPushRef.current >= 280) {
              lastSentLyricIdxRef.current = cue.activeIndex;
              lastTvLyricPushRef.current = perfNow;
              tvBridge.send('LYRIC', {
                current: cue.currentText,
                next: cue.nextText,
                progress: Number(cue.fillProgress01.toFixed(3)),
              });
            }
          }
        }

        // Atualiza placar ao vivo a cada 500ms (e só envia à TV quando conectada)
        if (perfNow - lastScoreUpdateRef.current >= 500) {
          lastScoreUpdateRef.current = perfNow;
          const baseBreakdown =
            isYoutube || hasCloudStems
              ? computeYoutubeMicScore(
                  singerSamplesRef.current,
                  lyricTimesRef.current,
                  difficultyRef.current,
                  interpolatedNow
                )
              : computeKaraokeScore(
                  referenceTrackRef.current,
                  singerSamplesRef.current,
                  difficultyRef.current,
                  micOffsetMsRef.current,
                  interpolatedNow
                );
          const breakdown: ScoreBreakdown = {
            ...baseBreakdown,
            total: Math.min(100, baseBreakdown.total + Math.round(goldenBonusPointsRef.current)),
          };
          setLiveScore(breakdown);
          if (tvConnectedNow) {
            tvBridge.send('SCORE_LIVE', { ...breakdown, timeSec: interpolatedNow });
          }
        }

        if (!isYoutube && !hasCloudStems && interpolatedNow >= durationRef.current - 0.08) {
          completePerformanceRef.current();
          return;
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [hasCloudStems, isYoutube, tvBridge]);

  const durationSyncCheck = useMemo(
    () => evaluateSyncDurationWarning(durationSec, song.lrclibDurationSec),
    [durationSec, song.lrclibDurationSec]
  );
  const effectiveSyncWarning = Boolean(song.syncWarning || durationSyncCheck.syncWarning);
  const effectiveSyncDiffSec =
    durationSyncCheck.syncDiffSec > 0 ? durationSyncCheck.syncDiffSec : song.syncDiffSec || 0;

  const phaseSupport = useMemo(
    () => isPhaseRemovalSupported(hasCloudStems ? 'cloud' : song.sourceType),
    [hasCloudStems, song.sourceType]
  );

  const getRealtimeClockSec = useCallback(() => smoothClockRef.current.getTimeSec(), []);
  const handleGenerateWithAiClick = useCallback(() => {
    void handleGenerateLyricsWithAI();
  }, [handleGenerateLyricsWithAI]);
  const handleToggleFocusModeClick = useCallback(() => {
    setFocusMode((v) => !v);
  }, []);

  const progressPct = durationSec > 0 ? Math.min(100, (currentTime / durationSec) * 100) : 0;

  if (stagePhase === 'preparing') {
    return (
      <div className="min-h-[100dvh] bg-[#F4F7FA] text-[#0F172A] flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-md w-full bg-white rounded-3xl border-2 border-[#E2E8F0] border-b-4 p-6 flex flex-col items-center space-y-5 shadow-sm">
          <PiukeReactionCard
            reaction={getReactionById('rindo')}
            customMedia={customMedia}
            size="lg"
          />
          <div className="space-y-1.5">
            <h2 className="text-xl font-extrabold text-[#0F172A]">Preparando o palco...</h2>
            <p className="text-sm text-[#475569]">
              Separando a 1ª fatia de 15s localmente (voz original em 0% e gabarito YIN para{' '}
              <span className="text-[#007799] font-extrabold">{song.title}</span>).
            </p>
          </div>
          <Button3D type="button" variant="white" size="md" onClick={onExit} className="w-full">
            Cancelar
          </Button3D>
        </div>
      </div>
    );
  }

  if (stagePhase === 'error') {
    return (
      <div className="min-h-[100dvh] bg-[#F4F7FA] text-[#0F172A] flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-md w-full bg-white rounded-3xl border-2 border-[#E2E8F0] border-b-4 p-6 flex flex-col items-center space-y-5 shadow-sm">
          <PiukeReactionCard
            reaction={getReactionById('caindo_duro')}
            customMedia={customMedia}
            size="md"
          />
          <div className="space-y-1.5">
            <h2 className="text-xl font-extrabold text-[#0F172A]">
              Ops! Não deu para abrir o áudio
            </h2>
            <p className="text-sm font-semibold text-[#DC2626]">{prepError}</p>
          </div>
          <Button3D type="button" variant="neonBlue" size="lg" onClick={onExit} className="w-full">
            Voltar para a biblioteca
          </Button3D>
        </div>
      </div>
    );
  }

  const hasWarmupPeriod = currentTime < 4 && liveScore.total === 0;
  const liveReaction = hasWarmupPeriod
    ? getReactionById('rindo')
    : getReactionForScore(liveScore.total);

  const liveMascotHint = goldenNoteActive
    ? '★ NOTA DE OURO! Bônus 2x ativo!'
    : hasWarmupPeriod
      ? isPlaying
        ? 'Solta a voz no mic!'
        : 'Toque em Cantar!'
      : liveScore.total >= 98
        ? 'Nota máxima! Ovacionado!'
        : liveScore.total >= 91
          ? 'Mandou muito bem!'
          : liveScore.total >= 85
            ? 'Segurando o tom!'
            : liveScore.total >= 75
              ? 'Boa! Foca no ritmo!'
              : liveScore.total >= 65
                ? 'Quase lá, solta o gogó!'
                : 'Respira e sobe a nota!';

  return (
    <div className="min-h-screen-safe bg-[#F4F7FA] text-[#0F172A] flex flex-col pt-safe">
      {/* Duolingo Lesson-Style Sticky Top Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b-2 border-[#E2E8F0] px-safe">
        <div className="max-w-md landscape:max-w-5xl md:max-w-5xl lg:max-w-6xl mx-auto px-3.5 py-2 [@media(orientation:landscape)_and_(max-height:500px)]:py-1.5 flex items-center gap-2.5">
          <button
            type="button"
            onClick={onExit}
            aria-label="Sair do palco"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-2xl bg-[#F4F7FA] border-2 border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] active:scale-95 transition-all shrink-0"
          >
            <X className="w-5 h-5" />
          </button>

          {/* Thick Gamified Clickable Progress Bar + -10s / +10s + Song Title */}
          <div className="flex-1 min-w-0 space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
              <span className="text-[#0F172A] truncate">
                {song.title}
                {song.requestedBy ? ` · Pedido de ${song.requestedBy}` : ''}
              </span>
              <span className="font-mono text-[#64748B] tabular-nums shrink-0">
                {formatClock(currentTime)}/{formatClock(durationSec)}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => seekToTime(currentTimeRef.current - 10)}
                aria-label="Voltar 10 segundos"
                className="min-h-[26px] px-1.5 rounded-lg bg-[#F4F7FA] border border-[#CBD5E1] text-[10px] font-mono font-extrabold text-[#0F172A] hover:border-[#00D4FF] active:scale-95 transition-all shrink-0"
              >
                -10s
              </button>
              <div
                role="slider"
                tabIndex={0}
                aria-label="Avançar ou voltar na música"
                aria-valuemin={0}
                aria-valuemax={Math.round(durationSec)}
                aria-valuenow={Math.round(currentTime)}
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  if (rect.width <= 0 || durationSec <= 0) return;
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  seekToTime(ratio * durationSec);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') seekToTime(currentTimeRef.current - 5);
                  if (e.key === 'ArrowRight') seekToTime(currentTimeRef.current + 5);
                }}
                className="flex-1 h-3.5 rounded-full bg-[#E2E8F0] overflow-hidden border border-[#CBD5E1] cursor-pointer"
              >
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#00D4FF] via-[#FFE600] to-[#F59E0B] transition-[width] duration-150 pointer-events-none"
                  style={{ width: `${Math.max(3, progressPct)}%` }}
                />
              </div>
              <button
                type="button"
                onClick={() => seekToTime(currentTimeRef.current + 10)}
                aria-label="Avançar 10 segundos"
                className="min-h-[26px] px-1.5 rounded-lg bg-[#F4F7FA] border border-[#CBD5E1] text-[10px] font-mono font-extrabold text-[#0F172A] hover:border-[#00D4FF] active:scale-95 transition-all shrink-0"
              >
                +10s
              </button>
            </div>
          </div>

          {/* Live Score Pill */}
          <div
            className={`px-2.5 py-1 rounded-2xl border-b-2 text-center shrink-0 transition-colors ${
              goldenNoteActive
                ? 'bg-[#D97706] border-[#92400E] shadow-[0_0_12px_rgba(255,215,0,0.65)]'
                : 'bg-[#0F172A] border-black'
            }`}
          >
            <div className="text-[8px] font-extrabold uppercase tracking-wider text-[#E2E8F0] leading-none">
              {goldenNoteActive ? '★ 2X' : isYoutube ? 'Palco' : 'YIN'}
            </div>
            <div className="font-mono text-base font-extrabold text-[#FFE600] tabular-nums leading-tight">
              {liveScore.total}
            </div>
          </div>

          {/* Android TV Quick Button */}
          <button
            type="button"
            onClick={onOpenTvModal}
            aria-label="Conectar Android TV"
            className={`min-w-[40px] min-h-[40px] rounded-2xl border-2 border-b-3 flex items-center justify-center transition-all shrink-0 active:translate-y-0.5 ${
              tvStatus === 'connected'
                ? 'bg-[#00D4FF] border-[#0099CC] text-[#0F172A]'
                : 'bg-white border-[#CBD5E1] text-[#475569] hover:border-[#00D4FF]'
            }`}
          >
            <Tv className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Adaptive Gamified Stage (1-col portrait, 2-pane landscape & tablet, full-width in Focus Mode) */}
      <main className="flex-1 w-full max-w-md landscape:max-w-5xl md:max-w-5xl lg:max-w-6xl mx-auto px-3.5 px-safe py-2.5 sm:py-3.5 grid grid-cols-1 landscape:grid-cols-12 md:grid-cols-12 gap-2.5 sm:gap-4 items-stretch pb-safe">
        {/* Left Pane: Difficulty + Video/MelodyCanvas + Live Mascot */}
        <div
          className={
            focusMode && isYoutube
              ? 'landscape:col-span-12 md:col-span-12 flex flex-col gap-2'
              : 'landscape:col-span-5 md:col-span-5 flex flex-col justify-between gap-2 sm:gap-2.5'
          }
        >
          {/* Compact Difficulty + Modo TV / Festa */}
          <div className="flex items-center justify-between gap-2">
            <div
              className="inline-flex items-center p-1 rounded-2xl bg-white border-2 border-[#E2E8F0]"
              role="group"
              aria-label="Nível de dificuldade"
            >
              {(['easy', 'medium', 'hard'] as Difficulty[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => onDifficultyChange(d)}
                  className={`min-h-[32px] px-2.5 py-1 rounded-xl text-[11px] font-extrabold transition-colors whitespace-nowrap shrink-0 ${
                    difficulty === d
                      ? 'bg-[#0F172A] text-[#FFE600]'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {DIFFICULTY_LABELS[d].label}
                </button>
              ))}
            </div>

            {partyTvMode ? (
              <button
                type="button"
                onClick={() => setShowCalibration(true)}
                className="min-h-[34px] px-2.5 py-1 rounded-xl bg-[#0F172A] border border-black text-[#FFE600] text-[11px] font-extrabold flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Tv className="w-3.5 h-3.5 shrink-0" />
                <span>Modo TV</span>
              </button>
            ) : (
              <span className="text-[11px] font-bold text-[#64748B] truncate">
                {hasCloudStems
                  ? 'Streaming R2 · 0 MB'
                  : !isYoutube &&
                      sepProgress &&
                      sepProgress.chunksProcessed < sepProgress.totalChunks
                    ? `Fatia ${sepProgress.chunksProcessed}/${sepProgress.totalChunks}`
                    : planSummaryText}
              </span>
            )}
          </div>

          {/* Video Player (YouTube ou Dual-Stem com clipe mudo) + Melody Canvas */}
          <div className={focusMode && hasYoutubeVisual ? 'flex items-center gap-2.5' : 'space-y-2'}>
            {hasYoutubeVisual && (
              <div
                className={
                  focusMode
                    ? 'relative w-24 h-14 rounded-2xl overflow-hidden bg-black border-2 border-[#0F172A] shrink-0 shadow-sm'
                    : 'relative w-full aspect-video max-h-[26vh] landscape:max-h-[34vh] md:max-h-[34vh] rounded-3xl overflow-hidden bg-black border-2 border-[#0F172A] border-b-4 shadow-sm'
                }
              >
                {ytEmbedError ? (
                  <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center space-y-2.5 bg-[#0F172A]">
                    <AlertCircle className="w-7 h-7 text-[#FF4B4B]" />
                    <p className="text-xs text-slate-200">{ytEmbedError}</p>
                    <Button3D type="button" variant="neonYellow" size="sm" onClick={onExit}>
                      Escolher outro vídeo
                    </Button3D>
                  </div>
                ) : (
                  <>
                    <div
                      ref={ytContainerRef}
                      className={ytUseFallbackIframe ? 'hidden' : 'w-full h-full'}
                    />
                    {ytUseFallbackIframe && song.youtubeVideoId && (
                      <>
                        <iframe
                          src={`https://www.youtube.com/embed/${encodeURIComponent(song.youtubeVideoId)}?autoplay=1&playsinline=1&rel=0&modestbranding=1`}
                          title={song.title}
                          className="w-full h-full border-0"
                          referrerPolicy="strict-origin-when-cross-origin"
                          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                          allowFullScreen
                          onLoad={() => setYtReady(true)}
                        />
                        {!focusMode && (
                          <button
                            type="button"
                            onClick={() => ytReloadFnRef.current?.()}
                            className="absolute top-2 right-2 z-10 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#0F172A]/85 hover:bg-[#0F172A] text-[11px] font-bold text-slate-100 border border-white/20 backdrop-blur-sm transition-colors"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Recarregar vídeo
                          </button>
                        )}
                      </>
                    )}
                    {!ytReady && (
                      <div className="absolute inset-0 bg-[#0F172A]/90 flex flex-col items-center justify-center gap-2 pointer-events-none">
                        <div className="w-7 h-7 rounded-full border-2 border-[#00D4FF] border-t-transparent animate-spin" />
                        {!focusMode && (
                          <span className="text-xs font-bold text-slate-200">
                            {ytLoadingStage}
                          </span>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="flex-1 min-w-0">
              <MelodyCanvas
                referenceTrack={referenceTrack}
                singerSamplesRef={singerSamplesRef}
                currentTimeRef={currentTimeRef}
                currentSingerMidi={currentSingerMidi}
                difficulty={difficulty}
                offsetMs={micOffsetMs}
                isPlaying={isPlaying}
                mode={isYoutube || hasCloudStems ? 'youtube' : 'reference'}
                compact={isYoutube || focusMode}
                goldenNoteActive={goldenNoteActive}
                goldenBonusPoints={goldenBonusPoints}
              />
            </div>
          </div>

          {/* Live Corner Mascot Interaction Strip (oculto no Modo Foco para liberar espaço para a letra) */}
          {!(focusMode && isYoutube) && (
            <div className="flex items-center gap-2.5 bg-white rounded-2xl border-2 border-[#E2E8F0] px-3 py-2">
              <div className="shrink-0">
                <PiukeReactionCard reaction={liveReaction} customMedia={customMedia} size="sm" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#007799]">
                    PiuKê ao vivo
                  </span>
                  <span className="font-mono text-[10px] font-bold text-[#64748B] tabular-nums">
                    {isYoutube || hasCloudStems ? 'Ritmo' : 'YIN'}: {liveScore.total} pts
                  </span>
                </div>
                <p className="text-xs font-extrabold text-[#0F172A] truncate">{liveMascotHint}</p>
              </div>
            </div>
          )}
        </div>

        {/* Right Pane: Mic Guard + 60fps 4-Line Lyrics Player + Thumb-Zone Controls */}
        <div
          className={
            focusMode && isYoutube
              ? 'landscape:col-span-12 md:col-span-12 flex flex-col justify-between gap-2 sm:gap-2.5'
              : 'landscape:col-span-7 md:col-span-7 flex flex-col justify-between gap-2 sm:gap-2.5'
          }
        >
          {/* Mic Permission Guard */}
          {micState === 'denied' && (
            <div className="rounded-2xl bg-[#FEF2F2] border-2 border-[#FECACA] px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-bold text-[#991B1B]">
                <MicOff className="w-4 h-4 text-[#DC2626] shrink-0" />
                <span>Microfone bloqueado. Libere para pontuar!</span>
              </div>
              <Button3D
                type="button"
                variant="danger"
                size="sm"
                onClick={() => {
                  void initMicrophone();
                }}
              >
                Ativar mic
              </Button3D>
            </div>
          )}

          {syncNotice && (
            <div className="rounded-2xl bg-[#E0F9FF] border-2 border-[#00D4FF] px-3 py-2 text-xs text-[#007799] font-extrabold flex items-center justify-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{syncNotice}</span>
            </div>
          )}

          {/* MÓDULO 2: KaraokeLyricsView 60fps — na aba "Versão Karaokê" começa oculto com botão opcional */}
          {isKaraokeVideoTab && !karaokeExtraLyricsVisible ? (
            <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-[#0F172A]">
                  Modo Versão Karaokê — acompanhe a letra direto no vídeo
                </p>
                <p className="text-[11px] font-medium text-[#64748B]">
                  Painel extra recolhido para não sobrepor a legenda oficial do karaokê.
                </p>
              </div>
              <Button3D
                type="button"
                variant="white"
                size="sm"
                onClick={() => setKaraokeExtraLyricsVisible(true)}
              >
                <FileEdit className="w-3.5 h-3.5 text-[#0099CC]" />
                <span>Mostrar letra do PiuKê</span>
              </Button3D>
            </div>
          ) : (
            <KaraokeLyricsView
              lyrics={stageLyrics}
              plainLyrics={stagePlainLyrics}
              isYoutube={isYoutube}
              getCurrentTimeSec={getRealtimeClockSec}
              autoOffsetSec={syncState.offsetSec}
              manualOffsetSec={lyricOffsetSec}
              onAdjustManualOffset={handleAdjustManualOffset}
              onOneTapCalibrate={handleOneTapCalibrate}
              onSeekToSec={seekToTime}
              syncWarning={effectiveSyncWarning}
              syncDiffSec={effectiveSyncDiffSec}
              aiSyncing={aiSyncing}
              aiGeneratingLyrics={aiGeneratingLyrics}
              aiLyricsError={aiLyricsError}
              onGenerateWithAi={handleGenerateWithAiClick}
              onOpenLyricsEditor={openLyricsEditorModal}
              hiddenForTrack={isYoutube && syncState.preferVideoNativeLyrics}
              onToggleHiddenForTrack={handlePreferNativeVideoLyrics}
              focusMode={focusMode}
              onToggleFocusMode={hasYoutubeVisual ? handleToggleFocusModeClick : undefined}
            />
          )}

        {/* Thumb-Zone Transport, Live Voice PA Toggle & Mic Meter */}
        <section className="bg-white border-2 border-[#E2E8F0] border-b-4 rounded-3xl p-3.5 space-y-3">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <div className="flex items-center gap-1 text-xs font-extrabold text-[#0F172A] shrink-0">
              <Mic
                className={`w-4 h-4 ${
                  micState === 'active' ? 'text-[#0099CC]' : 'text-[#94A3B8]'
                }`}
              />
            </div>

            <div className="flex-1 min-w-[48px] h-3 rounded-full bg-[#E2E8F0] overflow-hidden border border-[#CBD5E1]">
              <div
                className="h-full rounded-full transition-[width] duration-75"
                style={{
                  width: `${micLevelPct}%`,
                  backgroundColor:
                    micLevelPct > 78
                      ? '#FF4B4B'
                      : micLevelPct > 28
                        ? '#00D4FF'
                        : '#F59E0B',
                }}
              />
            </div>

            <button
              type="button"
              onClick={handleToggleTvAudioOnly}
              className={`min-h-[36px] px-2.5 rounded-xl border-2 text-[11px] font-extrabold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                tvAudioOnly
                  ? 'bg-[#00D4FF] border-[#0099CC] text-[#0F172A]'
                  : tvStatus === 'connected'
                    ? 'bg-[#E0F9FF] border-[#00D4FF] text-[#007799]'
                    : 'bg-[#F4F7FA] border-[#CBD5E1] text-[#475569]'
              }`}
            >
              <Tv className="w-3.5 h-3.5" />
              <span>{tvAudioOnly ? 'Só na TV' : tvStatus === 'connected' ? 'Enviar TV' : 'TV'}</span>
            </button>

            <button
              type="button"
              onClick={handleToggleVoiceMonitor}
              className={`min-h-[36px] px-2.5 rounded-xl border-2 text-[11px] font-extrabold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                voiceMonitorEnabled
                  ? 'bg-[#0F172A] border-[#0F172A] text-[#FFE600]'
                  : 'bg-[#F4F7FA] border-[#CBD5E1] text-[#64748B]'
              }`}
            >
              {voiceMonitorEnabled ? (
                <Volume2 className="w-3.5 h-3.5" />
              ) : (
                <VolumeX className="w-3.5 h-3.5" />
              )}
              <span>{voiceMonitorEnabled ? 'Voz: ON' : 'Voz: OFF'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowCalibration(true)}
              className={`min-h-[36px] px-2.5 rounded-xl border-2 text-[11px] font-extrabold flex items-center gap-1 whitespace-nowrap shrink-0 ${
                latencyWarning
                  ? 'bg-[#FFFBEB] border-[#F59E0B] text-[#B45309]'
                  : 'bg-white border-[#CBD5E1] text-[#0F172A] hover:border-[#00D4FF]'
              }`}
            >
              {latencyWarning ? (
                <AlertTriangle className="w-3.5 h-3.5 text-[#D97706]" />
              ) : (
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#0099CC]" />
              )}
              <span>Mixer</span>
            </button>
          </div>

          {latencyWarning && voiceMonitorEnabled && (
            <div className="rounded-xl bg-[#FFFBEB] border border-[#FDE68A] px-3 py-1.5 text-[11px] font-semibold text-[#92400E] flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5" />
              <span>{latencyWarning}</span>
            </div>
          )}

          {replayedNotice && (
            <p className="text-xs text-center text-[#007799] font-extrabold">
              Replay livre na sessão — nenhum crédito descontado!
            </p>
          )}

          {/* Main Ergonomic 3D Buttons */}
          <div className="grid grid-cols-3 gap-2">
            <Button3D type="button" variant="white" size="md" onClick={handleReplay}>
              <RotateCcw className="w-4 h-4 text-[#0099CC]" />
              <span>Replay</span>
            </Button3D>

            <Button3D
              type="button"
              variant="neonBlue"
              size="md"
              onClick={isPlaying ? pausePlayback : startOrResumePlayback}
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
              <span>{isPlaying ? 'Pausar' : 'Cantar'}</span>
            </Button3D>

            <Button3D type="button" variant="gold" size="md" onClick={completePerformance}>
              <Flag className="w-4 h-4" />
              <span>Nota</span>
            </Button3D>
          </div>
        </section>
        </div>
      </main>

      {/* Bottom Sheet: Mixer de Voz (Noise Gate + Limiter Seguro + Eco <= 35%) & Calibração */}
      {showCalibration && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 px-safe"
          role="dialog"
          aria-modal="true"
          aria-label="Mixer de voz e calibração"
        >
          <div className="sheet-enter w-full max-w-md md:max-w-lg bg-[#F4F7FA] border-2 border-[#E2E8F0] rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[90vh] overflow-y-auto pb-safe shadow-2xl">
            <div className="w-10 h-1.5 bg-[#CBD5E1] rounded-full mx-auto sm:hidden" />
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Volume2 className="w-5 h-5 text-[#0099CC]" />
                <h2 className="font-display text-lg font-extrabold text-[#0F172A]">
                  Mixer de Voz na TV / Som
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowCalibration(false)}
                aria-label="Fechar mixer"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-2xl bg-white border-2 border-[#E2E8F0] text-[#475569] hover:text-[#0F172A]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Botão Único: Modo TV / Festa vs Modo Celular / Cabo */}
            <div
              className={`rounded-3xl border-2 border-b-4 p-4 space-y-2.5 transition-colors ${
                partyTvMode
                  ? 'bg-[#FFFBEB] border-[#F59E0B]'
                  : 'bg-white border-[#E2E8F0]'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <span className="text-sm font-extrabold text-[#0F172A] flex items-center gap-1.5">
                    <Tv className="w-4 h-4 text-[#D97706]" />
                    <span>Modo TV / Festa</span>
                  </span>
                  <span className="text-[11px] font-medium text-[#475569] block">
                    {partyTvMode
                      ? 'Preset de TV ativo · Reverb 0% · Voz 50% · Expander firme'
                      : 'Modo Celular / Cabo · Reverb 20% · Voz 85% · Som natural'}
                  </span>
                </div>
                <Button3D
                  type="button"
                  variant={partyTvMode ? 'darkBadge' : 'white'}
                  size="sm"
                  onClick={handleTogglePartyTvMode}
                  aria-pressed={partyTvMode}
                >
                  {partyTvMode ? 'ON · Ativo' : 'Ativar'}
                </Button3D>
              </div>

              {partyTvMode && (
                <p className="text-xs font-semibold text-[#92400E] leading-relaxed pt-1 border-t border-[#FDE68A]">
                  Modo Festa ativo: reverb zerado e proteção reforçada para a TV. Segure o aparelho a
                  ~10–15 cm da boca.
                </p>
              )}
            </div>

            {latencyWarning && (
              <div className="rounded-2xl bg-[#FFFBEB] border-2 border-[#FDE68A] p-3.5 flex items-start gap-2.5 text-xs font-semibold text-[#92400E] leading-relaxed">
                <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                <span>{latencyWarning}</span>
              </div>
            )}

            {/* Controle 0: Telão TV / Projetor — Áudio só na TV (Celular 100% mudo) + Modo Visual */}
            <div
              className={`rounded-3xl border-2 border-b-4 p-4 space-y-3 transition-colors ${
                tvAudioOnly
                  ? 'bg-[#E0F9FF] border-[#00D4FF]'
                  : 'bg-white border-[#E2E8F0]'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-sm font-extrabold text-[#0F172A] flex items-center gap-1.5">
                    <Tv className="w-4 h-4 text-[#0099CC]" />
                    <span>Áudio só na TV (Celular mudo)</span>
                  </span>
                  <span className="text-[11px] text-[#475569] block leading-snug">
                    {tvStatus === 'connected'
                      ? !isYoutube && !hasCloudStems
                        ? 'Instrumental local + sua voz saem juntos na TV via WebRTC; celular mudo.'
                        : 'Vídeo/música e sua voz saem juntos na TV; alto-falante do celular fica mudo.'
                      : 'Conecte uma TV, projetor ou notebook em /tv para jogar voz e música sem microfonia.'}
                  </span>
                </div>
                <Button3D
                  type="button"
                  variant={tvAudioOnly ? 'neonBlue' : 'white'}
                  size="sm"
                  onClick={handleToggleTvAudioOnly}
                >
                  {tvStatus !== 'connected' ? 'Conectar TV' : tvAudioOnly ? 'ATIVO' : 'ATIVAR'}
                </Button3D>
              </div>

              {tvStatus === 'connected' && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleChangeTvDisplayMode('telao')}
                    className={`min-h-[38px] rounded-xl border-2 text-xs font-extrabold transition-colors ${
                      tvDisplayMode === 'telao'
                        ? 'bg-[#0F172A] border-[#0F172A] text-[#FFE600]'
                        : 'bg-white border-[#CBD5E1] text-[#475569]'
                    }`}
                  >
                    Telão Karaokê
                  </button>
                  <button
                    type="button"
                    onClick={() => handleChangeTvDisplayMode('espelho')}
                    className={`min-h-[38px] rounded-xl border-2 text-xs font-extrabold transition-colors ${
                      tvDisplayMode === 'espelho'
                        ? 'bg-[#0F172A] border-[#0F172A] text-[#FFE600]'
                        : 'bg-white border-[#CBD5E1] text-[#475569]'
                    }`}
                  >
                    Espelho do Palco
                  </button>
                </div>
              )}
            </div>

            {/* Controle 1: Volume da Voz + Música/Instrumental + Reverb/Eco de palco */}
            <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 p-4 space-y-3.5">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-sm font-extrabold text-[#0F172A] block">
                    Retorno local no aparelho (fone/cabo)
                  </span>
                  <span className="text-[11px] text-[#64748B]">
                    Mantido MUDO por padrão para evitar microfonia. Ligue só com fone ou cabo P2/HDMI.
                  </span>
                </div>
                <Button3D
                  type="button"
                  variant={voiceMonitorEnabled ? 'neonBlue' : 'white'}
                  size="sm"
                  onClick={handleToggleVoiceMonitor}
                >
                  {voiceMonitorEnabled ? 'LIGADO' : 'MUDO'}
                </Button3D>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#475569]">Volume da Voz (microfone)</span>
                  <span className="font-mono font-extrabold text-[#D97706] tabular-nums">
                    {Math.round(voiceVolume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={140}
                  step={5}
                  value={Math.round(voiceVolume * 100)}
                  onChange={(e) => {
                    const val = Number(e.target.value) / 100;
                    setVoiceVolume(val);
                  }}
                  aria-label="Volume da voz no microfone"
                  className="w-full accent-[#00D4FF] h-2 bg-[#E2E8F0] rounded-lg cursor-pointer"
                />
              </div>

              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#475569]">Volume da Música / Instrumental</span>
                  <span className="font-mono font-extrabold text-[#007799] tabular-nums">
                    {Math.round(musicVolume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round(musicVolume * 100)}
                  onChange={(e) => setMusicVolume(Number(e.target.value) / 100)}
                  aria-label="Volume da música e instrumental"
                  className="w-full accent-[#00D4FF] h-2 bg-[#E2E8F0] rounded-lg cursor-pointer"
                />
              </div>

              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#475569]">Reverb / Eco de palco (máx. 40%)</span>
                  <span className="font-mono font-extrabold text-[#007799] tabular-nums">
                    {Math.round(echoAmount * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={40}
                  step={5}
                  value={Math.round(echoAmount * 100)}
                  onChange={(e) => setEchoAmount(Number(e.target.value) / 100)}
                  aria-label="Reverb e eco de palco"
                  className="w-full accent-[#00D4FF] h-2 bg-[#E2E8F0] rounded-lg cursor-pointer"
                />
              </div>

              <div className="pt-2 border-t border-[#E2E8F0] flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-xs font-extrabold text-[#0F172A] block">
                    Ambiente muito barulhento (filtro extra)
                  </span>
                  <span className="text-[11px] text-[#64748B] block leading-snug">
                    Desligado (recomendado) preserva notas longas e voz natural. Ligue só com muito
                    ruído de fundo.
                  </span>
                </div>
                <Button3D
                  type="button"
                  variant={noisyRoomSuppression ? 'neonYellow' : 'white'}
                  size="sm"
                  onClick={handleToggleNoisyRoomSuppression}
                  aria-pressed={noisyRoomSuppression}
                >
                  {noisyRoomSuppression ? 'ON' : 'OFF'}
                </Button3D>
              </div>
            </div>

            {/* Controle Extra (Nuvem / Local / Demo): Voz Guia Original (0% padrão = karaokê puro) */}
            {!isYoutube && (
              <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-extrabold text-[#0F172A] flex items-center gap-1.5">
                      <Music2 className="w-4 h-4 text-[#007799]" />
                      <span>Voz Guia Original</span>
                    </span>
                    <span className="text-[11px] text-[#64748B] block">
                      0% = karaokê puro (graves e bateria preservados) · suba 20–30% para treinar
                    </span>
                  </div>
                  <span className="font-mono text-sm font-extrabold text-[#007799] tabular-nums shrink-0">
                    {Math.round(guideVocalVolume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round(guideVocalVolume * 100)}
                  onChange={(e) => setGuideVocalVolume(Number(e.target.value) / 100)}
                  aria-label="Volume da voz guia original"
                  className="w-full accent-[#00D4FF] h-2 bg-[#E2E8F0] rounded-lg cursor-pointer"
                />
                <div className="flex justify-between font-mono text-[11px] text-[#64748B]">
                  <span>0% (Karaokê puro)</span>
                  <span>50%</span>
                  <span>100%</span>
                </div>
              </div>
            )}

            {/* Módulo 3: Modo Turbo Sem Voz (Cancelamento de Fase < 135 Hz) */}
            <div
              title={phaseSupport.supported ? undefined : YOUTUBE_PHASE_BLOCKED_TOOLTIP}
              className={`rounded-3xl border-2 border-b-4 p-4 space-y-2.5 ${
                phaseSupport.supported
                  ? 'bg-white border-[#E2E8F0]'
                  : 'bg-[#F8FAFC] border-[#E2E8F0] opacity-85'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-sm font-extrabold text-[#0F172A] flex items-center gap-1.5">
                    <Zap className="w-4 h-4 text-[#D97706] shrink-0" />
                    <span>Modo Turbo Sem Voz (135 Hz)</span>
                  </span>
                  <span className="text-[11px] text-[#64748B] block">
                    Cancelamento de fase Web Audio preservando graves e bumbo abaixo de 135 Hz
                  </span>
                </div>
                <span className="font-mono text-sm font-extrabold text-[#D97706] tabular-nums shrink-0">
                  {phaseSupport.supported ? `${Math.round(turboPhaseStrength * 100)}%` : 'OFF'}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                disabled={!phaseSupport.supported}
                value={phaseSupport.supported ? Math.round(turboPhaseStrength * 100) : 0}
                onChange={(e) => {
                  const strength = Number(e.target.value) / 100;
                  setTurboPhaseStrength(strength);
                  if (!hasCloudStems) {
                    setGuideVocalVolume(Number((1 - strength).toFixed(2)));
                  }
                }}
                aria-label="Intensidade do Modo Turbo Sem Voz"
                className="w-full accent-[#F59E0B] h-2 bg-[#E2E8F0] rounded-lg cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
              />
              {!phaseSupport.supported && (
                <p className="text-[11px] font-semibold text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-xl px-2.5 py-1.5 leading-snug">
                  {YOUTUBE_PHASE_BLOCKED_TOOLTIP}
                </p>
              )}
            </div>

            {/* Controle 2: Calibração de atraso Bluetooth / TV */}
            <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#475569]">
                  Calibração YIN ({partyTvMode ? 'Modo TV / Festa' : 'Modo Celular / Cabo'})
                </span>
                <span className="font-mono text-base font-extrabold text-[#007799] tabular-nums">
                  {micOffsetMs >= 0 ? `+${micOffsetMs} ms` : `${micOffsetMs} ms`}
                </span>
              </div>
              <input
                type="range"
                min={-300}
                max={400}
                step={10}
                value={micOffsetMs}
                onChange={(e) => handleMicOffsetChange(Number(e.target.value))}
                className="w-full accent-[#00D4FF] h-2 bg-[#E2E8F0] rounded-lg cursor-pointer"
              />
              <div className="flex justify-between font-mono text-[11px] text-[#64748B]">
                <span>-300 ms</span>
                <span>0 ms</span>
                <span>+400 ms</span>
              </div>
            </div>

            {/* Atalho rápido para Gerar / Editar letra com IA */}
            <div className="rounded-3xl bg-[#FFFBEB] border-2 border-[#FDE68A] p-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <span className="text-xs font-extrabold text-[#92400E] block">
                  Letra sincronizada com IA (Gemini)
                </span>
                <span className="text-[11px] text-[#B45309] block">
                  Gere, transcreva ou cole sua própria letra ao vivo.
                </span>
              </div>
              <Button3D
                type="button"
                variant="gold"
                size="sm"
                onClick={() => {
                  setShowCalibration(false);
                  openLyricsEditorModal();
                }}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Abrir</span>
              </Button3D>
            </div>

            <div className="flex gap-3">
              <Button3D
                type="button"
                variant="white"
                size="md"
                onClick={() => {
                  setGuideVocalVolume(0);
                  setTurboPhaseStrength(0);
                  setMusicVolume(0.75);
                  if (noisyRoomSuppressionRef.current) {
                    handleToggleNoisyRoomSuppression();
                  }
                  if (partyTvMode) {
                    handleMicOffsetChange(220);
                    setVoiceVolume(0.5);
                    setEchoAmount(0);
                  } else {
                    handleMicOffsetChange(0);
                    setVoiceVolume(0.85);
                    setEchoAmount(0.2);
                  }
                }}
              >
                Padrão
              </Button3D>
              <Button3D
                type="button"
                variant="neonBlue"
                size="md"
                onClick={() => setShowCalibration(false)}
                className="flex-1"
              >
                Aplicar ajustes
              </Button3D>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Colar / Editar / Gerar Letra Sincronizada com IA (Gemini Grátis) */}
      {showLyricsModal && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 px-safe"
          role="dialog"
          aria-modal="true"
          aria-label="Editar ou gerar letra sincronizada com IA"
        >
          <div className="sheet-enter w-full max-w-lg bg-[#F4F7FA] border-2 border-[#E2E8F0] rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[90vh] overflow-y-auto pb-safe shadow-2xl">
            <div className="w-10 h-1.5 bg-[#CBD5E1] rounded-full mx-auto sm:hidden" />

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-5 h-5 text-[#D97706] shrink-0" />
                <div className="min-w-0">
                  <h2 className="font-display text-lg font-extrabold text-[#0F172A] truncate">
                    Letra no Palco &amp; IA Gemini
                  </h2>
                  <p className="text-[11px] font-medium text-[#64748B] truncate">
                    {song.title}
                    {song.artist ? ` · ${song.artist}` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowLyricsModal(false)}
                aria-label="Fechar editor de letra"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-2xl bg-white border-2 border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] p-4 space-y-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="piuke-lyrics-draft"
                  className="text-xs font-extrabold text-[#0F172A] block"
                >
                  Sua letra (texto simples ou formato LRC [mm:ss.xx])
                </label>
                <textarea
                  id="piuke-lyrics-draft"
                  rows={7}
                  value={lyricsDraftText}
                  onChange={(e) => setLyricsDraftText(e.target.value)}
                  placeholder={
                    '[00:12.00] Cole aqui sua letra sincronizada em LRC...\nOu cole apenas os versos (uma frase por linha) e clique em Aplicar ou Sincronizar com IA!'
                  }
                  className="w-full rounded-2xl bg-[#F4F7FA] border-2 border-[#E2E8F0] p-3 text-xs font-mono text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#00D4FF] resize-y"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="piuke-lyrics-prompt"
                  className="text-xs font-extrabold text-[#0F172A] block"
                >
                  Pedido opcional para a IA (criar ou adaptar letra)
                </label>
                <input
                  id="piuke-lyrics-prompt"
                  type="text"
                  value={customAiPrompt}
                  onChange={(e) => setCustomAiPrompt(e.target.value)}
                  placeholder="Ex.: crie uma paródia divertida de aniversário para cantar neste ritmo"
                  maxLength={400}
                  className="w-full h-11 px-3.5 rounded-2xl bg-[#F4F7FA] border-2 border-[#E2E8F0] text-xs font-semibold text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#00D4FF]"
                />
              </div>

              <p className="text-[11px] text-[#64748B] leading-relaxed">
                {!isYoutube && song.file
                  ? 'Em arquivos do aparelho, a IA pode ouvir um áudio leve (8 kHz) para sincronizar os tempos reais automaticamente.'
                  : 'No YouTube ou texto colado, a IA gera os tempos [mm:ss.xx] ajustados à duração da música.'}
              </p>

              {aiLyricsError && (
                <div
                  role="alert"
                  className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs font-bold text-[#B91C1C]"
                >
                  {aiLyricsError}
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <Button3D
                type="button"
                variant="white"
                size="md"
                disabled={aiGeneratingLyrics}
                onClick={handleApplyPastedLyrics}
                className="flex-1"
              >
                <FileEdit className="w-4 h-4 text-[#007799]" />
                <span>Aplicar letra colada</span>
              </Button3D>

              <Button3D
                type="button"
                variant="gold"
                size="md"
                disabled={aiGeneratingLyrics}
                onClick={() =>
                  handleGenerateLyricsWithAI({
                    draftText: lyricsDraftText,
                    promptText: customAiPrompt,
                  })
                }
                className="flex-1"
              >
                {aiGeneratingLyrics ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                <span>
                  {aiGeneratingLyrics ? 'Sincronizando...' : 'Sincronizar / Gerar com IA'}
                </span>
              </Button3D>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
