import { useEffect, useState } from 'react';
import { APP_CONFIG, PIUKE_REACTIONS, ReactionAsset, ReactionId } from '../config/piukeConfig';
import { CustomMediaSlot } from '../utils/customMediaStore';

interface PiukeReactionProps {
  reaction: ReactionAsset;
  customMedia: Partial<Record<CustomMediaSlot, string>>;
  size?: 'sm' | 'md' | 'lg';
  animate?: boolean;
}

/**
 * Exibe a reação do mascote PiuKê dentro de um card branco arredondado.
 * Prioridade de carregamento:
 * 1) GIF/imagem enviada pelo usuário no painel de mídias (IndexedDB)
 * 2) Arquivo oficial em /public/assets/reactions/<id>.gif
 * 3) Arte gerada do passarinho PiuKê com animação fluida
 */
export function PiukeReactionCard({
  reaction,
  customMedia,
  size = 'lg',
  animate = true,
}: PiukeReactionProps) {
  const customUrl = customMedia[reaction.id];
  const [stage, setStage] = useState<'custom' | 'public_gif' | 'fallback_art' | 'svg'>(() =>
    customUrl ? 'custom' : 'public_gif'
  );

  useEffect(() => {
    setStage(customUrl ? 'custom' : 'public_gif');
  }, [customUrl, reaction.id]);

  const dimClass =
    size === 'sm'
      ? 'w-20 h-20 rounded-2xl p-1.5'
      : size === 'md'
        ? 'w-32 h-32 rounded-3xl p-2.5'
        : 'w-44 h-44 sm:w-48 sm:h-48 rounded-3xl p-3';

  const imgSrc =
    stage === 'custom' && customUrl
      ? customUrl
      : stage === 'public_gif'
        ? reaction.gifPath
        : reaction.fallbackArtPath;

  const shouldAnimate = animate && stage === 'fallback_art';

  return (
    <div
      className={`${dimClass} bg-white border-2 border-[#E2E8F0] border-b-4 flex items-center justify-center overflow-hidden shadow-sm shrink-0`}
    >
      {stage === 'svg' ? (
        <PiukeVectorBird className="w-full h-full" />
      ) : (
        <img
          src={imgSrc}
          alt={`Mascote PiuKê — ${reaction.title}`}
          referrerPolicy="no-referrer"
          className={`w-full h-full object-contain select-none ${shouldAnimate ? reaction.animationClass : ''}`}
          onError={() => {
            if (stage === 'custom') setStage('public_gif');
            else if (stage === 'public_gif') setStage('fallback_art');
            else setStage('svg');
          }}
        />
      )}
    </div>
  );
}

interface PiukeLogoProps {
  customMedia: Partial<Record<CustomMediaSlot, string>>;
  size?: number;
  variant?: 'card' | 'bare';
  className?: string;
}

export function PiukeLogo({
  customMedia,
  size = 42,
  variant = 'card',
  className = '',
}: PiukeLogoProps) {
  const customUrl = customMedia.logo;
  const [stage, setStage] = useState<'custom' | 'public_png' | 'generated' | 'vector'>(() =>
    customUrl ? 'custom' : 'public_png'
  );

  useEffect(() => {
    setStage(customUrl ? 'custom' : 'public_png');
  }, [customUrl]);

  if (stage === 'vector') {
    return (
      <div
        style={{ width: size, height: size }}
        className={`rounded-2xl bg-white border-2 border-[#00D4FF]/60 border-b-4 p-1 flex items-center justify-center shrink-0 ${className}`}
      >
        <PiukeVectorBird className="w-full h-full" />
      </div>
    );
  }

  const src =
    stage === 'custom' && customUrl
      ? customUrl
      : stage === 'public_png'
        ? APP_CONFIG.LOGO_PATH
        : APP_CONFIG.FALLBACK_LOGO_PATH;

  const containerClass =
    variant === 'bare'
      ? `flex items-center justify-center shrink-0 ${className}`
      : `rounded-2xl bg-white border-2 border-[#E2E8F0] border-b-4 p-1 flex items-center justify-center overflow-hidden shrink-0 shadow-sm ${className}`;

  return (
    <div style={{ width: size, height: size }} className={containerClass}>
      <img
        src={src}
        alt="Logo oficial PiuKê"
        referrerPolicy="no-referrer"
        className="w-full h-full object-contain select-none"
        onError={() => {
          if (stage === 'custom') setStage('public_png');
          else if (stage === 'public_png') setStage('generated');
          else setStage('vector');
        }}
      />
    </div>
  );
}

export function getReactionById(id: ReactionId): ReactionAsset {
  return PIUKE_REACTIONS.find((r) => r.id === id) || PIUKE_REACTIONS[4];
}

function PiukeVectorBird({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 80 80" fill="none" className={className} aria-hidden="true">
      <circle cx="40" cy="44" r="24" fill="#FFD02C" stroke="#0F172A" strokeWidth="3.5" />
      <path d="M36 20C34 12 41 10 42 18C45 11 52 14 47 21" fill="#00C2D1" stroke="#0F172A" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="32" cy="40" r="3.5" fill="#0F172A" />
      <circle cx="48" cy="40" r="3.5" fill="#0F172A" />
      <path d="M36 47L40 53L44 47Z" fill="#FF5E5B" stroke="#0F172A" strokeWidth="2.5" strokeLinejoin="round" />
      <rect x="53" y="45" width="9" height="14" rx="4.5" fill="#334155" stroke="#0F172A" strokeWidth="2.5" />
      <path d="M57.5 59V66" stroke="#0F172A" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
