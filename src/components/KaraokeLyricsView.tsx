import { memo, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  FileEdit,
  Loader2,
  Maximize2,
  Minimize2,
  Sparkles,
  Zap,
} from 'lucide-react';
import { LyricLine } from '../utils/lrclib';
import { Button3D } from './ui/DuolingoPrimitives';

interface KaraokeLyricsViewProps {
  lyrics: LyricLine[];
  plainLyrics?: string;
  isYoutube: boolean;
  /** Função que retorna o tempo atual em segundos do player em tempo real (sem precisar re-renderizar o pai) */
  getCurrentTimeSec: () => number;
  /** Offset automático salvo (ex.: cache YouTube / IA) */
  autoOffsetSec: number;
  /** Offset manual ajustado pelo cantor (-0.5s / +0.5s / 1 toque) */
  manualOffsetSec: number;
  onAdjustManualOffset: (deltaSec: number) => void;
  onOneTapCalibrate?: () => void;
  onSeekToSec: (targetPlayerSec: number) => void;
  /** Alerta de diferença > 4s entre duração do vídeo e duração da letra */
  syncWarning?: boolean;
  syncDiffSec?: number;
  /** Indicador de IA sincronizando entrada de vídeo inédito */
  aiSyncing?: boolean;
  /** Estado de geração de letra por IA */
  aiGeneratingLyrics?: boolean;
  aiLyricsError?: string | null;
  onGenerateWithAi?: () => void;
  onOpenLyricsEditor: () => void;
  /** Ocultação voluntária local (apenas nesta música) */
  hiddenForTrack?: boolean;
  onToggleHiddenForTrack?: (hide: boolean) => void;
  /** Modo Foco na Letra (minimiza vídeo do YouTube e expande painel de 4 linhas) */
  focusMode: boolean;
  onToggleFocusMode?: () => void;
}

const LOOKAHEAD_SEC = 0.16;

function findDisplayLineIndex(lyrics: LyricLine[], lyricTimeSec: number): {
  activeIdx: number;
  countdownDots: number;
} {
  if (!lyrics.length) return { activeIdx: -1, countdownDots: 0 };

  let activeIdx = -1;
  for (let i = 0; i < lyrics.length; i++) {
    if (lyricTimeSec >= lyrics[i].timeSec - LOOKAHEAD_SEC) {
      activeIdx = i;
    } else {
      break;
    }
  }

  // Contagem regressiva de 3 pontinhos antes do próximo verso
  let countdownDots = 0;
  const nextLine = activeIdx < 0 ? lyrics[0] : lyrics[activeIdx + 1];
  if (nextLine) {
    const timeUntilNext = nextLine.timeSec - lyricTimeSec;
    const isIntroOrPause =
      activeIdx < 0 ||
      (lyrics[activeIdx]?.endTimeSec !== undefined &&
        lyricTimeSec > (lyrics[activeIdx].endTimeSec ?? 0) + 0.45);
    if (isIntroOrPause && timeUntilNext > 0 && timeUntilNext <= 3.0) {
      if (timeUntilNext <= 1.0) countdownDots = 3;
      else if (timeUntilNext <= 2.0) countdownDots = 2;
      else countdownDots = 1;
    }
  }

  return { activeIdx, countdownDots };
}

/**
 * Player de Letras Profissional estilo Braccato (60fps via requestAnimationFrame):
 * - Exibe 4 linhas simultâneas (1 anterior, 1 atual com preenchimento palavra por palavra, 2 próximas)
 * - Clique em qualquer verso faz seek imediato no player para aquela frase
 * - Barra compacta de ajuste (-0.5s, 0.0s, +0.5s), botão 1 Toque, badge syncWarning e Modo Foco na Letra
 */
export const KaraokeLyricsView = memo(function KaraokeLyricsView({
  lyrics,
  plainLyrics,
  isYoutube,
  getCurrentTimeSec,
  autoOffsetSec,
  manualOffsetSec,
  onAdjustManualOffset,
  onOneTapCalibrate,
  onSeekToSec,
  syncWarning = false,
  syncDiffSec = 0,
  aiSyncing = false,
  aiGeneratingLyrics = false,
  aiLyricsError = null,
  onGenerateWithAi,
  onOpenLyricsEditor,
  hiddenForTrack = false,
  onToggleHiddenForTrack,
  focusMode,
  onToggleFocusMode,
}: KaraokeLyricsViewProps) {
  const [lyricClockSec, setLyricClockSec] = useState(0);
  const getCurrentTimeRef = useRef(getCurrentTimeSec);
  const autoOffsetRef = useRef(autoOffsetSec);
  const manualOffsetRef = useRef(manualOffsetSec);

  getCurrentTimeRef.current = getCurrentTimeSec;
  autoOffsetRef.current = autoOffsetSec;
  manualOffsetRef.current = manualOffsetSec;

  // Loop dedicado 60fps lendo o tempo real do player + offset manual
  useEffect(() => {
    let rafId = 0;
    let lastCommitted = -9999;

    const tick = () => {
      const playerSec = getCurrentTimeRef.current();
      const effectiveSec = playerSec - autoOffsetRef.current + manualOffsetRef.current;
      // Evita renders redundantes quando pausado no mesmo frame
      if (Math.abs(effectiveSec - lastCommitted) > 0.012) {
        lastCommitted = effectiveSec;
        setLyricClockSec(effectiveSec);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const handleSeekLine = (line: LyricLine) => {
    const targetPlayerSec = Math.max(
      0,
      line.timeSec + autoOffsetSec - manualOffsetSec
    );
    onSeekToSec(targetPlayerSec);
  };

  if (isYoutube && hiddenForTrack) {
    return (
      <section
        aria-label="Letra ocultada nesta música"
        className="flex-1 min-h-[140px] rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 px-4 py-4 flex flex-col justify-center items-center text-center gap-2.5"
      >
        <p className="text-sm font-extrabold text-[#0F172A]">
          Letra do PiuKê ocultada nesta música
        </p>
        <p className="text-xs text-[#64748B]">
          Acompanhe pelo vídeo acima ou reexiba o painel de 4 linhas a qualquer momento.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {lyrics.length > 0 && onToggleHiddenForTrack && (
            <Button3D
              type="button"
              variant="white"
              size="sm"
              onClick={() => onToggleHiddenForTrack(false)}
            >
              <Eye className="w-3.5 h-3.5 text-[#0099CC]" />
              <span>Mostrar letra do PiuKê</span>
            </Button3D>
          )}
          <Button3D
            type="button"
            variant="white"
            size="sm"
            onClick={onOpenLyricsEditor}
          >
            <Sparkles className="w-3.5 h-3.5 text-[#D97706]" />
            <span>Gerar / Editar letra com IA</span>
          </Button3D>
        </div>
      </section>
    );
  }

  if (lyrics.length === 0) {
    return (
      <section
        aria-label="Letra da música"
        className="flex-1 min-h-[160px] rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 px-4 py-5 flex flex-col justify-center items-center text-center gap-3"
      >
        <div className="space-y-1 max-w-md">
          <p className="text-sm font-extrabold text-[#0F172A]">
            {isYoutube ? 'Acompanhe a letra pelo vídeo acima' : 'Modo Instrumental Livre'}
          </p>
          <p className="text-xs text-[#64748B]">
            {plainLyrics
              ? 'Encontramos o texto da letra sem marcação de tempo — sincronize com a IA ou edite abaixo.'
              : isYoutube
                ? 'Sem letra sincronizada nas bases gratuitas. Cante pelo vídeo ou gere a letra com IA.'
                : 'Sem letra sincronizada encontrada. Transcreva com IA (Groq Whisper / Gemini) ou cole sua letra!'}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          {onGenerateWithAi && (
            <Button3D
              type="button"
              variant="gold"
              size="sm"
              disabled={aiGeneratingLyrics}
              onClick={onGenerateWithAi}
            >
              {aiGeneratingLyrics ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {aiGeneratingLyrics
                  ? 'Gerando letra com IA...'
                  : 'Gerar letra sincronizada com IA'}
              </span>
            </Button3D>
          )}
          <Button3D
            type="button"
            variant="white"
            size="sm"
            disabled={aiGeneratingLyrics}
            onClick={onOpenLyricsEditor}
          >
            <FileEdit className="w-3.5 h-3.5 text-[#007799]" />
            <span>Colar / Editar letra</span>
          </Button3D>
        </div>

        {aiLyricsError && (
          <p className="text-[11px] font-bold text-[#DC2626] leading-snug" role="alert">
            {aiLyricsError}
          </p>
        )}
      </section>
    );
  }

  const { activeIdx, countdownDots } = findDisplayLineIndex(lyrics, lyricClockSec);

  // 4 linhas estilo Braccato: 1 anterior, 1 atual (ou 1ª linha na intro), 2 próximas
  const anchorIdx = activeIdx >= 0 ? activeIdx : 0;
  const prevLine = activeIdx > 0 ? lyrics[activeIdx - 1] : null;
  const currentLine = lyrics[anchorIdx] ?? null;
  const nextLine1 = lyrics[anchorIdx + 1] ?? null;
  const nextLine2 = lyrics[anchorIdx + 2] ?? null;
  const isBeforeFirstLine = activeIdx < 0;

  return (
    <section
      aria-label="Letra sincronizada no ritmo (4 linhas)"
      className={`flex-1 rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 px-3.5 sm:px-5 py-3 flex flex-col justify-between gap-2.5 transition-all ${
        focusMode ? 'min-h-[340px] sm:min-h-[420px]' : 'min-h-[210px]'
      }`}
    >
      {/* Barra superior compacta: Status de sincronia + Modo Foco na Letra */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 pb-1 border-b border-[#F1F5F9]">
        <div className="flex items-center gap-1.5 min-w-0">
          {aiSyncing ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#FFFBEB] border border-[#FDE68A] text-[10px] font-extrabold text-[#92400E]">
              <Loader2 className="w-3 h-3 animate-spin text-[#D97706]" />
              <span>IA sincronizando entrada...</span>
            </span>
          ) : syncWarning ? (
            <span
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FFFBEB] border border-[#F59E0B] text-[10px] font-extrabold text-[#92400E]"
              title={`Duração do vídeo difere em ~${syncDiffSec}s da letra base. Use 1 Toque ou -0.5s/+0.5s.`}
            >
              <AlertTriangle className="w-3 h-3 text-[#D97706] shrink-0" />
              <span>Intro diferente ({syncDiffSec}s) · toque 1x ao entrar</span>
            </span>
          ) : (
            <span className="text-[10px] font-bold text-[#64748B] truncate">
              Toque em qualquer verso para voltar ou pular o trecho
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isYoutube && onToggleFocusMode && (
            <button
              type="button"
              onClick={onToggleFocusMode}
              className={`min-h-[28px] px-2.5 rounded-xl border text-[11px] font-extrabold inline-flex items-center gap-1 transition-all active:scale-95 ${
                focusMode
                  ? 'bg-[#0F172A] border-[#0F172A] text-[#FFE600]'
                  : 'bg-[#E0F9FF] border-[#00D4FF] text-[#007799]'
              }`}
            >
              {focusMode ? (
                <Minimize2 className="w-3 h-3" />
              ) : (
                <Maximize2 className="w-3 h-3" />
              )}
              <span>{focusMode ? 'Mostrar vídeo' : 'Modo Foco na Letra'}</span>
            </button>
          )}
          {isYoutube && onToggleHiddenForTrack && !focusMode && (
            <button
              type="button"
              onClick={() => onToggleHiddenForTrack(true)}
              aria-label="Ocultar letra do PiuKê nesta música"
              className="min-h-[28px] px-2 rounded-xl bg-[#F4F7FA] border border-[#CBD5E1] text-[10px] font-bold text-[#475569] hover:text-[#0F172A] inline-flex items-center gap-1"
            >
              <EyeOff className="w-3 h-3" />
              <span className="hidden sm:inline">Ocultar</span>
            </button>
          )}
        </div>
      </div>

      {/* Palco de 4 linhas estilo Braccato com auto-scroll suave e clique-para-buscar */}
      <div className="flex-1 flex flex-col justify-center items-center text-center gap-2 py-1 select-none">
        {/* 3 pontinhos de contagem regressiva antes do próximo verso */}
        <div className="h-3 flex items-center justify-center gap-2">
          {countdownDots > 0 &&
            [1, 2, 3].map((dot) => (
              <span
                key={dot}
                className={`w-2.5 h-2.5 rounded-full transition-all duration-150 ${
                  dot <= countdownDots
                    ? 'bg-[#00D4FF] scale-110 shadow-[0_0_8px_rgba(0,212,255,0.8)]'
                    : 'bg-[#E2E8F0] scale-90'
                }`}
              />
            ))}
        </div>

        {/* Linha 1: Anterior (opacidade reduzida, clicável para voltar) */}
        <div className="min-h-[1.35rem] w-full flex justify-center">
          {prevLine ? (
            <button
              type="button"
              onClick={() => handleSeekLine(prevLine)}
              className="text-xs sm:text-sm font-bold text-[#94A3B8] hover:text-[#007799] opacity-70 hover:opacity-100 transition-all truncate max-w-full px-2 rounded-lg"
            >
              {prevLine.text}
            </button>
          ) : (
            <span className="text-xs font-semibold text-[#CBD5E1]">
              {isBeforeFirstLine ? 'Prepare a voz...' : ''}
            </span>
          )}
        </div>

        {/* Linha 2: Atual (destaque central, preenchimento fluido palavra por palavra em 60fps) */}
        {currentLine && (
          <button
            type="button"
            onClick={() => handleSeekLine(currentLine)}
            className="w-full rounded-2xl px-2 py-1.5 bg-[#F8FAFC] border border-[#E2E8F0]/80 hover:border-[#00D4FF] transition-colors"
            title="Clique para reiniciar este verso"
          >
            {!isBeforeFirstLine && currentLine.words && currentLine.words.length > 0 ? (
              <span
                className={`flex flex-wrap items-baseline justify-center gap-x-[0.3em] gap-y-0.5 font-display font-extrabold leading-snug tracking-tight ${
                  focusMode ? 'text-2xl sm:text-3xl' : 'text-xl sm:text-2xl'
                }`}
              >
                {currentLine.words.map((word, wIdx) => {
                  const span = Math.max(0.05, word.endSec - word.startSec);
                  const pct = Math.max(
                    0,
                    Math.min(100, ((lyricClockSec - word.startSec) / span) * 100)
                  );
                  const isSung = pct >= 99.5;
                  const isUpcoming = pct <= 0.5;
                  return (
                    <span
                      key={`${anchorIdx}-${wIdx}-${word.text}`}
                      className={`inline-block ${
                        isSung
                          ? 'text-[#0099CC]'
                          : isUpcoming
                            ? 'text-[#0F172A]'
                            : ''
                      }`}
                      style={
                        !isSung && !isUpcoming
                          ? {
                              backgroundImage: `linear-gradient(90deg, #0099CC ${pct.toFixed(1)}%, #D97706 ${Math.min(100, pct + 5).toFixed(1)}%, #0F172A ${Math.min(100, pct + 8).toFixed(1)}%)`,
                              WebkitBackgroundClip: 'text',
                              backgroundClip: 'text',
                              WebkitTextFillColor: 'transparent',
                            }
                          : undefined
                      }
                    >
                      {word.text}
                    </span>
                  );
                })}
              </span>
            ) : (
              <span
                className={`block font-display font-extrabold leading-snug tracking-tight ${
                  focusMode ? 'text-2xl sm:text-3xl' : 'text-xl sm:text-2xl'
                } ${isBeforeFirstLine ? 'text-[#0F172A]' : 'text-[#0099CC]'}`}
              >
                {isBeforeFirstLine && countdownDots > 0
                  ? `Vai entrar: ${currentLine.text}`
                  : currentLine.text}
              </span>
            )}
          </button>
        )}

        {/* Linha 3: Próxima 1 (antecipação nítida, clicável para pular) */}
        <div className="min-h-[1.5rem] w-full flex justify-center">
          {nextLine1 ? (
            <button
              type="button"
              onClick={() => handleSeekLine(nextLine1)}
              className={`font-bold text-[#475569] hover:text-[#007799] transition-colors px-2 rounded-lg leading-snug ${
                focusMode ? 'text-base sm:text-lg' : 'text-sm sm:text-base'
              }`}
            >
              {nextLine1.text}
            </button>
          ) : (
            <span className="text-xs font-bold text-[#94A3B8]">
              Último verso — capricha no final!
            </span>
          )}
        </div>

        {/* Linha 4: Próxima 2 (antecipação de respiração, clicável para pular) */}
        <div className="min-h-[1.35rem] w-full flex justify-center">
          {nextLine2 && (
            <button
              type="button"
              onClick={() => handleSeekLine(nextLine2)}
              className={`font-semibold text-[#94A3B8] hover:text-[#007799] transition-colors px-2 rounded-lg leading-snug ${
                focusMode ? 'text-sm sm:text-base' : 'text-xs sm:text-sm'
              }`}
            >
              {nextLine2.text}
            </button>
          )}
        </div>
      </div>

      {/* Barra inferior compacta: -0.5s / 0.0s / +0.5s + COMEÇOU A CANTAR! (1 TOQUE) + Letra IA */}
      <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1.5 border-t border-[#F1F5F9]">
        <button
          type="button"
          onClick={() => onAdjustManualOffset(-0.5)}
          className="min-h-[32px] px-2.5 rounded-xl bg-[#F4F7FA] border border-[#CBD5E1] text-[11px] font-mono font-extrabold text-[#0F172A] hover:border-[#00D4FF] active:scale-95 transition-all"
        >
          -0.5s
        </button>
        <span className="font-mono text-[11px] font-extrabold text-[#475569] tabular-nums min-w-[44px] text-center">
          {manualOffsetSec >= 0
            ? `+${manualOffsetSec.toFixed(1)}s`
            : `${manualOffsetSec.toFixed(1)}s`}
        </span>
        <button
          type="button"
          onClick={() => onAdjustManualOffset(0.5)}
          className="min-h-[32px] px-2.5 rounded-xl bg-[#F4F7FA] border border-[#CBD5E1] text-[11px] font-mono font-extrabold text-[#0F172A] hover:border-[#00D4FF] active:scale-95 transition-all"
        >
          +0.5s
        </button>

        {onOneTapCalibrate && (
          <button
            type="button"
            onClick={onOneTapCalibrate}
            className="min-h-[32px] px-2.5 rounded-xl bg-[#FFE600] border border-[#D97706] text-[11px] font-extrabold text-[#0F172A] hover:brightness-105 inline-flex items-center gap-1 active:scale-95 transition-all"
          >
            <Zap className="w-3 h-3 shrink-0" />
            <span>COMEÇOU A CANTAR! (1 TOQUE)</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenLyricsEditor}
          className="min-h-[32px] px-2.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-[11px] font-bold text-[#92400E] hover:border-[#F59E0B] inline-flex items-center gap-1 active:scale-95 transition-all"
        >
          <Sparkles className="w-3 h-3 text-[#D97706]" />
          <span>Letra IA / Editar</span>
        </button>
      </div>
    </section>
  );
});
