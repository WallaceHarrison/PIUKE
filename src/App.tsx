import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Crown,
  Disc3,
  FileAudio,
  Flame,
  ListMusic,
  Loader2,
  LogOut,
  Mic2,
  Play,
  Plus,
  QrCode,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Tablet,
  Trash2,
  Tv,
  Youtube,
  Zap,
} from 'lucide-react';
import {
  APP_CONFIG,
  Difficulty,
  DIFFICULTY_LABELS,
} from './config/piukeConfig';
import {
  ApiHttpError,
  BootstrapStatus,
  cleanSongMetadataWithGemini,
  clearSavedSession,
  consumeSongCredit,
  createPartySession,
  fetchBootstrapStatus,
  fetchCurrentUser,
  fetchPartyQueue,
  generateLyricsWithGemini,
  loadSavedSession,
  logoutUser,
  pingServerHealth,
  removePartyQueueItem,
  saveSession,
  searchYouTubeSongs,
  UserSession,
  YouTubeSearchResult,
} from './services/apiClient';
import {
  fetchMultiSourceLyrics,
  MAX_DURATION_SECONDS,
} from './services/lyricsEngine';
import { TvBridgeClient, TvConnectionStatus } from './services/tvSync';
import {
  getPreloadedTrackMeta,
  PreloadedTrackMeta,
  QueuePreloadCandidate,
} from './hooks/useDualStemPlayer';
import {
  encodeAudioToMono8kWavBase64,
  getCachedTrackCount,
  hasCachedTrack,
} from './utils/audioSeparator';
import {
  CustomMediaSlot,
  deleteCustomMediaSlot,
  loadAllCustomMediaUrls,
  saveCustomMediaFile,
} from './utils/customMediaStore';
import { DEMO_TRACKS } from './utils/demoTracks';
import {
  GamificationProfile,
  loadGamificationProfile,
  recordSongPerformance,
} from './utils/gamificationStore';
import {
  enrichLyricsWithWordTimings,
  LyricLine,
  parseLRC,
} from './utils/lrclib';
import {
  configureNativeStatusBar,
  triggerTactileFeedback,
} from './utils/nativeAndroid';
import { ScoreBreakdown } from './utils/yinPitch';
import type { ActiveSongItem } from './components/KaraokeStage';
import { IntroSplash } from './components/IntroSplash';
import { OfflineIndicator } from './components/OfflineIndicator';

const AdminPanel = lazy(() =>
  import('./components/AdminPanel').then((m) => ({ default: m.AdminPanel }))
);
const AndroidInstallModal = lazy(() =>
  import('./components/AndroidInstallModal').then((m) => ({ default: m.AndroidInstallModal }))
);
const PWAInstallButton = lazy(() =>
  import('./components/AndroidInstallModal').then((m) => ({ default: m.PWAInstallButton }))
);
const KaraokeStage = lazy(() =>
  import('./components/KaraokeStage').then((m) => ({ default: m.KaraokeStage }))
);
const LoginView = lazy(() =>
  import('./components/LoginView').then((m) => ({ default: m.LoginView }))
);
const MediaCustomizerModal = lazy(() =>
  import('./components/MediaCustomizerModal').then((m) => ({ default: m.MediaCustomizerModal }))
);
const PartyGuestView = lazy(() =>
  import('./components/PartyGuestView').then((m) => ({ default: m.PartyGuestView }))
);
const PartyQrModal = lazy(() =>
  import('./components/PartyQrModal').then((m) => ({ default: m.PartyQrModal }))
);
const PixPaywallModal = lazy(() =>
  import('./components/PixPaywallModal').then((m) => ({ default: m.PixPaywallModal }))
);
const ScorecardView = lazy(() =>
  import('./components/ScorecardView').then((m) => ({ default: m.ScorecardView }))
);
const TvBridgeModal = lazy(() =>
  import('./components/TvBridgeModal').then((m) => ({ default: m.TvBridgeModal }))
);
const TvReceiverView = lazy(() =>
  import('./components/TvReceiverView').then((m) => ({ default: m.TvReceiverView }))
);
import {
  BottomNav,
  Button3D,
  GamifiedCard,
  MainMobileTab,
  MascotBubble,
  TopStatusBar,
} from './components/ui/DuolingoPrimitives';

type ViewMode = 'hub' | 'stage' | 'scorecard';

const QUICK_YOUTUBE_SUGGESTIONS = [
  'Evidências Chitãozinho e Xororó',
  'Boate Azul',
  'Shallow Lady Gaga',
  'Garota de Ipanema',
];

const CURATED_COLLECTIONS = [
  {
    id: 'sertanejo',
    title: 'Modão & Sertanejo',
    subtitle: 'Clássicos de bar e festa',
    query: 'Evidências Chitãozinho e Xororó',
    cover: '/src/assets/images/collection_sertanejo_1798396540421.jpg',
  },
  {
    id: 'pop_rock',
    title: 'Pop & Rock de Palco',
    subtitle: 'Refrões fortes no gogó',
    query: 'Bohemian Rhapsody Queen',
    cover: '/src/assets/images/collection_rock_pop_1798396540098.jpg',
  },
  {
    id: 'mpb_brasil',
    title: 'MPB & Bossa Nova',
    subtitle: 'Suaves para cantar junto',
    query: 'Garota de Ipanema Tom Jobim',
    cover: '/src/assets/images/collection_mpb_festa_1798396539643.jpg',
  },
  {
    id: 'festa_hits',
    title: 'Internacional Hits',
    subtitle: 'Duetos e sucessos globais',
    query: 'Shallow Lady Gaga Bradley Cooper',
    cover: '/src/assets/images/hero_stage_studio_1798396539159.jpg',
  },
];

function extractPartySessionFromPath(): string | null {
  if (typeof window === 'undefined') return null;
  const match = window.location.pathname.match(/^\/festa\/([a-zA-Z0-9_-]{6,32})\/?$/);
  return match ? match[1].toUpperCase() : null;
}

function extractTvRouteFromPath(): { isTv: boolean; code: string | null } {
  if (typeof window === 'undefined') return { isTv: false, code: null };
  const match = window.location.pathname.match(/^\/tv(?:\/(\d{4}))?\/?$/);
  return match ? { isTv: true, code: match[1] || null } : { isTv: false, code: null };
}

function LazyRouteFallback({ dark = false, label = 'Carregando PiuKê...' }: { dark?: boolean; label?: string }) {
  return (
    <div
      className={`min-h-[100dvh] flex flex-col items-center justify-center gap-3 p-6 ${
        dark ? 'bg-[#050814] text-white' : 'bg-[#F4F7FA] text-[#0F172A]'
      }`}
    >
      <Loader2 className="w-8 h-8 animate-spin text-[#00D4FF]" />
      <p className="text-xs font-extrabold tracking-wide opacity-80">{label}</p>
    </div>
  );
}

export default function App() {
  const partyRouteSessionId = extractPartySessionFromPath();
  if (partyRouteSessionId) {
    return (
      <Suspense fallback={<LazyRouteFallback label="Abrindo Modo Festa..." />}>
        <PartyGuestView sessionId={partyRouteSessionId} />
      </Suspense>
    );
  }
  const tvRoute = extractTvRouteFromPath();
  if (tvRoute.isTv) {
    return (
      <Suspense fallback={<LazyRouteFallback dark label="Abrindo Telão PiuKê..." />}>
        <TvReceiverView initialCode={tvRoute.code} />
      </Suspense>
    );
  }
  return <PiukeMainApp />;
}

function PiukeMainApp() {
  const initialSavedSession = useMemo(() => loadSavedSession(), []);
  const [bootstrap, setBootstrap] = useState<BootstrapStatus | null>(null);
  const [session, setSession] = useState<UserSession | null>(initialSavedSession);
  const persistSessionRef = useRef<boolean>(Boolean(initialSavedSession));
  const [viewMode, setViewMode] = useState<ViewMode>('hub');
  const [activeTab, setActiveTab] = useState<MainMobileTab>('home');
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [difficulty, setDifficulty] = useState<Difficulty>('medium');

  const [ytQuery, setYtQuery] = useState('');
  const [ytKaraokeOnly, setYtKaraokeOnly] = useState(true);
  const [ytSearching, setYtSearching] = useState(false);
  const [ytResults, setYtResults] = useState<YouTubeSearchResult[]>([]);
  const [ytHasSearched, setYtHasSearched] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);
  const [preparingYtId, setPreparingYtId] = useState<string | null>(null);

  const [localSongs, setLocalSongs] = useState<ActiveSongItem[]>([]);
  const [queue, setQueue] = useState<ActiveSongItem[]>([]);
  const [activeSong, setActiveSong] = useState<ActiveSongItem | null>(null);
  const [lastScore, setLastScore] = useState<ScoreBreakdown | null>(null);
  const [lastRewards, setLastRewards] = useState<{
    xpEarned: number;
    starsEarned: 0 | 1 | 2 | 3;
  } | null>(null);
  const [gamificationProfile, setGamificationProfile] = useState<GamificationProfile>(() =>
    loadGamificationProfile()
  );

  const [importingFile, setImportingFile] = useState(false);
  const [autoAiLyricsOnImport, setAutoAiLyricsOnImport] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [showPixModal, setShowPixModal] = useState(false);
  const [pendingSongAfterPix, setPendingSongAfterPix] = useState<ActiveSongItem | null>(null);
  const [showTvModal, setShowTvModal] = useState(false);
  const [showMediaModal, setShowMediaModal] = useState(false);
  const [showAndroidModal, setShowAndroidModal] = useState(false);

  // Modo Festa (QR Code): fila colaborativa em tempo real para convidados sem login
  const [partySessionId, setPartySessionId] = useState<string | null>(null);
  const [showPartyQrModal, setShowPartyQrModal] = useState(false);
  const [partyCreating, setPartyCreating] = useState(false);
  const [partyError, setPartyError] = useState<string | null>(null);
  const seenPartyItemIdsRef = useRef<Set<string>>(new Set());

  const [showIntro, setShowIntro] = useState(() => !initialSavedSession);
  const [introRevealSignal, setIntroRevealSignal] = useState(0);
  const [tvStatus, setTvStatus] = useState<TvConnectionStatus>('disconnected');
  const [tvStatusDetail, setTvStatusDetail] = useState<string | undefined>(undefined);
  const [tvRoomCode, setTvRoomCode] = useState<string | null>(null);
  const [customMedia, setCustomMedia] = useState<Partial<Record<CustomMediaSlot, string>>>({});
  const [cacheVersion, setCacheVersion] = useState(0);

  const tvBridgeRef = useRef<TvBridgeClient | null>(null);
  if (!tvBridgeRef.current) {
    tvBridgeRef.current = new TvBridgeClient();
  }

  useEffect(() => {
    configureNativeStatusBar();
    const bridge = tvBridgeRef.current!;
    bridge.setStatusListener((st, detail, code) => {
      setTvStatus(st);
      setTvStatusDetail(detail);
      setTvRoomCode(code ?? null);
    });
    return () => bridge.disconnect();
  }, []);

  // Ping silencioso ao abrir o app para ir acordando o servidor Render + validação silenciosa da sessão salva
  useEffect(() => {
    let cancelled = false;

    pingServerHealth().catch(() => {});

    fetchBootstrapStatus()
      .then((data) => {
        if (!cancelled) setBootstrap(data);
      })
      .catch(() => {});

    loadAllCustomMediaUrls().then((urls) => {
      if (!cancelled) setCustomMedia(urls);
    });

    if (initialSavedSession?.token) {
      fetchCurrentUser(initialSavedSession.token)
        .then((freshSession) => {
          if (cancelled) return;
          setSession(freshSession);
          if (persistSessionRef.current) {
            saveSession(freshSession);
          }
        })
        .catch((err) => {
          if (cancelled) return;
          const apiErr = err as ApiHttpError;
          // NUNCA desloga por erro de rede, timeout ou Render acordando (502/503);
          // remove a sessão salva APENAS se o servidor responder explicitamente 401.
          if (apiErr?.status === 401) {
            clearSavedSession();
            persistSessionRef.current = false;
            setSession(null);
            setViewMode('hub');
            setShowIntro(false);
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [initialSavedSession]);

  // Mantém sessão persistida sincronizada quando plano ou créditos mudam
  useEffect(() => {
    if (session && persistSessionRef.current) {
      saveSession(session);
    }
  }, [session]);

  // Tratamento seguro do botão/gesto Voltar do Android (fecha modais ou sai do palco sem encerrar o app)
  const backGuardActiveRef = useRef(false);
  const backStateRef = useRef({
    viewMode,
    showAdminPanel,
    showPixModal,
    showTvModal,
    showMediaModal,
    showAndroidModal,
    showPartyQrModal,
  });
  backStateRef.current = {
    viewMode,
    showAdminPanel,
    showPixModal,
    showTvModal,
    showMediaModal,
    showAndroidModal,
    showPartyQrModal,
  };

  const hasOpenBackLayer =
    showPartyQrModal ||
    showAndroidModal ||
    showMediaModal ||
    showTvModal ||
    showPixModal ||
    showAdminPanel ||
    viewMode !== 'hub';

  useEffect(() => {
    if (hasOpenBackLayer && !backGuardActiveRef.current) {
      try {
        window.history.pushState({ piukeBackGuard: true }, '');
        backGuardActiveRef.current = true;
      } catch {
        // ignora ambientes sem history API
      }
    }
  }, [hasOpenBackLayer]);

  useEffect(() => {
    const handlePopState = () => {
      backGuardActiveRef.current = false;
      const st = backStateRef.current;
      if (st.showPartyQrModal) {
        setShowPartyQrModal(false);
      } else if (st.showAndroidModal) {
        setShowAndroidModal(false);
      } else if (st.showMediaModal) {
        setShowMediaModal(false);
      } else if (st.showTvModal) {
        setShowTvModal(false);
      } else if (st.showPixModal) {
        setShowPixModal(false);
      } else if (st.showAdminPanel) {
        setShowAdminPanel(false);
      } else if (st.viewMode === 'stage' || st.viewMode === 'scorecard') {
        setViewMode('hub');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const demoSongs: ActiveSongItem[] = useMemo(
    () =>
      DEMO_TRACKS.map((d) => ({
        key: d.id,
        title: d.title,
        artist: d.artist,
        sourceType: 'demo',
        demoTrack: d,
        lyrics: enrichLyricsWithWordTimings(d.lyrics, d.durationSec),
        durationSec: d.durationSec,
      })),
    []
  );

  const freeTrialMax = bootstrap?.freeTrialSongs ?? APP_CONFIG.FREE_TRIAL_SONGS;

  const planSummaryText = useMemo(() => {
    if (!session) return '';
    if (session.role === 'admin') return 'Admin ilimitado';
    if (session.planStatus === 'active') {
      const label = session.planType === 'annual' ? 'Anual' : 'Mensal';
      if (session.validUntil) {
        const formatted = new Date(session.validUntil).toLocaleDateString('pt-BR');
        return `Assinante Ativo (${label}) até ${formatted}`;
      }
      return `Assinante Ativo (${label})`;
    }
    if (session.planStatus === 'trial') {
      return `Teste Grátis: ${session.trialSongsRemaining} de ${freeTrialMax} músicas`;
    }
    return `Teste Grátis encerrado (0 de ${freeTrialMax})`;
  }, [session, freeTrialMax]);

  const showToast = useCallback((msg: string) => {
    setStatusMessage(msg);
    window.setTimeout(() => {
      setStatusMessage((prev) => (prev === msg ? null : prev));
    }, 3400);
  }, []);

  const handleUploadMediaSlot = async (slot: CustomMediaSlot, file: File) => {
    const prevUrl = customMedia[slot];
    if (prevUrl) URL.revokeObjectURL(prevUrl);
    const url = await saveCustomMediaFile(slot, file);
    setCustomMedia((prev) => ({ ...prev, [slot]: url }));
    showToast('Mídia do PiuKê atualizada!');
  };

  const handleResetMediaSlot = async (slot: CustomMediaSlot) => {
    const prevUrl = customMedia[slot];
    if (prevUrl) URL.revokeObjectURL(prevUrl);
    await deleteCustomMediaSlot(slot);
    setCustomMedia((prev) => {
      const next = { ...prev };
      delete next[slot];
      return next;
    });
    showToast('Mídia restaurada para o padrão.');
  };

  const launchSong = useCallback(
    async (song: ActiveSongItem, isReplay = false) => {
      if (!session) return;
      triggerTactileFeedback('medium');

      const hasValidActivePlan =
        session.planStatus === 'active' &&
        (!session.validUntil || new Date(session.validUntil).getTime() > Date.now());
      const isLocalOrDemo = song.sourceType === 'demo' || song.sourceType === 'file';
      const canFallbackOffline =
        session.role === 'admin' ||
        hasValidActivePlan ||
        (isLocalOrDemo && session.trialSongsRemaining > 0);

      const openStageNow = () => {
        setActiveSong(song);
        setLastScore(null);
        setLastRewards(null);
        setViewMode('stage');
      };

      // Se estiver sem internet e apto para modo offline (demo/arquivo local ou admin/assinante), abre direto!
      if (typeof navigator !== 'undefined' && navigator.onLine === false && canFallbackOffline) {
        if (session.role !== 'admin' && !hasValidActivePlan && !isReplay) {
          setSession((prev) =>
            prev
              ? {
                  ...prev,
                  trialSongsRemaining: Math.max(0, prev.trialSongsRemaining - 1),
                  planStatus: prev.trialSongsRemaining - 1 <= 0 ? 'expired' : prev.planStatus,
                }
              : prev
          );
        }
        showToast('Modo offline ativo — abrindo faixa local/demo no palco!');
        openStageNow();
        return;
      }

      try {
        const usage = await consumeSongCredit(session.token, song.key);
        setSession((prev) =>
          prev
            ? {
                ...prev,
                trialSongsRemaining: usage.trialSongsRemaining,
                planStatus: usage.planStatus,
              }
            : prev
        );

        if (!usage.allowed) {
          setPendingSongAfterPix(song);
          setShowPixModal(true);
          return;
        }

        if (!isReplay && usage.replayedFree) {
          showToast('Replay gratuito na sessão — nenhum crédito descontado.');
        }

        openStageNow();
      } catch (err) {
        const apiErr = err as ApiHttpError;
        if (apiErr?.status === 401) {
          clearSavedSession();
          persistSessionRef.current = false;
          setSession(null);
          setViewMode('hub');
          showToast('Sua sessão foi encerrada. Faça login novamente.');
          return;
        }

        // Falha de rede / Render acordando: libera palco automaticamente para admin, assinante ativo ou faixa local/demo com créditos
        if (canFallbackOffline) {
          if (session.role !== 'admin' && !hasValidActivePlan && !isReplay) {
            setSession((prev) =>
              prev
                ? {
                    ...prev,
                    trialSongsRemaining: Math.max(0, prev.trialSongsRemaining - 1),
                    planStatus: prev.trialSongsRemaining - 1 <= 0 ? 'expired' : prev.planStatus,
                  }
                : prev
            );
          }
          if (isLocalOrDemo) {
            showToast('Servidor acordando ou offline — abrindo faixa local/demo no palco!');
          }
          openStageNow();
          return;
        }

        showToast(apiErr?.message || 'Erro ao iniciar a faixa.');
      }
    },
    [session, showToast]
  );

  const runYouTubeSearch = useCallback(
    async (queryText: string, karaokeMode: boolean) => {
      if (!session) return;
      const cleanedQuery = queryText.trim();
      if (!cleanedQuery) {
        setYtError('Digite o nome da música, artista ou cole um link do YouTube.');
        return;
      }
      setYtSearching(true);
      setYtError(null);
      setYtHasSearched(true);
      try {
        const res = await searchYouTubeSongs(session.token, cleanedQuery, karaokeMode);
        setYtResults(res.results || []);
        if (!res.results || res.results.length === 0) {
          setYtError(
            'Nenhum vídeo encontrado para essa busca. Tente outro termo ou cole o link direto do YouTube.'
          );
        }
      } catch (err) {
        setYtResults([]);
        setYtError((err as Error).message || 'Falha ao consultar o YouTube.');
      } finally {
        setYtSearching(false);
      }
    },
    [session]
  );

  const handleYouTubeSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    triggerTactileFeedback('light');
    runYouTubeSearch(ytQuery, ytKaraokeOnly);
  };

  const buildYoutubeSongItem = useCallback(
    async (item: YouTubeSearchResult): Promise<ActiveSongItem> => {
      if (!session) {
        throw new Error('Sessão expirada.');
      }
      const searchMode: 'karaoke' | 'original' = ytKaraokeOnly ? 'karaoke' : 'original';
      if (item.durationSec && item.durationSec > MAX_DURATION_SECONDS) {
        showToast(
          `Vídeo com mais de 7 min (${Math.round(item.durationSec / 60)} min): IA desativada, abrindo em Modo YouTube simples.`
        );
      }
      const cleaned = await cleanSongMetadataWithGemini(session.token, item.title);
      // Na aba "Versão Karaokê", abre direto sem travar buscando letra pesada; na aba "Vídeo Original", busca referência de texto (LRCLIB/Lyrica) para o Gemini revisar a legenda real do vídeo.
      const bundle =
        searchMode === 'karaoke'
          ? {
              lines: [],
              plainText: '',
              source: 'none' as const,
              lyricsDurationSec: undefined,
              syncWarning: false,
              syncDiffSec: 0,
            }
          : await fetchMultiSourceLyrics({
              artist: cleaned.artist,
              title: cleaned.title || item.title,
              videoDurationSec: item.durationSec || undefined,
            });
      return {
        key: `yt:${item.videoId}`,
        title: cleaned.title || item.title,
        artist: cleaned.artist || item.channel,
        sourceType: 'youtube',
        youtubeVideoId: item.videoId,
        youtubeThumbnail: item.thumbnail,
        youtubeSearchMode: searchMode,
        lyrics: bundle.lines,
        plainLyrics: bundle.plainText || undefined,
        lyricsSource: bundle.source,
        durationSec: item.durationSec || bundle.lyricsDurationSec || undefined,
        lrclibDurationSec: bundle.lyricsDurationSec || undefined,
        syncWarning: bundle.syncWarning,
        syncDiffSec: bundle.syncDiffSec,
      };
    },
    [session, showToast, ytKaraokeOnly]
  );

  const handlePlayYoutubeResult = async (item: YouTubeSearchResult) => {
    if (preparingYtId) return;
    setPreparingYtId(item.videoId);
    try {
      const songItem = await buildYoutubeSongItem(item);
      await launchSong(songItem);
    } catch (err) {
      showToast((err as Error).message || 'Não foi possível preparar esta música do YouTube.');
    } finally {
      setPreparingYtId(null);
    }
  };

  const handleQueueYoutubeResult = async (item: YouTubeSearchResult) => {
    if (preparingYtId) return;
    setPreparingYtId(item.videoId);
    triggerTactileFeedback('light');
    try {
      const songItem = await buildYoutubeSongItem(item);
      setQueue((prev) => [...prev, songItem]);
      showToast(
        `"${songItem.title}" entrou na fila (${
          songItem.lyrics.length > 0 ? 'letra sincronizada pronta' : 'letra pelo vídeo'
        }).`
      );
    } catch (err) {
      showToast((err as Error).message || 'Erro ao adicionar vídeo à fila.');
    } finally {
      setPreparingYtId(null);
    }
  };

  const handleLocalFilesSelected = async (files: FileList | null) => {
    if (!files || !files.length || !session) return;
    setImportingFile(true);
    let aiGeneratedCount = 0;
    let aiFailedNotice: string | null = null;
    try {
      const added: ActiveSongItem[] = [];
      for (const file of Array.from(files)) {
        const cleaned = await cleanSongMetadataWithGemini(session.token, file.name);
        const bundle = await fetchMultiSourceLyrics({
          artist: cleaned.artist,
          title: cleaned.title || file.name,
        });
        let syncedLyrics = bundle.lines;
        let durationSec = bundle.lyricsDurationSec;

        // Opcional: gera letra sincronizada com IA apenas se <= 420s (7 min) e multi-fonte não achou LRC
        if (syncedLyrics.length === 0 && autoAiLyricsOnImport) {
          try {
            let audioBase64: string | undefined;
            let mimeType: string | undefined;
            try {
              const encoded = await encodeAudioToMono8kWavBase64(file, 240);
              audioBase64 = encoded.audioBase64;
              mimeType = encoded.mimeType;
              durationSec = durationSec || Math.round(encoded.durationSec);
            } catch {
              // segue em modo texto/metadados caso o navegador não decodifique antes do palco
            }
            if (durationSec && durationSec > MAX_DURATION_SECONDS) {
              aiFailedNotice = 'limite de 7 min para IA excedido';
            } else {
              const aiRes = await generateLyricsWithGemini(session.token, {
                title: cleaned.title || file.name,
                artist: cleaned.artist,
                durationSec: durationSec || 180,
                plainLyrics: bundle.plainText || undefined,
                audioBase64,
                mimeType,
              });
              const parsed = parseLRC(aiRes.lrc, durationSec);
              if (parsed.length > 0) {
                syncedLyrics = parsed;
                aiGeneratedCount += 1;
              }
            }
          } catch (err) {
            aiFailedNotice = (err as Error).message || 'IA indisponível no momento.';
          }
        }

        const songItem: ActiveSongItem = {
          key: `file:${file.name}:${file.size}:${file.lastModified}`,
          title: cleaned.title || file.name,
          artist: cleaned.artist,
          sourceType: 'file',
          file,
          lyrics: syncedLyrics,
          plainLyrics: bundle.plainText || undefined,
          lyricsSource: syncedLyrics.length > 0 ? bundle.source : 'none',
          durationSec,
          lrclibDurationSec: bundle.lyricsDurationSec,
          syncWarning: bundle.syncWarning,
          syncDiffSec: bundle.syncDiffSec,
        };
        added.push(songItem);
      }
      setLocalSongs((prev) => {
        const existingKeys = new Set(prev.map((s) => s.key));
        const fresh = added.filter((s) => !existingKeys.has(s.key));
        return [...fresh, ...prev];
      });
      if (added.length === 1) {
        const lyricLabel =
          added[0].lyrics.length > 0
            ? aiGeneratedCount > 0
              ? 'letra sincronizada via IA'
              : 'letra sincronizada encontrada'
            : aiFailedNotice
              ? `modo instrumental (${aiFailedNotice})`
              : 'modo instrumental — você pode gerar a letra com IA no palco';
        showToast(`"${added[0].title}" pronta para karaokê (${lyricLabel}).`);
      } else {
        showToast(`${added.length} músicas prontas para karaokê na biblioteca.`);
      }
    } finally {
      setImportingFile(false);
    }
  };

  const handleUpdateSongLyrics = useCallback(
    (songKey: string, lyrics: LyricLine[], plainLyrics?: string) => {
      setActiveSong((prev) =>
        prev && prev.key === songKey ? { ...prev, lyrics, plainLyrics } : prev
      );
      setLocalSongs((prev) =>
        prev.map((item) =>
          item.key === songKey ? { ...item, lyrics, plainLyrics } : item
        )
      );
      setQueue((prev) =>
        prev.map((item) =>
          item.key === songKey ? { ...item, lyrics, plainLyrics } : item
        )
      );
    },
    []
  );

  // Pré-carregamento silencioso: aplica capa iTunes + letra multi-fonte em memória na próxima faixa da fila
  const nextQueueCandidate = useMemo<QueuePreloadCandidate | null>(() => {
    const next = queue[0];
    if (!next) return null;
    return {
      key: next.key,
      title: next.title,
      artist: next.artist,
      durationSec: next.durationSec,
      hasLyrics: next.lyrics.length > 0,
    };
  }, [queue]);

  const handlePreloadedTrackMeta = useCallback((songKey: string, meta: PreloadedTrackMeta) => {
    setQueue((prev) =>
      prev.map((item) => {
        if (item.key !== songKey) return item;
        const hasNewLyrics =
          item.lyrics.length === 0 && Boolean(meta.lyricsResult?.lines.length);
        return {
          ...item,
          artworkUrl: meta.artworkUrl || item.artworkUrl,
          lyrics: hasNewLyrics ? meta.lyricsResult!.lines : item.lyrics,
          plainLyrics: item.plainLyrics || meta.lyricsResult?.plainText || undefined,
          lyricsSource: hasNewLyrics ? meta.lyricsResult!.source : item.lyricsSource,
          lrclibDurationSec:
            item.lrclibDurationSec || meta.lyricsResult?.lyricsDurationSec || undefined,
          syncWarning: item.syncWarning || meta.lyricsResult?.syncWarning,
          syncDiffSec: item.syncDiffSec || meta.lyricsResult?.syncDiffSec,
        };
      })
    );
  }, []);

  // Modo Festa (QR Code): cria sala de convidados no servidor
  const handleCreatePartySession = useCallback(async () => {
    if (!session || partyCreating) return;
    setPartyCreating(true);
    setPartyError(null);
    try {
      const created = await createPartySession(session.token);
      setPartySessionId(created.sessionId);
    } catch (err) {
      setPartyError(
        (err as Error).message || 'Não foi possível criar a sala de festa agora.'
      );
    } finally {
      setPartyCreating(false);
    }
  }, [partyCreating, session]);

  // Polling silencioso (4s) da fila colaborativa de convidados enquanto o Modo Festa estiver ativo
  useEffect(() => {
    if (!partySessionId || !session) return;
    let cancelled = false;

    const syncPartyQueue = async () => {
      try {
        const res = await fetchPartyQueue(partySessionId);
        if (cancelled || !res) return;
        const freshItems = (res.queue || []).filter(
          (item) => !seenPartyItemIdsRef.current.has(item.id)
        );
        if (freshItems.length === 0) return;

        for (const item of freshItems) {
          seenPartyItemIdsRef.current.add(item.id);
          if (!item.youtubeVideoId) continue;

          const songKey = `yt:${item.youtubeVideoId}:party:${item.id}`;
          const newEntry: ActiveSongItem = {
            key: songKey,
            title: item.title,
            artist: item.artist,
            sourceType: 'youtube',
            youtubeVideoId: item.youtubeVideoId,
            youtubeThumbnail: item.thumbnail,
            lyrics: [],
            durationSec: item.durationSec,
            requestedBy: item.singerName,
            partyItemId: item.id,
          };

          setQueue((prev) => [...prev, newEntry]);
          showToast(`Pedido na fila: "${item.title}" (${item.singerName})!`);

          // Busca letra multi-fonte em segundo plano sem atrasar o pedido na fila
          fetchMultiSourceLyrics({
            artist: item.artist,
            title: item.title,
            videoDurationSec: item.durationSec,
          })
            .then((bundle) => {
              if (cancelled || bundle.lines.length === 0) return;
              setQueue((prev) =>
                prev.map((q) =>
                  q.key === songKey
                    ? {
                        ...q,
                        lyrics: bundle.lines,
                        plainLyrics: bundle.plainText || undefined,
                        lyricsSource: bundle.source,
                        lrclibDurationSec: bundle.lyricsDurationSec,
                        syncWarning: bundle.syncWarning,
                        syncDiffSec: bundle.syncDiffSec,
                      }
                    : q
                )
              );
            })
            .catch(() => {});
        }
      } catch {
        // ignora falhas transitórias de rede durante polling
      }
    };

    syncPartyQueue();
    const timer = window.setInterval(syncPartyQueue, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [partySessionId, session, showToast]);

  const addToQueue = (song: ActiveSongItem) => {
    triggerTactileFeedback('light');
    setQueue((prev) => [...prev, song]);
    showToast(`"${song.title}" entrou na fila.`);
  };

  const removeFromQueue = (idx: number) => {
    triggerTactileFeedback('light');
    const target = queue[idx];
    if (target?.partyItemId && partySessionId && session) {
      removePartyQueueItem(session.token, partySessionId, target.partyItemId).catch(() => {});
    }
    setQueue((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleStartNextFromQueue = () => {
    if (queue.length === 0) {
      setViewMode('hub');
      return;
    }
    const [rawNextSong, ...rest] = queue;
    const preloaded = getPreloadedTrackMeta(rawNextSong.key);
    const nextSong: ActiveSongItem = preloaded
      ? {
          ...rawNextSong,
          artworkUrl: rawNextSong.artworkUrl || preloaded.artworkUrl,
          lyrics:
            rawNextSong.lyrics.length > 0
              ? rawNextSong.lyrics
              : preloaded.lyricsResult?.lines || [],
          plainLyrics: rawNextSong.plainLyrics || preloaded.lyricsResult?.plainText || undefined,
          syncWarning: rawNextSong.syncWarning || preloaded.lyricsResult?.syncWarning,
          syncDiffSec: rawNextSong.syncDiffSec || preloaded.lyricsResult?.syncDiffSec,
        }
      : rawNextSong;

    if (nextSong.partyItemId && partySessionId && session) {
      removePartyQueueItem(session.token, partySessionId, nextSong.partyItemId).catch(() => {});
    }
    setQueue(rest);
    launchSong(nextSong);
  };

  const handleLogout = async () => {
    clearSavedSession();
    persistSessionRef.current = false;
    if (session) {
      await logoutUser(session.token);
    }
    setSession(null);
    setViewMode('hub');
    setActiveTab('home');
    setShowAdminPanel(false);
    setActiveSong(null);
    setLastScore(null);
    setLastRewards(null);
    setYtResults([]);
    setYtHasSearched(false);
  };

  if (!session) {
    return (
      <>
        <Suspense fallback={<LazyRouteFallback dark label="Preparando entrada do PiuKê..." />}>
          <LoginView
            bootstrap={bootstrap}
            customMedia={customMedia}
            onAuthenticated={(newSession, rememberMe = true) => {
              persistSessionRef.current = rememberMe;
              if (rememberMe) {
                saveSession(newSession);
              } else {
                clearSavedSession();
              }
              setSession(newSession);
              setViewMode('hub');
              setActiveTab('home');
            }}
            onOpenAndroidInstall={() => setShowAndroidModal(true)}
            onReplayIntro={() => setShowIntro(true)}
            revealSignal={introRevealSignal}
          />
        </Suspense>
        {showIntro && (
          <IntroSplash
            customMedia={customMedia}
            onStartFadeOut={() => setIntroRevealSignal((n) => n + 1)}
            onFinish={() => setShowIntro(false)}
          />
        )}
        {showAndroidModal && (
          <Suspense fallback={null}>
            <AndroidInstallModal
              open={showAndroidModal}
              onClose={() => setShowAndroidModal(false)}
            />
          </Suspense>
        )}
        <OfflineIndicator />
      </>
    );
  }

  if (viewMode === 'stage' && activeSong) {
    return (
      <>
        <Suspense fallback={<LazyRouteFallback label="Abrindo palco de karaokê..." />}>
          <KaraokeStage
            song={activeSong}
            authToken={session.token}
            difficulty={difficulty}
            onDifficultyChange={setDifficulty}
            planSummaryText={planSummaryText}
            tvBridge={tvBridgeRef.current}
            tvStatus={tvStatus}
            onOpenTvModal={() => setShowTvModal(true)}
            customMedia={customMedia}
            nextQueueSong={nextQueueCandidate}
            onPreloadedTrackMeta={handlePreloadedTrackMeta}
            onUpdateSongLyrics={handleUpdateSongLyrics}
            onExit={() => {
              setCacheVersion((v) => v + 1);
              setViewMode('hub');
            }}
            onFinish={(score) => {
              setCacheVersion((v) => v + 1);
              const rewards = recordSongPerformance(activeSong.key, score.total);
              setGamificationProfile(rewards.profile);
              setLastRewards({
                xpEarned: rewards.xpEarned,
                starsEarned: rewards.starsEarned,
              });
              setLastScore(score);
              setViewMode('scorecard');
            }}
          />
        </Suspense>
        {showTvModal && (
          <Suspense fallback={null}>
            <TvBridgeModal
              open={showTvModal}
              authToken={session.token}
              bridge={tvBridgeRef.current}
              status={tvStatus}
              roomCode={tvRoomCode}
              statusDetail={tvStatusDetail}
              onClose={() => setShowTvModal(false)}
            />
          </Suspense>
        )}
      </>
    );
  }

  if (viewMode === 'scorecard' && activeSong && lastScore) {
    return (
      <Suspense fallback={<LazyRouteFallback label="Calculando nota final..." />}>
        <ScorecardView
          songTitle={activeSong.title}
          songArtist={activeSong.artist}
          sourceType={activeSong.sourceType}
          score={lastScore}
          token={session.token}
          hasNextInQueue={queue.length > 0}
          customMedia={customMedia}
          xpEarned={lastRewards?.xpEarned}
          starsEarned={lastRewards?.starsEarned}
          onReplay={() => launchSong(activeSong, true)}
          onNextSong={handleStartNextFromQueue}
          onBackHome={() => setViewMode('hub')}
        />
      </Suspense>
    );
  }

  const priceBrl = bootstrap?.subscriptionPriceBrl ?? APP_CONFIG.SUBSCRIPTION_PRICE_BRL;
  const annualPriceBrl = bootstrap?.annualPriceBrl ?? 420;
  const cachedCount = getCachedTrackCount();
  void cacheVersion;

  const renderSongStars = (songKey: string) => {
    const stat = gamificationProfile.songStats[songKey];
    if (!stat) return null;
    return (
      <div className="flex items-center gap-1 mt-1">
        <div className="flex items-center gap-0.5">
          {[1, 2, 3].map((idx) => (
            <Star
              key={idx}
              className={`w-3.5 h-3.5 ${
                idx <= stat.stars
                  ? 'text-[#F59E0B] fill-[#FFE600]'
                  : 'text-[#CBD5E1] fill-[#E2E8F0]'
              }`}
            />
          ))}
        </div>
        <span className="font-mono text-[11px] font-extrabold text-[#007799] tabular-nums">
          Recorde: {stat.bestScore}
        </span>
      </div>
    );
  };

  return (
    <div className="min-h-screen-safe bg-[#F4F7FA] text-[#0F172A] flex flex-col">
      <TopStatusBar
        streakDays={gamificationProfile.streakDays}
        xp={gamificationProfile.xp}
        tvStatus={tvStatus}
        customMedia={customMedia}
        onOpenTvModal={() => setShowTvModal(true)}
        onLogoClick={() => setActiveTab('home')}
      />

      <main className="flex-1 w-full max-w-md md:max-w-4xl lg:max-w-6xl mx-auto px-4 px-safe py-4 pb-24 md:pb-28 space-y-5">
        {statusMessage && (
          <div
            role="status"
            className="rounded-2xl bg-[#0F172A] border-2 border-black px-4 py-3 text-xs font-extrabold text-[#FFE600] shadow-md"
          >
            {statusMessage}
          </div>
        )}

        {/* TAB 1: INÍCIO */}
        {activeTab === 'home' && (
          <div className="space-y-5 md:grid md:grid-cols-12 md:gap-5 md:space-y-0 items-start">
            <div className="md:col-span-7 space-y-5">
            <MascotBubble
              reactionId="rindo"
              customMedia={customMedia}
              badge={`Olá, ${session.username} · ${planSummaryText}`}
              message="Bora aquecer a voz hoje? Escolha um clássico ou busque qualquer música no YouTube!"
              action={
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button3D
                    type="button"
                    variant="neonBlue"
                    size="sm"
                    onClick={() => setActiveTab('search')}
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>Buscar no YouTube</span>
                  </Button3D>
                  {session.role !== 'admin' && session.planStatus !== 'active' && (
                    <Button3D
                      type="button"
                      variant="gold"
                      size="sm"
                      onClick={() => setShowPixModal(true)}
                    >
                      <Crown className="w-3.5 h-3.5" />
                      <span>Liberar Ilimitado</span>
                    </Button3D>
                  )}
                </div>
              }
            />

            {/* Sugestões rápidas clicáveis */}
            <section className="space-y-2">
              <p className="font-display text-xs font-extrabold uppercase tracking-wider text-[#64748B] px-1">
                Sugestões rápidas no YouTube
              </p>
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                {QUICK_YOUTUBE_SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      triggerTactileFeedback('light');
                      setYtQuery(s);
                      setActiveTab('search');
                      runYouTubeSearch(s, ytKaraokeOnly);
                    }}
                    className="min-h-[38px] px-3.5 rounded-2xl bg-white border-2 border-[#E2E8F0] border-b-3 hover:border-[#00D4FF] text-xs font-extrabold text-[#0F172A] whitespace-nowrap shrink-0 active:translate-y-0.5 transition-all"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </section>

            {/* Coleções para cantar agora */}
            <section className="space-y-2.5">
              <div className="flex items-baseline justify-between px-1">
                <h2 className="font-display text-base font-extrabold text-[#0F172A]">
                  Coleções para cantar agora
                </h2>
                <span className="text-[11px] font-bold text-[#007799]">Toque p/ buscar</span>
              </div>

              <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1 md:grid md:grid-cols-2 lg:grid-cols-4 md:overflow-visible">
                {CURATED_COLLECTIONS.map((col) => (
                  <button
                    key={col.id}
                    type="button"
                    onClick={() => {
                      triggerTactileFeedback('light');
                      setYtQuery(col.query);
                      setActiveTab('search');
                      runYouTubeSearch(col.query, true);
                    }}
                    className="group w-36 md:w-full shrink-0 text-left rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 hover:border-[#00D4FF] overflow-hidden active:translate-y-0.5 transition-all"
                  >
                    <div className="relative aspect-square bg-[#0F172A] overflow-hidden">
                      <img
                        src={col.cover}
                        alt={col.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    </div>
                    <div className="p-2.5 space-y-0.5">
                      <p className="text-xs font-extrabold text-[#0F172A] truncate">{col.title}</p>
                      <p className="text-[11px] font-medium text-[#64748B] truncate">
                        {col.subtitle}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
            </div>

            {/* Coluna direita em tablets/paisagem: Fila do Palco + Trilhas Demo + Arquivos */}
            <div className="md:col-span-5 space-y-5">
            {/* Fila do Palco + Modo Festa (QR Code) */}
            <GamifiedCard accent="gold" className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex items-center justify-center shrink-0">
                    <ListMusic className="w-4 h-4 text-[#D97706]" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="font-display text-sm font-extrabold text-[#0F172A] truncate">
                      Fila do Palco ({queue.length})
                    </h2>
                    <p className="text-[11px] font-medium text-[#64748B] truncate">
                      {queue.length > 0
                        ? `Próxima: ${queue[0].title}`
                        : partySessionId
                          ? `Modo Festa ativo · Sala ${partySessionId}`
                          : 'Convide amigos para pedir músicas pelo celular'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <Button3D
                    type="button"
                    variant={partySessionId ? 'darkBadge' : 'white'}
                    size="sm"
                    onClick={() => {
                      triggerTactileFeedback('light');
                      setShowPartyQrModal(true);
                    }}
                  >
                    <QrCode className="w-3.5 h-3.5 text-[#00D4FF]" />
                    <span>Convidar por QR Code</span>
                  </Button3D>

                  {queue.length > 0 && (
                    <Button3D
                      type="button"
                      variant="gold"
                      size="sm"
                      onClick={handleStartNextFromQueue}
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Cantar próxima</span>
                    </Button3D>
                  )}
                </div>
              </div>

              {queue.length > 0 && (
                <ol className="divide-y divide-[#F1F5F9]">
                  {queue.map((item, idx) => (
                    <li
                      key={`${item.key}-${idx}`}
                      className="py-2 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-xs font-extrabold text-[#D97706] tabular-nums shrink-0">
                          {idx + 1}.
                        </span>
                        {(item.artworkUrl || item.youtubeThumbnail) && (
                          <img
                            src={item.artworkUrl || item.youtubeThumbnail}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="w-8 h-8 rounded-lg object-cover border border-[#E2E8F0] shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <span className="text-xs font-bold text-[#0F172A] truncate block">
                            {item.title}
                          </span>
                          {item.requestedBy && (
                            <span className="text-[10px] font-extrabold text-[#007799] block truncate">
                              Pedido de {item.requestedBy}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeFromQueue(idx)}
                        aria-label={`Remover ${item.title} da fila`}
                        className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-[#94A3B8] hover:text-[#DC2626] hover:bg-[#FEF2F2] shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </GamifiedCard>

            {/* Trilha Gamificada: Faixas Demo com nota YIN */}
            <section className="space-y-2.5">
              <div className="flex items-baseline justify-between px-1">
                <h2 className="font-display text-base font-extrabold text-[#0F172A]">
                  Trilha com Nota YIN
                </h2>
                <span className="text-[11px] font-bold text-[#64748B]">Voz guia 0%</span>
              </div>

              <div className="space-y-3">
                {demoSongs.map((song) => {
                  const isCached = hasCachedTrack(song.key);
                  return (
                    <GamifiedCard
                      key={song.key}
                      className="p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-2xl bg-[#E0F9FF] border-2 border-[#00D4FF] flex items-center justify-center shrink-0">
                          <Disc3 className="w-5 h-5 text-[#007799]" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-extrabold text-[#0F172A] truncate">
                            {song.title}
                          </p>
                          <p className="text-xs font-medium text-[#64748B] truncate">
                            {song.artist} · {song.demoTrack?.genre} · {song.durationSec}s
                            {isCached ? ' · Cache' : ''}
                          </p>
                          {renderSongStars(song.key)}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => addToQueue(song)}
                          aria-label={`Adicionar ${song.title} à fila`}
                          className="min-w-[40px] min-h-[40px] rounded-2xl bg-[#F4F7FA] border-2 border-[#CBD5E1] border-b-3 text-[#475569] hover:text-[#0F172A] flex items-center justify-center active:translate-y-0.5"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                        <Button3D
                          type="button"
                          variant="neonBlue"
                          size="sm"
                          onClick={() => launchSong(song)}
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>Cantar</span>
                        </Button3D>
                      </div>
                    </GamifiedCard>
                  );
                })}
              </div>
            </section>

            {/* Destaque: Transformar Música Normal em Karaokê (MP3, WAV, M4A, OGG) */}
            <section className="space-y-3">
              <GamifiedCard accent="neonBlue" className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2.5">
                  <div className="space-y-0.5 min-w-0">
                    <h2 className="font-display text-base font-extrabold text-[#0F172A] leading-snug">
                      Transformar Música em Karaokê
                    </h2>
                    <p className="text-[11px] font-medium text-[#475569] leading-relaxed">
                      MP3, WAV, M4A ou OGG · Remove a voz original no seu aparelho em fatias de 15s
                      preservando graves e bateria (com controle de Voz guia no palco).
                    </p>
                  </div>

                  <label className="min-h-[42px] px-3.5 py-2 rounded-2xl bg-[#00D4FF] border-2 border-[#0099CC] border-b-4 text-[#0F172A] font-display font-extrabold text-xs hover:brightness-105 active:translate-y-0.5 transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0">
                    {importingFile ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <FileAudio className="w-4 h-4" />
                    )}
                    <span>{importingFile ? 'Preparando...' : 'Escolher MP3'}</span>
                    <input
                      type="file"
                      accept="audio/*,.mp3,.wav,.m4a,.ogg"
                      multiple
                      disabled={importingFile}
                      className="sr-only"
                      onChange={(e) => {
                        handleLocalFilesSelected(e.target.files);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>

                {/* Toggle opcional: IA Gemini grátis apenas se LRCLIB não achar letra */}
                <label className="flex items-center justify-between gap-3 rounded-2xl bg-[#F4F7FA] border border-[#E2E8F0] px-3 py-2 cursor-pointer">
                  <div className="flex items-center gap-2 min-w-0">
                    <Sparkles className="w-4 h-4 text-[#D97706] shrink-0" />
                    <span className="text-[11px] font-bold text-[#0F172A] leading-tight">
                      Gerar letra com IA (Gemini) se não achar no LRCLIB
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={autoAiLyricsOnImport}
                    onChange={(e) => setAutoAiLyricsOnImport(e.target.checked)}
                    className="w-4 h-4 accent-[#0099CC] rounded cursor-pointer shrink-0"
                  />
                </label>

                {localSongs.length === 0 ? (
                  <p className="text-[11px] text-center font-semibold text-[#64748B] pt-0.5">
                    Suas músicas importadas ({localSongs.length}) aparecerão aqui prontas para cantar.
                  </p>
                ) : (
                  <div className="space-y-2.5 pt-1">
                    {localSongs.map((song) => {
                      const isCached = hasCachedTrack(song.key);
                      return (
                        <div
                          key={song.key}
                          className="rounded-2xl bg-[#F8FAFC] border-2 border-[#E2E8F0] p-3 flex items-center justify-between gap-2.5"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-extrabold text-[#0F172A] truncate">
                              {song.title}
                            </p>
                            <p className="text-xs text-[#64748B] truncate">
                              {song.artist || 'Arquivo local'} ·{' '}
                              {song.lyrics.length > 0
                                ? `${song.lyrics.length} versos`
                                : 'Instrumental · IA no palco'}
                              {isCached ? ' · Cache' : ''}
                            </p>
                            {renderSongStars(song.key)}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => addToQueue(song)}
                              aria-label={`Adicionar ${song.title} à fila`}
                              className="min-w-[40px] min-h-[40px] rounded-2xl bg-white border-2 border-[#CBD5E1] border-b-3 text-[#475569] flex items-center justify-center"
                            >
                              <Plus className="w-4 h-4" />
                            </button>
                            <Button3D
                              type="button"
                              variant="neonBlue"
                              size="sm"
                              onClick={() => launchSong(song)}
                            >
                              <Play className="w-3.5 h-3.5 fill-current" />
                              <span>Cantar</span>
                            </Button3D>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </GamifiedCard>
            </section>
            </div>
          </div>
        )}

        {/* TAB 2: BUSCAR NO YOUTUBE */}
        {activeTab === 'search' && (
          <div className="space-y-4">
            <GamifiedCard className="p-4 space-y-4">
              <div className="space-y-1">
                <h1 className="font-display text-lg font-extrabold text-[#0F172A] flex items-center gap-2">
                  <Youtube className="w-5 h-5 text-[#FF4B4B]" />
                  <span>Cantar do YouTube</span>
                </h1>
                <p className="text-xs font-medium text-[#475569]">
                  Pesquise qualquer música ou cole o link direto — letra sincronizada na hora.
                </p>
              </div>

              <div
                className="grid grid-cols-2 p-1 rounded-2xl bg-[#F4F7FA] border-2 border-[#E2E8F0]"
                role="group"
                aria-label="Tipo de busca no YouTube"
              >
                <button
                  type="button"
                  onClick={() => setYtKaraokeOnly(true)}
                  className={`min-h-[36px] px-3 rounded-xl text-xs font-extrabold transition-all ${
                    ytKaraokeOnly
                      ? 'bg-[#0F172A] text-[#FFE600]'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  Versão Karaokê
                </button>
                <button
                  type="button"
                  onClick={() => setYtKaraokeOnly(false)}
                  className={`min-h-[36px] px-3 rounded-xl text-xs font-extrabold transition-all ${
                    !ytKaraokeOnly
                      ? 'bg-[#0F172A] text-[#FFE600]'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  Vídeo Original
                </button>
              </div>

              <form onSubmit={handleYouTubeSearchSubmit} className="space-y-2.5">
                <div className="relative">
                  <Search className="w-4 h-4 text-[#64748B] absolute left-4 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={ytQuery}
                    onChange={(e) => setYtQuery(e.target.value)}
                    placeholder="Música, artista ou link do YouTube..."
                    aria-label="Buscar música ou colar link do YouTube"
                    className="w-full h-12 pl-11 pr-4 rounded-full bg-[#F4F7FA] border-2 border-[#E2E8F0] text-sm font-semibold text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#00D4FF] transition-all"
                  />
                </div>
                <Button3D
                  type="submit"
                  variant="neonBlue"
                  size="md"
                  disabled={ytSearching}
                  className="w-full"
                >
                  {ytSearching ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Search className="w-4 h-4" />
                  )}
                  <span>{ytSearching ? 'Buscando...' : 'Buscar Músicas'}</span>
                </Button3D>
              </form>

              {!ytHasSearched && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-[11px] font-bold text-[#64748B]">Em alta:</span>
                  {QUICK_YOUTUBE_SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setYtQuery(s);
                        runYouTubeSearch(s, ytKaraokeOnly);
                      }}
                      className="min-h-[34px] px-3 rounded-xl bg-[#F4F7FA] border border-[#CBD5E1] hover:border-[#00D4FF] text-xs font-bold text-[#0F172A]"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}

              {ytError && (
                <p className="text-xs font-bold text-[#DC2626]" role="alert">
                  {ytError}
                </p>
              )}
            </GamifiedCard>

            {ytSearching && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {[0, 1, 2, 3].map((i) => (
                  <GamifiedCard key={i} className="p-3.5 flex items-center gap-3 animate-pulse">
                    <div className="w-24 h-14 rounded-2xl bg-[#E2E8F0] shrink-0" />
                    <div className="flex-1 space-y-2">
                      <div className="h-4 w-3/4 rounded bg-[#E2E8F0]" />
                      <div className="h-3 w-1/3 rounded bg-[#F1F5F9]" />
                    </div>
                  </GamifiedCard>
                ))}
              </div>
            )}

            {!ytSearching && ytResults.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {ytResults.map((item) => {
                  const isPreparing = preparingYtId === item.videoId;
                  return (
                    <GamifiedCard key={item.videoId} className="p-3.5 space-y-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="relative w-24 aspect-video rounded-2xl overflow-hidden bg-[#0F172A] shrink-0 border border-[#CBD5E1]">
                          <img
                            src={item.thumbnail}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                          {item.durationText && (
                            <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-[#0F172A]/90 font-mono text-[10px] font-bold text-[#FFE600] tabular-nums">
                              {item.durationText}
                            </span>
                          )}
                        </div>

                        <div className="min-w-0 space-y-0.5">
                          <p className="text-sm font-extrabold text-[#0F172A] line-clamp-2 leading-snug">
                            {item.title}
                          </p>
                          <p className="text-xs font-medium text-[#64748B] truncate">
                            {item.channel}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <Button3D
                          type="button"
                          variant="white"
                          size="sm"
                          disabled={Boolean(preparingYtId)}
                          onClick={() => handleQueueYoutubeResult(item)}
                          aria-label={`Adicionar ${item.title} à fila`}
                        >
                          <Plus className="w-4 h-4" />
                          <span>Fila</span>
                        </Button3D>
                        <Button3D
                          type="button"
                          variant="neonBlue"
                          size="sm"
                          disabled={Boolean(preparingYtId)}
                          onClick={() => handlePlayYoutubeResult(item)}
                          className="flex-1"
                        >
                          {isPreparing ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Play className="w-4 h-4 fill-current" />
                          )}
                          <span>{isPreparing ? 'Preparando...' : 'Cantar Agora'}</span>
                        </Button3D>
                      </div>
                    </GamifiedCard>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: MODO TV, ANDROID APK & MASCOTE */}
        {activeTab === 'tv' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <GamifiedCard
              accent={tvStatus === 'connected' ? 'neonBlue' : 'default'}
              className="p-5 space-y-3"
            >
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-[#E0F9FF] border-2 border-[#00D4FF] flex items-center justify-center shrink-0">
                  <Tv className="w-5 h-5 text-[#007799]" />
                </div>
                <div>
                  <h2 className="font-display text-base font-extrabold text-[#0F172A]">
                    Ponte Celular ↔ Android TV
                  </h2>
                  <p className="text-xs font-medium text-[#475569]">
                    {tvStatus === 'connected'
                      ? 'Conectado via Wi-Fi local — letra e placar ao vivo na TV!'
                      : 'Espelhe letra em tamanho gigante e placar ao vivo na TV.'}
                  </p>
                </div>
              </div>
              <Button3D
                type="button"
                variant={tvStatus === 'connected' ? 'darkBadge' : 'neonBlue'}
                size="md"
                onClick={() => setShowTvModal(true)}
                className="w-full"
              >
                <Tv className="w-4 h-4" />
                <span>{tvStatus === 'connected' ? 'Gerenciar Conexão TV' : 'Conectar Android TV'}</span>
              </Button3D>
            </GamifiedCard>

            <GamifiedCard className="p-5 space-y-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-[#FFFBEB] border-2 border-[#FDE68A] flex items-center justify-center shrink-0">
                  <Tablet className="w-5 h-5 text-[#D97706]" />
                </div>
                <div>
                  <h2 className="font-display text-base font-extrabold text-[#0F172A]">
                    App Android no Tablet &amp; .APK
                  </h2>
                  <p className="text-xs font-medium text-[#475569]">
                    Instale no aparelho, teste o microfone YIN e gere o .APK Capacitor.
                  </p>
                </div>
              </div>
              <Suspense fallback={null}>
                <PWAInstallButton onOpenModal={() => setShowAndroidModal(true)} variant="card" />
              </Suspense>
            </GamifiedCard>

            <GamifiedCard className="p-5 space-y-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-[#0F172A] border-2 border-black flex items-center justify-center shrink-0">
                  <Sparkles className="w-5 h-5 text-[#FFE600]" />
                </div>
                <div>
                  <h2 className="font-display text-base font-extrabold text-[#0F172A]">
                    Mascote PiuKê, 6 GIFs &amp; Sons
                  </h2>
                  <p className="text-xs font-medium text-[#475569]">
                    Veja as 6 animações e ouça os sons de cada faixa de pontuação (palmas apenas
                    em 98–100!).
                  </p>
                </div>
              </div>
              <Button3D
                type="button"
                variant="white"
                size="md"
                onClick={() => setShowMediaModal(true)}
                className="w-full"
              >
                <Sparkles className="w-4 h-4 text-[#D97706]" />
                <span>Personalizar GIFs e Sons</span>
              </Button3D>
            </GamifiedCard>
          </div>
        )}

        {/* TAB 4: PERFIL & ADMIN */}
        {activeTab === 'profile' && (
          <div className="space-y-4 md:grid md:grid-cols-2 md:gap-4 md:space-y-0 items-start">
            <GamifiedCard accent="gold" className="p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h1 className="font-display text-xl font-extrabold text-[#0F172A] truncate">
                    {session.username}
                  </h1>
                  <p className="text-xs font-extrabold text-[#D97706]">{planSummaryText}</p>
                  <p className="text-[11px] font-mono text-[#64748B] tabular-nums mt-0.5">
                    Cache local: {cachedCount}/{APP_CONFIG.LOCAL_CACHE_LIMIT} faixas
                  </p>
                </div>
                <Button3D type="button" variant="white" size="sm" onClick={handleLogout}>
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sair</span>
                </Button3D>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-2xl bg-[#FFFBEB] border-2 border-[#FDE68A] p-2.5 text-center">
                  <Flame className="w-4 h-4 text-[#D97706] fill-[#F59E0B] mx-auto mb-0.5" />
                  <p className="font-mono text-base font-extrabold text-[#0F172A] tabular-nums">
                    {gamificationProfile.streakDays}
                  </p>
                  <p className="text-[10px] font-bold text-[#B45309]">Ofensiva</p>
                </div>
                <div className="rounded-2xl bg-[#0F172A] border-2 border-black p-2.5 text-center">
                  <Zap className="w-4 h-4 text-[#FFE600] fill-[#FFE600] mx-auto mb-0.5" />
                  <p className="font-mono text-base font-extrabold text-[#FFE600] tabular-nums">
                    {gamificationProfile.xp}
                  </p>
                  <p className="text-[10px] font-bold text-[#94A3B8]">XP Total</p>
                </div>
                <div className="rounded-2xl bg-[#E0F9FF] border-2 border-[#00D4FF] p-2.5 text-center">
                  <Award className="w-4 h-4 text-[#007799] mx-auto mb-0.5" />
                  <p className="font-mono text-base font-extrabold text-[#0F172A] tabular-nums">
                    {gamificationProfile.totalSongsCompleted}
                  </p>
                  <p className="text-[10px] font-bold text-[#007799]">Músicas</p>
                </div>
              </div>
            </GamifiedCard>

            {/* Plano / Pix */}
            {session.role !== 'admin' && session.planStatus !== 'active' && (
              <GamifiedCard accent="neonYellow" className="p-5 space-y-3">
                <div className="space-y-1">
                  <p className="font-display text-base font-extrabold text-[#0F172A] flex items-center gap-1.5">
                    <Crown className="w-4 h-4 text-[#D97706]" />
                    <span>Assinar PiuKê Ilimitado</span>
                  </p>
                  <p className="text-xs font-mono font-bold text-[#475569] tabular-nums">
                    Mensal R$ {priceBrl.toFixed(2).replace('.', ',')} (Pix) · Anual R${' '}
                    {(annualPriceBrl / 12).toFixed(2).replace('.', ',')}/mês (12x)
                  </p>
                </div>
                <Button3D
                  type="button"
                  variant="gold"
                  size="md"
                  onClick={() => setShowPixModal(true)}
                  className="w-full"
                >
                  <Zap className="w-4 h-4" />
                  <span>Ver planos e liberar acesso</span>
                </Button3D>
              </GamifiedCard>
            )}

            {/* Dificuldade padrão */}
            <GamifiedCard className="p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-display text-sm font-extrabold text-[#0F172A] flex items-center gap-1.5">
                  <Mic2 className="w-4 h-4 text-[#0099CC]" />
                  <span>Dificuldade padrão do afinador YIN</span>
                </span>
              </div>
              <div
                className="grid grid-cols-3 p-1 rounded-2xl bg-[#F4F7FA] border-2 border-[#E2E8F0]"
                role="group"
                aria-label="Dificuldade padrão"
              >
                {(['easy', 'medium', 'hard'] as Difficulty[]).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      triggerTactileFeedback('light');
                      setDifficulty(d);
                    }}
                    className={`min-h-[38px] px-2 rounded-xl text-xs font-extrabold transition-all ${
                      difficulty === d
                        ? 'bg-[#0F172A] text-[#FFE600]'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    {DIFFICULTY_LABELS[d].label}
                  </button>
                ))}
              </div>
            </GamifiedCard>

            {/* Painel Admin */}
            {session.role === 'admin' && (
              <div className="space-y-3 md:col-span-2">
                <Button3D
                  type="button"
                  variant={showAdminPanel ? 'darkBadge' : 'white'}
                  size="md"
                  onClick={() => setShowAdminPanel((v) => !v)}
                  className="w-full"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{showAdminPanel ? 'Ocultar Painel Admin' : 'Abrir Painel Admin'}</span>
                </Button3D>

                {showAdminPanel && (
                  <Suspense
                    fallback={
                      <div className="p-6 text-center text-xs font-bold text-[#64748B]">
                        Carregando painel administrativo...
                      </div>
                    }
                  >
                    <AdminPanel
                      token={session.token}
                      customMedia={customMedia}
                      onOpenMediaModal={() => setShowMediaModal(true)}
                      onSettingsChanged={(freeTrialSongs, subscriptionPriceBrl, newAnnualPriceBrl) => {
                        setBootstrap((prev) =>
                          prev
                            ? {
                                ...prev,
                                freeTrialSongs,
                                subscriptionPriceBrl,
                                annualPriceBrl: newAnnualPriceBrl,
                                annualMonthlyBrl: Math.round((newAnnualPriceBrl / 12) * 100) / 100,
                              }
                            : prev
                        );
                      }}
                    />
                  </Suspense>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      <BottomNav
        activeTab={activeTab}
        queueCount={queue.length}
        tvConnected={tvStatus === 'connected'}
        onSelectTab={setActiveTab}
      />

      {/* Native Bottom Sheets (carregados sob demanda ao abrir) */}
      {showPixModal && (
        <Suspense fallback={null}>
          <PixPaywallModal
            open={showPixModal}
            token={session.token}
            monthlyPriceBrl={priceBrl}
            annualPriceBrl={annualPriceBrl}
            onClose={() => {
              setShowPixModal(false);
              setPendingSongAfterPix(null);
            }}
            onApproved={(newPlanStatus, newPlanType, validUntil) => {
              setSession((prev) =>
                prev
                  ? { ...prev, planStatus: newPlanStatus, planType: newPlanType, validUntil }
                  : prev
              );
              setShowPixModal(false);
              showToast(
                newPlanType === 'annual'
                  ? 'Plano Anual PiuKê ativado por 365 dias!'
                  : 'Plano Mensal PiuKê ativado por 30 dias!'
              );
              if (pendingSongAfterPix) {
                const target = pendingSongAfterPix;
                setPendingSongAfterPix(null);
                launchSong(target);
              }
            }}
          />
        </Suspense>
      )}

      {showTvModal && (
        <Suspense fallback={null}>
          <TvBridgeModal
            open={showTvModal}
            authToken={session.token}
            bridge={tvBridgeRef.current}
            status={tvStatus}
            roomCode={tvRoomCode}
            statusDetail={tvStatusDetail}
            onClose={() => setShowTvModal(false)}
          />
        </Suspense>
      )}

      {showMediaModal && (
        <Suspense fallback={null}>
          <MediaCustomizerModal
            open={showMediaModal}
            customMedia={customMedia}
            onUploadSlot={handleUploadMediaSlot}
            onResetSlot={handleResetMediaSlot}
            onClose={() => setShowMediaModal(false)}
          />
        </Suspense>
      )}

      {showAndroidModal && (
        <Suspense fallback={null}>
          <AndroidInstallModal
            open={showAndroidModal}
            onClose={() => setShowAndroidModal(false)}
          />
        </Suspense>
      )}

      {showPartyQrModal && (
        <Suspense fallback={null}>
          <PartyQrModal
            open={showPartyQrModal}
            sessionId={partySessionId}
            creating={partyCreating}
            error={partyError}
            guestQueueCount={queue.filter((item) => Boolean(item.requestedBy)).length}
            onCreateSession={handleCreatePartySession}
            onClose={() => setShowPartyQrModal(false)}
          />
        </Suspense>
      )}

      <OfflineIndicator />
    </div>
  );
}
