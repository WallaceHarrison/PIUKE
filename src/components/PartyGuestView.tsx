import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ListMusic,
  Loader2,
  Mic2,
  Plus,
  Search,
  Sparkles,
  User,
} from 'lucide-react';
import { APP_CONFIG } from '../config/piukeConfig';
import { Button3D, GamifiedCard } from './ui/DuolingoPrimitives';

export interface PartyQueueItem {
  id: string;
  singerName: string;
  title: string;
  artist: string;
  youtubeVideoId?: string;
  thumbnail?: string;
  durationSec?: number;
  addedAt: string;
}

interface PartySearchHit {
  videoId: string;
  title: string;
  channel: string;
  durationText: string;
  durationSec: number;
  thumbnail: string;
}

interface PartyGuestViewProps {
  sessionId: string;
}

const GUEST_NAME_KEY = 'piuke_party_guest_name_v1';

/**
 * Rota pública leve /festa/:sessionId (sem exigir login ou instalação de APK).
 * Convidados digitam seu nome, buscam músicas karaokê e enviam direto para a fila da festa em tempo real.
 */
export function PartyGuestView({ sessionId }: PartyGuestViewProps) {
  const [singerName, setSingerName] = useState(() => {
    try {
      return localStorage.getItem(GUEST_NAME_KEY) || '';
    } catch {
      return '';
    }
  });
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<PartySearchHit[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [queue, setQueue] = useState<PartyQueueItem[]>([]);
  const [hostName, setHostName] = useState<string>('Palco PiuKê');
  const [sessionMissing, setSessionMissing] = useState(false);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const fetchQueue = useCallback(async () => {
    try {
      const res = await fetch(
        `${APP_CONFIG.API_BASE_URL}/api/party/${encodeURIComponent(sessionId)}/queue`
      );
      if (res.status === 404) {
        setSessionMissing(true);
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as {
        hostUsername?: string;
        queue?: PartyQueueItem[];
      };
      setSessionMissing(false);
      if (data.hostUsername) setHostName(data.hostUsername);
      if (Array.isArray(data.queue)) setQueue(data.queue);
    } catch {
      // ignora falha transitória de polling
    }
  }, [sessionId]);

  useEffect(() => {
    fetchQueue();
    const timer = window.setInterval(fetchQueue, 4000);
    return () => window.clearInterval(timer);
  }, [fetchQueue]);

  const handleSaveName = (val: string) => {
    setSingerName(val);
    try {
      localStorage.setItem(GUEST_NAME_KEY, val);
    } catch {
      // ignora
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = query.trim();
    if (!clean) return;
    setSearching(true);
    setSearchError(null);
    try {
      const params = new URLSearchParams({ q: clean });
      const res = await fetch(
        `${APP_CONFIG.API_BASE_URL}/api/party/${encodeURIComponent(sessionId)}/search?${params.toString()}`
      );
      const data = (await res.json()) as { results?: PartySearchHit[]; error?: string };
      if (!res.ok) {
        setSearchError(data?.error || 'Não foi possível buscar músicas agora.');
        setResults([]);
        return;
      }
      setResults(data.results || []);
      if (!data.results || data.results.length === 0) {
        setSearchError('Nenhuma versão karaokê encontrada. Tente outro nome ou artista.');
      }
    } catch {
      setSearchError('Sem conexão com o servidor da festa. Tente novamente.');
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const handleSendToQueue = async (hit: PartySearchHit) => {
    const cleanName = singerName.trim();
    if (cleanName.length < 2) {
      setSearchError('Digite seu nome primeiro para entrar na fila do karaokê!');
      return;
    }
    if (hit.durationSec > 420) {
      setSearchError(
        'Este vídeo passa de 7 minutos (420s). Escolha uma versão karaokê mais curta.'
      );
      return;
    }

    setSubmittingId(hit.videoId);
    setSearchError(null);
    try {
      const res = await fetch(
        `${APP_CONFIG.API_BASE_URL}/api/party/${encodeURIComponent(sessionId)}/queue`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            singerName: cleanName,
            title: hit.title,
            artist: hit.channel,
            youtubeVideoId: hit.videoId,
            thumbnail: hit.thumbnail,
            durationSec: hit.durationSec,
          }),
        }
      );
      const data = (await res.json()) as { queue?: PartyQueueItem[]; error?: string };
      if (!res.ok) {
        setSearchError(data?.error || 'Não foi possível enviar seu pedido.');
        return;
      }
      if (Array.isArray(data.queue)) {
        setQueue(data.queue);
      }
      showToast(`"${hit.title}" entrou na fila para ${cleanName}!`);
    } catch {
      setSearchError('Erro de conexão ao enviar seu pedido.');
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[#F4F7FA] text-[#0F172A] flex flex-col">
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b-2 border-[#E2E8F0] px-4 py-3">
        <div className="max-w-lg mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-[#00D4FF] border-2 border-[#0099CC] flex items-center justify-center shrink-0">
              <Mic2 className="w-5 h-5 text-[#0F172A]" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-base font-extrabold text-[#0F172A] truncate">
                PiuKê · Modo Festa
              </h1>
              <p className="text-[11px] font-semibold text-[#64748B] truncate">
                Sala de {hostName} · #{sessionId}
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-[#FFFBEB] border border-[#FDE68A] text-[11px] font-extrabold text-[#92400E] shrink-0">
            {queue.length} na fila
          </span>
        </div>
      </header>

      <main className="flex-1 w-full max-w-lg mx-auto px-4 py-4 space-y-4 pb-10">
        {sessionMissing ? (
          <GamifiedCard className="p-6 text-center space-y-2">
            <p className="font-display text-base font-extrabold text-[#0F172A]">
              Esta sala de festa foi encerrada ou expirou
            </p>
            <p className="text-xs text-[#64748B]">
              Peça ao anfitrião para abrir um novo QR Code no aplicativo PiuKê.
            </p>
          </GamifiedCard>
        ) : (
          <>
            {toast && (
              <div
                role="status"
                className="rounded-2xl bg-[#0F172A] border-2 border-black px-4 py-3 text-xs font-extrabold text-[#FFE600] flex items-center gap-2 shadow-md"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{toast}</span>
              </div>
            )}

            {/* 1. Nome do Convidado + Busca de Música */}
            <GamifiedCard accent="neonBlue" className="p-4 space-y-3.5">
              <div className="space-y-1.5">
                <label
                  htmlFor="party-singer-name"
                  className="text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5"
                >
                  <User className="w-3.5 h-3.5 text-[#007799]" />
                  <span>Seu nome para chamar no palco</span>
                </label>
                <input
                  id="party-singer-name"
                  type="text"
                  maxLength={40}
                  value={singerName}
                  onChange={(e) => handleSaveName(e.target.value)}
                  placeholder="Ex.: Ana, João, Dupla do Refrão..."
                  className="w-full h-11 px-3.5 rounded-2xl bg-[#F4F7FA] border-2 border-[#E2E8F0] text-sm font-bold text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00D4FF]"
                />
              </div>

              <form onSubmit={handleSearch} className="space-y-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Buscar música ou artista (karaokê)..."
                    className="w-full h-11 pl-10 pr-3.5 rounded-2xl bg-[#F4F7FA] border-2 border-[#E2E8F0] text-sm font-semibold text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00D4FF]"
                  />
                </div>
                <Button3D
                  type="submit"
                  variant="neonBlue"
                  size="md"
                  disabled={searching}
                  className="w-full"
                >
                  {searching ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  <span>{searching ? 'Buscando karaokê...' : 'Buscar música'}</span>
                </Button3D>
              </form>

              {searchError && (
                <p className="text-xs font-bold text-[#DC2626]" role="alert">
                  {searchError}
                </p>
              )}

              {results.length > 0 && (
                <div className="space-y-2 pt-1">
                  {results.map((hit) => (
                    <div
                      key={hit.videoId}
                      className="rounded-2xl bg-[#F8FAFC] border-2 border-[#E2E8F0] p-2.5 flex items-center justify-between gap-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={hit.thumbnail}
                          alt={hit.title}
                          referrerPolicy="no-referrer"
                          className="w-14 h-10 rounded-xl object-cover bg-[#0F172A] shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-extrabold text-[#0F172A] line-clamp-2 leading-snug">
                            {hit.title}
                          </p>
                          <p className="text-[11px] font-medium text-[#64748B] truncate">
                            {hit.channel}
                            {hit.durationText ? ` · ${hit.durationText}` : ''}
                          </p>
                        </div>
                      </div>
                      <Button3D
                        type="button"
                        variant="gold"
                        size="sm"
                        disabled={submittingId !== null}
                        onClick={() => handleSendToQueue(hit)}
                      >
                        {submittingId === hit.videoId ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Plus className="w-3.5 h-3.5" />
                        )}
                        <span>Pedir</span>
                      </Button3D>
                    </div>
                  ))}
                </div>
              )}
            </GamifiedCard>

            {/* 2. Fila ao Vivo da Festa */}
            <GamifiedCard accent="gold" className="p-4 space-y-3">
              <div className="flex items-center gap-2">
                <ListMusic className="w-4 h-4 text-[#D97706]" />
                <h2 className="font-display text-sm font-extrabold text-[#0F172A]">
                  Fila da Festa ao vivo ({queue.length})
                </h2>
              </div>

              {queue.length === 0 ? (
                <p className="text-xs text-[#64748B] font-medium text-center py-3">
                  Nenhuma música pedida ainda. Seja o primeiro a subir no palco!
                </p>
              ) : (
                <ol className="divide-y divide-[#F1F5F9]">
                  {queue.map((item, idx) => (
                    <li key={item.id} className="py-2.5 flex items-center gap-2.5">
                      <span className="font-mono text-xs font-extrabold text-[#D97706] tabular-nums w-5 shrink-0">
                        {idx + 1}.
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-extrabold text-[#0F172A] truncate">
                          {item.title}
                        </p>
                        <p className="text-[11px] font-semibold text-[#007799] truncate">
                          Cantor(a): {item.singerName}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </GamifiedCard>
          </>
        )}
      </main>
    </div>
  );
}
