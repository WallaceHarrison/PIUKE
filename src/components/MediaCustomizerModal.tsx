import { useEffect, useRef, useState } from 'react';
import { Download, RotateCcw, Upload, Volume2, VolumeX, X } from 'lucide-react';
import { APP_CONFIG, PIUKE_REACTIONS, ReactionId } from '../config/piukeConfig';
import { CustomMediaSlot } from '../utils/customMediaStore';
import { OvationPlaybackHandle, playReactionSound } from '../utils/ovationSound';
import { PiukeLogo, PiukeReactionCard } from './PiukeMascot';

interface MediaCustomizerModalProps {
  open: boolean;
  customMedia: Partial<Record<CustomMediaSlot, string>>;
  onUploadSlot: (slot: CustomMediaSlot, file: File) => Promise<void>;
  onResetSlot: (slot: CustomMediaSlot) => Promise<void>;
  onClose: () => void;
}

export function MediaCustomizerModal({
  open,
  customMedia,
  onUploadSlot,
  onResetSlot,
  onClose,
}: MediaCustomizerModalProps) {
  const [playingId, setPlayingId] = useState<ReactionId | null>(null);
  const soundRef = useRef<OvationPlaybackHandle | null>(null);

  useEffect(() => {
    if (!open) {
      soundRef.current?.stop();
      soundRef.current = null;
      setPlayingId(null);
    }
    return () => {
      soundRef.current?.stop();
      soundRef.current = null;
    };
  }, [open]);

  if (!open) return null;

  const handlePreviewSound = async (reactionId: ReactionId) => {
    if (playingId === reactionId) {
      soundRef.current?.stop();
      soundRef.current = null;
      setPlayingId(null);
      return;
    }
    soundRef.current?.stop();
    setPlayingId(reactionId);
    const handle = await playReactionSound(reactionId, () => {
      setPlayingId((prev) => (prev === reactionId ? null : prev));
    });
    soundRef.current = handle;
    if (handle.blocked) {
      setPlayingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 px-safe"
      role="dialog"
      aria-modal="true"
      aria-labelledby="media-modal-title"
    >
      <div className="sheet-enter w-full max-w-md md:max-w-lg bg-[#F4F7FA] border-2 border-[#E2E8F0] rounded-t-3xl sm:rounded-3xl p-5 max-h-[92vh] overflow-y-auto space-y-4 shadow-2xl pb-safe">
        <div className="w-10 h-1.5 bg-[#CBD5E1] rounded-full mx-auto sm:hidden" />

        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 id="media-modal-title" className="text-xl font-extrabold text-[#0F172A]">
              Mascote PiuKê, GIFs &amp; Sons
            </h2>
            <p className="text-xs font-medium text-[#475569]">
              Ouça os 6 efeitos por faixa de nota ou personalize seus GIFs e logo oficial.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="min-w-[44px] min-h-[44px] rounded-2xl bg-white border-2 border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Logo Card */}
        <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <PiukeLogo customMedia={customMedia} size={56} />
            <div className="min-w-0">
              <p className="text-sm font-extrabold text-[#0F172A]">Logo oficial PiuKê</p>
              <p className="text-xs font-medium text-[#64748B] truncate">
                PNG transparente · Mascote e microfone
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
            <a
              href={customMedia.logo || APP_CONFIG.FALLBACK_LOGO_PATH}
              download="logo-piuke.png"
              className="min-h-[40px] px-3 rounded-xl bg-white border-2 border-[#CBD5E1] border-b-3 text-[#0F172A] font-extrabold text-xs flex items-center gap-1.5 hover:border-[#00D4FF]"
            >
              <Download className="w-3.5 h-3.5 text-[#0099CC]" />
              <span>Baixar</span>
            </a>
            {customMedia.logo && (
              <button
                type="button"
                onClick={() => onResetSlot('logo')}
                aria-label="Restaurar logo padrão"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-white border-2 border-[#E2E8F0] text-[#64748B] hover:text-[#0F172A]"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
            <label className="min-h-[40px] px-3 rounded-xl bg-[#00D4FF] border-2 border-[#0099CC] border-b-3 text-[#0F172A] font-extrabold text-xs flex items-center gap-1.5 cursor-pointer hover:bg-[#22DCFF]">
              <Upload className="w-3.5 h-3.5" />
              <span>Enviar</span>
              <input
                type="file"
                accept="image/png,image/webp,image/jpeg,image/gif"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUploadSlot('logo', f);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </div>

        {/* All 6 Reactions with GIF + Audio Preview */}
        <div className="space-y-3">
          {PIUKE_REACTIONS.map((reaction) => {
            const isPlaying = playingId === reaction.id;
            const isOvation = reaction.id === 'aplaudindo';
            return (
              <div
                key={reaction.id}
                className={`rounded-3xl bg-white border-2 border-b-4 p-3.5 flex items-center gap-3.5 ${
                  isOvation ? 'border-[#F59E0B]' : 'border-[#E2E8F0]'
                }`}
              >
                <PiukeReactionCard reaction={reaction} customMedia={customMedia} size="sm" />
                <div className="flex-1 min-w-0 space-y-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-lg bg-[#0F172A] text-[#FFE600] font-mono text-[11px] font-extrabold tabular-nums">
                        {reaction.minScore}–{reaction.maxScore} pts
                      </span>
                      {isOvation && (
                        <span className="text-[10px] font-extrabold uppercase text-[#D97706]">
                          Palmas &amp; Ovação
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-extrabold text-[#0F172A] truncate mt-1">
                      {reaction.title}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handlePreviewSound(reaction.id)}
                      className={`min-h-[38px] px-3 rounded-xl border-2 border-b-3 text-xs font-extrabold flex items-center gap-1.5 transition-all active:translate-y-0.5 ${
                        isPlaying
                          ? 'bg-[#FFE600] border-[#D97706] text-[#0F172A]'
                          : 'bg-[#E0F9FF] border-[#00D4FF] text-[#007799]'
                      }`}
                    >
                      {isPlaying ? (
                        <>
                          <VolumeX className="w-3.5 h-3.5" />
                          <span>Parar som</span>
                        </>
                      ) : (
                        <>
                          <Volume2 className="w-3.5 h-3.5" />
                          <span>{isOvation ? 'Ouvir palmas' : 'Ouvir som'}</span>
                        </>
                      )}
                    </button>

                    <label className="min-h-[38px] px-3 rounded-xl bg-white border-2 border-[#CBD5E1] border-b-3 text-xs font-extrabold text-[#0F172A] hover:border-[#00D4FF] flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5 text-[#0099CC]" />
                      <span>{customMedia[reaction.id] ? 'Trocar' : 'GIF'}</span>
                      <input
                        type="file"
                        accept="image/gif,image/webp,image/png,image/jpeg"
                        className="sr-only"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) onUploadSlot(reaction.id, f);
                          e.target.value = '';
                        }}
                      />
                    </label>

                    {customMedia[reaction.id] && (
                      <button
                        type="button"
                        onClick={() => onResetSlot(reaction.id)}
                        aria-label={`Restaurar ${reaction.title}`}
                        className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl bg-white border-2 border-[#E2E8F0] text-[#64748B] hover:text-[#0F172A]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
